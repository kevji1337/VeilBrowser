import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { BrowserContext } from 'playwright-core';
import { getConfig } from '../core/config';
import { decryptSecret } from '../core/crypto';
import { openDatabase } from '../db/database';
import { getExtensionPathsForProfile } from '../core/extensions';
import { checkProxyAndGeo, enforceGeoPolicy } from '../core/geo';
import { startLocalProxyTunnel, type LocalProxyTunnel, type UpstreamProxy } from '../core/proxy-tunnel';
import { launchChromiumProfile } from '../engines/patchright.adapter';
import { launchCamoufoxProfile } from '../engines/camoufox.adapter';
import { removeRunFile, writeRunFile } from './run-file';
import { consumePendingCookies, saveCookiesSnapshot } from '../core/cookies';
import { BookmarksRepo, syncChromeBookmarksFile } from '../core/bookmarks';
import type { GeoInfo, ProfileLaunchOpts, RunMode } from '../shared/types';
import type { StoredFingerprint } from '../core/fingerprint';

function parseArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function startControlServer(onShutdown: () => void): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/shutdown') {
        res.writeHead(200).end('shutting_down');
        setImmediate(onShutdown);
        return;
      }
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200).end('ok');
        return;
      }
      res.writeHead(404).end('not_found');
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Control server bind failed'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

async function main(): Promise<void> {
  const runId = parseArg('anty-run-id');
  const profileId = parseArg('profile-id');
  const mode = (parseArg('mode') || 'manual') as RunMode;
  const headless = parseArg('headless') === '1';
  const scriptPath = parseArg('script-path');
  const scriptParamsRaw = parseArg('script-params');
  const customDataDir = parseArg('data-dir');

  if (!runId || !profileId) {
    console.error('Missing --anty-run-id or --profile-id');
    process.exit(1);
  }

  const cfg = getConfig(customDataDir);
  const db = openDatabase(cfg.dbPath);

  let tunnel: LocalProxyTunnel | null = null;
  let context: BrowserContext | null = null;
  let controlServer: http.Server | null = null;
  let tabsTimer: NodeJS.Timeout | null = null;
  let cookiesTimer: NodeJS.Timeout | null = null;
  let tabsFilePath: string | null = null;
  let shuttingDown = false;

  const persistCookiesSnapshot = async () => {
    if (!context) return;
    try {
      const all = await context.cookies();
      saveCookiesSnapshot(cfg.profilesDir, profileId, all as any);
    } catch {
      // ignore if context is closing
    }
  };

  const persistOpenTabs = () => {
    if (!context || !tabsFilePath) return;
    try {
      const urls = context
        .pages()
        .map((p) => p.url())
        .filter(
          (u) =>
            u &&
            (u.startsWith('http://') || u.startsWith('https://'))
        );
      fs.writeFileSync(tabsFilePath, JSON.stringify(urls, null, 2), 'utf8');
    } catch {
      // ignore if pages are already closing
    }
  };

  const finalize = async (status: 'stopped' | 'crashed', errorMessage?: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    if (tabsTimer) {
      clearInterval(tabsTimer);
      tabsTimer = null;
    }
    if (cookiesTimer) {
      clearInterval(cookiesTimer);
      cookiesTimer = null;
    }
    persistOpenTabs();
    await persistCookiesSnapshot();

    try {
      if (context) {
        await Promise.race([
          context.close(),
          new Promise((r) => setTimeout(r, 5000)),
        ]);
      }
    } catch {
      // ignore close errors
    }

    try {
      if (tunnel) await tunnel.close();
    } catch {
      // ignore
    }

    try {
      if (controlServer) controlServer.close();
    } catch {
      // ignore
    }

    const now = Date.now();
    try {
      db.prepare(
        'UPDATE profile_runs SET status = ?, error_message = ?, ended_at = ? WHERE run_id = ?'
      ).run(status, errorMessage || null, now, runId);
      db.prepare('UPDATE profiles SET run_status = ?, updated_at = ? WHERE id = ?').run(
        status === 'crashed' && errorMessage ? 'error' : 'idle',
        now,
        profileId
      );
    } catch {
      // ignore
    }

    removeRunFile(cfg.runsDir, profileId);
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(status === 'crashed' ? 1 : 0);
  };

  try {
    const profile = db.prepare('SELECT * FROM profiles WHERE id = ?').get(profileId) as any;
    if (!profile) {
      throw new Error(`Профиль ${profileId} не найден`);
    }

    const userDataDir = path.join(cfg.dataDir, profile.data_dir_rel);
    fs.mkdirSync(userDataDir, { recursive: true });
    tabsFilePath = path.join(path.dirname(userDataDir), 'tabs.json');

    let savedTabs: string[] = [];
    if (fs.existsSync(tabsFilePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(tabsFilePath, 'utf8'));
        if (Array.isArray(parsed)) {
          savedTabs = parsed.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
        }
      } catch {
        // ignore corrupt tabs.json
      }
    }

    const fingerprint = JSON.parse(profile.fingerprint_json) as StoredFingerprint;
    const launchOpts = JSON.parse(profile.launch_opts_json || '{}') as ProfileLaunchOpts;
    const savedGeo = profile.geo_json ? (JSON.parse(profile.geo_json) as GeoInfo) : null;

    let upstreamProxy: UpstreamProxy | null = null;
    let resolvedGeo: GeoInfo | null = savedGeo;

    if (!profile.proxy_id) {
      throw new Error('Запуск без прокси запрещён — привяжи рабочую прокси к профилю.');
    }

    const pRow = db.prepare('SELECT * FROM proxies WHERE id = ?').get(profile.proxy_id) as any;
    if (!pRow) {
      throw new Error('Привязанный прокси не найден в базе.');
    }

    upstreamProxy = {
      protocol: pRow.protocol,
      host: pRow.host,
      port: pRow.port,
      username: pRow.username ?? null,
      password: decryptSecret(pRow.password_enc, cfg.masterKeyPath),
    };

    const check = await checkProxyAndGeo(upstreamProxy, db);
    if (!check.ok || !check.geo) {
      db.prepare(
        `UPDATE proxies SET status = 'dead', latency_ms = ?, last_checked_at = ?, updated_at = ? WHERE id = ?`
      ).run(check.latencyMs, Date.now(), Date.now(), pRow.id);
      throw new Error(
        `Прокси недоступен (${pRow.host}:${pRow.port}): ${check.error || 'timeout'}. Запуск заблокирован.`
      );
    }

    resolvedGeo = enforceGeoPolicy(
      profile.geo_policy,
      savedGeo,
      profile.geo_country,
      check.geo
    );

    db.prepare(
      'UPDATE profiles SET geo_json = ?, geo_country = ?, updated_at = ? WHERE id = ?'
    ).run(JSON.stringify(resolvedGeo), resolvedGeo.country, Date.now(), profileId);

    db.prepare(
      `UPDATE proxies SET status = 'ok', last_exit_ip = ?, last_country = ?, last_city = ?,
       latency_ms = ?, last_checked_at = ?, updated_at = ? WHERE id = ?`
    ).run(
      check.geo.ip,
      check.geo.country,
      check.geo.city ?? null,
      check.latencyMs,
      Date.now(),
      Date.now(),
      pRow.id
    );

    const control = await startControlServer(() => {
      finalize('stopped');
    });
    controlServer = control.server;

    let cdpPort: number | null = null;

    if (profile.engine === 'chromium') {
      if (upstreamProxy) {
        tunnel = await startLocalProxyTunnel(upstreamProxy);
      }
      // Merge global & tag-scoped bookmarks into Chrome's Default/Bookmarks
      try {
        const bmRepo = new BookmarksRepo(db);
        syncChromeBookmarksFile(userDataDir, bmRepo.listForProfile(profileId));
      } catch {
        // non-fatal
      }
      const extensionPaths = getExtensionPathsForProfile(db, profileId, cfg.extensionsDir);
      const res = await launchChromiumProfile({
        userDataDir,
        fingerprint,
        launchOpts,
        geo: resolvedGeo,
        localProxyUrl: tunnel ? tunnel.url : null,
        extensionPaths,
        savedTabs,
        headless,
      });
      context = res.context as unknown as BrowserContext;
      cdpPort = res.cdpPort;
    } else {
      const res = await launchCamoufoxProfile({
        userDataDir,
        os: profile.os,
        fingerprint,
        launchOpts,
        geo: resolvedGeo,
        proxy: upstreamProxy,
        savedTabs,
        headless,
      });
      context = res.context;
    }

    // Apply any cookies imported while the profile was stopped (works in both Chromium & Camoufox)
    const pendingCookies = consumePendingCookies(cfg.profilesDir, profileId);
    if (pendingCookies.length > 0 && context) {
      try {
        await context.addCookies(pendingCookies as any);
      } catch (err) {
        console.error(`[runner:${profileId}] failed to apply pending cookies:`, err);
      }
    }

    // Periodically snapshot open tabs & cookies so manual window close (X) preserves both
    tabsTimer = setInterval(persistOpenTabs, 3000);
    cookiesTimer = setInterval(() => {
      persistCookiesSnapshot().catch(() => {});
    }, 15000);

    const now = Date.now();
    db.prepare(
      `UPDATE profile_runs SET
        runner_pid = ?, control_port = ?, cdp_port = ?, exit_ip = ?, status = 'running'
       WHERE run_id = ?`
    ).run(process.pid, control.port, cdpPort, resolvedGeo?.ip ?? null, runId);

    db.prepare(
      `UPDATE profiles SET run_status = 'running', last_started_at = ?, updated_at = ? WHERE id = ?`
    ).run(now, now, profileId);

    writeRunFile(cfg.runsDir, {
      runId,
      profileId,
      mode,
      pid: process.pid,
      controlPort: control.port,
      cdpPort,
      wsEndpoint: cdpPort ? `http://127.0.0.1:${cdpPort}` : null,
      exitIp: resolvedGeo?.ip ?? null,
      startedAt: now,
    });

    context.on('close', () => {
      finalize('stopped');
    });

    process.on('SIGINT', () => finalize('stopped'));
    process.on('SIGTERM', () => finalize('stopped'));

    if (mode === 'script' && scriptPath) {
      const absScript = path.resolve(scriptPath);
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const mod = require(absScript);
      const fn = typeof mod === 'function' ? mod : mod.default || mod.run;
      if (typeof fn !== 'function') {
        throw new Error(`Скрипт ${absScript} должен экспортировать функцию run({ context, page, profile, params })`);
      }
      const params = scriptParamsRaw ? JSON.parse(scriptParamsRaw) : {};
      const page = context.pages()[0] || (await context.newPage());
      await fn({ context, page, profile, params });
      await finalize('stopped');
    }
  } catch (err: any) {
    console.error(`[runner:${profileId}] error:`, err?.stack || err);
    await finalize('crashed', err?.message || String(err));
  }
}

main();

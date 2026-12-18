import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { encryptSecret, decryptSecret } from '../src/core/crypto';
import { parseProxyBulkText, parseProxyLine } from '../src/core/proxy-parser';
import { enforceGeoPolicy } from '../src/core/geo';
import { openDatabase } from '../src/db/database';
import { ProfilesRepo } from '../src/db/repositories/profiles.repo';
import { ProxiesRepo } from '../src/db/repositories/proxies.repo';
import { MetaRepo } from '../src/db/repositories/meta.repo';
import { backupDatabase, exportProfileToZip, importProfileFromZip } from '../src/core/backup';
import { ProcessManager } from '../src/core/process-manager';
import { startLocalProxyTunnel } from '../src/core/proxy-tunnel';
import { parseCookiesText } from '../src/core/cookies';
import { generateStableFingerprint } from '../src/core/fingerprint';
import {
  buildChromiumStealthScript,
  buildStealthPayload,
  buildWorkerStealthScript,
} from '../src/engines/chromium-stealth';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'anty-test-'));
}

test('AES-256-GCM proxy secret encryption roundtrip', () => {
  const dir = makeTempDir();
  const keyPath = path.join(dir, '.master.key');
  const secret = 'p@ssw0rd:with:colons!';
  const enc = encryptSecret(secret, keyPath);
  assert.ok(enc && enc.startsWith('enc:v1:'));
  assert.notEqual(enc, secret);
  assert.equal(decryptSecret(enc, keyPath), secret);
  assert.equal(decryptSecret('plain-legacy', keyPath), 'plain-legacy');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Bulk proxy parser handles HTTP, SOCKS5, user:pass@host:port, and host:port:user:pass', () => {
  const text = `
    # comment
    http://alice:secret@1.2.3.4:8080
    socks5://bob:pass123@5.6.7.8:1080
    9.10.11.12:9000:charlie:p@ss:extra
    13.14.15.16:3128
    invalid-line-here
  `;
  const { parsed, failedLines } = parseProxyBulkText(text, 'socks5', 'rotating');
  assert.equal(parsed.length, 4);
  assert.equal(failedLines.length, 1);

  assert.equal(parsed[0].protocol, 'http');
  assert.equal(parsed[0].username, 'alice');
  assert.equal(parsed[0].password, 'secret');

  assert.equal(parsed[1].protocol, 'socks5');
  assert.equal(parsed[1].port, 1080);

  assert.equal(parsed[2].protocol, 'socks5'); // default
  assert.equal(parsed[2].username, 'charlie');
  assert.equal(parsed[2].password, 'p@ss:extra');
  assert.equal(parsed[2].rotationMode, 'rotating');

  const single = parseProxyLine('u:p@10.0.0.1:8000', 'http', 'sticky');
  assert.equal(single?.host, '10.0.0.1');
  assert.equal(single?.username, 'u');
});

test('SQLite DB + Profiles bulk create + fingerprint stability + unused proxy assignment', () => {
  const dir = makeTempDir();
  const db = openDatabase(path.join(dir, 'anty.sqlite'));
  const proxiesRepo = new ProxiesRepo(db, path.join(dir, '.master.key'));
  const profilesRepo = new ProfilesRepo(db, dir);
  const metaRepo = new MetaRepo(db);

  const statuses = metaRepo.listStatuses();
  assert.ok(statuses.length >= 5, 'Default account statuses should be seeded');

  const tag = metaRepo.createTag('Crypto', '#f59e0b');
  proxiesRepo.bulkImport('http://u1:p1@1.1.1.1:8000\nsocks5://u2:p2@2.2.2.2:1080');

  const created = profilesRepo.bulkCreate({
    prefix: 'Farm',
    count: 3,
    engine: 'chromium',
    os: 'windows',
    assignUnusedProxies: true,
    tagIds: [tag.id],
  });

  assert.equal(created.length, 3);
  assert.ok(created[0].proxyId);
  assert.ok(created[1].proxyId);
  assert.equal(created[2].proxyId, null); // only 2 proxies existed
  assert.equal(created[0].tags[0].name, 'Crypto');

  // Fingerprint stays identical on subsequent reads and unrelated updates
  const fp1 = profilesRepo.getRawRow(created[0].id).fingerprint_json;
  profilesRepo.update(created[0].id, { notes: 'warmed up' });
  const fp2 = profilesRepo.getRawRow(created[0].id).fingerprint_json;
  assert.equal(fp1, fp2);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Geo policy enforcement (strict_country, follow_ip, pinned)', () => {
  const saved = {
    ip: '1.1.1.1',
    country: 'US',
    timezone: 'America/New_York',
    locale: 'en-US',
    resolvedAt: Date.now(),
  };
  const deLive = {
    ip: '2.2.2.2',
    country: 'DE',
    timezone: 'Europe/Berlin',
    locale: 'de-DE',
    resolvedAt: Date.now(),
  };

  assert.throws(
    () => enforceGeoPolicy('strict_country', saved, 'US', deLive),
    (err: any) => err.code === 'GEO_COUNTRY_MISMATCH'
  );

  const followed = enforceGeoPolicy('follow_ip', saved, 'US', deLive);
  assert.equal(followed.country, 'DE');

  const pinned = enforceGeoPolicy('pinned', saved, 'US', deLive);
  assert.equal(pinned.country, 'US');
  assert.equal(pinned.ip, '2.2.2.2');
});

test('ZIP export/import excludes Cache and parent.lock, and hot SQLite backup works', () => {
  const dir = makeTempDir();
  const db = openDatabase(path.join(dir, 'anty.sqlite'));
  const profilesRepo = new ProfilesRepo(db, dir);

  const prof = profilesRepo.create({ name: 'BackupMe', engine: 'camoufox', os: 'windows' });
  const userData = path.join(dir, prof.dataDirRel);
  fs.writeFileSync(path.join(userData, 'cookies.sqlite'), 'dummy-cookies');
  fs.writeFileSync(path.join(userData, 'parent.lock'), 'stale-lock');
  fs.mkdirSync(path.join(userData, 'Cache'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'Cache', 'junk.bin'), 'junk');

  const zipPath = exportProfileToZip(db, prof.id, path.join(dir, 'out.zip'), dir);
  assert.ok(fs.existsSync(zipPath));

  const imported = importProfileFromZip(db, zipPath, dir);
  const impRow = profilesRepo.getById(imported.id)!;
  const impDir = path.join(dir, impRow.dataDirRel);
  assert.ok(fs.existsSync(path.join(impDir, 'cookies.sqlite')));
  assert.equal(fs.existsSync(path.join(impDir, 'parent.lock')), false);
  assert.equal(fs.existsSync(path.join(impDir, 'Cache', 'junk.bin')), false);

  const dbBackupPath = backupDatabase(db, dir);
  assert.ok(fs.existsSync(dbBackupPath));

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Crash recovery (reconcile) clears dead PIDs and removes parent.lock', async () => {
  const dir = makeTempDir();
  const db = openDatabase(path.join(dir, 'anty.sqlite'));
  const profilesRepo = new ProfilesRepo(db, dir);
  const pm = new ProcessManager(db, dir);

  const prof = profilesRepo.create({ name: 'CrashedProf', engine: 'camoufox', os: 'windows' });
  const lockFile = path.join(dir, prof.dataDirRel, 'parent.lock');
  fs.writeFileSync(lockFile, 'lock');

  db.prepare(
    "INSERT INTO profile_runs (run_id, profile_id, mode, runner_pid, status, started_at) VALUES ('dead-run', ?, 'manual', 999999, 'running', ?)"
  ).run(prof.id, Date.now());
  profilesRepo.setRunStatus(prof.id, 'running');

  const res = await pm.reconcile();
  assert.equal(res.recovered, 1);
  assert.equal(profilesRepo.getById(prof.id)!.runStatus, 'idle');
  assert.equal(fs.existsSync(lockFile), false);

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Local proxy tunnel binds on 127.0.0.1 and closes cleanly', async () => {
  const tunnel = await startLocalProxyTunnel({
    protocol: 'http',
    host: '127.0.0.1',
    port: 1,
  });
  assert.ok(tunnel.port > 0);
  assert.equal(tunnel.url, `http://127.0.0.1:${tunnel.port}`);
  await tunnel.close();
});

test('Chromium stealth & worker scripts pass CreepJS hardening checks and compile as valid JS', () => {
  const fp = generateStableFingerprint('chromium', 'windows');
  assert.ok(fp.videoCard.renderer.length > 0);
  assert.ok(fp.noiseSeed >= 100000);
  const payload = buildStealthPayload(fp, 'de-DE');
  const script = buildChromiumStealthScript(payload);
  const workerScript = buildWorkerStealthScript(payload);

  assert.ok(script.includes('37445'));
  assert.ok(script.includes('37446'));
  assert.ok(script.includes('GPUAdapterInfo'));
  assert.ok(script.includes('perturbImageDataEdgeOnly'));
  assert.ok(script.includes('Illegal invocation'));
  assert.ok(script.includes('copyFromChannel'));
  assert.ok(script.includes('getFloatFrequencyData'));
  assert.ok(script.includes('adjustDomRect'));
  assert.ok(script.includes('enumerateDevices'));
  assert.ok(script.includes('getVoices'));
  assert.ok(script.includes('getBattery'));
  assert.ok(!script.includes('__veil_fn_mask__'), 'Must not leak branded Symbol on window');
  assert.ok(workerScript.includes('WorkerNavigator'));
  // Verify both generated JS payloads have zero syntax errors
  assert.doesNotThrow(() => new Function(script));
  assert.doesNotThrow(() => new Function(workerScript));
});

test('Dead assigned proxy blocks launch (while no-proxy profiles are allowed)', async () => {
  const dir = makeTempDir();
  const db = openDatabase(path.join(dir, 'anty.sqlite'));
  const proxiesRepo = new ProxiesRepo(db, path.join(dir, '.master.key'));
  const profilesRepo = new ProfilesRepo(db, dir);
  const pm = new ProcessManager(db, dir);

  const deadProxy = proxiesRepo.create({
    protocol: 'http',
    host: '127.0.0.1',
    port: 1,
  });
  const prof = profilesRepo.create({
    name: 'DeadProxyProf',
    engine: 'chromium',
    os: 'windows',
    proxyId: deadProxy.id,
  });
  await assert.rejects(
    () => pm.startProfile(prof.id),
    /недоступен|заблокирован/i
  );

  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Cookie parser handles Dolphin/Cookie-Editor JSON and Netscape .txt formats', () => {
  const jsonInput = JSON.stringify([
    {
      name: 'sid',
      value: 'xyz123',
      domain: '.example.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'no_restriction',
      expirationDate: 1900000000,
    },
  ]);
  const jRes = parseCookiesText(jsonInput);
  assert.equal(jRes.format, 'json');
  assert.equal(jRes.cookies.length, 1);
  assert.equal(jRes.cookies[0].sameSite, 'None');
  assert.equal(jRes.cookies[0].expires, 1900000000);

  const netscapeInput = `# Netscape HTTP Cookie File
.github.com\tTRUE\t/\tTRUE\t1900000000\t_gh_sess\tabcdef
`;
  const nRes = parseCookiesText(netscapeInput);
  assert.equal(nRes.format, 'netscape');
  assert.equal(nRes.cookies.length, 1);
  assert.equal(nRes.cookies[0].name, '_gh_sess');
  assert.equal(nRes.cookies[0].domain, '.github.com');
  assert.equal(nRes.cookies[0].secure, true);
});

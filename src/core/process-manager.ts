import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { getConfig } from './config';
import { readRunFile, removeRunFile } from '../runner/run-file';
import { ProxiesRepo } from '../db/repositories/proxies.repo';
import type { RunMode, SystemHealth } from '../shared/types';

const execFileAsync = promisify(execFile);

export interface StartProfileOptions {
  mode?: RunMode;
  headless?: boolean;
  scriptPath?: string;
  scriptParams?: Record<string, unknown>;
}

function getRunnerEntryPath(): string {
  const candidate = path.join(__dirname, 'runner.js');
  if (fs.existsSync(candidate)) return candidate;
  return path.resolve(process.cwd(), 'out', 'main', 'runner.js');
}

export async function isRunnerPidAlive(pid: number, expectedRunId: string): Promise<boolean> {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }

  // On Windows, verify command line contains our unique runId to prevent PID reuse accidents
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
        ],
        { timeout: 4000 }
      );
      return stdout.includes(expectedRunId);
    } catch {
      return false;
    }
  }
  return true;
}

function sendControlShutdown(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/shutdown', method: 'POST', timeout: 3000 },
      (res) => {
        res.resume();
        resolve(res.statusCode === 200);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

async function forceKillTree(pid: number): Promise<void> {
  if (!pid || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 5000 });
    } catch {
      // process already exited
    }
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
  }
}

function cleanupProfileLocks(userDataDir: string): void {
  for (const lockName of ['parent.lock', 'SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    const lockPath = path.join(userDataDir, lockName);
    if (fs.existsSync(lockPath)) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
}

export class ProcessManager {
  private activeLaunches = 0;

  constructor(private db: DatabaseSync, private customDataDir?: string) {}

  getSystemHealth(): SystemHealth {
    const cfg = getConfig(this.customDataDir);
    const totalProfiles = (
      this.db.prepare('SELECT COUNT(*) as c FROM profiles').get() as { c: number }
    ).c;
    const totalProxies = (
      this.db.prepare('SELECT COUNT(*) as c FROM proxies').get() as { c: number }
    ).c;
    const runningProfiles = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM profiles WHERE run_status IN ('starting', 'running')")
        .get() as { c: number }
    ).c;

    return {
      totalRamGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
      freeRamGb: Number((os.freemem() / 1024 ** 3).toFixed(1)),
      runningProfiles,
      maxConcurrent: cfg.maxConcurrent,
      totalProfiles,
      totalProxies,
      apiPort: cfg.apiPort,
      dataDir: cfg.dataDir,
    };
  }

  async reconcile(): Promise<{ recovered: number }> {
    const cfg = getConfig(this.customDataDir);
    const activeRuns = this.db
      .prepare("SELECT * FROM profile_runs WHERE status IN ('starting', 'running')")
      .all() as any[];

    let recovered = 0;
    const now = Date.now();

    for (const run of activeRuns) {
      const alive = run.runner_pid
        ? await isRunnerPidAlive(run.runner_pid, run.run_id)
        : false;
      if (!alive) {
        this.db
          .prepare(
            "UPDATE profile_runs SET status = 'crashed', error_message = COALESCE(error_message, 'Процесс завершился неожиданно'), ended_at = ? WHERE run_id = ?"
          )
          .run(now, run.run_id);

        const profile = this.db
          .prepare('SELECT data_dir_rel FROM profiles WHERE id = ?')
          .get(run.profile_id) as { data_dir_rel: string } | undefined;

        this.db
          .prepare("UPDATE profiles SET run_status = 'idle', updated_at = ? WHERE id = ?")
          .run(now, run.profile_id);

        removeRunFile(cfg.runsDir, run.profile_id);
        if (profile?.data_dir_rel) {
          cleanupProfileLocks(path.join(cfg.dataDir, profile.data_dir_rel));
        }
        recovered++;
      }
    }

    // Reset orphan profiles stuck in starting/running/stopping without active run rows
    this.db
      .prepare(
        `UPDATE profiles SET run_status = 'idle', updated_at = ?
         WHERE run_status IN ('starting', 'running', 'stopping')
         AND NOT EXISTS (
           SELECT 1 FROM profile_runs r
           WHERE r.profile_id = profiles.id AND r.status IN ('starting', 'running')
         )`
      )
      .run(now);

    return { recovered };
  }

  async startProfile(profileId: string, opts: StartProfileOptions = {}): Promise<{ runId: string }> {
    const cfg = getConfig(this.customDataDir);
    const profile = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(profileId) as any;
    if (!profile) throw new Error(`Профиль ${profileId} не найден`);
    if (profile.run_status === 'running' || profile.run_status === 'starting') {
      throw new Error(`Профиль "${profile.name}" уже запущен`);
    }

    // Strict working-proxy gate: never launch a browser without a verified live proxy
    if (!profile.proxy_id) {
      throw new Error(
        `Профиль "${profile.name}" не имеет прокси. Привяжи рабочую прокси — запуск без прокси заблокирован, чтобы не спалить реальный IP.`
      );
    }

    const proxiesRepo = new ProxiesRepo(this.db, cfg.masterKeyPath);
    const proxyRow = proxiesRepo.getById(profile.proxy_id, false);
    if (!proxyRow) {
      throw new Error(
        `Привязанный прокси не найден. Выбери рабочую прокси в настройках профиля "${profile.name}".`
      );
    }
    if (proxyRow.status !== 'ok') {
      // Re-check live once before blocking in case proxy just came online
      const checked = await proxiesRepo.check(proxyRow.id);
      if (checked.status !== 'ok') {
        throw new Error(
          `Прокси ${proxyRow.host}:${proxyRow.port} недоступен. Запуск браузера заблокирован, чтобы не спалить реальный IP.`
        );
      }
    }

    // Resource guard
    const health = this.getSystemHealth();
    if (health.runningProfiles >= cfg.maxConcurrent) {
      throw new Error(
        `Достигнут лимит одновременных профилей (${cfg.maxConcurrent}). Останови лишние или увеличь лимит в настройках.`
      );
    }
    if (health.freeRamGb < 1.5) {
      throw new Error(`Мало свободной ОЗУ (${health.freeRamGb} ГБ). Закрой лишние окна перед запуском.`);
    }

    // Staggered launch wait
    while (this.activeLaunches >= cfg.maxLaunches) {
      await new Promise((r) => setTimeout(r, 300));
    }

    this.activeLaunches++;
    const runId = crypto.randomUUID();
    const now = Date.now();
    const mode: RunMode = opts.mode || 'manual';

    try {
      this.db
        .prepare(
          `INSERT INTO profile_runs (run_id, profile_id, mode, headless, status, started_at)
           VALUES (?, ?, ?, ?, 'starting', ?)`
        )
        .run(runId, profileId, mode, opts.headless ? 1 : 0, now);

      this.db
        .prepare("UPDATE profiles SET run_status = 'starting', updated_at = ? WHERE id = ?")
        .run(now, profileId);

      const logPath = path.join(cfg.logsDir, `${profileId}.log`);
      const logFd = fs.openSync(logPath, 'a');

      const runnerEntry = getRunnerEntryPath();
      const args = [
        runnerEntry,
        `--anty-run-id=${runId}`,
        `--profile-id=${profileId}`,
        `--mode=${mode}`,
        `--headless=${opts.headless ? '1' : '0'}`,
        `--data-dir=${cfg.dataDir}`,
      ];
      if (opts.scriptPath) args.push(`--script-path=${opts.scriptPath}`);
      if (opts.scriptParams) args.push(`--script-params=${JSON.stringify(opts.scriptParams)}`);

      // Per-profile isolated TEMP/TMP directory to prevent cross-profile disk artifacts
      const profileTmpDir = path.join(cfg.profilesDir, profileId, 'tmp');
      fs.mkdirSync(profileTmpDir, { recursive: true });

      const child = spawn(process.execPath, args, {
        detached: true,
        windowsHide: true,
        stdio: ['ignore', logFd, logFd],
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          TEMP: profileTmpDir,
          TMP: profileTmpDir,
        },
      });
      child.unref();
      fs.closeSync(logFd);

      if (child.pid) {
        this.db
          .prepare('UPDATE profile_runs SET runner_pid = ? WHERE run_id = ?')
          .run(child.pid, runId);
      }

      // Wait briefly (up to 15s) until runner marks running or crashes
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const row = this.db
          .prepare('SELECT status, error_message FROM profile_runs WHERE run_id = ?')
          .get(runId) as { status: string; error_message: string | null } | undefined;
        if (!row) break;
        if (row.status === 'running') {
          return { runId };
        }
        if (row.status === 'crashed') {
          throw new Error(row.error_message || 'Не удалось запустить профиль (смотри лог)');
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      return { runId };
    } finally {
      this.activeLaunches = Math.max(0, this.activeLaunches - 1);
    }
  }

  async stopProfile(profileId: string): Promise<void> {
    const cfg = getConfig(this.customDataDir);
    const runRow = this.db
      .prepare(
        "SELECT * FROM profile_runs WHERE profile_id = ? AND status IN ('starting', 'running') ORDER BY started_at DESC LIMIT 1"
      )
      .get(profileId) as any;

    const runFile = readRunFile(cfg.runsDir, profileId);
    const controlPort = runRow?.control_port || runFile?.controlPort;
    const pid = runRow?.runner_pid || runFile?.pid;
    const runId = runRow?.run_id || runFile?.runId;

    this.db
      .prepare("UPDATE profiles SET run_status = 'stopping', updated_at = ? WHERE id = ?")
      .run(Date.now(), profileId);

    if (controlPort) {
      await sendControlShutdown(controlPort);
    }

    // Wait up to 8s for graceful exit so cookies/IndexedDB flush cleanly
    if (pid && runId) {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const alive = await isRunnerPidAlive(pid, runId);
        if (!alive) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      if (await isRunnerPidAlive(pid, runId)) {
        await forceKillTree(pid);
      }
    }

    const now = Date.now();
    if (runId) {
      this.db
        .prepare("UPDATE profile_runs SET status = 'stopped', ended_at = ? WHERE run_id = ? AND status IN ('starting', 'running')")
        .run(now, runId);
    }
    this.db
      .prepare("UPDATE profiles SET run_status = 'idle', updated_at = ? WHERE id = ?")
      .run(now, profileId);
    removeRunFile(cfg.runsDir, profileId);
  }

  async stopAll(): Promise<void> {
    const rows = this.db
      .prepare("SELECT id FROM profiles WHERE run_status IN ('starting', 'running')")
      .all() as Array<{ id: string }>;
    await Promise.allSettled(rows.map((r) => this.stopProfile(r.id)));
  }

  isProfileActive(profileId: string): boolean {
    const row = this.db
      .prepare('SELECT run_status FROM profiles WHERE id = ?')
      .get(profileId) as { run_status: string } | undefined;
    return row?.run_status === 'running' || row?.run_status === 'starting';
  }

  readProfileLog(profileId: string, tailBytes = 16000): string {
    const cfg = getConfig(this.customDataDir);
    const logPath = path.join(cfg.logsDir, `${profileId}.log`);
    if (!fs.existsSync(logPath)) return '';
    const stat = fs.statSync(logPath);
    const start = Math.max(0, stat.size - tailBytes);
    const fd = fs.openSync(logPath, 'r');
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    return buf.toString('utf8');
  }
}

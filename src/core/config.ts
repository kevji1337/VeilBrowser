import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings } from '../shared/types';

function loadDotEnv(rootDir: string): void {
  const envPath = path.join(rootDir, '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export interface ResolvedConfig extends AppSettings {
  rootDir: string;
  dbPath: string;
  profilesDir: string;
  extensionsDir: string;
  runsDir: string;
  logsDir: string;
  backupsDir: string;
  masterKeyPath: string;
}

let cachedConfig: ResolvedConfig | null = null;

export function getConfig(customDataDir?: string): ResolvedConfig {
  if (cachedConfig && !customDataDir) return cachedConfig;

  const rootDir = process.env.ANTY_ROOT_DIR || process.cwd();
  loadDotEnv(rootDir);

  const rawDataDir = customDataDir || process.env.ANTY_DATA_DIR || './data';
  const dataDir = path.isAbsolute(rawDataDir)
    ? rawDataDir
    : path.resolve(rootDir, rawDataDir);

  const cfg: ResolvedConfig = {
    rootDir,
    dataDir,
    dbPath: path.join(dataDir, 'anty.sqlite'),
    profilesDir: path.join(dataDir, 'profiles'),
    extensionsDir: path.join(dataDir, 'extensions'),
    runsDir: path.join(dataDir, 'runs'),
    logsDir: path.join(dataDir, 'logs'),
    backupsDir: path.join(dataDir, 'backups'),
    masterKeyPath: path.join(dataDir, '.master.key'),
    apiPort: Number(process.env.ANTY_API_PORT || 3456),
    maxConcurrent: Number(process.env.ANTY_MAX_CONCURRENT || 20),
    maxLaunches: Number(process.env.ANTY_MAX_LAUNCHES || 4),
  };

  for (const dir of [
    cfg.dataDir,
    cfg.profilesDir,
    cfg.extensionsDir,
    cfg.runsDir,
    cfg.logsDir,
    cfg.backupsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!customDataDir) {
    cachedConfig = cfg;
  }
  return cfg;
}

export function resetConfigCache(): void {
  cachedConfig = null;
}

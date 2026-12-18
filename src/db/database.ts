import { DatabaseSync } from 'node:sqlite';
import { getConfig } from '../core/config';

const INIT_SQL = `
CREATE TABLE IF NOT EXISTS account_statuses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  color       TEXT NOT NULL DEFAULT '#64748b',
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS proxies (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  protocol          TEXT NOT NULL CHECK (protocol IN ('http', 'https', 'socks5')),
  host              TEXT NOT NULL,
  port              INTEGER NOT NULL,
  username          TEXT,
  password_enc      TEXT,
  rotation_mode     TEXT NOT NULL DEFAULT 'sticky' CHECK (rotation_mode IN ('sticky', 'rotating')),
  expected_country  TEXT,
  change_ip_url     TEXT,
  status            TEXT NOT NULL DEFAULT 'unchecked' CHECK (status IN ('unchecked', 'ok', 'dead')),
  last_exit_ip      TEXT,
  last_country      TEXT,
  last_city         TEXT,
  latency_ms        INTEGER,
  last_checked_at   INTEGER,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL UNIQUE,
  engine             TEXT NOT NULL DEFAULT 'chromium' CHECK (engine IN ('chromium', 'camoufox')),
  os                 TEXT NOT NULL DEFAULT 'windows' CHECK (os IN ('windows', 'macos', 'linux')),
  run_status         TEXT NOT NULL DEFAULT 'idle' CHECK (run_status IN ('idle', 'starting', 'running', 'stopping', 'error')),
  account_status_id  INTEGER REFERENCES account_statuses(id) ON DELETE SET NULL,
  notes              TEXT NOT NULL DEFAULT '',
  proxy_id           TEXT REFERENCES proxies(id) ON DELETE SET NULL,
  geo_policy         TEXT NOT NULL DEFAULT 'strict_country' CHECK (geo_policy IN ('strict_country', 'follow_ip', 'pinned')),
  geo_json           TEXT,
  geo_country        TEXT,
  fingerprint_json   TEXT NOT NULL,
  launch_opts_json   TEXT NOT NULL DEFAULT '{}',
  data_dir_rel       TEXT NOT NULL,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  last_started_at    INTEGER
);

CREATE TABLE IF NOT EXISTS tags (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL UNIQUE,
  color  TEXT NOT NULL DEFAULT '#6366f1'
);

CREATE TABLE IF NOT EXISTS profile_tags (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  tag_id     INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, tag_id)
);

CREATE TABLE IF NOT EXISTS extensions (
  id              TEXT PRIMARY KEY,
  folder_name     TEXT NOT NULL UNIQUE,
  enabled_for_all INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS profile_extensions (
  profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  extension_id TEXT NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, extension_id)
);

CREATE TABLE IF NOT EXISTS profile_runs (
  run_id        TEXT PRIMARY KEY,
  profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  mode          TEXT NOT NULL CHECK (mode IN ('manual', 'script', 'ws')),
  headless      INTEGER NOT NULL DEFAULT 0,
  runner_pid    INTEGER,
  browser_pid   INTEGER,
  control_port  INTEGER,
  cdp_port      INTEGER,
  ws_endpoint   TEXT,
  exit_ip       TEXT,
  status        TEXT NOT NULL CHECK (status IN ('starting', 'running', 'stopped', 'crashed')),
  error_message TEXT,
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER
);

CREATE INDEX IF NOT EXISTS idx_runs_profile_status ON profile_runs(profile_id, status);

CREATE TABLE IF NOT EXISTS geo_cache (
  ip          TEXT PRIMARY KEY,
  country     TEXT,
  region      TEXT,
  city        TEXT,
  lat         REAL,
  lon         REAL,
  timezone    TEXT,
  locale      TEXT,
  resolved_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  url         TEXT NOT NULL,
  tag_id      INTEGER REFERENCES tags(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL
);
`;

const DEFAULT_STATUSES = [
  { name: 'Новый', color: '#3b82f6', sortOrder: 1 },
  { name: 'В работе', color: '#f59e0b', sortOrder: 2 },
  { name: 'Прогрет', color: '#10b981', sortOrder: 3 },
  { name: 'На проверке', color: '#a855f7', sortOrder: 4 },
  { name: 'Бан', color: '#ef4444', sortOrder: 5 },
];

let singletonDb: DatabaseSync | null = null;

export function openDatabase(customDbPath?: string): DatabaseSync {
  const dbPath = customDbPath || getConfig().dbPath;
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(INIT_SQL);

  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM account_statuses').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const insert = db.prepare(
      'INSERT INTO account_statuses (name, color, sort_order) VALUES (?, ?, ?)'
    );
    for (const s of DEFAULT_STATUSES) {
      insert.run(s.name, s.color, s.sortOrder);
    }
  }

  return db;
}

export function getDb(): DatabaseSync {
  if (!singletonDb) {
    singletonDb = openDatabase();
  }
  return singletonDb;
}

export function closeDb(): void {
  if (singletonDb) {
    singletonDb.close();
    singletonDb = null;
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { DatabaseSync } from 'node:sqlite';
import { getConfig } from './config';

const SKIP_DIRS = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'GrShaderCache',
  'ShaderCache',
  'GraphiteDawnCache',
  'DawnCache',
  'Crashpad',
  'cache2',
  'startupCache',
  'shader-cache',
  'minidumps',
  'jumpListIconsRecentClosed',
]);

function addDirFiltered(zip: AdmZip, absDir: string, zipPrefix: string): void {
  if (!fs.existsSync(absDir)) return;
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    if (entry.name === 'parent.lock' || entry.name === 'SingletonLock') continue;
    const full = path.join(absDir, entry.name);
    const relZip = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDirFiltered(zip, full, relZip);
    } else if (entry.isFile()) {
      try {
        zip.addFile(relZip, fs.readFileSync(full));
      } catch {
        // skip locked transient files
      }
    }
  }
}

export function exportProfileToZip(
  db: DatabaseSync,
  profileId: string,
  outputZipPath?: string,
  customDataDir?: string
): string {
  const cfg = getConfig(customDataDir);
  const row = db.prepare('SELECT * FROM profiles WHERE id = ?').get(profileId) as any;
  if (!row) throw new Error(`Профиль ${profileId} не найден`);
  if (row.run_status === 'running' || row.run_status === 'starting') {
    throw new Error('Сначала останови профиль перед экспортом в ZIP');
  }

  const tags = db
    .prepare(
      `SELECT t.name, t.color FROM tags t
       JOIN profile_tags pt ON pt.tag_id = t.id
       WHERE pt.profile_id = ?`
    )
    .all(profileId);

  const manifest = {
    version: 1,
    exportedAt: Date.now(),
    profile: {
      name: row.name,
      engine: row.engine,
      os: row.os,
      notes: row.notes,
      geo_policy: row.geo_policy,
      geo_json: row.geo_json,
      geo_country: row.geo_country,
      fingerprint_json: row.fingerprint_json,
      launch_opts_json: row.launch_opts_json,
    },
    tags,
  };

  const zip = new AdmZip();
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));

  const profileDir = path.join(cfg.dataDir, row.data_dir_rel);
  addDirFiltered(zip, profileDir, 'user_data');

  const safeName = String(row.name).replace(/[^a-zA-Z0-9а-яА-Я_-]+/g, '_');
  const targetPath =
    outputZipPath || path.join(cfg.backupsDir, `profile_${safeName}_${Date.now()}.zip`);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  zip.writeZip(targetPath);
  return targetPath;
}

export function importProfileFromZip(
  db: DatabaseSync,
  zipPath: string,
  customDataDir?: string
): { id: string; name: string } {
  const cfg = getConfig(customDataDir);
  const zip = new AdmZip(zipPath);
  const manifestEntry = zip.getEntry('manifest.json');
  if (!manifestEntry) {
    throw new Error('Некорректный архив: отсутствует manifest.json');
  }

  const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  const p = manifest.profile;
  if (!p || !p.fingerprint_json) {
    throw new Error('Некорректный manifest.json');
  }

  const id = crypto.randomUUID();
  let name = String(p.name || `Imported-${id.slice(0, 6)}`);
  const existing = db.prepare('SELECT id FROM profiles WHERE name = ?').get(name);
  if (existing) {
    name = `${name} (${id.slice(0, 4)})`;
  }

  const dataDirRel = path.join('profiles', id, 'user_data');
  const absUserData = path.join(cfg.dataDir, dataDirRel);
  fs.mkdirSync(absUserData, { recursive: true });

  for (const entry of zip.getEntries()) {
    if (!entry.entryName.startsWith('user_data/') || entry.isDirectory) continue;
    const rel = entry.entryName.slice('user_data/'.length);
    const dest = path.join(absUserData, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.getData());
  }

  const now = Date.now();
  db.prepare(
    `INSERT INTO profiles (
      id, name, engine, os, run_status, notes, geo_policy, geo_json, geo_country,
      fingerprint_json, launch_opts_json, data_dir_rel, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    p.engine || 'chromium',
    p.os || 'windows',
    p.notes || '',
    p.geo_policy || 'strict_country',
    p.geo_json || null,
    p.geo_country || null,
    p.fingerprint_json,
    p.launch_opts_json || '{}',
    dataDirRel,
    now,
    now
  );

  if (Array.isArray(manifest.tags)) {
    for (const t of manifest.tags) {
      if (!t?.name) continue;
      db.prepare('INSERT OR IGNORE INTO tags (name, color) VALUES (?, ?)').run(
        t.name,
        t.color || '#6366f1'
      );
      const tagRow = db.prepare('SELECT id FROM tags WHERE name = ?').get(t.name) as { id: number };
      if (tagRow) {
        db.prepare('INSERT OR IGNORE INTO profile_tags (profile_id, tag_id) VALUES (?, ?)').run(
          id,
          tagRow.id
        );
      }
    }
  }

  return { id, name };
}

export function backupDatabase(db: DatabaseSync, customDataDir?: string): string {
  const cfg = getConfig(customDataDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(cfg.backupsDir, `anty-db-${stamp}.sqlite`);
  fs.mkdirSync(cfg.backupsDir, { recursive: true });
  const escaped = dest.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  return dest;
}

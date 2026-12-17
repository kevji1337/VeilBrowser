import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { ExtensionRecord } from '../shared/types';
import { getConfig } from './config';

export function scanExtensions(db: DatabaseSync, customExtDir?: string): ExtensionRecord[] {
  const extDir = customExtDir || getConfig().extensionsDir;
  fs.mkdirSync(extDir, { recursive: true });

  const entries = fs.readdirSync(extDir, { withFileTypes: true });
  const results: ExtensionRecord[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const folderPath = path.join(extDir, entry.name);
    const manifestPath = path.join(folderPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;

    let name = entry.name;
    let version = '0.0.0';
    let description = '';
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (manifest.name && !String(manifest.name).startsWith('__MSG_')) {
        name = String(manifest.name);
      }
      if (manifest.version) version = String(manifest.version);
      if (manifest.description && !String(manifest.description).startsWith('__MSG_')) {
        description = String(manifest.description);
      }
    } catch {
      // keep fallback metadata
    }

    const id = entry.name;
    db.prepare(
      `INSERT INTO extensions (id, folder_name, enabled_for_all)
       VALUES (?, ?, 0)
       ON CONFLICT(folder_name) DO NOTHING`
    ).run(id, entry.name);

    const row = db
      .prepare('SELECT id, enabled_for_all FROM extensions WHERE folder_name = ?')
      .get(entry.name) as { id: string; enabled_for_all: number } | undefined;

    results.push({
      id: row?.id || id,
      folderName: entry.name,
      name,
      version,
      description,
      enabledForAll: Boolean(row?.enabled_for_all),
      path: folderPath,
    });
  }

  return results;
}

export function setExtensionEnabledForAll(
  db: DatabaseSync,
  extensionId: string,
  enabledForAll: boolean
): void {
  db.prepare('UPDATE extensions SET enabled_for_all = ? WHERE id = ?').run(
    enabledForAll ? 1 : 0,
    extensionId
  );
}

export function getExtensionPathsForProfile(
  db: DatabaseSync,
  profileId: string,
  customExtDir?: string
): string[] {
  const all = scanExtensions(db, customExtDir);
  const linkedRows = db
    .prepare('SELECT extension_id FROM profile_extensions WHERE profile_id = ?')
    .all(profileId) as Array<{ extension_id: string }>;
  const linkedSet = new Set(linkedRows.map((r) => r.extension_id));

  return all
    .filter((ext) => ext.enabledForAll || linkedSet.has(ext.id))
    .map((ext) => ext.path);
}

import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { BookmarkRecord } from '../shared/types';

export class BookmarksRepo {
  constructor(private db: DatabaseSync) {}

  list(): BookmarkRecord[] {
    const rows = this.db
      .prepare('SELECT id, title, url, tag_id, created_at FROM bookmarks ORDER BY id ASC')
      .all() as any[];
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      url: r.url,
      tagId: r.tag_id ?? null,
      createdAt: r.created_at,
    }));
  }

  create(title: string, url: string, tagId: number | null = null): BookmarkRecord {
    const cleanTitle = title.trim();
    const cleanUrl = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
    if (!cleanTitle || !cleanUrl) throw new Error('Укажи название и URL закладки');
    const now = Date.now();
    const info = this.db
      .prepare('INSERT INTO bookmarks (title, url, tag_id, created_at) VALUES (?, ?, ?, ?)')
      .run(cleanTitle, cleanUrl, tagId, now);
    return {
      id: Number(info.lastInsertRowid),
      title: cleanTitle,
      url: cleanUrl,
      tagId,
      createdAt: now,
    };
  }

  delete(id: number): void {
    this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id);
  }

  listForProfile(profileId: string): BookmarkRecord[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT b.id, b.title, b.url, b.tag_id, b.created_at
         FROM bookmarks b
         LEFT JOIN profile_tags pt ON pt.tag_id = b.tag_id AND pt.profile_id = ?
         WHERE b.tag_id IS NULL OR pt.profile_id IS NOT NULL
         ORDER BY b.id ASC`
      )
      .all(profileId) as any[];
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      url: r.url,
      tagId: r.tag_id ?? null,
      createdAt: r.created_at,
    }));
  }
}

/**
 * Merges VeilBrowser bookmarks into Chromium's Default/Bookmarks JSON file without overwriting
 * existing user-created bookmarks.
 */
export function syncChromeBookmarksFile(userDataDir: string, bookmarks: BookmarkRecord[]): void {
  if (bookmarks.length === 0) return;
  const defaultDir = path.join(userDataDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  const filePath = path.join(defaultDir, 'Bookmarks');

  let doc: any = {
    checksum: '',
    roots: {
      bookmark_bar: {
        children: [],
        date_added: '13350000000000000',
        date_modified: '13350000000000000',
        id: '1',
        name: 'Bookmarks bar',
        type: 'folder',
      },
      other: { children: [], id: '2', name: 'Other bookmarks', type: 'folder' },
      synced: { children: [], id: '3', name: 'Mobile bookmarks', type: 'folder' },
    },
    version: 1,
  };

  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed?.roots?.bookmark_bar?.children) {
        doc = parsed;
      }
    } catch {
      // use clean template
    }
  }

  const barChildren: any[] = doc.roots.bookmark_bar.children;
  const existingUrls = new Set(barChildren.map((c) => c?.url).filter(Boolean));
  let nextId = 100 + barChildren.length;

  for (const bm of bookmarks) {
    if (existingUrls.has(bm.url)) continue;
    barChildren.push({
      date_added: String(Date.now() * 1000),
      id: String(nextId++),
      name: bm.title,
      type: 'url',
      url: bm.url,
    });
    existingUrls.add(bm.url);
  }

  fs.writeFileSync(filePath, JSON.stringify(doc, null, 2), 'utf8');
}

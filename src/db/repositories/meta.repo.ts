import type { DatabaseSync } from 'node:sqlite';
import type { AccountStatus, Tag } from '../../shared/types';

export class MetaRepo {
  constructor(private db: DatabaseSync) {}

  listTags(): Tag[] {
    return this.db.prepare('SELECT id, name, color FROM tags ORDER BY name ASC').all() as unknown as Tag[];
  }

  createTag(name: string, color = '#6366f1'): Tag {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Название тега не может быть пустым');
    const info = this.db
      .prepare('INSERT INTO tags (name, color) VALUES (?, ?)')
      .run(trimmed, color);
    return { id: Number(info.lastInsertRowid), name: trimmed, color };
  }

  deleteTag(id: number): void {
    this.db.prepare('DELETE FROM tags WHERE id = ?').run(id);
  }

  listStatuses(): AccountStatus[] {
    const rows = this.db
      .prepare('SELECT id, name, color, sort_order FROM account_statuses ORDER BY sort_order ASC, id ASC')
      .all() as any[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      sortOrder: r.sort_order,
    }));
  }

  createStatus(name: string, color = '#64748b'): AccountStatus {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Название статуса не может быть пустым');
    const maxOrder = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM account_statuses')
      .get() as { m: number };
    const sortOrder = maxOrder.m + 1;
    const info = this.db
      .prepare('INSERT INTO account_statuses (name, color, sort_order) VALUES (?, ?, ?)')
      .run(trimmed, color, sortOrder);
    return { id: Number(info.lastInsertRowid), name: trimmed, color, sortOrder };
  }

  deleteStatus(id: number): void {
    this.db.prepare('DELETE FROM account_statuses WHERE id = ?').run(id);
  }
}

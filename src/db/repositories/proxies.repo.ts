import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CreateProxyInput, ProxyRecord, ProxyProtocol, ProxyRotationMode } from '../../shared/types';
import { decryptSecret, encryptSecret } from '../../core/crypto';
import { checkProxyAndGeo } from '../../core/geo';
import { parseProxyBulkText } from '../../core/proxy-parser';

function mapProxyRow(row: any, includePassword = false, keyPath?: string): ProxyRecord {
  const rec: ProxyRecord = {
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    host: row.host,
    port: row.port,
    username: row.username ?? null,
    hasPassword: Boolean(row.password_enc),
    rotationMode: row.rotation_mode,
    expectedCountry: row.expected_country ?? null,
    changeIpUrl: row.change_ip_url ?? null,
    status: row.status,
    lastExitIp: row.last_exit_ip ?? null,
    lastCountry: row.last_country ?? null,
    lastCity: row.last_city ?? null,
    latencyMs: row.latency_ms ?? null,
    lastCheckedAt: row.last_checked_at ?? null,
    profileCount: typeof row.profile_count === 'number' ? row.profile_count : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includePassword && row.password_enc) {
    rec.password = decryptSecret(row.password_enc, keyPath);
  }
  return rec;
}

export class ProxiesRepo {
  constructor(private db: DatabaseSync, private keyPath?: string) {}

  list(): ProxyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, (SELECT COUNT(*) FROM profiles pr WHERE pr.proxy_id = p.id) AS profile_count
         FROM proxies p
         ORDER BY p.created_at DESC`
      )
      .all();
    return rows.map((r) => mapProxyRow(r, false, this.keyPath));
  }

  listUnused(): ProxyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT p.*, 0 AS profile_count FROM proxies p
         WHERE NOT EXISTS (SELECT 1 FROM profiles pr WHERE pr.proxy_id = p.id)
         ORDER BY p.created_at ASC`
      )
      .all();
    return rows.map((r) => mapProxyRow(r, false, this.keyPath));
  }

  getById(id: string, includePassword = false): ProxyRecord | null {
    const row = this.db.prepare('SELECT * FROM proxies WHERE id = ?').get(id);
    if (!row) return null;
    return mapProxyRow(row, includePassword, this.keyPath);
  }

  create(input: CreateProxyInput): ProxyRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordEnc = encryptSecret(input.password, this.keyPath);

    this.db
      .prepare(
        `INSERT INTO proxies (
          id, name, protocol, host, port, username, password_enc,
          rotation_mode, expected_country, change_ip_url, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', ?, ?)`
      )
      .run(
        id,
        input.name || `${input.host}:${input.port}`,
        input.protocol,
        input.host.trim(),
        Number(input.port),
        input.username || null,
        passwordEnc,
        input.rotationMode || 'sticky',
        input.expectedCountry ? input.expectedCountry.toUpperCase() : null,
        input.changeIpUrl || null,
        now,
        now
      );

    return this.getById(id)!;
  }

  bulkImport(
    text: string,
    defaultProtocol: ProxyProtocol = 'http',
    defaultRotation: ProxyRotationMode = 'sticky'
  ): { created: ProxyRecord[]; failedLines: string[] } {
    const { parsed, failedLines } = parseProxyBulkText(text, defaultProtocol, defaultRotation);
    const created: ProxyRecord[] = [];
    for (const item of parsed) {
      created.push(this.create(item));
    }
    return { created, failedLines };
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM proxies WHERE id = ?').run(id);
  }

  updateChangeIpUrl(id: string, changeIpUrl: string | null): ProxyRecord {
    this.db
      .prepare('UPDATE proxies SET change_ip_url = ?, updated_at = ? WHERE id = ?')
      .run(changeIpUrl?.trim() || null, Date.now(), id);
    const updated = this.getById(id, false);
    if (!updated) throw new Error(`Прокси ${id} не найден`);
    return updated;
  }

  async rotateIp(id: string): Promise<ProxyRecord> {
    const proxy = this.getById(id, false);
    if (!proxy) throw new Error(`Прокси ${id} не найден`);
    if (!proxy.changeIpUrl) {
      throw new Error('У этого прокси не задана ссылка смены IP (change_ip_url)');
    }
    const res = await fetch(proxy.changeIpUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      throw new Error(`Ссылка смены IP вернула HTTP ${res.status}`);
    }
    // Give mobile/rotating gateway a moment to switch exit IP before re-checking
    await new Promise((r) => setTimeout(r, 2500));
    return this.check(id);
  }

  async check(id: string): Promise<ProxyRecord> {
    const proxy = this.getById(id, true);
    if (!proxy) throw new Error(`Прокси ${id} не найден`);

    const res = await checkProxyAndGeo(
      {
        protocol: proxy.protocol,
        host: proxy.host,
        port: proxy.port,
        username: proxy.username,
        password: proxy.password,
      },
      this.db
    );

    const now = Date.now();
    if (res.ok && res.geo) {
      this.db
        .prepare(
          `UPDATE proxies SET
            status = 'ok',
            last_exit_ip = ?,
            last_country = ?,
            last_city = ?,
            latency_ms = ?,
            last_checked_at = ?,
            updated_at = ?
           WHERE id = ?`
        )
        .run(res.geo.ip, res.geo.country, res.geo.city ?? null, res.latencyMs, now, now, id);
    } else {
      this.db
        .prepare(
          `UPDATE proxies SET
            status = 'dead',
            latency_ms = ?,
            last_checked_at = ?,
            updated_at = ?
           WHERE id = ?`
        )
        .run(res.latencyMs, now, now, id);
    }

    return this.getById(id)!;
  }

  async checkMany(ids: string[], concurrency = 5): Promise<ProxyRecord[]> {
    const queue = [...ids];
    const results: ProxyRecord[] = [];
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        const id = queue.shift();
        if (!id) break;
        try {
          results.push(await this.check(id));
        } catch {
          // ignore deleted proxy
        }
      }
    });
    await Promise.all(workers);
    return results;
  }

  async checkAll(concurrency = 5): Promise<ProxyRecord[]> {
    const all = this.list();
    return this.checkMany(
      all.map((p) => p.id),
      concurrency
    );
  }
}

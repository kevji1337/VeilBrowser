import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  AccountStatus,
  BulkCreateProfilesInput,
  CreateProfileInput,
  GeoInfo,
  ProfileRecord,
  ProfileRunRecord,
  ProfileRunStatus,
  Tag,
  UpdateProfileInput,
} from '../../shared/types';
import { getConfig } from '../../core/config';
import { generateStableFingerprint, summarizeFingerprint } from '../../core/fingerprint';
import { ProxiesRepo } from './proxies.repo';

export class ProfilesRepo {
  private proxiesRepo: ProxiesRepo;

  constructor(private db: DatabaseSync, private customDataDir?: string) {
    const keyPath = customDataDir ? path.join(customDataDir, '.master.key') : undefined;
    this.proxiesRepo = new ProxiesRepo(db, keyPath);
  }

  private hydrate(row: any): ProfileRecord {
    const tags = this.db
      .prepare(
        `SELECT t.id, t.name, t.color FROM tags t
         JOIN profile_tags pt ON pt.tag_id = t.id
         WHERE pt.profile_id = ?
         ORDER BY t.name ASC`
      )
      .all(row.id) as unknown as Tag[];

    const extRows = this.db
      .prepare('SELECT extension_id FROM profile_extensions WHERE profile_id = ?')
      .all(row.id) as Array<{ extension_id: string }>;

    let accountStatus: AccountStatus | null = null;
    if (row.account_status_id) {
      const s = this.db
        .prepare('SELECT id, name, color, sort_order FROM account_statuses WHERE id = ?')
        .get(row.account_status_id) as any;
      if (s) {
        accountStatus = { id: s.id, name: s.name, color: s.color, sortOrder: s.sort_order };
      }
    }

    const proxy = row.proxy_id ? this.proxiesRepo.getById(row.proxy_id, false) : null;

    const runRow = this.db
      .prepare(
        `SELECT * FROM profile_runs
         WHERE profile_id = ? AND status IN ('starting', 'running')
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(row.id) as any;

    const activeRun: ProfileRunRecord | null = runRow
      ? {
          runId: runRow.run_id,
          profileId: runRow.profile_id,
          mode: runRow.mode,
          headless: Boolean(runRow.headless),
          runnerPid: runRow.runner_pid,
          browserPid: runRow.browser_pid,
          controlPort: runRow.control_port,
          cdpPort: runRow.cdp_port,
          wsEndpoint: runRow.ws_endpoint,
          exitIp: runRow.exit_ip,
          status: runRow.status,
          errorMessage: runRow.error_message,
          startedAt: runRow.started_at,
          endedAt: runRow.ended_at,
        }
      : null;

    return {
      id: row.id,
      name: row.name,
      engine: row.engine,
      os: row.os,
      runStatus: row.run_status,
      accountStatusId: row.account_status_id ?? null,
      accountStatus,
      notes: row.notes || '',
      proxyId: row.proxy_id ?? null,
      proxy,
      geoPolicy: row.geo_policy,
      geo: row.geo_json ? (JSON.parse(row.geo_json) as GeoInfo) : null,
      geoCountry: row.geo_country ?? null,
      fingerprintSummary: summarizeFingerprint(JSON.parse(row.fingerprint_json)),
      launchOpts: row.launch_opts_json ? JSON.parse(row.launch_opts_json) : {},
      dataDirRel: row.data_dir_rel,
      tags,
      extensionIds: extRows.map((e) => e.extension_id),
      activeRun,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastStartedAt: row.last_started_at ?? null,
    };
  }

  list(): ProfileRecord[] {
    const rows = this.db.prepare('SELECT * FROM profiles ORDER BY created_at DESC').all();
    return rows.map((r) => this.hydrate(r));
  }

  getById(id: string): ProfileRecord | null {
    const row = this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id);
    return row ? this.hydrate(row) : null;
  }

  getRawRow(id: string): any | null {
    return this.db.prepare('SELECT * FROM profiles WHERE id = ?').get(id) ?? null;
  }

  create(input: CreateProfileInput): ProfileRecord {
    const id = crypto.randomUUID();
    const now = Date.now();
    const engine = input.engine || 'chromium';
    const os = input.os || 'windows';
    const fingerprintJson = input.fingerprintJson || JSON.stringify(generateStableFingerprint(engine, os));
    const dataDirRel = path.join('profiles', id, 'user_data');

    const cfg = getConfig(this.customDataDir);
    fs.mkdirSync(path.join(cfg.dataDir, dataDirRel), { recursive: true });

    let defaultStatusId = input.accountStatusId ?? null;
    if (defaultStatusId === null) {
      const firstStatus = this.db
        .prepare('SELECT id FROM account_statuses ORDER BY sort_order ASC LIMIT 1')
        .get() as { id: number } | undefined;
      defaultStatusId = firstStatus?.id ?? null;
    }

    this.db
      .prepare(
        `INSERT INTO profiles (
          id, name, engine, os, run_status, account_status_id, notes, proxy_id,
          geo_policy, fingerprint_json, launch_opts_json, data_dir_rel, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        engine,
        os,
        defaultStatusId,
        input.notes || '',
        input.proxyId || null,
        input.geoPolicy || 'strict_country',
        fingerprintJson,
        JSON.stringify(input.launchOpts || {}),
        dataDirRel,
        now,
        now
      );

    if (input.tagIds?.length) {
      const insTag = this.db.prepare(
        'INSERT OR IGNORE INTO profile_tags (profile_id, tag_id) VALUES (?, ?)'
      );
      for (const tid of input.tagIds) insTag.run(id, tid);
    }

    if (input.extensionIds?.length) {
      const insExt = this.db.prepare(
        'INSERT OR IGNORE INTO profile_extensions (profile_id, extension_id) VALUES (?, ?)'
      );
      for (const eid of input.extensionIds) insExt.run(id, eid);
    }

    return this.getById(id)!;
  }

  bulkCreate(input: BulkCreateProfilesInput): ProfileRecord[] {
    const count = Math.max(1, Math.min(200, Number(input.count) || 1));
    const startIdx = Number(input.startIndex ?? 1);
    const unusedProxies = input.assignUnusedProxies ? this.proxiesRepo.listUnused() : [];
    const created: ProfileRecord[] = [];

    for (let i = 0; i < count; i++) {
      const num = String(startIdx + i).padStart(2, '0');
      let name = `${input.prefix.trim()}-${num}`;
      const exists = this.db.prepare('SELECT id FROM profiles WHERE name = ?').get(name);
      if (exists) {
        name = `${name}-${crypto.randomBytes(2).toString('hex')}`;
      }
      const proxyId = unusedProxies[i]?.id ?? null;
      created.push(
        this.create({
          name,
          engine: input.engine,
          os: input.os,
          accountStatusId: input.accountStatusId ?? null,
          geoPolicy: input.geoPolicy || 'strict_country',
          tagIds: input.tagIds,
          extensionIds: input.extensionIds,
          proxyId,
        })
      );
    }

    return created;
  }

  update(id: string, input: UpdateProfileInput): ProfileRecord {
    const existing = this.getRawRow(id);
    if (!existing) throw new Error(`Профиль ${id} не найден`);

    const now = Date.now();
    let fingerprintJson = input.fingerprintJson || existing.fingerprint_json;
    const newEngine = input.engine ?? existing.engine;
    const newOs = input.os ?? existing.os;
    // Regenerate fingerprint ONLY if engine or OS changed and no explicit fingerprintJson provided
    if (!input.fingerprintJson && (newEngine !== existing.engine || newOs !== existing.os)) {
      fingerprintJson = JSON.stringify(generateStableFingerprint(newEngine, newOs));
    }

    this.db
      .prepare(
        `UPDATE profiles SET
          name = ?,
          engine = ?,
          os = ?,
          account_status_id = ?,
          notes = ?,
          proxy_id = ?,
          geo_policy = ?,
          fingerprint_json = ?,
          launch_opts_json = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        input.name !== undefined ? input.name.trim() : existing.name,
        newEngine,
        newOs,
        input.accountStatusId !== undefined ? input.accountStatusId : existing.account_status_id,
        input.notes !== undefined ? input.notes : existing.notes,
        input.proxyId !== undefined ? input.proxyId : existing.proxy_id,
        input.geoPolicy ?? existing.geo_policy,
        fingerprintJson,
        input.launchOpts !== undefined
          ? JSON.stringify(input.launchOpts)
          : existing.launch_opts_json,
        now,
        id
      );

    if (input.tagIds !== undefined) {
      this.db.prepare('DELETE FROM profile_tags WHERE profile_id = ?').run(id);
      const insTag = this.db.prepare(
        'INSERT OR IGNORE INTO profile_tags (profile_id, tag_id) VALUES (?, ?)'
      );
      for (const tid of input.tagIds) insTag.run(id, tid);
    }

    if (input.extensionIds !== undefined) {
      this.db.prepare('DELETE FROM profile_extensions WHERE profile_id = ?').run(id);
      const insExt = this.db.prepare(
        'INSERT OR IGNORE INTO profile_extensions (profile_id, extension_id) VALUES (?, ?)'
      );
      for (const eid of input.extensionIds) insExt.run(id, eid);
    }

    return this.getById(id)!;
  }

  setRunStatus(id: string, status: ProfileRunStatus): void {
    const now = Date.now();
    if (status === 'running') {
      this.db
        .prepare('UPDATE profiles SET run_status = ?, last_started_at = ?, updated_at = ? WHERE id = ?')
        .run(status, now, now, id);
    } else {
      this.db
        .prepare('UPDATE profiles SET run_status = ?, updated_at = ? WHERE id = ?')
        .run(status, now, id);
    }
  }

  updateGeo(id: string, geo: GeoInfo): void {
    this.db
      .prepare('UPDATE profiles SET geo_json = ?, geo_country = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(geo), geo.country, Date.now(), id);
  }

  clone(id: string): ProfileRecord {
    const src = this.getById(id);
    if (!src) throw new Error(`Профиль ${id} не найден`);
    let cloneName = `${src.name} (Copy)`;
    if (this.db.prepare('SELECT id FROM profiles WHERE name = ?').get(cloneName)) {
      cloneName = `${src.name} (${crypto.randomBytes(2).toString('hex')})`;
    }
    return this.create({
      name: cloneName,
      engine: src.engine,
      os: src.os,
      accountStatusId: src.accountStatusId,
      notes: src.notes,
      proxyId: src.proxyId,
      geoPolicy: src.geoPolicy,
      tagIds: src.tags.map((t) => t.id),
      extensionIds: src.extensionIds,
      launchOpts: src.launchOpts,
    });
  }

  delete(id: string): void {
    const row = this.getRawRow(id);
    if (!row) return;
    if (row.run_status === 'running' || row.run_status === 'starting') {
      throw new Error('Нельзя удалить запущенный профиль — сначала останови его');
    }
    this.db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    const cfg = getConfig(this.customDataDir);
    const profileFolder = path.join(cfg.profilesDir, id);
    if (fs.existsSync(profileFolder)) {
      fs.rmSync(profileFolder, { recursive: true, force: true });
    }
  }
}

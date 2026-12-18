import http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { ProfilesRepo } from '../db/repositories/profiles.repo';
import { ProxiesRepo } from '../db/repositories/proxies.repo';
import { MetaRepo } from '../db/repositories/meta.repo';
import { ProcessManager } from '../core/process-manager';
import {
  exportCookiesOverCdp,
  importCookiesOverCdp,
  parseCookiesText,
  readCookiesSnapshot,
  savePendingCookies,
} from '../core/cookies';
import { getConfig } from '../core/config';

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': 'http://127.0.0.1',
  });
  res.end(JSON.stringify(payload));
}

export function startLocalApiServer(
  db: DatabaseSync,
  pm: ProcessManager,
  port: number
): Promise<http.Server> {
  const profilesRepo = new ProfilesRepo(db);
  const proxiesRepo = new ProxiesRepo(db);
  const metaRepo = new MetaRepo(db);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const p = url.pathname;
      const m = req.method || 'GET';

      if (m === 'GET' && p === '/api/system/health') {
        return sendJson(res, 200, pm.getSystemHealth());
      }
      if (m === 'POST' && p === '/api/system/reconcile') {
        return sendJson(res, 200, await pm.reconcile());
      }

      // Profiles
      if (m === 'GET' && p === '/api/profiles') {
        return sendJson(res, 200, profilesRepo.list());
      }
      if (m === 'POST' && p === '/api/profiles') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, profilesRepo.create(body));
      }
      if (m === 'POST' && p === '/api/profiles/bulk') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, profilesRepo.bulkCreate(body));
      }

      const profMatch = p.match(/^\/api\/profiles\/([^/]+)(?:\/(start|stop|run-script|logs|cookies))?$/);
      if (profMatch) {
        const id = decodeURIComponent(profMatch[1]);
        const action = profMatch[2];

        if (!action && m === 'GET') {
          const item = profilesRepo.getById(id);
          return item ? sendJson(res, 200, item) : sendJson(res, 404, { error: 'Not found' });
        }
        if (!action && m === 'PATCH') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, profilesRepo.update(id, body));
        }
        if (!action && m === 'DELETE') {
          profilesRepo.delete(id);
          return sendJson(res, 200, { ok: true });
        }
        if (action === 'start' && m === 'POST') {
          const body = await readJsonBody(req);
          const result = await pm.startProfile(id, {
            mode: body.mode || 'manual',
            headless: Boolean(body.headless),
          });
          return sendJson(res, 200, { ...result, profile: profilesRepo.getById(id) });
        }
        if (action === 'stop' && m === 'POST') {
          await pm.stopProfile(id);
          return sendJson(res, 200, { ok: true });
        }
        if (action === 'run-script' && m === 'POST') {
          const body = await readJsonBody(req);
          if (!body.scriptPath) return sendJson(res, 400, { error: 'scriptPath is required' });
          const result = await pm.startProfile(id, {
            mode: 'script',
            headless: Boolean(body.headless),
            scriptPath: body.scriptPath,
            scriptParams: body.params || {},
          });
          return sendJson(res, 200, result);
        }
        if (action === 'logs' && m === 'GET') {
          return sendJson(res, 200, { logs: pm.readProfileLog(id) });
        }
        if (action === 'cookies' && m === 'GET') {
          const item = profilesRepo.getById(id);
          if (!item) return sendJson(res, 404, { error: 'Not found' });
          if (item.activeRun?.cdpPort) {
            try {
              return sendJson(res, 200, await exportCookiesOverCdp(item.activeRun.cdpPort));
            } catch {
              // fallback
            }
          }
          return sendJson(res, 200, readCookiesSnapshot(getConfig().profilesDir, id));
        }
        if (action === 'cookies' && m === 'POST') {
          const item = profilesRepo.getById(id);
          if (!item) return sendJson(res, 404, { error: 'Not found' });
          const body = await readJsonBody(req);
          const rawText = typeof body.raw === 'string' ? body.raw : JSON.stringify(body.cookies || []);
          const { cookies, format } = parseCookiesText(rawText);
          if (cookies.length === 0) return sendJson(res, 400, { error: 'No valid cookies parsed' });
          if (item.activeRun?.cdpPort) {
            await importCookiesOverCdp(item.activeRun.cdpPort, cookies);
            return sendJson(res, 200, { count: cookies.length, format, appliedLive: true });
          }
          savePendingCookies(getConfig().profilesDir, id, cookies);
          return sendJson(res, 200, { count: cookies.length, format, appliedLive: false });
        }
      }

      // Proxies
      if (m === 'GET' && p === '/api/proxies') {
        return sendJson(res, 200, proxiesRepo.list());
      }
      if (m === 'POST' && p === '/api/proxies') {
        const body = await readJsonBody(req);
        const created = proxiesRepo.create(body);
        proxiesRepo.check(created.id).catch(() => {});
        return sendJson(res, 201, created);
      }
      if (m === 'POST' && p === '/api/proxies/bulk-import') {
        const body = await readJsonBody(req);
        const resImport = proxiesRepo.bulkImport(
          body.text || '',
          body.protocol || 'http',
          body.rotationMode || 'sticky'
        );
        if (resImport.created.length > 0) {
          proxiesRepo
            .checkMany(
              resImport.created.map((x) => x.id),
              5
            )
            .catch(() => {});
        }
        return sendJson(res, 201, resImport);
      }
      const proxyCheckMatch = p.match(/^\/api\/proxies\/([^/]+)\/check$/);
      if (proxyCheckMatch && m === 'POST') {
        const id = decodeURIComponent(proxyCheckMatch[1]);
        return sendJson(res, 200, await proxiesRepo.check(id));
      }

      // Tags & Statuses
      if (m === 'GET' && p === '/api/tags') return sendJson(res, 200, metaRepo.listTags());
      if (m === 'GET' && p === '/api/statuses') return sendJson(res, 200, metaRepo.listStatuses());

      return sendJson(res, 404, { error: 'Endpoint not found' });
    } catch (err: any) {
      return sendJson(res, 500, { error: err?.message || String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

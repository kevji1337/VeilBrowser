import fs from 'node:fs';
import path from 'node:path';

export interface NormalizedCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

function normalizeSameSite(raw: unknown, secure?: boolean): 'Strict' | 'Lax' | 'None' {
  const s = String(raw || '').toLowerCase();
  if (s === 'strict') return 'Strict';
  if (s === 'none' || s === 'no_restriction') return secure ? 'None' : 'Lax';
  return 'Lax';
}

function normalizeCookieObj(raw: any): NormalizedCookie | null {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim();
  const domain = String(raw.domain ?? raw.host ?? '').trim();
  if (!name || !domain) return null;

  const value = String(raw.value ?? '');
  const cookiePath = String(raw.path || '/');
  const secure = Boolean(raw.secure);
  const httpOnly = Boolean(raw.httpOnly);

  let expires: number | undefined;
  const expRaw = raw.expires ?? raw.expirationDate;
  if (typeof expRaw === 'number' && Number.isFinite(expRaw) && expRaw > 0) {
    // Convert ms timestamps to seconds if needed
    expires = expRaw > 1e12 ? Math.floor(expRaw / 1000) : Math.floor(expRaw);
  }

  return {
    name,
    value,
    domain,
    path: cookiePath,
    ...(expires ? { expires } : {}),
    httpOnly,
    secure,
    sameSite: normalizeSameSite(raw.sameSite, secure),
  };
}

/**
 * Parses either JSON cookie arrays (Dolphin Anty, Cookie-Editor, EditThisCookie, Playwright)
 * or Netscape HTTP Cookie File (.txt) format.
 */
export function parseCookiesText(rawText: string): { cookies: NormalizedCookie[]; format: 'json' | 'netscape' } {
  const trimmed = rawText.trim();
  if (!trimmed) return { cookies: [], format: 'json' };

  // Try JSON first
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.cookies)
        ? parsed.cookies
        : [parsed];
      const cookies: NormalizedCookie[] = [];
      for (const item of list) {
        const norm = normalizeCookieObj(item);
        if (norm) cookies.push(norm);
      }
      return { cookies, format: 'json' };
    } catch {
      // fall through to Netscape parser
    }
  }

  // Netscape format: domain \t includeSubdomains \t path \t secure \t expires \t name \t value
  const cookies: NormalizedCookie[] = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = rawLine.split('\t');
    if (parts.length < 7) continue;
    const [domain, , cookiePath, secureStr, expiresStr, name, ...valParts] = parts;
    const value = valParts.join('\t').replace(/\r$/, '');
    const secure = secureStr.toUpperCase() === 'TRUE';
    const expNum = Number(expiresStr);
    const norm = normalizeCookieObj({
      domain: domain.trim(),
      path: cookiePath.trim() || '/',
      secure,
      expires: Number.isFinite(expNum) && expNum > 0 ? expNum : undefined,
      name: name.trim(),
      value,
    });
    if (norm) cookies.push(norm);
  }

  return { cookies, format: 'netscape' };
}

export function getPendingCookiesPath(profilesDir: string, profileId: string): string {
  return path.join(profilesDir, profileId, 'pending-cookies.json');
}

export function getCookiesSnapshotPath(profilesDir: string, profileId: string): string {
  return path.join(profilesDir, profileId, 'cookies-snapshot.json');
}

export function savePendingCookies(
  profilesDir: string,
  profileId: string,
  cookies: NormalizedCookie[]
): void {
  const filePath = getPendingCookiesPath(profilesDir, profileId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let existing: NormalizedCookie[] = [];
  if (fs.existsSync(filePath)) {
    try {
      existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
      existing = [];
    }
  }
  const merged = [...existing, ...cookies];
  fs.writeFileSync(filePath, JSON.stringify(merged, null, 2), 'utf8');
}

export function consumePendingCookies(profilesDir: string, profileId: string): NormalizedCookie[] {
  const filePath = getPendingCookiesPath(profilesDir, profileId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    fs.unlinkSync(filePath);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCookiesSnapshot(
  profilesDir: string,
  profileId: string,
  cookies: NormalizedCookie[]
): void {
  const filePath = getCookiesSnapshotPath(profilesDir, profileId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(cookies, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function readCookiesSnapshot(profilesDir: string, profileId: string): NormalizedCookie[] {
  const filePath = getCookiesSnapshotPath(profilesDir, profileId);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Live CDP cookie helpers for currently running Chromium profiles.
 */
async function withPageCdp<T>(cdpPort: number, fn: (send: (m: string, p?: any) => Promise<any>) => Promise<T>): Promise<T> {
  const listRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  const targets = (await listRes.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
  const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('No active page target for CDP cookie operation');
  }
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  let id = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (e) => reject(e), { once: true });
  });

  ws.addEventListener('message', (ev) => {
    try {
      const d = JSON.parse(String(ev.data));
      if (typeof d.id === 'number' && pending.has(d.id)) {
        const p = pending.get(d.id)!;
        pending.delete(d.id);
        if (d.error) p.reject(new Error(d.error.message || 'CDP error'));
        else p.resolve(d.result);
      }
    } catch {}
  });

  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<any>((resolve, reject) => {
      const reqId = id++;
      pending.set(reqId, { resolve, reject });
      ws.send(JSON.stringify({ id: reqId, method, params }));
    });

  try {
    return await fn(send);
  } finally {
    ws.close();
  }
}

export async function importCookiesOverCdp(cdpPort: number, cookies: NormalizedCookie[]): Promise<number> {
  return withPageCdp(cdpPort, async (send) => {
    await send('Network.setCookies', { cookies });
    return cookies.length;
  });
}

export async function exportCookiesOverCdp(cdpPort: number): Promise<NormalizedCookie[]> {
  return withPageCdp(cdpPort, async (send) => {
    const res = (await send('Storage.getCookies')) as { cookies?: any[] };
    return (res.cookies || [])
      .map(normalizeCookieObj)
      .filter((c): c is NormalizedCookie => c !== null);
  });
}

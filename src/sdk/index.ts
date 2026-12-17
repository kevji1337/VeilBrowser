import { chromium, type Browser, type BrowserContext, type Page } from 'patchright';

const DEFAULT_API = `http://127.0.0.1:${process.env.ANTY_API_PORT || 3456}`;

export async function startProfile(
  profileId: string,
  opts: { headless?: boolean; apiBase?: string } = {}
): Promise<any> {
  const res = await fetch(`${opts.apiBase || DEFAULT_API}/api/profiles/${profileId}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'manual', headless: Boolean(opts.headless) }),
  });
  const data = (await res.json()) as any;
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function stopProfile(profileId: string, apiBase = DEFAULT_API): Promise<void> {
  await fetch(`${apiBase}/api/profiles/${profileId}/stop`, { method: 'POST' });
}

export async function connectChromiumProfile(
  profileId: string,
  opts: { headless?: boolean; apiBase?: string } = {}
): Promise<{ browser: Browser; context: BrowserContext; page: Page; disconnect: () => Promise<void> }> {
  const apiBase = opts.apiBase || DEFAULT_API;
  const infoRes = await fetch(`${apiBase}/api/profiles/${profileId}`);
  let profile = (await infoRes.json()) as any;

  if (!profile?.activeRun?.cdpPort) {
    const started = await startProfile(profileId, opts);
    profile = started.profile;
  }

  const cdpPort = profile?.activeRun?.cdpPort;
  if (!cdpPort) {
    throw new Error('CDP порт недоступен (для Camoufox используй runScriptInProfile)');
  }

  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
  const context = browser.contexts()[0];
  const page = context.pages()[0] || (await context.newPage());

  return {
    browser,
    context,
    page,
    disconnect: async () => {
      await browser.close();
    },
  };
}

export async function runScriptInProfile(
  profileId: string,
  scriptPath: string,
  params: Record<string, unknown> = {},
  opts: { headless?: boolean; apiBase?: string } = {}
): Promise<{ runId: string }> {
  const res = await fetch(`${opts.apiBase || DEFAULT_API}/api/profiles/${profileId}/run-script`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scriptPath, params, headless: Boolean(opts.headless) }),
  });
  const data = (await res.json()) as any;
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

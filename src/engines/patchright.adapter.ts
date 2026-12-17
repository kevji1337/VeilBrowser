import net from 'node:net';
import { chromium, type BrowserContext } from 'patchright';
import type { GeoInfo, OsType, ProfileLaunchOpts } from '../shared/types';
import type { StoredFingerprint } from '../core/fingerprint';
import {
  buildChromiumStealthScript,
  buildStealthPayload,
  buildWorkerStealthScript,
} from './chromium-stealth';

export interface ChromiumLaunchInput {
  userDataDir: string;
  fingerprint: StoredFingerprint;
  launchOpts: ProfileLaunchOpts;
  geo: GeoInfo | null;
  localProxyUrl: string | null;
  extensionPaths: string[];
  savedTabs?: string[];
  headless?: boolean;
}

export interface ChromiumLaunchResult {
  context: BrowserContext;
  cdpPort: number;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('No free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

interface BrandVersion {
  brand: string;
  version: string;
}

function buildUserAgentOverride(
  fp: StoredFingerprint,
  realChromeFullVersion: string,
  languages: string[],
  nativeBrands?: BrandVersion[],
  nativeFullVersionList?: BrandVersion[]
) {
  const major = realChromeFullVersion.split('.')[0] || '136';
  const syncedUa = fp.userAgent.replace(/Chrome\/\d+\.\d+\.\d+\.\d+/i, `Chrome/${major}.0.0.0`);

  const os: OsType = fp.os || 'windows';
  const chPlatform = os === 'macos' ? 'macOS' : os === 'linux' ? 'Linux' : 'Windows';
  const chPlatformVersion = os === 'macos' ? '14.5.0' : os === 'linux' ? '6.8.0' : '15.0.0';
  const chArch = os === 'macos' ? 'arm' : 'x86';

  const brands: BrandVersion[] =
    nativeBrands && nativeBrands.length >= 2
      ? nativeBrands
      : [
          { brand: 'Google Chrome', version: major },
          { brand: 'Not/A)Brand', version: '8' },
          { brand: 'Chromium', version: major },
        ];

  const fullVersionList: BrandVersion[] =
    nativeFullVersionList && nativeFullVersionList.length >= 2
      ? nativeFullVersionList
      : [
          { brand: 'Google Chrome', version: realChromeFullVersion },
          { brand: 'Not/A)Brand', version: '8.0.0.0' },
          { brand: 'Chromium', version: realChromeFullVersion },
        ];

  return {
    userAgent: syncedUa,
    // CDP Emulation.setUserAgentOverride expects plain comma-separated codes and adds ;q= weights natively
    acceptLanguage: Array.from(new Set(languages.filter(Boolean))).join(','),
    platform:
      fp.navigator.platform ||
      (os === 'macos' ? 'MacIntel' : os === 'linux' ? 'Linux x86_64' : 'Win32'),
    userAgentMetadata: {
      brands,
      fullVersionList,
      fullVersion: realChromeFullVersion,
      platform: chPlatform,
      platformVersion: chPlatformVersion,
      architecture: chArch,
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
  };
}

/**
 * Connects directly to Chromium's browser-level CDP WebSocket (using Node 24 built-in WebSocket)
 * and enables Target.setAutoAttach({ waitForDebuggerOnStart: true, flatten: true }).
 * Every new page, target="_blank", window.open(), iframe, Dedicated Worker, and SharedWorker
 * receives stealth + UA/Client Hints overrides BEFORE any JS or first HTTP request runs!
 */
async function attachBrowserLevelStealth(
  cdpPort: number,
  stealthScript: string,
  workerStealthScript: string,
  uaOverride: Record<string, unknown>
): Promise<{ close: () => void }> {
  const versionRes = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
  const versionJson = (await versionRes.json()) as { webSocketDebuggerUrl?: string };
  const wsUrl = versionJson.webSocketDebuggerUrl;
  if (!wsUrl) throw new Error('Missing webSocketDebuggerUrl from CDP');

  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) {
        return reject(new Error('CDP WebSocket closed'));
      }
      const id = nextId++;
      pending.set(id, { resolve, reject });
      const msg: Record<string, unknown> = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      ws.send(JSON.stringify(msg));
    });

  const handleAttachedTarget = (
    sessionId: string,
    targetType: string,
    waitingForDebugger: boolean
  ) => {
    // CDP processes messages on a sessionId strictly FIFO — fire commands then resume with zero deadlock risk
    if (targetType === 'page' || targetType === 'iframe') {
      send('Page.enable', {}, sessionId).catch(() => {});
      send('Page.addScriptToEvaluateOnNewDocument', { source: stealthScript }, sessionId).catch(() => {});
      send('Emulation.setUserAgentOverride', uaOverride, sessionId).catch(() => {});
      if (waitingForDebugger) {
        send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
      }
      // Attach to child dedicated workers (non-blocking, after resume)
      send(
        'Target.setAutoAttach',
        {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: true,
          filter: [{ type: 'worker', exclude: false }],
        },
        sessionId
      ).catch(() => {});
      return;
    }
    if (targetType === 'worker' || targetType === 'shared_worker') {
      send('Emulation.setUserAgentOverride', uaOverride, sessionId).catch(() => {});
      send('Runtime.evaluate', { expression: workerStealthScript }, sessionId).catch(() => {});
    }
    if (waitingForDebugger) {
      send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
    }
  };

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (e) => reject(e), { once: true });
  });

  ws.addEventListener('message', (ev) => {
    let data: any;
    try {
      data = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (typeof data.id === 'number') {
      const p = pending.get(data.id);
      if (p) {
        pending.delete(data.id);
        if (data.error) p.reject(new Error(data.error.message || 'CDP error'));
        else p.resolve(data.result);
      }
      return;
    }
    if (data.method === 'Target.attachedToTarget' && data.params) {
      const { sessionId, targetInfo, waitingForDebugger } = data.params;
      if (sessionId && targetInfo?.type) {
        handleAttachedTarget(sessionId, targetInfo.type, Boolean(waitingForDebugger));
      }
    }
  });

  ws.addEventListener('close', () => {
    for (const p of pending.values()) p.reject(new Error('CDP WebSocket closed'));
    pending.clear();
  });

  // Enable auto-attach at browser level (also attaches to all existing page targets!)
  await send('Target.setAutoAttach', {
    autoAttach: true,
    waitForDebuggerOnStart: true,
    flatten: true,
  });

  return {
    close: () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    },
  };
}

export async function launchChromiumProfile(
  input: ChromiumLaunchInput
): Promise<ChromiumLaunchResult> {
  const cdpPort = await getFreePort();
  const maxW = input.fingerprint.screen.availWidth || input.fingerprint.screen.width || 1920;
  const maxH = input.fingerprint.screen.availHeight || input.fingerprint.screen.height || 1040;
  const requestedW = input.launchOpts.window?.[0] || Math.min(1360, maxW);
  const requestedH = input.launchOpts.window?.[1] || Math.min(820, maxH);
  const winW = Math.min(requestedW, maxW);
  const winH = Math.min(requestedH, maxH);

  const args: string[] = [
    `--remote-debugging-port=${cdpPort}`,
    '--remote-debugging-address=127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    `--window-size=${winW},${winH}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  // Prevent DNS leaks & QUIC/HTTP3 UDP bypass when routing through local proxy tunnel
  if (input.localProxyUrl) {
    args.push('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1');
    args.push('--disable-quic');
  }

  if (input.extensionPaths.length > 0 && !input.headless) {
    const joined = input.extensionPaths.join(',');
    args.push(`--disable-extensions-except=${joined}`);
    args.push(`--load-extension=${joined}`);
  }

  const stealthPayload = buildStealthPayload(input.fingerprint, input.geo?.locale);
  const locale = stealthPayload.languages[0] || 'en-US';
  const timezoneId = input.geo?.timezone || undefined;
  const geolocation =
    input.geo && typeof input.geo.lat === 'number' && typeof input.geo.lon === 'number'
      ? { latitude: input.geo.lat, longitude: input.geo.lon }
      : undefined;

  const baseOptions: any = {
    headless: Boolean(input.headless),
    chromiumSandbox: true,
    ignoreDefaultArgs: [
      '--no-sandbox',
      '--enable-automation',
      '--disable-blink-features=AutomationControlled',
    ],
    viewport: null,
    locale,
    ...(timezoneId ? { timezoneId } : {}),
    // Never pre-grant geolocation globally (avoids Playwright 'granted' permission fingerprint)
    ...(geolocation ? { geolocation } : {}),
    ...(input.localProxyUrl ? { proxy: { server: input.localProxyUrl } } : {}),
    args,
  };

  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(input.userDataDir, {
      ...baseOptions,
      channel: 'chrome',
    });
  } catch {
    context = await chromium.launchPersistentContext(input.userDataDir, baseOptions);
  }

  const stealthScript = buildChromiumStealthScript(stealthPayload);
  const workerStealthScript = buildWorkerStealthScript(stealthPayload);

  // Read real installed Chrome version & authentic GREASE brands via CDP / firstPage
  let realChromeVersion = '136.0.0.0';
  let nativeBrands: BrandVersion[] | undefined;
  let nativeFullVersionList: BrandVersion[] | undefined;

  const firstPage = context.pages()[0] || (await context.newPage());
  try {
    const cdp = await context.newCDPSession(firstPage);
    const ver = (await cdp.send('Browser.getVersion')) as { product?: string };
    const match = ver.product?.match(/\/(\d+\.\d+\.\d+\.\d+)/);
    if (match) realChromeVersion = match[1];
  } catch {
    // fallback
  }

  try {
    const nativeCh = await firstPage.evaluate(async () => {
      const uad = (navigator as any).userAgentData;
      if (!uad) return null;
      const high = await uad.getHighEntropyValues(['fullVersionList']);
      return {
        brands: Array.isArray(uad.brands) ? uad.brands : undefined,
        fullVersionList: Array.isArray(high?.fullVersionList) ? high.fullVersionList : undefined,
      };
    });
    if (nativeCh?.brands) nativeBrands = nativeCh.brands;
    if (nativeCh?.fullVersionList) nativeFullVersionList = nativeCh.fullVersionList;
  } catch {
    // fallback to formula
  }

  const uaOverride = buildUserAgentOverride(
    input.fingerprint,
    realChromeVersion,
    stealthPayload.languages,
    nativeBrands,
    nativeFullVersionList
  );

  // Attach browser-level CDP auto-attach (zero race condition on target="_blank", new tabs, and Workers!)
  let browserCdp: { close: () => void } | null = null;
  try {
    browserCdp = await attachBrowserLevelStealth(
      cdpPort,
      stealthScript,
      workerStealthScript,
      uaOverride
    );
    context.on('close', () => {
      browserCdp?.close();
    });
  } catch (err) {
    console.error('[patchright] browser-level CDP attach failed:', err);
    // Fallback to per-page CDP if browser WebSocket fails
    try {
      const cdp = await context.newCDPSession(firstPage);
      await cdp.send('Page.enable');
      await Promise.all([
        cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: stealthScript }),
        cdp.send('Emulation.setUserAgentOverride', uaOverride as any),
      ]);
    } catch {
      // ignore
    }
  }

  // Restore previously open tabs, or open configured start URL / normal Chrome New Tab
  const urlsToOpen =
    input.savedTabs && input.savedTabs.length > 0
      ? input.savedTabs
      : [input.launchOpts.startUrl || 'chrome://newtab'];

  firstPage.goto(urlsToOpen[0]).catch(() => {});
  for (let i = 1; i < urlsToOpen.length; i++) {
    context
      .newPage()
      .then((p) => p.goto(urlsToOpen[i]).catch(() => {}))
      .catch(() => {});
  }

  return { context, cdpPort };
}

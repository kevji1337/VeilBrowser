import net from 'node:net';
import { chromium, type BrowserContext, type Page } from 'patchright';
import type { GeoInfo, OsType, ProfileLaunchOpts } from '../shared/types';
import type { StoredFingerprint } from '../core/fingerprint';
import { buildChromiumStealthScript, buildStealthPayload } from './chromium-stealth';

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

function buildAcceptLanguageHeader(languages: string[]): string {
  const uniq = Array.from(new Set(languages.filter(Boolean)));
  if (uniq.length === 0) return 'en-US,en;q=0.9';
  return uniq
    .map((lang, idx) => {
      if (idx === 0) return lang;
      const q = Math.max(0.5, Number((1 - idx * 0.1).toFixed(1)));
      return `${lang};q=${q}`;
    })
    .join(',');
}

function buildUserAgentOverride(
  fp: StoredFingerprint,
  realChromeFullVersion: string,
  languages: string[]
) {
  const major = realChromeFullVersion.split('.')[0] || '136';
  // Sync Chrome major version in UA with the actual installed Chrome binary so UA === Sec-CH-UA
  const syncedUa = fp.userAgent.replace(/Chrome\/\d+\.\d+\.\d+\.\d+/i, `Chrome/${major}.0.0.0`);

  const os: OsType = fp.os || 'windows';
  const chPlatform = os === 'macos' ? 'macOS' : os === 'linux' ? 'Linux' : 'Windows';
  const chPlatformVersion = os === 'macos' ? '14.5.0' : os === 'linux' ? '6.8.0' : '15.0.0';
  const chArch = os === 'macos' ? 'arm' : 'x86';

  return {
    userAgent: syncedUa,
    // CDP Emulation.setUserAgentOverride expects plain comma-separated codes and adds ;q= weights natively
    acceptLanguage: Array.from(new Set(languages.filter(Boolean))).join(','),
    platform: fp.navigator.platform || (os === 'macos' ? 'MacIntel' : os === 'linux' ? 'Linux x86_64' : 'Win32'),
    userAgentMetadata: {
      brands: [
        { brand: 'Not/A)Brand', version: '24' },
        { brand: 'Chromium', version: major },
        { brand: 'Google Chrome', version: major },
      ],
      fullVersionList: [
        { brand: 'Not/A)Brand', version: '24.0.0.0' },
        { brand: 'Chromium', version: realChromeFullVersion },
        { brand: 'Google Chrome', version: realChromeFullVersion },
      ],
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

export async function launchChromiumProfile(
  input: ChromiumLaunchInput
): Promise<ChromiumLaunchResult> {
  const cdpPort = await getFreePort();
  const maxW = input.fingerprint.screen.availWidth || input.fingerprint.screen.width || 1920;
  const maxH = input.fingerprint.screen.availHeight || input.fingerprint.screen.height || 1040;
  const requestedW = input.launchOpts.window?.[0] || Math.min(1360, maxW);
  const requestedH = input.launchOpts.window?.[1] || Math.min(820, maxH);
  // Guarantee initial window never exceeds spoofed screen avail dimensions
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
    viewport: null, // real window size for headful authenticity
    locale,
    extraHTTPHeaders: {
      'Accept-Language': buildAcceptLanguageHeader(stealthPayload.languages),
    },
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
  await context.addInitScript(stealthScript);

  // Read real installed Chrome version via CDP and synchronize UA + Sec-CH-UA + Accept-Language
  let realChromeVersion = '136.0.0.0';
  const firstPage = context.pages()[0] || (await context.newPage());
  try {
    const cdp = await context.newCDPSession(firstPage);
    const ver = (await cdp.send('Browser.getVersion')) as { product?: string };
    const match = ver.product?.match(/\/(\d+\.\d+\.\d+\.\d+)/);
    if (match) realChromeVersion = match[1];
  } catch {
    // fallback to default version
  }

  const uaOverride = buildUserAgentOverride(
    input.fingerprint,
    realChromeVersion,
    stealthPayload.languages
  );

  // In Patchright, use CDP Page.enable + Page.addScriptToEvaluateOnNewDocument
  // so stealth patches execute in the page's MAIN world on every document & iframe!
  const applyCdpOverrides = async (page: Page) => {
    try {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Page.enable');
      await Promise.all([
        cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: stealthScript }),
        cdp.send('Emulation.setUserAgentOverride', uaOverride as any),
      ]);
    } catch {
      // ignore closed pages or chrome:// pages
    }
  };

  await applyCdpOverrides(firstPage);
  context.on('page', (p) => {
    applyCdpOverrides(p);
  });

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

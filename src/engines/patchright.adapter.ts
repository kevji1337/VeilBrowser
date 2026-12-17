import net from 'node:net';
import { chromium, type BrowserContext } from 'patchright';
import type { GeoInfo, ProfileLaunchOpts } from '../shared/types';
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

export async function launchChromiumProfile(
  input: ChromiumLaunchInput
): Promise<ChromiumLaunchResult> {
  const cdpPort = await getFreePort();
  const [winW, winH] = input.launchOpts.window || [
    Math.min(1440, input.fingerprint.screen.width || 1280),
    Math.min(900, input.fingerprint.screen.height || 800),
  ];

  const args: string[] = [
    `--remote-debugging-port=${cdpPort}`,
    '--remote-debugging-address=127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    `--window-size=${winW},${winH}`,
    '--no-first-run',
    '--no-default-browser-check',
  ];

  if (input.extensionPaths.length > 0 && !input.headless) {
    const joined = input.extensionPaths.join(',');
    args.push(`--disable-extensions-except=${joined}`);
    args.push(`--load-extension=${joined}`);
  }

  const locale = input.geo?.locale || input.fingerprint.navigator.languages?.[0] || 'en-US';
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
    viewport: null, // use real window size for headful authenticity
    userAgent: input.fingerprint.userAgent,
    locale,
    ...(timezoneId ? { timezoneId } : {}),
    ...(geolocation ? { geolocation, permissions: ['geolocation'] } : {}),
    ...(input.localProxyUrl ? { proxy: { server: input.localProxyUrl } } : {}),
    args,
  };

  // Prefer installed Google Chrome channel (most authentic fingerprint), fallback to bundled Patchright Chromium
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(input.userDataDir, {
      ...baseOptions,
      channel: 'chrome',
    });
  } catch {
    context = await chromium.launchPersistentContext(input.userDataDir, baseOptions);
  }

  // Inject deterministic antidetect stealth (WebGL GPU, Canvas, AudioContext, CPU/RAM, Screen, webdriver)
  const stealthScript = buildChromiumStealthScript(
    buildStealthPayload(input.fingerprint, input.geo?.locale)
  );
  await context.addInitScript(stealthScript);

  // Restore previously open tabs, or open configured start URL / normal Chrome New Tab
  const urlsToOpen =
    input.savedTabs && input.savedTabs.length > 0
      ? input.savedTabs
      : [input.launchOpts.startUrl || 'chrome://newtab'];

  const firstPage = context.pages()[0] || (await context.newPage());
  firstPage.goto(urlsToOpen[0]).catch(() => {});
  for (let i = 1; i < urlsToOpen.length; i++) {
    context
      .newPage()
      .then((p) => p.goto(urlsToOpen[i]).catch(() => {}))
      .catch(() => {});
  }

  return { context, cdpPort };
}

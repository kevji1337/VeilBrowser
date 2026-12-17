import { firefox, type BrowserContext } from 'playwright-core';
import { launchOptions } from 'camoufox-js';
import type { GeoInfo, OsType, ProfileLaunchOpts } from '../shared/types';
import type { StoredFingerprint } from '../core/fingerprint';
import type { UpstreamProxy } from '../core/proxy-tunnel';

export interface CamoufoxLaunchInput {
  userDataDir: string;
  os: OsType;
  fingerprint: StoredFingerprint;
  launchOpts: ProfileLaunchOpts;
  geo: GeoInfo | null;
  proxy: UpstreamProxy | null;
  savedTabs?: string[];
  headless?: boolean;
}

export async function launchCamoufoxProfile(
  input: CamoufoxLaunchInput
): Promise<{ context: BrowserContext }> {
  const [winW, winH] = input.launchOpts.window || [1280, 800];

  const proxyOpt = input.proxy
    ? {
        server: `${input.proxy.protocol}://${input.proxy.host}:${input.proxy.port}`,
        ...(input.proxy.username ? { username: input.proxy.username } : {}),
        ...(input.proxy.password ? { password: input.proxy.password } : {}),
      }
    : undefined;

  const seed = input.fingerprint.noiseSeed || 424242;
  const stableConfig: Record<string, unknown> = {
    // Pin deterministic per-profile seeds in Camoufox 2.0 so fingerprints never drift across restarts
    'canvas:seed': seed,
    'canvas:aaOffset': (seed % 5) - 2,
    'audio:seed': seed ^ 0x5f3759df,
    'fonts:spacing_seed': seed % 100000,
    ...(input.launchOpts.window
      ? {
          'window.outerWidth': winW,
          'window.outerHeight': winH,
        }
      : {}),
  };

  // Pass webgl_config: [vendor, renderer] so camoufox-js pulls matching WebGL parameters/extensions/shaders
  // from webgl_data.db instead of calling sampleWebGL() randomly on every launch!
  const webglPair: [string, string] | undefined =
    input.fingerprint.videoCard?.vendor && input.fingerprint.videoCard?.renderer
      ? [input.fingerprint.videoCard.vendor, input.fingerprint.videoCard.renderer]
      : undefined;

  let opts: any;
  try {
    opts = await launchOptions({
      os: input.os,
      fingerprint: input.fingerprint.raw as any,
      config: stableConfig,
      ...(webglPair ? { webgl_config: webglPair } : {}),
      geoip: input.geo?.ip ? input.geo.ip : false,
      block_webrtc: !input.geo?.ip,
      proxy: proxyOpt,
      headless: Boolean(input.headless),
      humanize: input.launchOpts.humanize ?? true,
      firefox_user_prefs: {
        'app.update.auto': false,
        'browser.shell.checkDefaultBrowser': false,
        'network.proxy.socks_remote_dns': true,
        'network.trr.mode': 5,
        ...(input.proxy ? { 'network.dns.disableIPv6': true } : {}),
        ...(input.launchOpts.firefoxUserPrefs || {}),
      },
    });
  } catch {
    // Graceful fallback if webgl_config pair is not in webgl_data.db
    opts = await launchOptions({
      os: input.os,
      fingerprint: input.fingerprint.raw as any,
      config: stableConfig,
      geoip: input.geo?.ip ? input.geo.ip : false,
      block_webrtc: !input.geo?.ip,
      proxy: proxyOpt,
      headless: Boolean(input.headless),
      humanize: input.launchOpts.humanize ?? true,
      firefox_user_prefs: {
        'app.update.auto': false,
        'browser.shell.checkDefaultBrowser': false,
        'network.proxy.socks_remote_dns': true,
        'network.trr.mode': 5,
        ...(input.proxy ? { 'network.dns.disableIPv6': true } : {}),
        ...(input.launchOpts.firefoxUserPrefs || {}),
      },
    });
  }

  // Always pass viewport: null to avoid Playwright forcing 1280x720 over Camoufox window metrics (camoufox#666)
  const context = await firefox.launchPersistentContext(input.userDataDir, {
    ...(opts as any),
    viewport: null,
  });

  const urlsToOpen =
    input.savedTabs && input.savedTabs.length > 0
      ? input.savedTabs
      : [input.launchOpts.startUrl || 'about:newtab'];

  const firstPage = context.pages()[0] || (await context.newPage());
  firstPage.goto(urlsToOpen[0]).catch(() => {});
  for (let i = 1; i < urlsToOpen.length; i++) {
    context
      .newPage()
      .then((p) => p.goto(urlsToOpen[i]).catch(() => {}))
      .catch(() => {});
  }

  return { context };
}

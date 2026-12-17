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

  const opts = await launchOptions({
    os: input.os,
    fingerprint: input.fingerprint.raw as any,
    geoip: input.geo?.ip ? input.geo.ip : false,
    proxy: proxyOpt,
    headless: Boolean(input.headless),
    humanize: input.launchOpts.humanize ?? true,
    window: [winW, winH],
    firefox_user_prefs: {
      'app.update.auto': false,
      'browser.shell.checkDefaultBrowser': false,
      'network.proxy.socks_remote_dns': true,
      ...(input.launchOpts.firefoxUserPrefs || {}),
    },
  });

  const context = await firefox.launchPersistentContext(input.userDataDir, opts as any);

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

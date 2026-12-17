import crypto from 'node:crypto';
import { FingerprintGenerator } from 'fingerprint-generator';
import type { BrowserEngine, FingerprintSummary, OsType } from '../shared/types';

export interface StoredFingerprint {
  engine: BrowserEngine;
  os: OsType;
  userAgent: string;
  noiseSeed: number;
  videoCard: {
    vendor: string;
    renderer: string;
  };
  screen: {
    width: number;
    height: number;
    availWidth: number;
    availHeight: number;
    colorDepth: number;
    pixelRatio: number;
  };
  navigator: {
    platform: string;
    hardwareConcurrency: number;
    deviceMemory: number;
    languages: string[];
  };
  raw: unknown;
}

const FALLBACK_GPUS: Record<OsType, Array<{ vendor: string; renderer: string }>> = {
  windows: [
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)' },
  ],
  macos: [
    { vendor: 'Apple Inc.', renderer: 'Apple M2' },
    { vendor: 'Apple Inc.', renderer: 'Apple M3' },
  ],
  linux: [
    { vendor: 'Mesa/X.org', renderer: 'Mesa Intel(R) UHD Graphics 630 (CFL GT2)' },
  ],
};

const FALLBACK_GPUS_FIREFOX: Record<OsType, Array<{ vendor: string; renderer: string }>> = {
  windows: [
    { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0), or similar' },
    { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0), or similar' },
    { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 XT Direct3D11 vs_5_0 ps_5_0), or similar' },
  ],
  macos: [
    { vendor: 'Apple', renderer: 'Apple M1, or similar' },
  ],
  linux: [
    { vendor: 'Intel', renderer: 'Mesa Intel(R) UHD Graphics 630 (CFL GT2)' },
  ],
};

export function summarizeFingerprint(fp: StoredFingerprint): FingerprintSummary {
  return {
    userAgent: fp.userAgent || '',
    screen: `${fp.screen?.width || 1920}×${fp.screen?.height || 1080}`,
    platform: fp.navigator?.platform || 'Win32',
    cpu: fp.navigator?.hardwareConcurrency || 8,
    ram: fp.navigator?.deviceMemory || 8,
    languages: (fp.navigator?.languages || ['en-US']).join(', '),
    gpuVendor: fp.videoCard?.vendor || 'Google Inc. (Intel)',
    gpuRenderer: fp.videoCard?.renderer || 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11)',
    noiseSeed: fp.noiseSeed || 0,
  };
}

export function generateStableFingerprint(
  engine: BrowserEngine = 'chromium',
  os: OsType = 'windows'
): StoredFingerprint {
  const browserName = engine === 'camoufox' ? 'firefox' : 'chrome';
  const minVersion = engine === 'camoufox' ? 128 : 126;

  const generator = new FingerprintGenerator({
    browsers: [{ name: browserName, minVersion }],
    operatingSystems: [os],
    devices: ['desktop'],
    screen: {
      minWidth: 1280,
      maxWidth: 1920,
      minHeight: 720,
      maxHeight: 1080,
    },
  });

  const generated = generator.getFingerprint();
  const fp = generated.fingerprint;

  const fallbackMap = engine === 'camoufox' ? FALLBACK_GPUS_FIREFOX : FALLBACK_GPUS;
  const fallbackPool = fallbackMap[os] || fallbackMap.windows;
  const fallbackGpu = fallbackPool[crypto.randomInt(0, fallbackPool.length)];
  const rawRenderer = fp.videoCard?.renderer || '';
  const gpuMatchesOs =
    engine === 'camoufox'
      ? false // Always use Firefox-formatted WebGL strings for Camoufox consistency
      : os === 'windows'
      ? /Direct3D11|D3D11/i.test(rawRenderer)
      : os === 'macos'
      ? /Apple|Metal/i.test(rawRenderer)
      : /Mesa|Vulkan|OpenGL/i.test(rawRenderer);

  const videoCard = gpuMatchesOs && fp.videoCard?.vendor
    ? { vendor: fp.videoCard.vendor, renderer: rawRenderer }
    : fallbackGpu;

  const expectedPlatform =
    os === 'windows' ? 'Win32' : os === 'macos' ? 'MacIntel' : 'Linux x86_64';

  // Persistent per-profile seed (deterministic Canvas & AudioContext noise)
  const noiseSeed = crypto.randomInt(100000, 999999999);

  return {
    engine,
    os,
    userAgent: fp.navigator.userAgent,
    noiseSeed,
    videoCard,
    screen: {
      width: fp.screen.width || 1920,
      height: fp.screen.height || 1080,
      availWidth: fp.screen.availWidth || fp.screen.width || 1920,
      availHeight: fp.screen.availHeight || (fp.screen.height ? fp.screen.height - 40 : 1040),
      colorDepth: fp.screen.colorDepth || 24,
      pixelRatio: fp.screen.devicePixelRatio || 1,
    },
    navigator: {
      platform: expectedPlatform,
      hardwareConcurrency: fp.navigator.hardwareConcurrency || 8,
      deviceMemory: fp.navigator.deviceMemory || 8,
      languages: fp.navigator.languages || ['en-US', 'en'],
    },
    raw: fp,
  };
}

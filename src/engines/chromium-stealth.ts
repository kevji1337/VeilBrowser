import type { StoredFingerprint } from '../core/fingerprint';

export interface StealthPayload {
  hardwareConcurrency: number;
  deviceMemory: number;
  platform: string;
  languages: string[];
  gpuVendor: string;
  gpuRenderer: string;
  noiseSeed: number;
  screen: {
    width: number;
    height: number;
    availWidth: number;
    availHeight: number;
    colorDepth: number;
    pixelRatio: number;
  };
}

export function buildStealthPayload(
  fp: StoredFingerprint,
  geoLocale?: string
): StealthPayload {
  const baseLang = geoLocale || fp.navigator.languages?.[0] || 'en-US';
  const shortLang = baseLang.split('-')[0];
  const languages = Array.from(new Set([baseLang, shortLang, 'en-US', 'en']));

  return {
    hardwareConcurrency: fp.navigator.hardwareConcurrency || 8,
    deviceMemory: fp.navigator.deviceMemory || 8,
    platform: fp.navigator.platform || 'Win32',
    languages,
    gpuVendor: fp.videoCard?.vendor || 'Google Inc. (Intel)',
    gpuRenderer: fp.videoCard?.renderer || 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11)',
    noiseSeed: fp.noiseSeed || 424242,
    screen: {
      width: fp.screen?.width || 1920,
      height: fp.screen?.height || 1080,
      availWidth: fp.screen?.availWidth || fp.screen?.width || 1920,
      availHeight: fp.screen?.availHeight || (fp.screen?.height ? fp.screen.height - 40 : 1040),
      colorDepth: fp.screen?.colorDepth || 24,
      pixelRatio: fp.screen?.pixelRatio || 1,
    },
  };
}

/**
 * Executed in every page/frame of a Chromium profile via context.addInitScript.
 * Applies deterministic (per-profile seeded) spoofing for WebGL, Canvas 2D, AudioContext,
 * hardwareConcurrency, deviceMemory, platform, languages, screen, and hides webdriver.
 */
export function buildChromiumStealthScript(payload: StealthPayload): string {
  return `(() => {
    const cfg = ${JSON.stringify(payload)};

    // Helper: make patched functions look native to Function.prototype.toString()
    const nativeToString = Function.prototype.toString;
    const maskedFns = new WeakMap();
    const proxyToString = new Proxy(nativeToString, {
      apply(target, thisArg, args) {
        if (maskedFns.has(thisArg)) {
          return maskedFns.get(thisArg);
        }
        return Reflect.apply(target, thisArg, args);
      }
    });
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: proxyToString,
        configurable: true,
        writable: true,
      });
    } catch {}

    function maskNative(fn, name) {
      maskedFns.set(fn, 'function ' + name + '() { [native code] }');
      return fn;
    }

    function defineGetter(obj, prop, value) {
      try {
        const getter = maskNative(function () { return value; }, 'get ' + prop);
        Object.defineProperty(obj, prop, {
          get: getter,
          configurable: true,
        });
      } catch {}
    }

    // 1. Hide navigator.webdriver + spoof hardware/platform/languages
    const navProto = Object.getPrototypeOf(navigator);
    defineGetter(navProto, 'webdriver', undefined);
    defineGetter(navProto, 'hardwareConcurrency', cfg.hardwareConcurrency);
    defineGetter(navProto, 'deviceMemory', cfg.deviceMemory);
    defineGetter(navProto, 'platform', cfg.platform);
    defineGetter(navProto, 'languages', Object.freeze([...cfg.languages]));
    defineGetter(navProto, 'language', cfg.languages[0] || 'en-US');

    // 2. Spoof Screen metrics
    const scrProto = Object.getPrototypeOf(screen);
    defineGetter(scrProto, 'width', cfg.screen.width);
    defineGetter(scrProto, 'height', cfg.screen.height);
    defineGetter(scrProto, 'availWidth', cfg.screen.availWidth);
    defineGetter(scrProto, 'availHeight', cfg.screen.availHeight);
    defineGetter(scrProto, 'colorDepth', cfg.screen.colorDepth);
    defineGetter(scrProto, 'pixelDepth', cfg.screen.colorDepth);

    // 3. Spoof WebGL & WebGL2 UNMASKED_VENDOR_WEBGL (37445) / UNMASKED_RENDERER_WEBGL (37446)
    function patchWebGL(proto) {
      if (!proto || !proto.getParameter) return;
      const origGetParameter = proto.getParameter;
      const patched = maskNative(function (param) {
        if (param === 37445) return cfg.gpuVendor;
        if (param === 37446) return cfg.gpuRenderer;
        return origGetParameter.apply(this, arguments);
      }, 'getParameter');
      try {
        Object.defineProperty(proto, 'getParameter', {
          value: patched,
          configurable: true,
          writable: true,
        });
      } catch {}
    }
    if (typeof WebGLRenderingContext !== 'undefined') patchWebGL(WebGLRenderingContext.prototype);
    if (typeof WebGL2RenderingContext !== 'undefined') patchWebGL(WebGL2RenderingContext.prototype);

    // 4. Deterministic Canvas 2D noise (stable per profile, unique across profiles)
    function seededNoise(seed, i) {
      let x = (seed ^ (i * 2654435761)) >>> 0;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x & 1) ? 1 : -1;
    }

    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;

    function perturbImageData(imgData) {
      const d = imgData.data;
      if (!d || d.length < 16) return;
      const step = Math.max(4, Math.floor(d.length / 64));
      for (let i = 0; i < d.length; i += step) {
        const idx = i - (i % 4);
        if (d[idx + 3] > 0) {
          const delta = seededNoise(cfg.noiseSeed, idx);
          d[idx] = Math.max(0, Math.min(255, d[idx] + delta));
        }
      }
    }

    try {
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'getImageData', {
        value: maskNative(function () {
          const img = origGetImageData.apply(this, arguments);
          try { perturbImageData(img); } catch {}
          return img;
        }, 'getImageData'),
        configurable: true,
        writable: true,
      });

      Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
        value: maskNative(function () {
          try {
            const ctx = this.getContext('2d');
            if (ctx && this.width > 0 && this.height > 0 && this.width * this.height <= 4096 * 4096) {
              const img = origGetImageData.call(ctx, 0, 0, this.width, this.height);
              perturbImageData(img);
              ctx.putImageData(img, 0, 0);
            }
          } catch {}
          return origToDataURL.apply(this, arguments);
        }, 'toDataURL'),
        configurable: true,
        writable: true,
      });
    } catch {}

    // 5. Deterministic AudioContext noise
    if (typeof AudioBuffer !== 'undefined' && AudioBuffer.prototype.getChannelData) {
      const origGetChannelData = AudioBuffer.prototype.getChannelData;
      const patchedBuffers = new WeakSet();
      try {
        Object.defineProperty(AudioBuffer.prototype, 'getChannelData', {
          value: maskNative(function () {
            const data = origGetChannelData.apply(this, arguments);
            if (!patchedBuffers.has(data) && data.length > 0) {
              patchedBuffers.add(data);
              const offset = ((cfg.noiseSeed % 1000) - 500) * 1e-8;
              const step = Math.max(1, Math.floor(data.length / 32));
              for (let i = 0; i < data.length; i += step) {
                data[i] = data[i] + offset;
              }
            }
            return data;
          }, 'getChannelData'),
          configurable: true,
          writable: true,
        });
      } catch {}
    }
  })();`;
}

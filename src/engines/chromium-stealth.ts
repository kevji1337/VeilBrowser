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
 * Closes all audited CRITICAL/HIGH/MEDIUM JS-layer leaks:
 * - Cross-realm Function.prototype.toString masking + proper .name / .length metadata
 * - navigator.webdriver === false (native Chrome value)
 * - WebGL / WebGL2 + WebGPU (navigator.gpu.requestAdapter) GPU alignment
 * - Idempotent, non-mutating Canvas 2D (toDataURL / toBlob / getImageData / OffscreenCanvas)
 * - Consistent AudioBuffer (getChannelData + copyFromChannel)
 * - Dynamic screen >= window.outer geometry consistency
 * - Dedicated Worker / SharedWorker preamble injection for blob: and same-origin workers
 */
export function buildChromiumStealthScript(payload: StealthPayload): string {
  return `(() => {
    const cfg = ${JSON.stringify(payload)};

    // Shared cross-realm WeakMap on window.top (same-origin iframes share the exact same mask registry)
    const MASK_SYM = Symbol.for('__veil_fn_mask__');
    let maskedFns;
    try {
      const topObj = window.top || window;
      if (!topObj[MASK_SYM]) {
        Object.defineProperty(topObj, MASK_SYM, {
          value: new WeakMap(),
          enumerable: false,
          configurable: false,
          writable: false,
        });
      }
      maskedFns = topObj[MASK_SYM];
    } catch {
      maskedFns = new WeakMap();
    }

    const nativeToString = Function.prototype.toString;
    const proxyToString = new Proxy(nativeToString, {
      apply(target, thisArg, args) {
        if (maskedFns.has(thisArg)) {
          return maskedFns.get(thisArg);
        }
        return Reflect.apply(target, thisArg, args);
      },
    });
    // Register proxyToString itself so Function.prototype.toString.toString() returns native string with name
    maskedFns.set(proxyToString, 'function toString() { [native code] }');
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: proxyToString,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    } catch {}

    function maskNative(fn, name, length) {
      try {
        Object.defineProperty(fn, 'name', { value: name, configurable: true });
      } catch {}
      if (typeof length === 'number') {
        try {
          Object.defineProperty(fn, 'length', { value: length, configurable: true });
        } catch {}
      }
      maskedFns.set(fn, 'function ' + name + '() { [native code] }');
      return fn;
    }

    function defineGetter(obj, prop, getterImpl) {
      try {
        const getter = maskNative(function () {
          return getterImpl.call(this);
        }, 'get ' + prop, 0);
        Object.defineProperty(obj, prop, {
          get: getter,
          set: undefined,
          enumerable: true,
          configurable: true,
        });
      } catch {}
    }

    // 1. navigator.webdriver === false (matches real Chrome) + hardware/platform/languages
    const navProto = Object.getPrototypeOf(navigator);
    const frozenLangs = Object.freeze([...cfg.languages]);
    defineGetter(navProto, 'webdriver', () => false);
    defineGetter(navProto, 'hardwareConcurrency', () => cfg.hardwareConcurrency);
    defineGetter(navProto, 'deviceMemory', () => cfg.deviceMemory);
    defineGetter(navProto, 'platform', () => cfg.platform);
    defineGetter(navProto, 'languages', () => frozenLangs);
    defineGetter(navProto, 'language', () => frozenLangs[0] || 'en-US');

    // 2. Screen metrics — dynamically guaranteed >= window.outerWidth / outerHeight
    const scrProto = Object.getPrototypeOf(screen);
    defineGetter(scrProto, 'width', () => Math.max(cfg.screen.width, window.outerWidth || 0));
    defineGetter(scrProto, 'height', () => Math.max(cfg.screen.height, window.outerHeight || 0));
    defineGetter(scrProto, 'availWidth', () =>
      Math.min(
        Math.max(cfg.screen.availWidth, window.outerWidth || 0),
        Math.max(cfg.screen.width, window.outerWidth || 0)
      )
    );
    defineGetter(scrProto, 'availHeight', () => {
      const h = Math.max(cfg.screen.height, window.outerHeight || 0);
      const ah = Math.max(cfg.screen.availHeight, window.outerHeight || 0);
      return Math.min(ah, h);
    });
    defineGetter(scrProto, 'colorDepth', () => cfg.screen.colorDepth);
    defineGetter(scrProto, 'pixelDepth', () => cfg.screen.colorDepth);

    // 3. WebGL & WebGL2 GPU Vendor/Renderer
    function patchWebGL(proto) {
      if (!proto || !proto.getParameter) return;
      const origGetParameter = proto.getParameter;
      const patched = maskNative(function (param) {
        if (param === 37445) return cfg.gpuVendor;
        if (param === 37446) return cfg.gpuRenderer;
        return origGetParameter.apply(this, arguments);
      }, 'getParameter', 1);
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

    // 4. WebGPU (navigator.gpu.requestAdapter) alignment with WebGL GPU
    function deriveWebGpuInfo() {
      const r = (cfg.gpuRenderer || '').toLowerCase();
      if (r.includes('nvidia')) {
        return { vendor: 'nvidia', architecture: 'ampere', device: '', description: cfg.gpuRenderer };
      }
      if (r.includes('amd') || r.includes('radeon')) {
        return { vendor: 'amd', architecture: 'rdna-2', device: '', description: cfg.gpuRenderer };
      }
      if (r.includes('apple')) {
        return { vendor: 'apple', architecture: 'metal-3', device: '', description: cfg.gpuRenderer };
      }
      return { vendor: 'intel', architecture: 'gen-12lp', device: '', description: cfg.gpuRenderer };
    }

    if (typeof GPU !== 'undefined' && GPU.prototype && GPU.prototype.requestAdapter) {
      const origRequestAdapter = GPU.prototype.requestAdapter;
      const spoofedGpuInfo = Object.freeze(deriveWebGpuInfo());
      const patchedRequestAdapter = maskNative(async function () {
        const adapter = await origRequestAdapter.apply(this, arguments);
        if (!adapter) return adapter;
        try {
          Object.defineProperty(adapter, 'info', {
            get: maskNative(function () { return spoofedGpuInfo; }, 'get info', 0),
            configurable: true,
          });
        } catch {}
        if (typeof adapter.requestAdapterInfo === 'function') {
          try {
            Object.defineProperty(adapter, 'requestAdapterInfo', {
              value: maskNative(async function () { return spoofedGpuInfo; }, 'requestAdapterInfo', 0),
              configurable: true,
              writable: true,
            });
          } catch {}
        }
        return adapter;
      }, 'requestAdapter', 0);
      try {
        Object.defineProperty(GPU.prototype, 'requestAdapter', {
          value: patchedRequestAdapter,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 5. Idempotent, non-mutating deterministic Canvas 2D noise (toDataURL, toBlob, getImageData, OffscreenCanvas)
    function seededNoise(seed, i) {
      let x = (seed ^ (i * 2654435761)) >>> 0;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x & 1) ? 1 : -1;
    }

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

    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;

    function cloneNoisyCanvas(sourceCanvas) {
      const w = sourceCanvas.width;
      const h = sourceCanvas.height;
      if (!w || !h || w * h > 4096 * 4096) return sourceCanvas;
      const srcCtx = sourceCanvas.getContext('2d');
      if (!srcCtx) return sourceCanvas;
      const clone = document.createElement('canvas');
      clone.width = w;
      clone.height = h;
      const cloneCtx = clone.getContext('2d');
      if (!cloneCtx) return sourceCanvas;
      const img = origGetImageData.call(srcCtx, 0, 0, w, h);
      perturbImageData(img);
      cloneCtx.putImageData(img, 0, 0);
      return clone;
    }

    try {
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'getImageData', {
        value: maskNative(function () {
          const img = origGetImageData.apply(this, arguments);
          try { perturbImageData(img); } catch {}
          return img;
        }, 'getImageData', 4),
        configurable: true,
        writable: true,
      });

      Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
        value: maskNative(function () {
          try {
            const target = cloneNoisyCanvas(this);
            return origToDataURL.apply(target, arguments);
          } catch {
            return origToDataURL.apply(this, arguments);
          }
        }, 'toDataURL', 0),
        configurable: true,
        writable: true,
      });

      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
        value: maskNative(function () {
          try {
            const target = cloneNoisyCanvas(this);
            return origToBlob.apply(target, arguments);
          } catch {
            return origToBlob.apply(this, arguments);
          }
        }, 'toBlob', 1),
        configurable: true,
        writable: true,
      });
    } catch {}

    if (typeof OffscreenCanvas !== 'undefined' && OffscreenCanvas.prototype.convertToBlob) {
      const origConvertToBlob = OffscreenCanvas.prototype.convertToBlob;
      try {
        Object.defineProperty(OffscreenCanvas.prototype, 'convertToBlob', {
          value: maskNative(function () {
            try {
              const ctx = this.getContext('2d');
              if (ctx && this.width > 0 && this.height > 0 && this.width * this.height <= 4096 * 4096) {
                const clone = new OffscreenCanvas(this.width, this.height);
                const cctx = clone.getContext('2d');
                if (cctx) {
                  const img = ctx.getImageData(0, 0, this.width, this.height);
                  perturbImageData(img);
                  cctx.putImageData(img, 0, 0);
                  return origConvertToBlob.apply(clone, arguments);
                }
              }
            } catch {}
            return origConvertToBlob.apply(this, arguments);
          }, 'convertToBlob', 0),
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 6. Deterministic AudioContext noise (getChannelData + copyFromChannel consistent)
    if (typeof AudioBuffer !== 'undefined' && AudioBuffer.prototype.getChannelData) {
      const origGetChannelData = AudioBuffer.prototype.getChannelData;
      const origCopyFromChannel = AudioBuffer.prototype.copyFromChannel;
      const patchedBuffers = new WeakSet();
      const audioOffset = ((cfg.noiseSeed % 1000) - 500) * 1e-8;

      function applyAudioNoise(data) {
        if (!data || data.length === 0 || patchedBuffers.has(data)) return;
        patchedBuffers.add(data);
        const step = Math.max(1, Math.floor(data.length / 32));
        for (let i = 0; i < data.length; i += step) {
          data[i] = data[i] + audioOffset;
        }
      }

      try {
        Object.defineProperty(AudioBuffer.prototype, 'getChannelData', {
          value: maskNative(function () {
            const data = origGetChannelData.apply(this, arguments);
            applyAudioNoise(data);
            return data;
          }, 'getChannelData', 1),
          configurable: true,
          writable: true,
        });

        if (origCopyFromChannel) {
          Object.defineProperty(AudioBuffer.prototype, 'copyFromChannel', {
            value: maskNative(function (destination, channelNumber, bufferOffset) {
              // Ensure underlying channel data has the same deterministic noise before copy
              try {
                const ch = origGetChannelData.call(this, channelNumber);
                applyAudioNoise(ch);
              } catch {}
              return origCopyFromChannel.apply(this, arguments);
            }, 'copyFromChannel', 2),
            configurable: true,
            writable: true,
          });
        }
      } catch {}
    }

    if (typeof AnalyserNode !== 'undefined' && AnalyserNode.prototype.getFloatFrequencyData) {
      const origGetFloatFreq = AnalyserNode.prototype.getFloatFrequencyData;
      const freqOffset = ((cfg.noiseSeed % 200) - 100) * 1e-4;
      try {
        Object.defineProperty(AnalyserNode.prototype, 'getFloatFrequencyData', {
          value: maskNative(function (array) {
            const res = origGetFloatFreq.apply(this, arguments);
            if (array && array.length > 0) {
              const step = Math.max(1, Math.floor(array.length / 16));
              for (let i = 0; i < array.length; i += step) {
                if (Number.isFinite(array[i])) array[i] = array[i] + freqOffset;
              }
            }
            return res;
          }, 'getFloatFrequencyData', 1),
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 7. Dedicated Worker stealth injection (blob: and same-origin classic workers)
    if (typeof window.Worker === 'function') {
      const OrigWorker = window.Worker;
      const workerPreamble = '(() => {' +
        'const c=' + JSON.stringify({
          hwc: cfg.hardwareConcurrency,
          mem: cfg.deviceMemory,
          plat: cfg.platform,
          langs: cfg.languages,
          gv: cfg.gpuVendor,
          gr: cfg.gpuRenderer,
        }) + ';' +
        'const np=Object.getPrototypeOf(self.navigator);' +
        'const dg=(o,p,v)=>{try{Object.defineProperty(o,p,{get:()=>v,enumerable:true,configurable:true})}catch{}};' +
        'dg(np,"hardwareConcurrency",c.hwc);' +
        'dg(np,"deviceMemory",c.mem);' +
        'dg(np,"platform",c.plat);' +
        'dg(np,"languages",Object.freeze(c.langs));' +
        'dg(np,"language",c.langs[0]||"en-US");' +
        'const pw=(p)=>{if(!p||!p.getParameter)return;const o=p.getParameter;p.getParameter=function(k){if(k===37445)return c.gv;if(k===37446)return c.gr;return o.apply(this,arguments);};};' +
        'if(typeof WebGLRenderingContext!=="undefined")pw(WebGLRenderingContext.prototype);' +
        'if(typeof WebGL2RenderingContext!=="undefined")pw(WebGL2RenderingContext.prototype);' +
        '})();\\n';

      const PatchedWorker = maskNative(function Worker(scriptURL, options) {
        try {
          const isModule = options && options.type === 'module';
          const urlStr = typeof scriptURL === 'string' ? scriptURL : String(scriptURL);
          if (!isModule && (urlStr.startsWith('blob:') || urlStr.startsWith(location.origin) || urlStr.startsWith('/'))) {
            const absUrl = new URL(urlStr, location.href).href;
            const wrappedCode = workerPreamble + 'importScripts(' + JSON.stringify(absUrl) + ');';
            const wrappedBlob = new Blob([wrappedCode], { type: 'application/javascript' });
            const wrappedUrl = URL.createObjectURL(wrappedBlob);
            return new OrigWorker(wrappedUrl, options);
          }
        } catch {}
        return new OrigWorker(scriptURL, options);
      }, 'Worker', 1);

      PatchedWorker.prototype = OrigWorker.prototype;
      try {
        Object.defineProperty(window, 'Worker', {
          value: PatchedWorker,
          configurable: true,
          writable: true,
        });
      } catch {}
    }
  })();`;
}

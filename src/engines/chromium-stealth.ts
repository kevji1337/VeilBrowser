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
 * Compact Worker / SharedWorker stealth script injected via browser-level CDP
 * BEFORE the worker executes (preserves CSP worker-src 'self' and self.location.href).
 */
export function buildWorkerStealthScript(payload: StealthPayload): string {
  return `(() => {
    if (typeof self === 'undefined' || !self.navigator) return;
    const cfg = ${JSON.stringify({
      hardwareConcurrency: payload.hardwareConcurrency,
      deviceMemory: payload.deviceMemory,
      platform: payload.platform,
      languages: payload.languages,
      gpuVendor: payload.gpuVendor,
      gpuRenderer: payload.gpuRenderer,
      noiseSeed: payload.noiseSeed,
    })};

    const maskedFns = new WeakMap();
    const nativeToString = Function.prototype.toString;
    const patchedToString = {
      toString() {
        if (maskedFns.has(this)) return maskedFns.get(this);
        return nativeToString.call(this);
      },
    }.toString;
    maskedFns.set(patchedToString, 'function toString() { [native code] }');
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: patchedToString,
        configurable: true,
        writable: true,
        enumerable: false,
      });
    } catch {}

    function maskNative(fn, name, length) {
      try { Object.defineProperty(fn, 'name', { value: name, configurable: true }); } catch {}
      if (typeof length === 'number') {
        try { Object.defineProperty(fn, 'length', { value: length, configurable: true }); } catch {}
      }
      maskedFns.set(fn, 'function ' + name + '() { [native code] }');
      return fn;
    }

    function defineWorkerGetter(obj, prop, getterImpl, expectedCtor) {
      try {
        const getter = {
          [prop]() {
            if (expectedCtor && !(this instanceof expectedCtor)) {
              throw new TypeError('Illegal invocation');
            }
            return getterImpl.call(this);
          },
        }[prop];
        maskNative(getter, 'get ' + prop, 0);
        Object.defineProperty(obj, prop, {
          get: getter,
          set: undefined,
          enumerable: true,
          configurable: true,
        });
      } catch {}
    }

    const navProto = Object.getPrototypeOf(self.navigator);
    const navCtor = typeof WorkerNavigator !== 'undefined' ? WorkerNavigator : null;
    const frozenLangs = Object.freeze([...cfg.languages]);
    defineWorkerGetter(navProto, 'hardwareConcurrency', () => cfg.hardwareConcurrency, navCtor);
    defineWorkerGetter(navProto, 'deviceMemory', () => cfg.deviceMemory, navCtor);
    defineWorkerGetter(navProto, 'platform', () => cfg.platform, navCtor);
    defineWorkerGetter(navProto, 'languages', () => frozenLangs, navCtor);
    defineWorkerGetter(navProto, 'language', () => frozenLangs[0] || 'en-US', navCtor);

    function patchWebGL(proto) {
      if (!proto || !proto.getParameter) return;
      const origGetParameter = proto.getParameter;
      const patched = {
        getParameter(param) {
          if (param === 37445) return cfg.gpuVendor;
          if (param === 37446) return cfg.gpuRenderer;
          return origGetParameter.apply(this, arguments);
        },
      }.getParameter;
      maskNative(patched, 'getParameter', 1);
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
  })();`;
}

/**
 * Executed in every page/iframe MAIN world via CDP Page.addScriptToEvaluateOnNewDocument.
 * Zero properties or Symbols added to window/window.top; uses shorthand methods (no [[Construct]]),
 * enforces Illegal invocation on prototype getters, preserves clean Error.stack,
 * spoofs WebGPU via GPUAdapter.prototype + GPUAdapterInfo.prototype,
 * and applies edge-only deterministic Canvas noise (passes CreepJS known-pixel tests).
 */
export function buildChromiumStealthScript(payload: StealthPayload): string {
  return `(() => {
    const cfg = ${JSON.stringify(payload)};

    // Pure closure-scoped WeakMap — zero properties or Symbols added to window/window.top!
    const maskedFns = new WeakMap();
    const nativeToString = Function.prototype.toString;

    // Shorthand method (not Proxy) so Function.prototype.toString.call({}) has no Object.apply Proxy frame in Error.stack
    const patchedToString = {
      toString() {
        if (maskedFns.has(this)) {
          return maskedFns.get(this);
        }
        return nativeToString.call(this);
      },
    }.toString;
    maskedFns.set(patchedToString, 'function toString() { [native code] }');

    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: patchedToString,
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

    // Bridge same-origin iframe Function.prototype.toString to consult parent's closure maskedFns
    // without exposing any Symbol or property on window!
    const patchedIframeWindows = new WeakSet();
    function bridgeIframeToString(win) {
      try {
        if (!win || patchedIframeWindows.has(win)) return;
        patchedIframeWindows.add(win);
        const childOrigToString = win.Function.prototype.toString;
        const childPatched = {
          toString() {
            if (maskedFns.has(this)) return maskedFns.get(this);
            return childOrigToString.call(this);
          },
        }.toString;
        maskedFns.set(childPatched, 'function toString() { [native code] }');
        Object.defineProperty(win.Function.prototype, 'toString', {
          value: childPatched,
          configurable: true,
          writable: true,
          enumerable: false,
        });
      } catch {}
    }

    if (typeof HTMLIFrameElement !== 'undefined') {
      const cwDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
      if (cwDesc && cwDesc.get) {
        const origCwGet = cwDesc.get;
        const wrappedCwGet = {
          contentWindow() {
            if (!(this instanceof HTMLIFrameElement)) throw new TypeError('Illegal invocation');
            const win = origCwGet.call(this);
            if (win) bridgeIframeToString(win);
            return win;
          },
        }.contentWindow;
        maskNative(wrappedCwGet, 'get contentWindow', 0);
        try {
          Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
            get: wrappedCwGet,
            set: undefined,
            enumerable: true,
            configurable: true,
          });
        } catch {}
      }
    }

    function defineGetter(obj, prop, getterImpl, expectedCtor) {
      try {
        const getter = {
          [prop]() {
            if (expectedCtor && !(this instanceof expectedCtor)) {
              throw new TypeError('Illegal invocation');
            }
            return getterImpl.call(this);
          },
        }[prop];
        maskNative(getter, 'get ' + prop, 0);
        Object.defineProperty(obj, prop, {
          get: getter,
          set: undefined,
          enumerable: true,
          configurable: true,
        });
      } catch {}
    }

    // 1. navigator.webdriver === false + hardware/platform/languages (enforcing Illegal invocation)
    const navProto = Object.getPrototypeOf(navigator);
    const navCtor = typeof Navigator !== 'undefined' ? Navigator : null;
    const frozenLangs = Object.freeze([...cfg.languages]);
    defineGetter(navProto, 'webdriver', () => false, navCtor);
    defineGetter(navProto, 'hardwareConcurrency', () => cfg.hardwareConcurrency, navCtor);
    defineGetter(navProto, 'deviceMemory', () => cfg.deviceMemory, navCtor);
    defineGetter(navProto, 'platform', () => cfg.platform, navCtor);
    defineGetter(navProto, 'languages', () => frozenLangs, navCtor);
    defineGetter(navProto, 'language', () => frozenLangs[0] || 'en-US', navCtor);

    // 2. Screen metrics — dynamically >= window.outerWidth / outerHeight (enforcing Illegal invocation)
    const scrProto = Object.getPrototypeOf(screen);
    const scrCtor = typeof Screen !== 'undefined' ? Screen : null;
    defineGetter(scrProto, 'width', () => Math.max(cfg.screen.width, window.outerWidth || 0), scrCtor);
    defineGetter(scrProto, 'height', () => Math.max(cfg.screen.height, window.outerHeight || 0), scrCtor);
    defineGetter(scrProto, 'availWidth', () =>
      Math.min(
        Math.max(cfg.screen.availWidth, window.outerWidth || 0),
        Math.max(cfg.screen.width, window.outerWidth || 0)
      ),
      scrCtor
    );
    defineGetter(scrProto, 'availHeight', () => {
      const h = Math.max(cfg.screen.height, window.outerHeight || 0);
      const ah = Math.max(cfg.screen.availHeight, window.outerHeight || 0);
      return Math.min(ah, h);
    }, scrCtor);
    defineGetter(scrProto, 'colorDepth', () => cfg.screen.colorDepth, scrCtor);
    defineGetter(scrProto, 'pixelDepth', () => cfg.screen.colorDepth, scrCtor);

    // 3. WebGL & WebGL2 GPU Vendor/Renderer (shorthand method, no [[Construct]])
    function patchWebGL(proto) {
      if (!proto || !proto.getParameter) return;
      const origGetParameter = proto.getParameter;
      const patched = {
        getParameter(param) {
          if (param === 37445) return cfg.gpuVendor;
          if (param === 37446) return cfg.gpuRenderer;
          return origGetParameter.apply(this, arguments);
        },
      }.getParameter;
      maskNative(patched, 'getParameter', 1);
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

    // 4. WebGPU alignment via GPUAdapter.prototype.info + GPUAdapterInfo.prototype
    function deriveWebGpuSpec() {
      const r = (cfg.gpuRenderer || '').toLowerCase();
      if (r.includes('nvidia')) {
        let arch = 'ampere';
        if (/40\d0|ada/.test(r)) arch = 'ada';
        else if (/16\d0|20\d0|turing/.test(r)) arch = 'turing';
        else if (/10\d0|pascal/.test(r)) arch = 'pascal';
        return { vendor: 'nvidia', architecture: arch, device: '', description: '' };
      }
      if (r.includes('amd') || r.includes('radeon')) {
        const arch = /7\d00/.test(r) ? 'rdna-3' : 'rdna-2';
        return { vendor: 'amd', architecture: arch, device: '', description: '' };
      }
      if (r.includes('apple')) {
        return { vendor: 'apple', architecture: 'metal-3', device: '', description: '' };
      }
      return { vendor: 'intel', architecture: 'gen-12lp', device: '', description: '' };
    }

    function buildGpuAdapterInfoObj() {
      const spec = deriveWebGpuSpec();
      const infoProto = typeof GPUAdapterInfo !== 'undefined' ? GPUAdapterInfo.prototype : Object.prototype;
      const obj = Object.create(infoProto);
      for (const [k, v] of Object.entries(spec)) {
        const g = { [k]() { return v; } }[k];
        maskNative(g, 'get ' + k, 0);
        Object.defineProperty(obj, k, { get: g, enumerable: true, configurable: true });
      }
      return obj;
    }

    if (typeof GPUAdapter !== 'undefined' && GPUAdapter.prototype) {
      const spoofedInfo = buildGpuAdapterInfoObj();
      defineGetter(GPUAdapter.prototype, 'info', () => spoofedInfo, GPUAdapter);
      if (typeof GPUAdapter.prototype.requestAdapterInfo === 'function') {
        const patchedReqInfo = {
          async requestAdapterInfo() {
            if (!(this instanceof GPUAdapter)) throw new TypeError('Illegal invocation');
            return spoofedInfo;
          },
        }.requestAdapterInfo;
        maskNative(patchedReqInfo, 'requestAdapterInfo', 0);
        try {
          Object.defineProperty(GPUAdapter.prototype, 'requestAdapterInfo', {
            value: patchedReqInfo,
            configurable: true,
            writable: true,
          });
        } catch {}
      }
    }

    // 5. Edge-only deterministic Canvas 2D noise (preserves solid-color known-pixel tests,
    // idempotent across toDataURL / toBlob / getImageData / OffscreenCanvas)
    function seededNoise(seed, gx, gy) {
      let x = (seed ^ Math.imul(gx + 1, 2654435761) ^ Math.imul(gy + 1, 2246822519)) >>> 0;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return (x & 1) ? 1 : -1;
    }

    function perturbImageDataEdgeOnly(imgData, sx = 0, sy = 0) {
      const d = imgData.data;
      const w = imgData.width;
      const h = imgData.height;
      if (!d || w < 2 || h < 2) return;
      for (let y = 1; y < h; y++) {
        for (let x = 1; x < w; x++) {
          const idx = (y * w + x) * 4;
          if (d[idx + 3] === 0) continue;
          const left = idx - 4;
          const up = idx - w * 4;
          // Only perturb anti-aliased / gradient edge pixels (never flat solid-color fills!)
          const diffLeft =
            Math.abs(d[idx] - d[left]) + Math.abs(d[idx + 1] - d[left + 1]) + Math.abs(d[idx + 2] - d[left + 2]);
          const diffUp =
            Math.abs(d[idx] - d[up]) + Math.abs(d[idx + 1] - d[up + 1]) + Math.abs(d[idx + 2] - d[up + 2]);
          if ((diffLeft > 4 || diffUp > 4) && ((sx + x + sy + y) % 7 === 0)) {
            const delta = seededNoise(cfg.noiseSeed, sx + x, sy + y);
            d[idx] = Math.max(0, Math.min(255, d[idx] + delta));
          }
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
      perturbImageDataEdgeOnly(img, 0, 0);
      cloneCtx.putImageData(img, 0, 0);
      return clone;
    }

    try {
      const patchedGetImageData = {
        getImageData(sx, sy, sw, sh) {
          const img = origGetImageData.apply(this, arguments);
          try { perturbImageDataEdgeOnly(img, Math.floor(sx) || 0, Math.floor(sy) || 0); } catch {}
          return img;
        },
      }.getImageData;
      maskNative(patchedGetImageData, 'getImageData', 4);
      Object.defineProperty(CanvasRenderingContext2D.prototype, 'getImageData', {
        value: patchedGetImageData,
        configurable: true,
        writable: true,
      });

      const patchedToDataURL = {
        toDataURL() {
          try {
            const target = cloneNoisyCanvas(this);
            return origToDataURL.apply(target, arguments);
          } catch {
            return origToDataURL.apply(this, arguments);
          }
        },
      }.toDataURL;
      maskNative(patchedToDataURL, 'toDataURL', 0);
      Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
        value: patchedToDataURL,
        configurable: true,
        writable: true,
      });

      const patchedToBlob = {
        toBlob() {
          try {
            const target = cloneNoisyCanvas(this);
            return origToBlob.apply(target, arguments);
          } catch {
            return origToBlob.apply(this, arguments);
          }
        },
      }.toBlob;
      maskNative(patchedToBlob, 'toBlob', 1);
      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
        value: patchedToBlob,
        configurable: true,
        writable: true,
      });
    } catch {}

    if (typeof OffscreenCanvasRenderingContext2D !== 'undefined' && OffscreenCanvasRenderingContext2D.prototype.getImageData) {
      const origOffGetImg = OffscreenCanvasRenderingContext2D.prototype.getImageData;
      const patchedOffGetImg = {
        getImageData(sx, sy, sw, sh) {
          const img = origOffGetImg.apply(this, arguments);
          try { perturbImageDataEdgeOnly(img, Math.floor(sx) || 0, Math.floor(sy) || 0); } catch {}
          return img;
        },
      }.getImageData;
      maskNative(patchedOffGetImg, 'getImageData', 4);
      try {
        Object.defineProperty(OffscreenCanvasRenderingContext2D.prototype, 'getImageData', {
          value: patchedOffGetImg,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    if (typeof OffscreenCanvas !== 'undefined' && OffscreenCanvas.prototype.convertToBlob) {
      const origConvertToBlob = OffscreenCanvas.prototype.convertToBlob;
      const patchedConvertToBlob = {
        convertToBlob() {
          try {
            const ctx = this.getContext('2d');
            if (ctx && this.width > 0 && this.height > 0 && this.width * this.height <= 4096 * 4096) {
              const clone = new OffscreenCanvas(this.width, this.height);
              const cctx = clone.getContext('2d');
              if (cctx) {
                const img = ctx.getImageData(0, 0, this.width, this.height);
                cctx.putImageData(img, 0, 0);
                return origConvertToBlob.apply(clone, arguments);
              }
            }
          } catch {}
          return origConvertToBlob.apply(this, arguments);
        },
      }.convertToBlob;
      maskNative(patchedConvertToBlob, 'convertToBlob', 0);
      try {
        Object.defineProperty(OffscreenCanvas.prototype, 'convertToBlob', {
          value: patchedConvertToBlob,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 6. Deterministic AudioContext noise (getChannelData + copyFromChannel + AnalyserNode)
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
        const patchedGetChannelData = {
          getChannelData() {
            const data = origGetChannelData.apply(this, arguments);
            applyAudioNoise(data);
            return data;
          },
        }.getChannelData;
        maskNative(patchedGetChannelData, 'getChannelData', 1);
        Object.defineProperty(AudioBuffer.prototype, 'getChannelData', {
          value: patchedGetChannelData,
          configurable: true,
          writable: true,
        });

        if (origCopyFromChannel) {
          const patchedCopyFromChannel = {
            copyFromChannel(destination, channelNumber) {
              try {
                const ch = origGetChannelData.call(this, channelNumber);
                applyAudioNoise(ch);
              } catch {}
              return origCopyFromChannel.apply(this, arguments);
            },
          }.copyFromChannel;
          maskNative(patchedCopyFromChannel, 'copyFromChannel', 2);
          Object.defineProperty(AudioBuffer.prototype, 'copyFromChannel', {
            value: patchedCopyFromChannel,
            configurable: true,
            writable: true,
          });
        }
      } catch {}
    }

    if (typeof AnalyserNode !== 'undefined' && AnalyserNode.prototype.getFloatFrequencyData) {
      const origGetFloatFreq = AnalyserNode.prototype.getFloatFrequencyData;
      const freqOffset = ((cfg.noiseSeed % 200) - 100) * 1e-4;
      const patchedGetFloatFreq = {
        getFloatFrequencyData(array) {
          const res = origGetFloatFreq.apply(this, arguments);
          if (array && array.length > 0) {
            const step = Math.max(1, Math.floor(array.length / 16));
            for (let i = 0; i < array.length; i += step) {
              if (Number.isFinite(array[i])) array[i] = array[i] + freqOffset;
            }
          }
          return res;
        },
      }.getFloatFrequencyData;
      maskNative(patchedGetFloatFreq, 'getFloatFrequencyData', 1);
      try {
        Object.defineProperty(AnalyserNode.prototype, 'getFloatFrequencyData', {
          value: patchedGetFloatFreq,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 7. Deterministic ClientRects micro-noise (Element & Range getBoundingClientRect / getClientRects)
    const rectDx = (((cfg.noiseSeed % 7) + 1) * ((cfg.noiseSeed & 1) ? 1 : -1)) * 1e-5;
    const rectDy = ((((cfg.noiseSeed >> 3) % 7) + 1) * ((cfg.noiseSeed & 2) ? 1 : -1)) * 1e-5;

    function adjustDomRect(rect) {
      if (!rect || (rect.width === 0 && rect.height === 0)) return rect;
      if (typeof DOMRect !== 'undefined') {
        return new DOMRect(rect.x + rectDx, rect.y + rectDy, rect.width, rect.height);
      }
      return rect;
    }

    if (typeof Element !== 'undefined' && Element.prototype.getBoundingClientRect) {
      const origElemRect = Element.prototype.getBoundingClientRect;
      const patchedElemRect = {
        getBoundingClientRect() {
          if (!(this instanceof Element)) throw new TypeError('Illegal invocation');
          return adjustDomRect(origElemRect.call(this));
        },
      }.getBoundingClientRect;
      maskNative(patchedElemRect, 'getBoundingClientRect', 0);
      try {
        Object.defineProperty(Element.prototype, 'getBoundingClientRect', {
          value: patchedElemRect,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    if (typeof Range !== 'undefined' && Range.prototype.getBoundingClientRect) {
      const origRangeRect = Range.prototype.getBoundingClientRect;
      const patchedRangeRect = {
        getBoundingClientRect() {
          if (!(this instanceof Range)) throw new TypeError('Illegal invocation');
          return adjustDomRect(origRangeRect.call(this));
        },
      }.getBoundingClientRect;
      maskNative(patchedRangeRect, 'getBoundingClientRect', 0);
      try {
        Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
          value: patchedRangeRect,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 8. Deterministic MediaDevices.prototype.enumerateDevices() (hides real host webcam/mic hardware IDs)
    if (typeof MediaDevices !== 'undefined' && MediaDevices.prototype.enumerateDevices) {
      function seededHex64(salt) {
        let s = (cfg.noiseSeed ^ salt) >>> 0;
        let out = '';
        for (let i = 0; i < 16; i++) {
          s ^= s << 13;
          s ^= s >>> 17;
          s ^= s << 5;
          out += ((s >>> 0) & 0xffff).toString(16).padStart(4, '0');
        }
        return out.slice(0, 64);
      }

      const devProto =
        typeof MediaDeviceInfo !== 'undefined' ? MediaDeviceInfo.prototype : Object.prototype;

      function makeMediaDevice(kind, deviceId, groupId) {
        const obj = Object.create(devProto);
        const props = { deviceId, kind, label: '', groupId };
        for (const [k, v] of Object.entries(props)) {
          const g = { [k]() { return v; } }[k];
          maskNative(g, 'get ' + k, 0);
          Object.defineProperty(obj, k, { get: g, enumerable: true, configurable: true });
        }
        const toJsonFn = { toJSON() { return { ...props }; } }.toJSON;
        maskNative(toJsonFn, 'toJSON', 0);
        Object.defineProperty(obj, 'toJSON', { value: toJsonFn, configurable: true, writable: true });
        return obj;
      }

      const audioGroup = seededHex64(0x1111);
      const videoGroup = seededHex64(0x2222);
      const fakeDevices = [
        makeMediaDevice('audioinput', 'default', audioGroup),
        makeMediaDevice('audioinput', seededHex64(0x3333), audioGroup),
        makeMediaDevice('videoinput', seededHex64(0x4444), videoGroup),
        makeMediaDevice('audiooutput', 'default', audioGroup),
      ];

      const patchedEnumerateDevices = {
        async enumerateDevices() {
          if (!(this instanceof MediaDevices)) throw new TypeError('Illegal invocation');
          return fakeDevices.slice();
        },
      }.enumerateDevices;
      maskNative(patchedEnumerateDevices, 'enumerateDevices', 0);
      try {
        Object.defineProperty(MediaDevices.prototype, 'enumerateDevices', {
          value: patchedEnumerateDevices,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 9. OS-consistent speechSynthesis.getVoices()
    if (typeof SpeechSynthesis !== 'undefined' && SpeechSynthesis.prototype.getVoices) {
      const voiceProto =
        typeof SpeechSynthesisVoice !== 'undefined'
          ? SpeechSynthesisVoice.prototype
          : Object.prototype;

      function makeVoice(name, lang, isDefault) {
        const v = Object.create(voiceProto);
        const fields = { voiceURI: name, name, lang, localService: true, default: isDefault };
        for (const [k, val] of Object.entries(fields)) {
          const g = { [k]() { return val; } }[k];
          maskNative(g, 'get ' + k, 0);
          Object.defineProperty(v, k, { get: g, enumerable: true, configurable: true });
        }
        return v;
      }

      const plat = (cfg.platform || '').toLowerCase();
      const baseVoices = plat.includes('mac')
        ? [
            makeVoice('Samantha', 'en-US', true),
            makeVoice('Alex', 'en-US', false),
            makeVoice('Daniel', 'en-GB', false),
          ]
        : plat.includes('linux')
        ? [
            makeVoice('English (America)', 'en-US', true),
            makeVoice('English (Great Britain)', 'en-GB', false),
          ]
        : [
            makeVoice('Microsoft David - English (United States)', 'en-US', true),
            makeVoice('Microsoft Zira - English (United States)', 'en-US', false),
            makeVoice('Microsoft Mark - English (United States)', 'en-US', false),
          ];

      const patchedGetVoices = {
        getVoices() {
          if (!(this instanceof SpeechSynthesis)) throw new TypeError('Illegal invocation');
          return baseVoices.slice();
        },
      }.getVoices;
      maskNative(patchedGetVoices, 'getVoices', 0);
      try {
        Object.defineProperty(SpeechSynthesis.prototype, 'getVoices', {
          value: patchedGetVoices,
          configurable: true,
          writable: true,
        });
      } catch {}
    }

    // 10. Desktop BatteryManager spoof (prevents laptop battery % from correlating profiles)
    if (navProto && typeof navProto.getBattery === 'function') {
      const batProto =
        typeof BatteryManager !== 'undefined' ? BatteryManager.prototype : Object.prototype;
      const fakeBattery = Object.create(batProto);
      const batFields = {
        charging: true,
        chargingTime: 0,
        dischargingTime: Infinity,
        level: 1,
        onchargingchange: null,
        onchargingtimechange: null,
        ondischargingtimechange: null,
        onlevelchange: null,
      };
      for (const [k, val] of Object.entries(batFields)) {
        const g = { [k]() { return val; } }[k];
        maskNative(g, 'get ' + k, 0);
        Object.defineProperty(fakeBattery, k, { get: g, enumerable: true, configurable: true });
      }
      const noopAdd = { addEventListener() {} }.addEventListener;
      const noopRem = { removeEventListener() {} }.removeEventListener;
      maskNative(noopAdd, 'addEventListener', 2);
      maskNative(noopRem, 'removeEventListener', 2);
      Object.defineProperty(fakeBattery, 'addEventListener', { value: noopAdd, configurable: true });
      Object.defineProperty(fakeBattery, 'removeEventListener', { value: noopRem, configurable: true });

      const patchedGetBattery = {
        async getBattery() {
          if (navCtor && !(this instanceof navCtor)) throw new TypeError('Illegal invocation');
          return fakeBattery;
        },
      }.getBattery;
      maskNative(patchedGetBattery, 'getBattery', 0);
      try {
        Object.defineProperty(navProto, 'getBattery', {
          value: patchedGetBattery,
          configurable: true,
          writable: true,
        });
      } catch {}
    }
  })();`;
}

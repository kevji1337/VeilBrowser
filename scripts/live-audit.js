/**
 * Live runtime adversarial antidetect verification for VeilBrowser (Chromium/Patchright).
 * Runs inside a real <script> tag in the page's MAIN world (plus CSP worker-src 'self'
 * relative Worker and target="_blank" new tab race test).
 *
 * Usage: npm test && node scripts/live-audit.js
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { generateStableFingerprint } = require('../out/test/src/core/fingerprint');
const { launchChromiumProfile } = require('../out/test/src/engines/patchright.adapter');

const WORKER_JS = `
let glRenderer = null;
try {
  const oc = new OffscreenCanvas(64, 64);
  const gl = oc.getContext('webgl');
  const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
  glRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
} catch {}
const hwcDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(self.navigator), 'hardwareConcurrency');
postMessage({
  hwc: navigator.hardwareConcurrency,
  mem: navigator.deviceMemory,
  platform: navigator.platform,
  languages: navigator.languages,
  glRenderer,
  hwcToString: hwcDesc && hwcDesc.get ? hwcDesc.get.toString() : null,
  href: self.location.href
});
`;

const BLANK_HTML = `<!doctype html><html><body>
<script>
fetch('/blank-report', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    webdriver: navigator.webdriver,
    hwc: navigator.hardwareConcurrency,
    platform: navigator.platform
  })
});
</script>
</body></html>`;

const PROBE_HTML = `<!doctype html>
<html>
<body>
<h1>VeilBrowser Live Audit</h1>
<a id="blank-link" href="/blank" target="_blank">Open blank tab</a>
<script>
(async () => {
  const webdriver = navigator.webdriver;
  const ua = navigator.userAgent;
  const windowSymbols = Object.getOwnPropertySymbols(window).map(String);

  // Illegal invocation & [[Construct]] checks
  let navIllegalInvocation = false;
  try { void Navigator.prototype.webdriver; } catch (e) { navIllegalInvocation = e instanceof TypeError; }
  let scrIllegalInvocation = false;
  try { void Screen.prototype.width; } catch (e) { scrIllegalInvocation = e instanceof TypeError; }
  const wdDesc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'webdriver');
  const wdHasPrototype = Boolean(wdDesc && wdDesc.get && ('prototype' in wdDesc.get));

  // Function.prototype.toString + Error.stack + Cross-realm iframe
  const toStringSelf = Function.prototype.toString.toString();
  let toStringStackClean = true;
  try { Function.prototype.toString.call({}); } catch (e) {
    toStringStackClean = !String(e && e.stack || '').includes('Object.apply');
  }
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const crossRealmGetParam = iframe.contentWindow.Function.prototype.toString.call(
    WebGLRenderingContext.prototype.getParameter
  );
  const getParamName = WebGLRenderingContext.prototype.getParameter.name;
  const getParamLen = WebGLRenderingContext.prototype.getParameter.length;
  const getImgDataName = CanvasRenderingContext2D.prototype.getImageData.name;
  const getImgDataLen = CanvasRenderingContext2D.prototype.getImageData.length;
  const hwcGetterName = Object.getOwnPropertyDescriptor(Navigator.prototype, 'hardwareConcurrency')?.get?.name;
  iframe.remove();

  // WebGL GPU
  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl');
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  const webglVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null;
  const webglRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;

  // WebGPU prototype & GPUAdapterInfo check
  let webgpuVendor = null;
  let webgpuInfoOwnProp = false;
  let webgpuInfoInstance = true;
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        webgpuInfoOwnProp = Object.prototype.hasOwnProperty.call(adapter, 'info');
        webgpuVendor = adapter.info?.vendor ?? null;
        if (typeof GPUAdapterInfo !== 'undefined') {
          webgpuInfoInstance = adapter.info instanceof GPUAdapterInfo;
        }
      }
    }
  } catch {}

  // Canvas idempotency + known-pixel solid-fill check
  const c = document.createElement('canvas');
  c.width = 200; c.height = 60;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, 200, 60);
  ctx.fillStyle = '#abcdef'; ctx.font = '18px Arial'; ctx.fillText('VeilBrowser Audit', 10, 35);
  const dataUrl1 = c.toDataURL();
  const dataUrl2 = c.toDataURL();

  const solid = document.createElement('canvas');
  solid.width = 64; solid.height = 64;
  const sctx = solid.getContext('2d');
  sctx.fillStyle = 'rgba(100,150,200,1)';
  sctx.fillRect(0, 0, 64, 64);
  const p64 = Array.from(sctx.getImageData(0, 0, 64, 64).data.slice(0, 4));
  const p1 = Array.from(sctx.getImageData(0, 0, 1, 1).data.slice(0, 4));
  const solidPixelClean = JSON.stringify(p64) === '[100,150,200,255]' && JSON.stringify(p1) === '[100,150,200,255]';

  // AudioBuffer consistency
  let audioConsistent = true;
  try {
    const ac = new OfflineAudioContext(1, 256, 44100);
    const buf = ac.createBuffer(1, 256, 44100);
    const ch = buf.getChannelData(0);
    const copy = new Float32Array(256);
    buf.copyFromChannel(copy, 0);
    audioConsistent = ch[0] === copy[0] && ch[32] === copy[32];
  } catch {}

  // Relative Worker under strict CSP: worker-src 'self' (no blob: rewrite!)
  const workerResult = await new Promise((resolve) => {
    const w = new Worker('w.js');
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = (err) => resolve({ error: err.message || 'worker_error' });
  });

  // Geolocation permission state
  let geoPerm = null;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    geoPerm = p.state;
  } catch {}

  // Stealth v3 checks: ClientRects, MediaDevices, SpeechVoices, Battery
  const rectEl = document.querySelector('h1');
  const r1 = rectEl.getBoundingClientRect();
  const r2 = rectEl.getBoundingClientRect();
  const clientRectsStable = r1.x === r2.x && r1.y === r2.y && Math.abs((r1.x + r1.width) - r1.right) < 1e-4;

  let mediaDevicesOk = false;
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    mediaDevicesOk = Array.isArray(devs) && devs.length === 4 && devs.some((d) => d.kind === 'videoinput' && d.deviceId.length === 64);
  } catch {}

  let voicesOk = false;
  try {
    const voices = speechSynthesis.getVoices();
    voicesOk = Array.isArray(voices) && voices.length >= 2 && voices[0].name.includes('Microsoft');
  } catch {}

  let batteryOk = false;
  try {
    const bat = await navigator.getBattery();
    batteryOk = bat.charging === true && bat.level === 1 && bat.dischargingTime === Infinity;
  } catch {}

  await fetch('/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      webdriver, ua, windowSymbols,
      navIllegalInvocation, scrIllegalInvocation, wdHasPrototype,
      toStringSelf, toStringStackClean, crossRealmGetParam,
      getParamName, getParamLen, getImgDataName, getImgDataLen, hwcGetterName,
      hwc: navigator.hardwareConcurrency,
      mem: navigator.deviceMemory,
      platform: navigator.platform,
      languages: navigator.languages,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      webglVendor, webglRenderer, webgpuVendor, webgpuInfoOwnProp, webgpuInfoInstance,
      canvasIdempotent: dataUrl1 === dataUrl2,
      solidPixelClean, audioConsistent, workerResult, geoPerm,
      clientRectsStable, mediaDevicesOk, voicesOk, batteryOk,
      screenFitsWindow: screen.width >= window.outerWidth && screen.height >= window.outerHeight,
    }),
  });
})();
</script>
</body>
</html>`;

async function main() {
  let capturedHeaders = {};
  let blankHeaders = {};
  let resolveReport;
  let resolveBlank;
  const reportPromise = new Promise((r) => { resolveReport = r; });
  const blankPromise = new Promise((r) => { resolveBlank = r; });

  const server = http.createServer((req, res) => {
    if (req.url === '/probe') {
      capturedHeaders = { ...req.headers };
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "worker-src 'self'",
      });
      res.end(PROBE_HTML);
      return;
    }
    if (req.url === '/w.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(WORKER_JS);
      return;
    }
    if (req.url === '/blank') {
      blankHeaders = { ...req.headers };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(BLANK_HTML);
      return;
    }
    if (req.url === '/report' && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200).end('ok');
        resolveReport(JSON.parse(body));
      });
      return;
    }
    if (req.url === '/blank-report' && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200).end('ok');
        resolveBlank(JSON.parse(body));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const probeUrl = `http://127.0.0.1:${port}/probe`;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veil-audit-'));
  const fp = generateStableFingerprint('chromium', 'windows');

  const { context } = await launchChromiumProfile({
    userDataDir: tmpDir,
    fingerprint: fp,
    launchOpts: {},
    geo: {
      ip: '203.0.113.10',
      country: 'DE',
      city: 'Berlin',
      lat: 52.52,
      lon: 13.405,
      timezone: 'Europe/Berlin',
      locale: 'de-DE',
      resolvedAt: Date.now(),
    },
    localProxyUrl: null,
    extensionPaths: [],
    savedTabs: [],
    headless: false,
  });

  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.waitForTimeout(300);
    await page.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const report = await Promise.race([
      reportPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('Audit report timeout')), 15000)),
    ]);

    // Click target="_blank" link to test new-tab CDP race condition
    await page.click('#blank-link');
    const blankReport = await Promise.race([
      blankPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error('Blank tab report timeout')), 15000)),
    ]);

    const uaMajor = report.ua.match(/Chrome\/(\d+)/)?.[1];
    const chMajor = (capturedHeaders['sec-ch-ua'] || '').match(/Google Chrome";v="(\d+)"/)?.[1];
    const expectedGpuVendor = report.webglRenderer?.toLowerCase().includes('nvidia')
      ? 'nvidia'
      : report.webglRenderer?.toLowerCase().includes('amd') ||
        report.webglRenderer?.toLowerCase().includes('radeon')
      ? 'amd'
      : report.webglRenderer?.toLowerCase().includes('apple')
      ? 'apple'
      : 'intel';

    const checks = [
      ['UA major === Sec-CH-UA major', uaMajor && chMajor && uaMajor === chMajor, `${uaMajor} vs ${chMajor}`],
      ['navigator.webdriver === false', report.webdriver === false, String(report.webdriver)],
      ['Zero Symbols leaked on window', report.windowSymbols.length === 0, JSON.stringify(report.windowSymbols)],
      ['Illegal invocation on Navigator/Screen prototypes + no [[Construct]]', report.navIllegalInvocation && report.scrIllegalInvocation && !report.wdHasPrototype, `nav=${report.navIllegalInvocation}, scr=${report.scrIllegalInvocation}, proto=${report.wdHasPrototype}`],
      ['Function.prototype.toString native + clean Error.stack', report.toStringSelf === 'function toString() { [native code] }' && report.toStringStackClean, `stackClean=${report.toStringStackClean}`],
      ['Cross-realm iframe toString() native', report.crossRealmGetParam === 'function getParameter() { [native code] }', report.crossRealmGetParam],
      ['Patched metadata (.name & .length)', report.getParamName === 'getParameter' && report.getParamLen === 1 && report.getImgDataName === 'getImageData' && report.getImgDataLen === 4 && report.hwcGetterName === 'get hardwareConcurrency', `${report.getParamName}(${report.getParamLen}), ${report.getImgDataName}(${report.getImgDataLen})`],
      ['Spoofed GPU & CPU active in MAIN world', report.hwc === fp.navigator.hardwareConcurrency && report.webglRenderer === fp.videoCard.renderer, `hwc=${report.hwc}, gpu=${report.webglRenderer}`],
      ['WebGPU prototype getter + GPUAdapterInfo + vendor match', !report.webgpuInfoOwnProp && report.webgpuInfoInstance && (!report.webgpuVendor || report.webgpuVendor === expectedGpuVendor), `own=${report.webgpuInfoOwnProp}, inst=${report.webgpuInfoInstance}, vendor=${report.webgpuVendor}`],
      ['Canvas toDataURL idempotent + solid known-pixel clean', report.canvasIdempotent && report.solidPixelClean, `idemp=${report.canvasIdempotent}, solid=${report.solidPixelClean}`],
      ['Audio getChannelData === copyFromChannel', report.audioConsistent === true, String(report.audioConsistent)],
      ['CSP worker-src self relative Worker parity + native toString', !report.workerResult?.error && report.workerResult?.hwc === report.hwc && report.workerResult?.mem === report.mem && report.workerResult?.platform === report.platform && report.workerResult?.hwcToString === 'function get hardwareConcurrency() { [native code] }' && (!report.workerResult?.glRenderer || report.workerResult?.glRenderer === report.webglRenderer), JSON.stringify(report.workerResult)],
      ['target="_blank" zero race (headers + stealth on 1st load)', blankReport.webdriver === false && blankReport.hwc === fp.navigator.hardwareConcurrency && String(blankHeaders['accept-language'] || '').startsWith('de-DE,de;q=0.9'), `wd=${blankReport.webdriver}, hwc=${blankReport.hwc}, al=${blankHeaders['accept-language']}`],
      ['Geolocation permission === prompt', report.geoPerm === 'prompt', String(report.geoPerm)],
      ['screen >= window.outer geometry', report.screenFitsWindow === true, String(report.screenFitsWindow)],
      ['Timezone & Accept-Language synced', report.timezone === 'Europe/Berlin' && String(capturedHeaders['accept-language'] || '').startsWith('de-DE,de;q=0.9'), `${report.timezone} | ${capturedHeaders['accept-language']}`],
      ['Stealth v3: ClientRects deterministic & valid DOMRect', report.clientRectsStable === true, String(report.clientRectsStable)],
      ['Stealth v3: MediaDevices spoofed 64-hex IDs', report.mediaDevicesOk === true, String(report.mediaDevicesOk)],
      ['Stealth v3: SpeechVoices OS-consistent (Windows)', report.voicesOk === true, String(report.voicesOk)],
      ['Stealth v3: BatteryManager desktop spoof', report.batteryOk === true, String(report.batteryOk)],
    ];

    let failed = 0;
    console.log('\n=== VeilBrowser Adversarial Live Runtime Audit (20 Checks) ===');
    for (const [name, ok, detail] of checks) {
      console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
      if (!ok) failed++;
    }
    console.log(`=== Result: ${checks.length - failed}/${checks.length} checks passed ===\n`);

    process.exitCode = failed === 0 ? 0 : 1;
  } finally {
    await context.close().catch(() => {});
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

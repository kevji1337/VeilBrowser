/**
 * Live runtime antidetect verification for VeilBrowser (Chromium/Patchright).
 * Runs the probe inside a real <script> tag in the page's MAIN world (exactly like
 * Cloudflare / DataDome / CreepJS / Pixelscan see it, avoiding Patchright's isolated world).
 *
 * Usage: npm test && node scripts/live-audit.js
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { generateStableFingerprint } = require('../out/test/src/core/fingerprint');
const { launchChromiumProfile } = require('../out/test/src/engines/patchright.adapter');

const PROBE_HTML = `<!doctype html>
<html>
<body>
<h1>VeilBrowser Live Audit</h1>
<script>
(async () => {
  const webdriver = navigator.webdriver;
  const ua = navigator.userAgent;
  const uaData = navigator.userAgentData
    ? await navigator.userAgentData.getHighEntropyValues([
        'platform', 'platformVersion', 'architecture', 'fullVersionList'
      ])
    : null;

  const toStringSelf = Function.prototype.toString.toString();
  const iframe = document.createElement('iframe');
  document.body.appendChild(iframe);
  const crossRealmGetParam = iframe.contentWindow.Function.prototype.toString.call(
    WebGLRenderingContext.prototype.getParameter
  );
  const getParamName = WebGLRenderingContext.prototype.getParameter.name;
  const getParamLen = WebGLRenderingContext.prototype.getParameter.length;
  const getImgDataName = CanvasRenderingContext2D.prototype.getImageData.name;
  const getImgDataLen = CanvasRenderingContext2D.prototype.getImageData.length;
  const hwcGetterName = Object.getOwnPropertyDescriptor(
    Navigator.prototype, 'hardwareConcurrency'
  )?.get?.name;
  iframe.remove();

  const glCanvas = document.createElement('canvas');
  const gl = glCanvas.getContext('webgl');
  const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
  const webglVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null;
  const webglRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;

  let webgpuVendor = null;
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      webgpuVendor = adapter?.info?.vendor ?? null;
    }
  } catch {}

  const c = document.createElement('canvas');
  c.width = 200; c.height = 60;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, 200, 60);
  ctx.fillStyle = '#abcdef'; ctx.font = '18px Arial'; ctx.fillText('VeilBrowser Audit', 10, 35);
  const dataUrl1 = c.toDataURL();
  const dataUrl2 = c.toDataURL();

  let audioConsistent = true;
  try {
    const ac = new OfflineAudioContext(1, 256, 44100);
    const buf = ac.createBuffer(1, 256, 44100);
    const ch = buf.getChannelData(0);
    const copy = new Float32Array(256);
    buf.copyFromChannel(copy, 0);
    audioConsistent = ch[0] === copy[0] && ch[32] === copy[32];
  } catch {}

  const workerResult = await new Promise((resolve) => {
    const code = \`
      let glRenderer = null;
      try {
        const oc = new OffscreenCanvas(64, 64);
        const gl = oc.getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        glRenderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
      } catch {}
      postMessage({
        hwc: navigator.hardwareConcurrency,
        mem: navigator.deviceMemory,
        platform: navigator.platform,
        languages: navigator.languages,
        glRenderer
      });
    \`;
    const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    w.onmessage = (e) => { w.terminate(); resolve(e.data); };
    w.onerror = () => resolve({ error: true });
  });

  let geoPerm = null;
  try {
    const p = await navigator.permissions.query({ name: 'geolocation' });
    geoPerm = p.state;
  } catch {}

  await fetch('/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      webdriver, ua, uaData,
      languages: navigator.languages,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      toStringSelf, crossRealmGetParam,
      getParamName, getParamLen, getImgDataName, getImgDataLen, hwcGetterName,
      hwc: navigator.hardwareConcurrency,
      mem: navigator.deviceMemory,
      platform: navigator.platform,
      webglVendor, webglRenderer, webgpuVendor,
      canvasIdempotent: dataUrl1 === dataUrl2,
      audioConsistent, workerResult, geoPerm,
      screenFitsWindow: screen.width >= window.outerWidth && screen.height >= window.outerHeight,
    }),
  });
})();
</script>
</body>
</html>`;

async function main() {
  let capturedHeaders = {};
  let resolveReport;
  const reportPromise = new Promise((r) => {
    resolveReport = r;
  });

  const server = http.createServer((req, res) => {
    if (req.url === '/probe') {
      capturedHeaders = { ...req.headers };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PROBE_HTML);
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
      ['Function.prototype.toString.toString() native', report.toStringSelf === 'function toString() { [native code] }', report.toStringSelf],
      ['Cross-realm iframe toString() native', report.crossRealmGetParam === 'function getParameter() { [native code] }', report.crossRealmGetParam],
      ['Patched metadata (.name & .length)', report.getParamName === 'getParameter' && report.getParamLen === 1 && report.getImgDataName === 'getImageData' && report.getImgDataLen === 4 && report.hwcGetterName === 'get hardwareConcurrency', `${report.getParamName}(${report.getParamLen}), ${report.getImgDataName}(${report.getImgDataLen}), ${report.hwcGetterName}`],
      ['Spoofed GPU & CPU active in MAIN world', report.hwc === fp.navigator.hardwareConcurrency && report.webglRenderer === fp.videoCard.renderer, `hwc=${report.hwc} (expected ${fp.navigator.hardwareConcurrency}), gpu=${report.webglRenderer}`],
      ['WebGPU vendor === WebGL vendor', !report.webgpuVendor || report.webgpuVendor === expectedGpuVendor, `WebGPU=${report.webgpuVendor} vs WebGL=${expectedGpuVendor}`],
      ['Canvas toDataURL idempotent', report.canvasIdempotent === true, String(report.canvasIdempotent)],
      ['Audio getChannelData === copyFromChannel', report.audioConsistent === true, String(report.audioConsistent)],
      ['Worker hwc/mem/platform/GPU === main thread', report.workerResult?.hwc === report.hwc && report.workerResult?.mem === report.mem && report.workerResult?.platform === report.platform && (!report.workerResult?.glRenderer || report.workerResult?.glRenderer === report.webglRenderer), JSON.stringify(report.workerResult)],
      ['Geolocation permission === prompt (not pre-granted)', report.geoPerm === 'prompt', String(report.geoPerm)],
      ['screen >= window.outer geometry', report.screenFitsWindow === true, String(report.screenFitsWindow)],
      ['Timezone synced (Europe/Berlin)', report.timezone === 'Europe/Berlin', report.timezone],
      ['Accept-Language header synced', String(capturedHeaders['accept-language'] || '').startsWith('de-DE,de;q=0.9'), String(capturedHeaders['accept-language'])],
    ];

    let failed = 0;
    console.log('\n=== VeilBrowser Live Runtime Antidetect Audit (MAIN World) ===');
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

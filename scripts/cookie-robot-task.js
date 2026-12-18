/**
 * Built-in Cookie Robot task executed inside runner-entry.ts (mode='script').
 * Visits warmup URLs with human-like scrolling, dwell time, and common cookie-banner clicks.
 */
const CONSENT_SELECTORS = [
  'button:has-text("Accept all")',
  'button:has-text("Accept All")',
  'button:has-text("Allow all")',
  'button:has-text("I agree")',
  'button:has-text("Accept cookies")',
  'button:has-text("Принять все")',
  'button:has-text("Принять")',
  '#onetrust-accept-btn-handler',
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

module.exports = async function runCookieRobot({ page, profile, params }) {
  const urls = Array.isArray(params?.urls) ? [...params.urls] : [];
  const minDwellSec = Math.max(2, Number(params?.minDwellSec || 5));
  const maxDwellSec = Math.max(minDwellSec, Number(params?.maxDwellSec || 12));
  const shuffle = params?.shuffle !== false;

  if (shuffle) {
    for (let i = urls.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [urls[i], urls[j]] = [urls[j], urls[i]];
    }
  }

  console.log(`[cookie-robot] Starting warmup for "${profile.name}" (${urls.length} sites)`);

  for (let i = 0; i < urls.length; i++) {
    const raw = String(urls[i] || '').trim();
    if (!raw) continue;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      console.log(`[cookie-robot] [${i + 1}/${urls.length}] Visiting ${url}`);
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForTimeout(randInt(1000, 2200));

      // Best-effort cookie consent banner click
      for (const sel of CONSENT_SELECTORS) {
        try {
          const btn = page.locator(sel).first();
          if (await btn.isVisible({ timeout: 300 })) {
            await btn.click({ timeout: 1000 }).catch(() => {});
            break;
          }
        } catch {
          // ignore
        }
      }

      // Human-like step scrolling
      const steps = randInt(3, 6);
      const dwellMs = randInt(minDwellSec * 1000, maxDwellSec * 1000);
      const stepDelay = Math.max(400, Math.floor(dwellMs / steps));
      for (let s = 0; s < steps; s++) {
        const deltaY = randInt(180, 520) * (s === steps - 1 ? -1 : 1);
        await page.mouse.wheel(0, deltaY).catch(() => {});
        await page.waitForTimeout(stepDelay);
      }
    } catch (err) {
      console.log(`[cookie-robot] Skipped ${url}: ${err?.message || err}`);
    }
  }

  console.log(`[cookie-robot] Finished warmup for "${profile.name}"`);
};

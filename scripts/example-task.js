/**
 * Пример скрипта-задачи для автоматизации внутри профиля (работает и для Chromium, и для Camoufox).
 * Запуск через локальный API:
 *   POST http://127.0.0.1:3456/api/profiles/<PROFILE_ID>/run-script
 *   { "scriptPath": "./scripts/example-task.js", "params": { "url": "https://browserleaks.com/ip" } }
 */
module.exports = async function run({ page, profile, params }) {
  const url = (params && params.url) || 'https://browserleaks.com/ip';
  console.log(`[example-task] Профиль "${profile.name}" открывает ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);
  console.log(`[example-task] Заголовок страницы: ${await page.title()}`);
};

const base = require('@playwright/test');
const fs = require('fs');
const { TestContext } = require('./testContext');
const { STORAGE_STATE_PATH } = require('../utils/config');
const { capture } = require('../utils/screenshotUtils');

if (!fs.existsSync(STORAGE_STATE_PATH)) {
  // eslint-disable-next-line no-console
  console.warn(
    `\n[testContexts/baseTest] No captured session found at ${STORAGE_STATE_PATH}.\n` +
      `Run "npm run auth:login", complete the Microsoft sign-in once, then re-run the suite.\n`
  );
}

/**
 * Extends the base Playwright test with:
 *  - `pages`: a TestContext bundling every page object against the current page.
 *  - automatic full-page screenshot into screenshots/ on failure (in addition to
 *    Playwright's own trace/video artifacts, configured in playwright.config.js).
 */
const test = base.test.extend({
  pages: async ({ page }, use, testInfo) => {
    // The app rate-limits each user (300 requests / minute, seen 2026-11-23): a 429 can
    // leave a Save or Move silently undone, so every one is recorded on the test.
    const limited = [];
    page.on('response', (res) => { if (res.status() === 429) limited.push(new URL(res.url()).pathname); });
    // Seen in the 2026-12-04 traces: ~99% of those 429s were Next.js link prefetches ("?_rsc=",
    // header next-router-prefetch: 1) of every visible link — /soa, /cod, the sidebar screens and
    // each receipt row's /ar/matching/<id> — burning the per-user budget while a test only reads a
    // list. Prefetches are an optimisation only (a click fetches the page itself), so drop them.
    await page.route((url) => url.searchParams.has('_rsc'), (route) => (
      route.request().headers()['next-router-prefetch'] ? route.abort() : route.fallback()
    ));
    // Seen live 2026-12-04 (specs 23, 24): a navigation can land on the bare "Too many requests
    // this minute (limit 300). Retry in <n>s." page. Every goto / reload waits that out and retries.
    for (const method of ['goto', 'reload']) {
      const original = page[method].bind(page);
      page[method] = async (...args) => {
        let response = await original(...args);
        for (let attempt = 0; attempt < 4 && response && response.status() === 429; attempt++) {
          const body = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
          const m = body.match(/retry in (\d+)\s*s/i);
          await page.waitForTimeout(((m ? Number(m[1]) : 15) + 3) * 1000);
          response = await original(...args);
        }
        return response;
      };
    }
    await use(new TestContext(page));
    if (limited.length) testInfo.annotations.push({ type: 'rateLimited', description: `${limited.length} request(s) rejected with HTTP 429: ${[...new Set(limited)].slice(0, 5).join(', ')}` });
  },
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await capture(page, `FAILED_${testInfo.titlePath.join('_')}`).catch(() => {});
  }
});

module.exports = { test, expect: base.expect };

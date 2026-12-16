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
  pages: async ({ page }, use) => {
    await use(new TestContext(page));
  },
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await capture(page, `FAILED_${testInfo.titlePath.join('_')}`).catch(() => {});
  }
});

module.exports = { test, expect: base.expect };

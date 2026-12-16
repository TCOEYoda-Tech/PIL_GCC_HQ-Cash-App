const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { ExceptionsPage } = require('./pages/ExceptionsPage');
const exceptionsData = require('./testData/exceptionsData');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * From the Dashboard: clicks "Review exceptions", validates the Exceptions &
 * Collaboration page opens with the "All exceptions" total and every
 * category's individual count, and confirms the segregation is internally
 * consistent — the sum of the category counts must equal the "All
 * exceptions" total (every exception is filed under exactly one category).
 *
 * Reuses the real framework's DashboardPage + ExceptionsPage.
 *
 * Run with: node validate-review-exceptions-segregation.js
 * Requires a captured session (npm run auth:login).
 */
const CATEGORY_LABELS = exceptionsData.categories.filter((label) => label !== 'All Exceptions');

(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);
  const exceptions = new ExceptionsPage(page);

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    console.log('Clicking "Review exceptions"...');
    await dashboard.goToReviewExceptions();

    await exceptions.expectLoaded();
    assert.match(page.url(), /\/exceptions/i, `Expected to land on the exceptions route, got: ${page.url()}`);
    console.log(`PASS: landed on Exceptions & Collaboration (${page.url()}).`);

    const panelVisible = await exceptions.categoryPanel.isVisible().catch(() => false);
    assert.ok(panelVisible, 'Exception category panel is not visible.');
    console.log('PASS: category panel is visible.');

    const allExceptionsCount = await exceptions.getCategoryCount(exceptions.allExceptionsCategory);
    assert.ok(Number.isFinite(allExceptionsCount), `"All exceptions" count is not a valid number: ${allExceptionsCount}`);
    console.log(`"All exceptions" total: ${allExceptionsCount}`);

    console.log('\nReading each category count:');
    const categoryCounts = {};
    for (const label of CATEGORY_LABELS) {
      const count = await exceptions.getCategoryCount(exceptions.categoryItem(label));
      assert.ok(Number.isFinite(count), `"${label}" count is not a valid number: ${count}`);
      categoryCounts[label] = count;
      console.log(`  ${label}: ${count}`);
    }

    const sumOfCategories = Object.values(categoryCounts).reduce((a, b) => a + b, 0);
    console.log(`\nSum of all ${CATEGORY_LABELS.length} category counts: ${sumOfCategories}`);
    console.log(`"All exceptions" total:            ${allExceptionsCount}`);

    assert.strictEqual(
      sumOfCategories,
      allExceptionsCount,
      `Segregation mismatch: category counts sum to ${sumOfCategories} but "All exceptions" shows ${allExceptionsCount}. ` +
        `Either an exception is uncategorized/double-counted, or one is filed under more than one category.`
    );
    console.log('\nPASS: category segregation is consistent — every exception is accounted for in exactly one category.');
  } catch (error) {
    console.error(`\nFAIL: ${error.message}`);
    exitCode = 1;
  }

  await browser.close();
  process.exit(exitCode);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

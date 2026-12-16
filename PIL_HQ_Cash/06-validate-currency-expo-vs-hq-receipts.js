const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');

/**
 * Standalone validation script — NOT part of the automated test suite.
 *
 * The "Currency exposure" bars (formerly inside the "Match accuracy" card)
 * were removed from the Dashboard — confirmed live 2026-10-19 and by the
 * business on 2026-10-21. This script now verifies the removal: the card is
 * gone, while the Dashboard still shows its 8 KPI cards and the HQ receipts
 * grid the exposure used to summarise.
 *
 * (Before the removal it checked that each currency's exposure equalled the
 * sum of the HQ receipts grid amounts — see git history.)
 *
 * Run with: node 06-validate-currency-expo-vs-hq-receipts.js
 * Requires a captured session (npm run auth:login).
 */
const KPI_LABELS = [
  /total bank transactions/i,
  /credit transactions/i,
  /debits? eliminated/i,
  // 18-Nov-2026 tiles
  /\bar receipts/i,
  /unapplied receipts/i,
  /unidentified with reference/i,
  /unidentified without reference/i,
  /non-ar receipts/i,
  /identified receipts/i,
  /exceptions cleared/i,
  /pending exceptions/i,
];

(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);

  const check = async (label, fn) => {
    try {
      await fn();
      console.log(`PASS: ${label}`);
    } catch (error) {
      console.log(`FAIL: ${label}\n      ${error.message}`);
      exitCode = 1;
    }
  };

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    await check('The removed "Currency exposure" / "Match accuracy" card is not shown', async () => {
      const count = await page.getByText(/currency exposure|match accuracy/i).count();
      assert.strictEqual(count, 0, `Found ${count} "Currency exposure" / "Match accuracy" element(s).`);
    });

    await check(`All ${KPI_LABELS.length} KPI cards are still shown`, async () => {
      const main = await page.locator('main').innerText();
      const missing = KPI_LABELS.filter((label) => !label.test(main));
      assert.strictEqual(missing.length, 0, `Missing KPI card(s): ${missing.join(', ')}.`);
    });

    // the "HQ receipts" grid is titled "AR receipts" since 18-Nov
    await check('The AR receipts grid is still shown', async () => {
      assert.ok(await page.getByText(/^ar receipts$/i).last().isVisible(), 'The AR receipts grid is missing.');
      assert.ok(await page.locator('.ant-table').count(), 'No receipts table on the Dashboard.');
    });
  } catch (error) {
    console.log(`FAIL: Script error\n      ${error.message}`);
    exitCode = 1;
  }

  await browser.close();
  process.exit(exitCode);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

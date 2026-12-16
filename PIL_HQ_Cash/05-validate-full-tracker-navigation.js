const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { today, daysAgo } = require('./utils/dateUtils');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * From the Dashboard: clicks "Open full tracker", validates the Cash Inflow
 * Tracker grid is populated with a real, complete receipt list (every row
 * has a non-empty Receipt ID — no blank/broken rows), then navigates back
 * to Dashboard via the sidebar and confirms it lands there successfully.
 *
 * Reuses the real framework's DashboardPage + CashInflowTrackerPage.
 *
 * Run with: node validate-full-tracker-navigation.js
 * Requires a captured session (npm run auth:login).
 */
(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);
  const tracker = new CashInflowTrackerPage(page);

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    console.log('Clicking "Open full tracker"...');
    await dashboard.goToFullTracker();

    await tracker.expectLoaded();
    assert.match(page.url(), /\/tracker/i, `Expected to land on the tracker route, got: ${page.url()}`);
    console.log(`PASS: landed on Cash Inflow Tracker (${page.url()}).`);

    // The tracker opens on a yesterday-today window; on a day with no bank
    // statement (e.g. a weekend) it shows the "No transactions match this
    // filter" empty state instead of a grid (seen 2026-10-25). Widen to the
    // last 90 days so the receipt-list checks run against real data.
    await tracker.applyDateFilter(daysAgo(90), today());
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    console.log(`Date range widened to ${daysAgo(90)} – ${today()}.`);

    // An empty app (e.g. after Settings → "Clear Database") renders the
    // empty-state text instead of a grid — say so plainly (seen 2026-10-25:
    // 0 transactions over a full year) rather than "grid is not visible".
    const emptyState = page.getByText(/no transactions match this filter/i);
    if (await emptyState.isVisible().catch(() => false)) {
      throw new Error(`The app has no Cash Inflow Tracker transactions for ${daysAgo(90)} – ${today()} (empty state shown) — seed the bank statement data, then re-run.`);
    }
    await assertVisible(tracker.grid, 'Cash Inflow Tracker grid');
    console.log('PASS: grid is visible.');

    const rowCount = await tracker.gridRows.count();
    assert.ok(rowCount > 0, 'Cash Inflow Tracker grid has zero receipt rows — expected at least one.');
    console.log(`PASS: grid contains ${rowCount} receipt row(s).`);

    // Receipt-list validation is independent of the navigate-back step below —
    // a data-quality problem here shouldn't stop us from also verifying
    // navigation still works.
    try {
      console.log('Validating every row has a non-empty Receipt ID (first column)...');
      const receiptIds = [];
      for (let i = 0; i < rowCount; i++) {
        const firstCellText = (await tracker.gridRows.nth(i).locator('td').first().innerText()).trim();
        assert.ok(firstCellText.length > 0, `Row ${i} has an empty Receipt ID cell — grid is not fully populated.`);
        receiptIds.push(firstCellText);
      }
      console.log(`PASS: all ${rowCount} rows have a non-empty Receipt ID.`);
      console.log(`Receipt IDs: ${receiptIds.join(', ')}`);

      const duplicates = receiptIds.filter((id, i) => receiptIds.indexOf(id) !== i);
      assert.strictEqual(duplicates.length, 0, `Found duplicate Receipt ID(s) in the list: ${[...new Set(duplicates)].join(', ')}`);
      console.log(`PASS: all ${rowCount} Receipt IDs are unique.`);
    } catch (error) {
      console.error(`FAIL (receipt-list check): ${error.message}`);
      exitCode = 1;
    }

    console.log('\nClicking "Dashboard" in the sidebar to navigate back...');
    await tracker.goToDashboard();

    await dashboard.expectLoaded();
    assert.match(page.url(), /\/ar\/?$/i, `Expected to be back on the Dashboard route, got: ${page.url()}`);
    console.log(`PASS: back on Dashboard (${page.url()}).`);

    console.log(
      exitCode === 0
        ? '\nAll validations passed: Open full tracker -> receipt list populated -> back to Dashboard.'
        : '\nNavigation to/from the tracker works, but the receipt-list check above failed — see FAIL line.'
    );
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

async function assertVisible(locator, label) {
  const visible = await locator.isVisible().catch(() => false);
  assert.ok(visible, `${label} is not visible.`);
}

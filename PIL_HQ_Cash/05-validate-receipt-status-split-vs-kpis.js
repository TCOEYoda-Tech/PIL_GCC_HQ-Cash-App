const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Cross-checks the "Receipt status split" donut (Matched / Needs review /
 * Exception) against the Dashboard's KPI cards (2026-10-21 build):
 *
 *   - Matched + Needs review + Exception == the donut's own total
 *     (business rule: Total = HQ (Matched) + Exception)
 *   - that total <= "HQ Receipts" KPI — Rejected HQ receipts are left out
 *   - Matched >= "Auto Matched" KPI — "Matched" also counts manual approvals
 *   - Exception count <= "Pending Exceptions" KPI (a subset relationship)
 *   - the removed "Match accuracy" card stays gone (change request #1)
 *
 * Reuses the real framework's DashboardPage.
 *
 * Run with: node validate-receipt-status-split-vs-kpis.js
 * Requires a captured session (npm run auth:login).
 */
(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    // 18-Nov-2026: the "Receipt status split" donut became the "AR receipts Categories" panel
    // (Identified, Exceptions Cleared, Unapplied, Over / Short / WHT / Bank charge, UnIdentified with /
    // without reference); "HQ Receipts" is "AR receipts", "Auto Matched" is "Identified receipts".
    const split = await dashboard.getCategoriesSplit();
    console.log(`AR receipts Categories: total=${split.total}, ${JSON.stringify(split.items)}`);
    assert.ok(Number.isFinite(split.total) && Object.keys(split.items).length > 0, `Categories panel did not parse: ${JSON.stringify(split)}`);
    const tile = async (label) => Number((await dashboard.getKpiValue(dashboard.kpiCard(label))).replace(/,/g, ''));
    const credit = await tile('Credit transactions');
    const ar = await tile('AR receipts');
    const identified = await tile('Identified receipts');
    const cleared = await tile('Exceptions Cleared');
    const pending = await tile('Pending exceptions');
    console.log(`KPIs: Credit=${credit}, AR receipts=${ar}, Identified=${identified}, Exceptions Cleared=${cleared}, Pending exceptions=${pending}`);

    console.log('\n--- Validations ---');
    const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
    assert.strictEqual(sum, split.total, `Panel entries add up to ${sum}, its total is ${split.total}.`);
    console.log('PASS: the panel entries add up to its own total.');

    assert.strictEqual(split.total, credit, `Panel total (${split.total}) != Credit transactions (${credit}).`);
    console.log(`PASS: panel total (${split.total}) equals Credit transactions (${credit}).`);

    const arSum = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
    assert.strictEqual(arSum, ar, `AR categories add up to ${arSum}, AR receipts tile ${ar}.`);
    console.log(`PASS: AR categories (${arSum}) equal the AR receipts tile.`);

    const item = (re) => Object.entries(split.items).find(([k]) => re.test(k))?.[1];
    assert.strictEqual(item(/^identified receipts$/i), identified, `Panel "Identified receipts" ${item(/^identified receipts$/i)} != tile ${identified}.`);
    assert.strictEqual(item(/^exceptions cleared$/i), cleared, `Panel "Exceptions Cleared" ${item(/^exceptions cleared$/i)} != tile ${cleared}.`);
    console.log('PASS: Identified receipts and Exceptions Cleared match their tiles.');

    assert.strictEqual(await page.getByText(/match accuracy|currency exposure/i).count(), 0, 'The removed "Match accuracy" / "Currency exposure" card is shown.');
    console.log('PASS: the removed "Match accuracy" card is not shown.');

    assert.ok(pending <= credit - identified, `Pending exceptions (${pending}) exceed the credits not identified (${credit - identified}).`);
    console.log(`PASS: Pending exceptions (${pending}) is within the credits not identified (${credit - identified}).`);

    console.log('\nAll validations passed — AR receipts Categories is consistent with the Dashboard KPIs.');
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

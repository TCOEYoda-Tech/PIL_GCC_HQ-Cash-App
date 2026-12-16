const assert = require('assert');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { today, daysAgo } = require('./utils/dateUtils');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Cash Inflow Tracker equivalent of validate-dashboard-date-range.js: sets
 * the From/To date pickers, clicks "Apply", and validates that both the
 * date inputs themselves and the receipt list actually reflect the newly
 * selected range — not just that the page didn't error.
 *
 * Sweeps a narrow window (today only) and a wide window (90 days back) and
 * checks monotonicity (wider window >= narrower window's row count, and
 * every Receipt ID seen in the narrow window also appears in the wide one)
 * rather than hardcoded counts, since this dataset is live and changes
 * between runs (confirmed repeatedly tonight).
 *
 * Reuses the real framework's CashInflowTrackerPage + dateUtils.
 *
 * Run with: node validate-dashboard-date-range_002.js
 * Requires a captured session (npm run auth:login).
 */
const TRACKER_URL = `${BASE_URL}/ar/tracker`;

async function readState(page, tracker) {
  const fromValue = await tracker.fromDateInput.inputValue();
  const toValue = await tracker.toDateInput.inputValue();
  const rows = await tracker.getRowsData();
  return { fromValue, toValue, rows, receiptIds: rows.map((r) => r.Receipt) };
}

(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const tracker = new CashInflowTrackerPage(page);

  try {
    await page.goto(TRACKER_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await tracker.expectLoaded();
    console.log('On Cash Inflow Tracker.');

    // ---- Narrow window: today only ----
    const narrowFrom = today();
    const narrowTo = today();
    console.log(`\n=== Narrow window: From ${narrowFrom} To ${narrowTo} ===`);
    await tracker.applyDateFilter(narrowFrom, narrowTo);
    await page.waitForTimeout(1000);
    const narrow = await readState(page, tracker);
    console.log(`Date inputs after Apply: From="${narrow.fromValue}" To="${narrow.toValue}"`);
    console.log(`Rows: ${narrow.rows.length} — Receipt IDs: ${narrow.receiptIds.join(', ') || '(none)'}`);

    assert.strictEqual(narrow.fromValue, narrowFrom, `From date input "${narrow.fromValue}" does not equal the requested "${narrowFrom}".`);
    console.log('PASS: From date input reflects the requested date.');

    // ---- Wide window: last 90 days ----
    const wideFrom = daysAgo(90);
    const wideTo = today();
    console.log(`\n=== Wide window: From ${wideFrom} To ${wideTo} ===`);
    await tracker.applyDateFilter(wideFrom, wideTo);
    await page.waitForTimeout(1000);
    const wide = await readState(page, tracker);
    console.log(`Date inputs after Apply: From="${wide.fromValue}" To="${wide.toValue}"`);
    console.log(`Rows: ${wide.rows.length} — Receipt IDs: ${wide.receiptIds.join(', ') || '(none)'}`);

    console.log('\n--- Validations ---');

    assert.notStrictEqual(wide.fromValue, narrow.fromValue, 'From date input did not change between the narrow and wide window.');
    console.log('PASS: From date input changed between the two windows.');

    assert.ok(
      wide.rows.length >= narrow.rows.length,
      `Wide window (${wide.rows.length} rows) has FEWER rows than the narrow window (${narrow.rows.length}) — a wider date range should never show less data.`
    );
    console.log(`PASS: wide window (${wide.rows.length} rows) >= narrow window (${narrow.rows.length} rows).`);

    const missing = narrow.receiptIds.filter((id) => !wide.receiptIds.includes(id));
    assert.strictEqual(
      missing.length,
      0,
      `Receipt(s) [${missing.join(', ')}] appeared in the narrow window but are missing from the wider window that should fully contain it.`
    );
    console.log('PASS: every receipt visible in the narrow window is also present in the wide window.');

    console.log('\nAll validations passed — Cash Inflow Tracker date range filtering is consistent.');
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

const { test, expect } = require('../testContexts/baseTest');
const { today, daysAgo } = require('../utils/dateUtils');
const { AR_URL } = require('../utils/config');
const logger = require('../utils/logger');

/**
 * From the Dashboard: clicks "Open full tracker", validates the Cash Inflow
 * Tracker grid is populated with a real, complete receipt list (every row
 * has a non-empty Receipt ID — no blank/broken rows), then navigates back
 * to Dashboard via the sidebar and confirms it lands there successfully.
 *
 * Ported from the standalone validate-full-tracker-navigation.js script
 * into a real test.describe()/test() so this module's PASS/FAIL shows up
 * in the scheduler's Excel report the same way every other module does.
 */
test.describe('Full Tracker Navigation', () => {
  test('navigates Dashboard -> full Cash Inflow Tracker -> back to Dashboard, validating the receipt list along the way', async ({ pages }) => {
    const results = [];

    async function check(label, fn) {
      try {
        await fn();
        results.push({ label, status: 'PASS' });
        logger.info(`PASS: ${label}`);
        return true;
      } catch (error) {
        results.push({ label, status: 'FAIL', error: error.message });
        logger.error(`FAIL: ${label} -> ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }

    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.dashboard.expectLoaded();
    logger.info('On Dashboard.');

    logger.step('Clicking "Open full tracker"...');
    await pages.dashboard.goToFullTracker();

    await pages.cashInflowTracker.expectLoaded();
    expect(pages.page.url(), `Expected to land on the tracker route, got: ${pages.page.url()}`).toMatch(/\/tracker/i);
    logger.info(`PASS: landed on Cash Inflow Tracker (${pages.page.url()}).`);

    // The tracker opens on a yesterday-today window, usually empty (no grid,
    // just an empty-state panel) — confirmed live 2026-10-19. Widen it so
    // the grid checks below have real rows.
    await pages.cashInflowTracker.applyDateFilter(daysAgo(365), today());

    const gridVisible = await pages.cashInflowTracker.grid.isVisible().catch(() => false);
    expect(gridVisible, 'Cash Inflow Tracker grid is not visible.').toBe(true);
    logger.info('PASS: grid is visible.');

    const rowCount = await pages.cashInflowTracker.gridRows.count();
    expect(rowCount > 0, 'Cash Inflow Tracker grid has zero receipt rows — expected at least one.').toBe(true);
    logger.info(`PASS: grid contains ${rowCount} receipt row(s).`);

    // Receipt-list validation is independent of the navigate-back step below —
    // a data-quality problem here shouldn't stop us from also verifying
    // navigation still works.
    const receiptIdsCheckPassed = await check('every Cash Inflow Tracker row has a non-empty, unique Receipt ID', async () => {
      logger.info('Validating every row has a non-empty Receipt ID (first column)...');
      const receiptIds = [];
      for (let i = 0; i < rowCount; i++) {
        const firstCellText = (await pages.cashInflowTracker.gridRows.nth(i).locator('td').first().innerText()).trim();
        if (firstCellText.length === 0) throw new Error(`Row ${i} has an empty Receipt ID cell — grid is not fully populated.`);
        receiptIds.push(firstCellText);
      }
      logger.info(`PASS: all ${rowCount} rows have a non-empty Receipt ID.`);
      logger.info(`Receipt IDs: ${receiptIds.join(', ')}`);

      const duplicates = receiptIds.filter((id, i) => receiptIds.indexOf(id) !== i);
      if (duplicates.length !== 0) throw new Error(`Found duplicate Receipt ID(s) in the list: ${[...new Set(duplicates)].join(', ')}`);
      logger.info(`PASS: all ${rowCount} Receipt IDs are unique.`);
    });

    logger.step('Clicking "Dashboard" in the sidebar to navigate back...');
    await pages.cashInflowTracker.goToDashboard();

    await pages.dashboard.expectLoaded();
    expect(pages.page.url(), `Expected to be back on the Dashboard route, got: ${pages.page.url()}`).toMatch(/\/ar\/?$/i);
    logger.info(`PASS: back on Dashboard (${pages.page.url()}).`);

    logger.info(
      receiptIdsCheckPassed
        ? 'All validations passed: Open full tracker -> receipt list populated -> back to Dashboard.'
        : 'Navigation to/from the tracker works, but the receipt-list check above failed — see FAIL line.'
    );
  });
});

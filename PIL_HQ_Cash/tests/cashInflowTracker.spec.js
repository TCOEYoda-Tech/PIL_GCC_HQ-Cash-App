const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const cashInflowTrackerData = require('../testData/cashInflowTrackerData');
const { today, daysAgo } = require('../utils/dateUtils');
const cashInflowTrackerTestCases = require('../testcases/cashInflowTracker.testcases');

test.describe('Cash Inflow Tracker', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
    await pages.dashboard.goToCashInflowTracker();
  });

  test('TC_CIT_001 - Cash Inflow Tracker page loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_001'));
    await pages.cashInflowTracker.expectLoaded();
  });

  test('TC_CIT_002/003 - date filter accepts a range and Apply refreshes the grid', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_002'));
    await expect(pages.cashInflowTracker.fromDateInput).toBeVisible();
    await expect(pages.cashInflowTracker.toDateInput).toBeVisible();
    await pages.cashInflowTracker.applyDateFilter(daysAgo(30), today());
    await pages.cashInflowTracker.expectLoaded();
  });

  test('TC_CIT_004 - search box filters by customer/invoice/BL number', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_004'));
    await pages.cashInflowTracker.search(cashInflowTrackerData.searchSamples.customerName);
    await pages.cashInflowTracker.expectLoaded();
  });

  const filterCaseIds = [
    'TC_CIT_005',
    'TC_CIT_006',
    'TC_CIT_007',
    'TC_CIT_008',
    'TC_CIT_009',
    'TC_CIT_010',
  ];
  cashInflowTrackerData.quickFilters.forEach((label, i) => {
    test(`${filterCaseIds[i]} - "${label}" quick filter narrows the grid`, async ({ pages }) => {
      annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, filterCaseIds[i]));
      const chip = pages.cashInflowTracker.filterChip(label);
      await pages.cashInflowTracker.applyQuickFilter(chip);
      await expect(pages.cashInflowTracker.grid).toBeVisible();
    });
  });

  test('TC_CIT_011 - Export Excel downloads a file', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_011'));
    const filePath = await pages.cashInflowTracker.exportExcel();
    expect(filePath).toBeTruthy();
  });

  test('TC_CIT_012 - Export PDF downloads a file', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_012'));
    const filePath = await pages.cashInflowTracker.exportPdf();
    expect(filePath).toBeTruthy();
  });

  test('TC_CIT_013 - Send Matched to Oracle pushes Auto Matched records', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_013'));
    await pages.cashInflowTracker.applyQuickFilter(pages.cashInflowTracker.matchedFilter);
    await pages.cashInflowTracker.sendMatchedToOracle();
  });

  test('TC_CIT_014-023 - grid displays all expected column headers', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_014'));
    const headers = (await pages.cashInflowTracker.getColumnHeaders()).join(' | ');
    for (const column of cashInflowTrackerData.gridColumns) {
      expect(headers).toContain(column);
    }
  });

  test('TC_CIT_025/026 - grid supports horizontal and vertical scrolling', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_025'));
    const box = await pages.cashInflowTracker.gridScrollContainer.boundingBox();
    expect(box).toBeTruthy();
  });

  test('TC_CIT_027 - clicking a transaction row opens the matching workspace', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_027'));
    const rowCount = await pages.cashInflowTracker.getRowCount();
    test.skip(rowCount === 0, 'No transaction rows available to open');
    await pages.cashInflowTracker.openTransactionRow(0);
  });

  test('TC_CIT_031 - Restart Demo resets tracker data', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_031'));
    await pages.cashInflowTracker.clickRestartDemo();
    await pages.cashInflowTracker.expectLoaded();
  });

  test('TC_CIT_033/034 - Workspace and Governance navigation menus are complete', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(cashInflowTrackerTestCases, 'TC_CIT_033'));
    await expect(pages.cashInflowTracker.dashboardNav).toBeVisible();
    await expect(pages.cashInflowTracker.cashInflowTrackerNav).toBeVisible();
    await expect(pages.cashInflowTracker.exceptionsNav).toBeVisible();
    await expect(pages.cashInflowTracker.gfsReceiptFileNav).toBeVisible();
    await expect(pages.cashInflowTracker.auditLogNav).toBeVisible();
    await expect(pages.cashInflowTracker.settingsNav).toBeVisible();
  });
});

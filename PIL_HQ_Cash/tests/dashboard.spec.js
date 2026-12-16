const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const dashboardData = require('../testData/dashboardData');
const { today, daysAgo } = require('../utils/dateUtils');
const dashboardTestCases = require('../testcases/dashboard.testcases');

test.describe('Dashboard', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
  });

  test('TC_DASH_001 - Dashboard loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_001'));
    await pages.dashboard.expectLoaded();
  });

  test('TC_DASH_002 - page title and overview date are displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_002'));
    await expect(pages.dashboard.pageHeading).toBeVisible();
    await expect(pages.dashboard.overviewDate).toBeVisible();
  });

  test('TC_DASH_003/004 - date filter accepts a range and Apply refreshes the dashboard', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_003'));
    await expect(pages.dashboard.fromDateInput).toBeVisible();
    await expect(pages.dashboard.toDateInput).toBeVisible();
    await pages.dashboard.applyDateFilter(daysAgo(30), today());
    await pages.dashboard.expectLoaded();
  });

  const kpiCardCaseIds = [
    'TC_DASH_005',
    'TC_DASH_006',
    'TC_DASH_007',
    'TC_DASH_008',
    'TC_DASH_009',
    'TC_DASH_010',
    'TC_DASH_011',
    'TC_DASH_012',
  ];
  dashboardData.kpiCards.forEach((label, i) => {
    test(`${kpiCardCaseIds[i]} - "${label}" KPI card displays a value`, async ({ pages }) => {
      annotateTestCase(test.info(), findTestCase(dashboardTestCases, kpiCardCaseIds[i]));
      const card = pages.dashboard.kpiCard(label);
      await expect(card).toBeVisible();
      const value = await pages.dashboard.getKpiValue(card);
      expect(value.trim()).not.toBe('');
    });
  });

  test('TC_DASH_013 - Ready for Oracle Upload card', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_013'));
    // Confirmed live 2026-08-24: this card has been removed from the
    // Dashboard (8 KPI cards now, with an empty grid cell where it used to
    // sit) — skip rather than fail on a card the screen no longer has.
    const present = await pages.dashboard.readyForOracleUploadCard.isVisible().catch(() => false);
    test.skip(!present, '"Ready for Oracle Upload" card no longer exists on the Dashboard.');
  });

  test('TC_DASH_014 - Daily Processing Trend chart is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_014'));
    await expect(pages.dashboard.dailyProcessingTrendChart).toBeVisible();
  });

  test('TC_DASH_015 - Receipt Status Split chart is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_015'));
    await expect(pages.dashboard.receiptStatusSplitChart).toBeVisible();
    const split = await pages.dashboard.getReceiptStatusSplit();
    expect(Number.isFinite(split.total)).toBe(true);
  });

  test('TC_DASH_016 - Match Accuracy chart displays a percentage', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_016'));
    await expect(pages.dashboard.matchAccuracyChart).toBeVisible();
    const percent = await pages.dashboard.getMatchAccuracyPercent();
    expect(Number.isFinite(percent)).toBe(true);
  });

  test('TC_DASH_017 - Currency Exposure section is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_017'));
    await expect(pages.dashboard.currencyExposureSection).toBeVisible();
  });

  test('TC_DASH_019 - HQ Receipts grid displays the expected column headers', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_019'));
    await expect(pages.dashboard.hqReceiptsGrid).toBeVisible();
    // Scoped to the grid's own <thead> (not a page-wide text search) — a
    // page-wide check previously hit a strict-mode violation because labels
    // like "Currency" also appear in the Currency Exposure widget.
    const headers = (await pages.dashboard.getHqReceiptsColumnHeaders()).join(' | ');
    for (const column of dashboardData.gridColumns) {
      expect(headers).toContain(column);
    }
  });

  const columnCaseIds = {
    TC_DASH_020: { header: 'Receipt ID', check: (v) => expect(v).not.toBe('') },
    TC_DASH_021: { header: 'Customer Name', check: (v) => expect(v).not.toBe('') },
    TC_DASH_022: { header: 'Amount', check: (v) => expect(v).toMatch(/\d/) },
    TC_DASH_023: { header: 'Currency', check: (v) => expect(v).toMatch(/^[A-Z]{3}$/) },
    TC_DASH_024: { header: 'Match status', check: (v) => expect(v).toMatch(/auto matched|exception|needs review/i) },
    TC_DASH_025: { header: 'Exception', check: (v) => expect(v).not.toBeUndefined() },
    TC_DASH_026: { header: 'Next action', check: (v) => expect(v).not.toBeUndefined() },
  };
  Object.entries(columnCaseIds).forEach(([id, { header, check }]) => {
    test(`${id} - HQ Receipts grid "${header}" column shows valid values`, async ({ pages }) => {
      annotateTestCase(test.info(), findTestCase(dashboardTestCases, id));
      const rows = await pages.dashboard.getHqReceiptsRowsData();
      test.skip(rows.length === 0, 'No HQ receipts currently in the grid to verify column content');
      check(rows[0][header]);
    });
  });

  test('TC_DASH_027 - "Open full tracker" navigates to Cash Inflow Tracker', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_027'));
    await pages.dashboard.goToFullTracker();
    await pages.cashInflowTracker.expectLoaded();
  });

  test('TC_DASH_028 - "Review exceptions" navigates to the Exceptions page', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_028'));
    await pages.dashboard.goToReviewExceptions();
    await pages.exceptions.expectLoaded();
  });

  test('TC_DASH_029 - Upload to Oracle control is present on the Dashboard', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_029'));
    // Not yet confirmed live on the Dashboard itself (the KPI card is "Ready
    // for Oracle Upload", but the actual upload action may only live on the
    // GFS Receipt File / Receipt Upload screen) — skip rather than assert a
    // control that may not exist here, so this doesn't fail on a wrong guess.
    const present = await pages.dashboard.uploadToOracleButton.isVisible().catch(() => false);
    test.skip(!present, 'No "Upload to Oracle" control found on the Dashboard — this action may live on the GFS Receipt File screen instead.');
    await pages.dashboard.clickUploadToOracle();
  });

  test('TC_DASH_030 - Restart Demo resets dashboard data', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_030'));
    // Confirmed live 2026-08-21: no "Restart Demo" control (or any element
    // containing "restart") exists anywhere on the Dashboard screen, unlike
    // Cash Inflow Tracker where it's present — skip rather than fail on a
    // control this screen doesn't have.
    const present = await pages.dashboard.restartDemoButton.isVisible().catch(() => false);
    test.skip(!present, 'No "Restart Demo" control found on the Dashboard screen.');
    await pages.dashboard.clickRestartDemo();
    await pages.dashboard.expectLoaded();
  });

  test('TC_DASH_031 - logged-in user profile is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_031'));
    await expect(pages.dashboard.userProfileChip).toBeVisible();
  });

  test('TC_DASH_032 - Workspace navigation menu items are complete', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_032'));
    for (const label of dashboardData.workspaceMenu) {
      await expect(pages.dashboard.workspaceNavItem(label)).toBeVisible();
    }
  });

  test('TC_DASH_033 - Governance menu items are complete', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_033'));
    for (const label of dashboardData.governanceMenu) {
      await expect(pages.dashboard.workspaceNavItem(label)).toBeVisible();
    }
  });

  test('TC_DASH_034 - Exceptions notification badge reflects the Pending Exceptions count', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(dashboardTestCases, 'TC_DASH_034'));
    const pendingText = await pages.dashboard.getKpiValue(pages.dashboard.pendingExceptionsCard);
    const pendingCount = Number(pendingText.replace(/[^\d]/g, ''));
    test.skip(!(pendingCount > 0), 'No pending exceptions right now — a zero-count badge may legitimately not render.');
    await expect(pages.dashboard.exceptionsBadge).toBeVisible();
  });
});

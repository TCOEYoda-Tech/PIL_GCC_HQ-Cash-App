const { test, expect } = require('../../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../../testContexts/testCaseAnnotator');
const nonFunctionalTestCases = require('../../testcases/nonFunctional.testcases');
const useCasesTestCases = require('../../testcases/useCases.testcases');

/**
 * End-to-end regression across the whole AR desk, mirroring the "Happy Path"
 * / "Use Case" scenarios in the QA spreadsheet (TC_HP_030, TC_UC_025) and the
 * 5-click efficiency target (TC_NFR_001). These exercise the full click-path a
 * cash application analyst follows rather than a single screen in isolation.
 */
test.describe('End-to-end AR Cash Application flow', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
  });

  test('TC_NFR_001 - a receipt can move from Dashboard to Oracle-ready within 5 clicks', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(nonFunctionalTestCases, 'TC_NFR_001'));

    await pages.dashboard.clickRestartDemo(); // reset click meter to 0/5

    const rowCount = await pages.dashboard.hqReceiptsGridRows.count();
    test.skip(rowCount === 0, 'No HQ receipts available on the Dashboard to drive the flow');

    await pages.dashboard.openReceiptRow(0); // click 1
    await pages.dashboard.approveMatchButton.click(); // click 2
    await pages.dashboard.goToGfsReceiptFile(); // click 3
    await pages.gfsReceiptFile.uploadNow({ confirm: false }); // click 4
    await pages.gfsReceiptFile.viewAuditLog(); // click 5

    await pages.auditLog.expectLoaded();
  });

  test('TC_UC_025 - full AR Cash Application workflow is reachable end-to-end through the UI', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(useCasesTestCases, 'TC_UC_025'));

    await pages.dashboard.expectLoaded();

    await pages.dashboard.goToCashInflowTracker();
    await pages.cashInflowTracker.expectLoaded();

    await pages.cashInflowTracker.goToExceptions();
    await pages.exceptions.expectLoaded();

    await pages.exceptions.goToGfsReceiptFile();
    await pages.gfsReceiptFile.expectLoaded();

    await pages.gfsReceiptFile.goToAuditLog();
    await pages.auditLog.expectLoaded();

    await pages.auditLog.goToSettings();
    await pages.settings.expectLoaded();
  });
});

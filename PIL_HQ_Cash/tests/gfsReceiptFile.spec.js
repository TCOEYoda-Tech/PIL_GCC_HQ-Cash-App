const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const gfsReceiptFileData = require('../testData/gfsReceiptFileData');
const { today, daysAgo } = require('../utils/dateUtils');
const gfsReceiptFileTestCases = require('../testcases/gfsReceiptFile.testcases');

test.describe('Oracle GFS Upload & Audit (GFS Receipt File)', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
    await pages.dashboard.goToGfsReceiptFile();
  });

  test('TC_GFS_001 - page loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_001'));
    await pages.gfsReceiptFile.expectLoaded();
  });

  test('TC_GFS_002/003 - date range filter accepts a range and Apply refreshes the batch', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_002'));
    await pages.gfsReceiptFile.applyDateFilter(daysAgo(1), today());
    await pages.gfsReceiptFile.expectLoaded();
  });

  test('TC_GFS_004 - Ready for Oracle GFS banner is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_004'));
    await expect(pages.gfsReceiptFile.readyForOracleBanner).toBeVisible();
  });

  const summaryCaseIds = ['TC_GFS_006', 'TC_GFS_007', 'TC_GFS_008', 'TC_GFS_009', 'TC_GFS_010', 'TC_GFS_011'];
  gfsReceiptFileData.summaryCards.forEach((label, i) => {
    test(`${summaryCaseIds[i]} - "${label}" summary card is displayed`, async ({ pages }) => {
      annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, summaryCaseIds[i]));
      await expect(pages.gfsReceiptFile.summaryCard(label)).toBeVisible();
    });
  });

  test('TC_GFS_005 - Upload Now starts the Oracle GFS upload', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_005'));
    await pages.gfsReceiptFile.uploadNow();
  });

  test('TC_GFS_012 - Download Template downloads the Oracle upload template', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_012'));
    const filePath = await pages.gfsReceiptFile.downloadTemplate();
    expect(filePath).toBeTruthy();
  });

  test('TC_GFS_013/014 - Export Excel and Export PDF download files', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_013'));
    const excelPath = await pages.gfsReceiptFile.exportExcel();
    const pdfPath = await pages.gfsReceiptFile.exportPdf();
    expect(excelPath).toBeTruthy();
    expect(pdfPath).toBeTruthy();
  });

  test('TC_GFS_015 - View Audit Log navigates to the Audit Log page', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_015'));
    await pages.gfsReceiptFile.viewAuditLog();
    await pages.auditLog.expectLoaded();
  });

  test('TC_GFS_016/017-023 - Upload Template Preview grid shows all expected columns', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_016'));
    await expect(pages.gfsReceiptFile.previewGrid).toBeVisible();
    const headers = (await pages.gfsReceiptFile.getPreviewColumnHeaders()).join(' | ');
    for (const column of gfsReceiptFileData.previewGridColumns) {
      expect(headers).toContain(column);
    }
  });

  test('TC_GFS_025 - Upload Lifecycle shows all workflow stages', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_025'));
    for (const stage of gfsReceiptFileData.uploadLifecycleStages) {
      await expect(pages.gfsReceiptFile.lifecycleStage(stage)).toBeVisible();
    }
  });

  test('TC_GFS_028 - Restart Demo resets the upload batch', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(gfsReceiptFileTestCases, 'TC_GFS_028'));
    await pages.gfsReceiptFile.clickRestartDemo();
    await pages.gfsReceiptFile.expectLoaded();
  });
});

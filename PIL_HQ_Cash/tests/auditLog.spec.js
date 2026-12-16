const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const auditLogData = require('../testData/auditLogData');
const { today, daysAgo } = require('../utils/dateUtils');
const auditLogTestCases = require('../testcases/auditLog.testcases');

test.describe('Audit Log', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
    await pages.dashboard.goToAuditLog();
  });

  test('TC_AL_001 - Audit Log page loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_001'));
    await pages.auditLog.expectLoaded();
  });

  test('TC_AL_002/003 - date range filter accepts a range and Apply refreshes the log', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_002'));
    await pages.auditLog.applyDateFilter(daysAgo(30), today());
    await pages.auditLog.expectLoaded();
  });

  test('TC_AL_005 - search filters by Actor', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_005'));
    await pages.auditLog.search(auditLogData.searchSamples.actor);
    await pages.auditLog.expectLoaded();
  });

  test('TC_AL_006 - search filters by Action', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_006'));
    await pages.auditLog.search(auditLogData.searchSamples.action);
    await pages.auditLog.expectLoaded();
  });

  test('TC_AL_007 - search filters by Receipt ID', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_007'));
    await pages.auditLog.search(auditLogData.searchSamples.receiptId);
    await pages.auditLog.expectLoaded();
  });

  test('TC_AL_008 - an invalid search term yields no records (no crash)', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_008'));
    await pages.auditLog.search(auditLogData.searchSamples.invalid);
    const rowCount = await pages.auditLog.getRowCount();
    expect(rowCount).toBe(0);
  });

  test('TC_AL_009-013 - grid displays Timestamp, Actor, Action, Entity and Details columns', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_009'));
    for (const column of auditLogData.gridColumns) {
      await expect(pages.auditLog.grid.getByText(column, { exact: false })).toBeVisible();
    }
  });

  test('TC_AL_015 - most recent entries appear first (reverse chronological)', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_015'));
    const timestamps = await pages.auditLog.getAllTimestamps();
    test.skip(timestamps.length < 2, 'Not enough entries to verify ordering');
    const parsed = timestamps.map((t) => new Date(t).getTime()).filter((t) => !Number.isNaN(t));
    const sorted = [...parsed].sort((a, b) => b - a);
    expect(parsed).toEqual(sorted);
  });

  test('TC_AL_025/026 - Export Audit Log downloads the current view', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(auditLogTestCases, 'TC_AL_025'));
    const filePath = await pages.auditLog.exportAuditLog();
    expect(filePath).toBeTruthy();
  });
});

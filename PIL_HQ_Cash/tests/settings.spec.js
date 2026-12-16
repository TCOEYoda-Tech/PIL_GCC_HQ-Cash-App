const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const settingsData = require('../testData/settingsData');
const settingsTestCases = require('../testcases/settings.testcases');

test.describe('Settings', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
    await pages.dashboard.goToSettings();
  });

  test('TC_SET_001 - Settings page loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_001'));
    await pages.settings.expectLoaded();
  });

  test('TC_SET_004-008 - Matching Rules card shows priority order, threshold and variance tolerance', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_004'));
    await expect(pages.settings.matchingRulesCard).toBeVisible();
    await expect(pages.settings.priorityOrderField).toContainText(settingsData.matchingRules.priorityOrder);
    await expect(pages.settings.autoApplyThresholdField).toContainText(settingsData.matchingRules.autoApplyThreshold);
    await expect(pages.settings.currencyVarianceToleranceField).toContainText(
      settingsData.matchingRules.currencyVarianceTolerance
    );
  });

  test('TC_SET_009-012 - Entity Scope card shows HQ/Agency/Non-AR handling', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_009'));
    await expect(pages.settings.entityScopeCard).toBeVisible();
    await expect(pages.settings.hqPrincipalRow).toContainText(settingsData.entityScope.hqPrincipal);
    await expect(pages.settings.agencyReceiptsRow).toContainText(settingsData.entityScope.agencyReceipts);
    await expect(pages.settings.nonArReceiptsRow).toContainText(settingsData.entityScope.nonArReceipts);
  });

  test('TC_SET_013-016 - Oracle GFS Connection card shows environment, cadence and last sync', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_013'));
    await expect(pages.settings.oracleGfsConnectionCard).toBeVisible();
    await expect(pages.settings.environmentField).toContainText(settingsData.oracleGfsConnection.environment);
    await expect(pages.settings.batchCadenceField).toContainText(settingsData.oracleGfsConnection.batchCadence);
    await expect(pages.settings.lastSyncField).toBeVisible();
  });

  test('TC_SET_017-020 - Notifications card shows reminder and digest cadence', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_017'));
    await expect(pages.settings.notificationsCard).toBeVisible();
    await expect(pages.settings.customerPicReminderRow).toContainText(settingsData.notifications.customerPicReminders);
    await expect(pages.settings.gmExceptionDigestRow).toContainText(settingsData.notifications.gmExceptionDigest);
    await expect(pages.settings.agencyAlertsRow).toContainText(settingsData.notifications.agencyAlerts);
  });

  test('TC_SET_021 - all four configuration cards are displayed together', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_021'));
    for (const label of settingsData.cards) {
      await expect(pages.settings.settingsCard(label)).toBeVisible();
    }
  });

  test('TC_SET_023 - Settings page reloads correctly after a browser refresh', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(settingsTestCases, 'TC_SET_023'));
    await pages.page.reload({ waitUntil: 'domcontentloaded' });
    await pages.settings.expectLoaded();
  });
});

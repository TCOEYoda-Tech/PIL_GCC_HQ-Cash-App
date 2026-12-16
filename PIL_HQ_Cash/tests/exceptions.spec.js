const { test, expect } = require('../testContexts/baseTest');
const { annotateTestCase, findTestCase } = require('../testContexts/testCaseAnnotator');
const exceptionsData = require('../testData/exceptionsData');
const { today, daysAgo } = require('../utils/dateUtils');
const exceptionsTestCases = require('../testcases/exceptions.testcases');

test.describe('Exceptions & Collaboration', () => {
  test.beforeEach(async ({ pages }) => {
    await pages.dashboard.gotoArModule();
    await pages.dashboard.goToExceptions();
  });

  test('TC_EX_001 - Exceptions & Collaboration page loads successfully', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_001'));
    await pages.exceptions.expectLoaded();
  });

  test('TC_EX_002 - page header and subtitle are displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_002'));
    await expect(pages.exceptions.pageHeading).toBeVisible();
    await expect(pages.exceptions.pageSubtitle).toBeVisible();
  });

  test('TC_EX_003 - notification icon is displayed', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_003'));
    await expect(pages.exceptions.notificationIcon).toBeVisible();
  });

  test('TC_EX_004/005 - date filter accepts a range and Apply refreshes exceptions', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_004'));
    await pages.exceptions.applyDateFilter(daysAgo(14), today());
    await pages.exceptions.expectLoaded();
  });

  test('TC_EX_007 - Notify dropdown lists all team options', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_007'));
    await pages.exceptions.notifyDropdown.click();
    for (const option of exceptionsData.notifyOptions) {
      await expect(pages.exceptions.page.getByRole('menuitem', { name: option, exact: false })).toBeVisible();
    }
  });

  const categoryCaseIds = [
    'TC_EX_013',
    'TC_EX_014',
    'TC_EX_015',
    'TC_EX_016',
    'TC_EX_017',
    'TC_EX_018',
    'TC_EX_019',
    'TC_EX_020',
    'TC_EX_021',
    'TC_EX_022',
  ];
  exceptionsData.categories.forEach((label, i) => {
    test(`${categoryCaseIds[i]} - "${label}" category filter narrows the exception list`, async ({ pages }) => {
      annotateTestCase(test.info(), findTestCase(exceptionsTestCases, categoryCaseIds[i]));
      await pages.exceptions.openCategory(pages.exceptions.categoryItem(label));
    });
  });

  test('TC_EX_012 - exception categories panel lists all categories with counts', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_012'));
    for (const label of exceptionsData.categories) {
      await expect(pages.exceptions.categoryItem(label)).toBeVisible();
    }
  });

  test('TC_EX_028 - Send Query opens the reminder/raise-query dialog', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_028'));
    await pages.exceptions.openCategory(pages.exceptions.allExceptionsCategory);
    const rowExists = await pages.exceptions.sendQueryButton.isVisible().catch(() => false);
    test.skip(!rowExists, 'No exception record available to send a query for');
    await pages.exceptions.sendQueryButton.click();
    await expect(pages.exceptions.queryDialog).toBeVisible();
  });

  test('TC_EX_029 - Raise Query submits To/CC/description', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_029'));
    await pages.exceptions.openCategory(pages.exceptions.allExceptionsCategory);
    const rowExists = await pages.exceptions.raiseQueryButton.isVisible().catch(() => false);
    test.skip(!rowExists, 'No exception record available to raise a query for');
    await pages.exceptions.raiseQuery(exceptionsData.sampleQuery);
  });

  test('TC_EX_030 - Resolve marks the selected exception as resolved', async ({ pages }) => {
    annotateTestCase(test.info(), findTestCase(exceptionsTestCases, 'TC_EX_030'));
    await pages.exceptions.openCategory(pages.exceptions.allExceptionsCategory);
    const rowExists = await pages.exceptions.resolveButton.isVisible().catch(() => false);
    test.skip(!rowExists, 'No exception record available to resolve');
    await pages.exceptions.resolveSelected();
  });
});

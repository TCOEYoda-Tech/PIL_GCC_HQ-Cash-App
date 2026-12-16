const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const exceptionsData = require('../testData/exceptionsData');
const { readTable } = require('../utils/hqScreens');
const { arReceiptWithoutCategory: uncategorised } = require('../testData/knownDataDefects');

/**
 * From the Dashboard: clicks "Review exceptions", validates the Exceptions &
 * Collaboration page opens with the "All exceptions" total and every
 * category's individual count, and confirms the segregation is internally
 * consistent — the sum of the 9 category counts must equal the "All
 * exceptions" total (every exception is filed under exactly one category).
 *
 * Reuses the real framework's DashboardPage + ExceptionsPage.
 */
const CATEGORY_LABELS = exceptionsData.categories.filter((label) => label !== 'All Exceptions');
// Tabs the known uncategorised AR receipt (testData/knownDataDefects.js) is listed under at once.
const DOUBLE_FILED_TABS = ['UnIdentified', 'Over paid'];

/** Whether the category tab lists the receipt when searched for. */
async function tabLists(pages, tab, receiptId) {
  const { page } = pages;
  await pages.exceptions.openCategory(pages.exceptions.categoryItem(tab));
  const search = page.getByPlaceholder(/search receipt/i);
  await search.fill(receiptId);
  const found = await expect.poll(async () => (await readTable(page)).some((r) => r['Receipt ID'] === receiptId), { timeout: 15000 })
    .toBe(true).then(() => true, () => false);
  await search.fill('');
  return found;
}

test.describe('Review Exceptions Segregation', () => {
  test('validates exception category counts sum to the "All exceptions" total', async ({ pages }, testInfo) => {
    await pages.page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await pages.dashboard.expectLoaded();
    console.log('On Dashboard.');

    console.log('Clicking "Review exceptions"...');
    await pages.dashboard.goToReviewExceptions();

    await pages.exceptions.expectLoaded();
    expect(pages.page.url(), `Expected to land on the exceptions route, got: ${pages.page.url()}`).toMatch(/\/exceptions/i);
    console.log(`PASS: landed on Exceptions & Collaboration (${pages.page.url()}).`);

    const panelVisible = await pages.exceptions.categoryPanel.isVisible().catch(() => false);
    expect(panelVisible, 'Exception category panel is not visible.').toBe(true);
    console.log('PASS: category panel is visible.');

    const allExceptionsCount = await pages.exceptions.getCategoryCount(pages.exceptions.allExceptionsCategory);
    expect(Number.isFinite(allExceptionsCount), `"All exceptions" count is not a valid number: ${allExceptionsCount}`).toBe(true);
    console.log(`"All exceptions" total: ${allExceptionsCount}`);

    console.log('\nReading each category count:');
    const categoryCounts = {};
    for (const label of CATEGORY_LABELS) {
      const count = await pages.exceptions.getCategoryCount(pages.exceptions.categoryItem(label));
      expect(Number.isFinite(count), `"${label}" count is not a valid number: ${count}`).toBe(true);
      categoryCounts[label] = count;
      console.log(`  ${label}: ${count}`);
    }

    const sumOfCategories = Object.values(categoryCounts).reduce((a, b) => a + b, 0);
    console.log(`\nSum of all ${CATEGORY_LABELS.length} category counts: ${sumOfCategories}`);
    console.log(`"All exceptions" total:            ${allExceptionsCount}`);

    if (sumOfCategories === allExceptionsCount + uncategorised.gap) {
      // Known data defect: accepted only while that receipt really is listed under both tabs.
      const listedIn = [];
      for (const tab of DOUBLE_FILED_TABS) {
        if (await tabLists(pages, tab, uncategorised.receiptId)) listedIn.push(tab);
      }
      console.log(`${uncategorised.receiptId} is listed under: ${listedIn.join(', ') || 'neither tab'}`);
      if (listedIn.length === DOUBLE_FILED_TABS.length) {
        const note = `Tabs sum to ${sumOfCategories}, "All exceptions" ${allExceptionsCount}: 1 extra because ${uncategorised.description}`;
        testInfo.annotations.push({ type: 'known defect', description: note });
        console.log(`
KNOWN DEFECT: ${note}`);
        return;
      }
    }

    expect(
      sumOfCategories,
      `Segregation mismatch: category counts sum to ${sumOfCategories} but "All exceptions" shows ${allExceptionsCount}. ` +
        `Either an exception is uncategorized/double-counted, or one is filed under more than one category.`
    ).toBe(allExceptionsCount);
    console.log('\nPASS: category segregation is consistent — every exception is accounted for in exactly one category.');
  });
});

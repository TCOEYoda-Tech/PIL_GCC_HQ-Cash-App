const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');

/**
 * The "Currency exposure" bars (formerly inside the "Match accuracy" card)
 * were removed from the Dashboard — confirmed live 2026-10-19 and by the
 * business on 2026-10-21. This spec now verifies the removal: the card is
 * gone, while the Dashboard still shows its KPI cards and the receipts grid
 * that the exposure used to summarise.
 *
 * (Before the removal it checked that each currency's exposure equalled the
 * sum of the HQ receipts grid amounts — see git history.)
 *
 * 18-Nov-2026 build (re-confirmed live 2026-12-01): the tiles below; the "HQ
 * receipts" grid is titled "AR receipts". Same checks as
 * PIL_HQ_Cash/06-validate-currency-expo-vs-hq-receipts.js.
 *
 * Reuses the real framework's DashboardPage.
 */
const KPI_LABELS = [
  /total bank transactions/i,
  /credit transactions/i,
  /debits? eliminated/i,
  /\bar receipts/i,
  /unapplied receipts/i,
  /unidentified with reference/i,
  /unidentified without reference/i,
  /non-ar receipts/i,
  /identified receipts/i,
  /exceptions cleared/i,
  /pending exceptions/i,
];

test.describe('Currency Exposure vs HQ Receipts', () => {
  test('validates the removed Currency exposure card is no longer shown on the Dashboard', async ({ pages }) => {
    await pages.page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await pages.dashboard.expectLoaded();
    console.log('On Dashboard.');

    await expect(pages.page.getByText(/currency exposure/i), 'A "Currency exposure" section is still shown.').toHaveCount(0);
    await expect(pages.page.getByText(/match accuracy/i), 'The "Match accuracy" card (which held Currency exposure) is still shown.').toHaveCount(0);
    expect(await pages.dashboard.getCurrencyExposure(), 'Currency exposure values can still be parsed from the Dashboard.').toBeNull();
    console.log('PASS: no "Currency exposure" / "Match accuracy" section on the Dashboard.');

    const main = await pages.page.locator('main').innerText();
    const missing = KPI_LABELS.filter((label) => !label.test(main));
    expect(missing.map(String), `KPI card(s) missing from the Dashboard: ${missing.join(', ')}.`).toEqual([]);
    console.log(`PASS: all ${KPI_LABELS.length} KPI cards are still shown.`);

    await expect(pages.page.getByText(/^ar receipts$/i).last(), 'The AR receipts grid is missing.').toBeVisible();
    expect(await pages.page.locator('.ant-table').count(), 'No receipts table on the Dashboard.').toBeGreaterThan(0);
    console.log('PASS: the AR receipts grid is still shown.');
  });
});

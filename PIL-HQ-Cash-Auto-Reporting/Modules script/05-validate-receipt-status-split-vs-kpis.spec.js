const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');

/**
 * Cross-checks the Dashboard's receipt breakdown against its KPI tiles.
 *
 * 18-Nov-2026 build (re-confirmed live 2026-12-01): the "Receipt status split"
 * donut became the "AR receipts Categories" panel (Identified receipts,
 * Exceptions Cleared, Unapplied, Over / Short / WHT / Bank charge payment
 * receipts, UnIdentified with / without reference); "HQ Receipts" is "AR
 * receipts", "Auto Matched" is "Identified receipts". 30-Nov: Non-AR receipts
 * are not part of the panel.
 *
 *   - the panel entries add up to its own total
 *   - panel total == Credit transactions - Non-AR receipts
 *   - AR entries (all but UnIdentified) == AR receipts tile
 *   - panel Identified receipts / Exceptions Cleared == their tiles
 *   - Pending exceptions <= Credit transactions - Identified receipts
 *   - the removed "Match accuracy" / "Currency exposure" card stays gone
 *
 * Same checks as PIL_HQ_Cash/05-validate-receipt-status-split-vs-kpis.js.
 */

test.describe('Receipt Status Split vs KPIs', () => {
  test('validates the Receipt status split donut is internally consistent with the Dashboard KPIs', async ({ pages }) => {
    const { page, dashboard } = pages;
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    const split = await dashboard.getCategoriesSplit();
    console.log(`AR receipts Categories: total=${split.total}, ${JSON.stringify(split.items)}`);
    expect(Number.isFinite(split.total) && Object.keys(split.items).length > 0, `Categories panel did not parse: ${JSON.stringify(split)}`).toBe(true);

    const tile = async (label) => Number((await dashboard.getKpiValue(dashboard.kpiCard(label))).replace(/,/g, ''));
    const credit = await tile('Credit transactions');
    const nonAr = await tile('Non-AR receipts');
    const ar = await tile('AR receipts');
    const identified = await tile('Identified receipts');
    const cleared = await tile('Exceptions Cleared');
    const pending = await tile('Pending exceptions');
    console.log(`KPIs: Credit=${credit}, Non-AR=${nonAr}, AR receipts=${ar}, Identified=${identified}, Exceptions Cleared=${cleared}, Pending exceptions=${pending}`);

    const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
    expect.soft(sum, `Panel entries ${JSON.stringify(split.items)} add up to ${sum}, its total is ${split.total}.`).toBe(split.total);

    expect.soft(split.total, `Panel total (${split.total}) != Credit transactions (${credit}) - Non-AR receipts (${nonAr}).`).toBe(credit - nonAr);

    const arSum = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
    expect.soft(arSum, `AR categories add up to ${arSum}, AR receipts tile ${ar}.`).toBe(ar);

    const item = (re) => Object.entries(split.items).find(([k]) => re.test(k))?.[1];
    expect.soft(item(/^identified receipts$/i), `Panel "Identified receipts" != tile ${identified}.`).toBe(identified);
    expect.soft(item(/^exceptions cleared$/i), `Panel "Exceptions Cleared" != tile ${cleared}.`).toBe(cleared);

    expect.soft(pending <= credit - identified, `Pending exceptions (${pending}) exceed the credits not identified (${credit - identified}).`).toBe(true);

    expect.soft(await page.getByText(/match accuracy|currency exposure/i).count(), 'The removed "Match accuracy" / "Currency exposure" card is shown.').toBe(0);
  });
});

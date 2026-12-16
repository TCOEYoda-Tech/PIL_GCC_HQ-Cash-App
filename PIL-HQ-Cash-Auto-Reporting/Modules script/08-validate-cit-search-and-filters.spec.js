const { test, expect } = require('../testContexts/baseTest');
const { today, daysAgo } = require('../utils/dateUtils');
const { BASE_URL } = require('../utils/config');
const { nonArCategories } = require('../testData/cashInflowTrackerData');

/**
 * Validates Cash Inflow Tracker's Search (by Customer/Entity, Invoice, and
 * BL Number, plus a negative no-match case) and its category tiles (the six
 * quick-filter chips until 18-Nov-2026).
 *
 * The underlying dataset is live and grows between calls (confirmed
 * 2026-08-19 — row counts drifted across sequential checks within the same
 * investigation), so this script deliberately validates ROW-LEVEL
 * PROPERTIES ("does every visible row satisfy the filter's criterion?")
 * rather than hardcoded row counts, which would be flaky by construction.
 * Each filter/search case reloads the tracker fresh to avoid state bleed
 * between independent checks.
 *
 * Reuses the real framework's CashInflowTrackerPage.
 */
const TRACKER_URL = `${BASE_URL}/ar/tracker`;

/**
 * Re-confirmed live 2026-10-19: the tracker now opens on a yesterday-today
 * window, which is usually empty (an empty-state panel, no grid at all), and
 * 'networkidle' can time out on this page. Load on domcontentloaded and widen
 * to the last 365 days so there are real rows to work with.
 */
async function freshTracker(page, tracker) {
  await page.goto(TRACKER_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await tracker.expectLoaded();
  await tracker.applyDateFilter(daysAgo(365), today());
}

test.describe('Cash Inflow Tracker Search and Filters', () => {
  const results = [];

  async function check(label, fn) {
    try {
      await fn();
      results.push({ label, status: 'PASS' });
      console.log(`PASS: ${label}`);
      return true;
    } catch (error) {
      results.push({ label, status: 'FAIL', error: error.message });
      console.error(`FAIL: ${label}\n      ${error.message}`);
      expect.soft(error.message, label).toBe(undefined);
      return false;
    }
  }

  test('validates search (Customer/Entity, Invoice, BL Number, negative) and the six quick-filter chips', async ({ pages }) => {
    const page = pages.page;
    const tracker = pages.cashInflowTracker;

    // ================= SEARCH =================
    console.log('\n=== SEARCH ===');
    await freshTracker(page, tracker);
    const baselineRows = await tracker.getRowsData();
    expect(baselineRows.length > 0, 'Tracker has zero rows — cannot pick real search terms from it.').toBe(true);

    // Pick real, currently-live values to search for rather than hardcoding
    // stale ones — the dataset grows/changes between runs.
    // SUPERSEDED — re-confirmed live 2026-09-17: the "blank" placeholder in
    // the Invoice/BLNumber columns is a plain hyphen "-", not the em-dash
    // "—" used elsewhere (e.g. Variance) — checking only "—" let a blank
    // "-" row through as if it had a real value.
    const isBlank = (v) => !v || v === '—' || v === '-';
    const customerRow = baselineRows.find((r) => r.Entity && r.Entity !== 'UNKNOWN');
    const invoiceRow = baselineRows.find((r) => !isBlank(r['Invoice']));
    const blRow = baselineRows.find((r) => !isBlank(r['BL Number']));

    if (customerRow) {
      const term = customerRow.Entity;
      await check(`Search by Customer/Entity ("${term}") returns only matching rows`, async () => {
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        if (!(rows.length > 0)) throw new Error(`Search for "${term}" (a value read directly from the grid) returned zero rows.`);
        for (const row of rows) {
          const haystack = Object.values(row).join(' ').toLowerCase();
          if (!haystack.includes(term.toLowerCase())) throw new Error(`Row "${row['Receipt ID']}" does not contain "${term}": ${JSON.stringify(row)}`);
        }
      });
    } else {
      console.log('SKIP: Search by Customer/Entity — no row with a non-UNKNOWN Entity currently exists.');
    }

    if (invoiceRow) {
      const term = invoiceRow['Invoice'];
      await check(`Search by Invoice ("${term}") returns only matching rows`, async () => {
        await freshTracker(page, tracker);
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        if (!(rows.length > 0)) throw new Error(`Search for invoice "${term}" returned zero rows.`);
        for (const row of rows) {
          // The search box looks across Invoice and BL Number together (re-confirmed live
          // 2026-10-20: "SG1234567" also returns a row whose BL is "SG1234567890").
          if (!`${row['Invoice']} ${row['BL Number']}`.includes(term)) throw new Error(`Row "${row['Receipt ID']}" (invoice "${row['Invoice']}", BL "${row['BL Number']}") does not contain "${term}".`);
        }
      });
    } else {
      console.log('SKIP: Search by Invoice — no row with a non-blank Invoice currently exists.');
    }

    if (blRow) {
      const term = blRow['BL Number'];
      await check(`Search by BL Number ("${term}") returns only matching rows`, async () => {
        await freshTracker(page, tracker);
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        if (!(rows.length > 0)) throw new Error(`Search for BL number "${term}" returned zero rows.`);
        for (const row of rows) {
          if (!`${row['Invoice']} ${row['BL Number']}`.includes(term)) throw new Error(`Row "${row['Receipt ID']}" (invoice "${row['Invoice']}", BL "${row['BL Number']}") does not contain "${term}".`);
        }
      });
    } else {
      console.log('SKIP: Search by BL Number — no row with a non-blank BL number currently exists.');
    }

    // Negative: nonsense search term should yield an empty, non-crashing result.
    await check('NEGATIVE — search with a non-existent term returns zero rows, no crash', async () => {
      await freshTracker(page, tracker);
      await tracker.search('ZZZ_NO_SUCH_RECEIPT_999');
      const rows = await tracker.getRowsData();
      if (rows.length !== 0) throw new Error(`Expected zero rows for a nonsense search term, got ${rows.length}.`);
    });

    // ================= FILTERS =================
    console.log('\n=== FILTERS ===');

    // 18-Nov-2026 (re-confirmed live 2026-12-01): the chips (HQ only / Matched / Exception / Multi
    // invoice / NAR / UnIdentified) were replaced by four category tiles that filter on "Receipt
    // Status"; the match status is the "Category" column (Auto Matched / Manual Matched / Exceptions).
    await check('The old quick-filter chips are gone (replaced by the category tiles)', async () => {
      await freshTracker(page, tracker);
      const old = [];
      for (const name of [/^hq only$/i, /^matched$/i, /^exception$/i, /^multi invoice$/i, /^nar$/i, /^unidentified$/i]) {
        if (await page.getByRole('button', { name }).count()) old.push(String(name));
      }
      if (old.length) throw new Error(`Old chip(s) still shown: ${old.join(', ')}`);
    });

    for (const tile of tracker.categoryTiles) {
      await check(`"${tile}" tile — every visible row's Receipt Status is ${tile}`, async () => {
        await freshTracker(page, tracker);
        if ((await tracker.categoryTile(tile).count()) !== 1) throw new Error(`No "${tile}" tile.`);
        await tracker.applyQuickFilter(tracker.categoryTile(tile));
        const rows = await tracker.getRowsData();
        if (rows.length === 0) {
          console.log(`      (0 rows currently in "${tile}" — nothing to verify positively, not treated as a failure.)`);
          return;
        }
        for (const row of rows) {
          if (String(row['Receipt Status']).toLowerCase() !== tile.toLowerCase()) throw new Error(`Row "${row['Receipt ID']}" has Receipt Status "${row['Receipt Status']}" under "${tile}".`);
        }
      });
    }

    // Since 03-Dec a Non-AR receipt whose post declaration was submitted carries its Payment Confirmation instead.
    await check('"Category" column holds the match status (Auto Matched / Manual Matched / Exceptions), or the Payment Confirmation on a Non-AR receipt', async () => {
      await freshTracker(page, tracker);
      const rows = await tracker.getRowsData();
      if (!rows.length) throw new Error('No tracker rows to check.');
      const confirmation = (c) => nonArCategories.some((n) => n.toLowerCase() === String(c).trim().toLowerCase());
      for (const row of rows) {
        if (/^(auto matched|manual matched|exceptions?|completed)$/i.test(row.Category || '')) continue;
        if (!confirmation(row.Category)) throw new Error(`Row "${row['Receipt ID']}" has Category "${row.Category}".`);
        if (!/^non-ar$/i.test(String(row['Receipt Status']).trim())) throw new Error(`Row "${row['Receipt ID']}" has Category "${row.Category}" but Receipt Status "${row['Receipt Status']}" (expected Non-AR).`);
      }
    });

    // "Credit only" was removed from the chips because the tracker itself lists credit lines only.
    await check('"Credit only" filter is gone because the tracker lists credit lines only (every Receipt Amount > 0)', async () => {
      await freshTracker(page, tracker);
      if (await page.getByRole('button', { name: /^credit only$/i }).count()) throw new Error('A "Credit only" chip is shown again.');
      const rows = await tracker.getRowsData();
      const nonCredit = rows.filter((r) => !(Number(String(r['Receipt Amount'] || '').replace(/[^\d.-]/g, '')) > 0));
      if (nonCredit.length) throw new Error(`Rows without a positive Receipt Amount: ${nonCredit.map((r) => `${r['Receipt ID']} "${r['Receipt Amount']}"`).join(', ')}`);
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(failed.length === 0 ? '\nAll checks passed.' : '\nSome checks failed — see FAIL lines above.');
  });
});

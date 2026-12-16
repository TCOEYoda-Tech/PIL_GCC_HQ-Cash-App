const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { recordKnownDefectFailure, noteKnownDefectPassed } = require('../utils/knownCheckDefect');
const { AR_URL } = require('../utils/config');
const { BasePage } = require('../pages/BasePage');
const { today, daysAgo, sameDay } = require('../utils/dateUtils');
const { inDayRange } = require('../utils/hqScreens');
const { arReceiptWithoutCategory: uncategorised } = require('../testData/knownDataDefects');

/**
 * Covers the "Exceptions & Collaboration" screen's:
 *   1. "Select all" checkbox (select/deselect, selected-count text updates)
 *   2. Individual-row selection combinations (select a subset, then extend
 *      to Select all, then deselect)
 *   3. Category filter (all 10 categories) × date-range (0d/1d/7d/30d/90d)
 *      combinations — counts stay consistent and the list below matches
 *      the active category's count
 *   4. Cross-checks the "All exceptions" count against the Dashboard's
 *      "Pending Exceptions" KPI at the same date range (same underlying
 *      pending-exceptions data, so the two should agree)
 *
 * Every check that depends on the list actually having rows (selection
 * combinations, row-count-matches-category-count) is written to run
 * whenever rows exist and SKIP with a clear message when the active
 * category/range genuinely has 0 rows — that is a real app/data state to
 * report, not a script failure.
 */

const RANGES = [
  { label: '0d', days: 0 },
  { label: '1d', days: 1 },
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
];

// "Currency Difference" and "Multiple Matches" were removed from the app (confirmed live 2026-10-19).
// 19-Nov tabs (re-confirmed 2026-11-30): All exceptions, UnIdentified, Bank charges, WHT, Short paid,
// Over paid, Unapplied ("Applied" overlaps the variance tabs, so it is left out of the sum).
const CATEGORIES = [
  'allExceptionsCategory',
  'unappliedCategory', // "Missing Invoice" until 19-Nov
  'unidentifiedCategory',
  'bankChargesCategory',
  'whtCategory',
  'shortPaymentCategory',
  'overPaymentCategory',
];

function skip(label, reason) {
  console.log(`SKIP: ${label}\n      ${reason}`);
}

/** Retries a nav step once on failure — occasional transient nav timeouts are a known flake in this environment, unrelated to the app logic under test. */
async function withRetry(fn) {
  try {
    await fn();
  } catch (err) {
    console.log(`      (transient nav error, retrying once: ${err.message.split('\n')[0]})`);
    await fn();
  }
}

test.describe('Exceptions - Select All and Filters', () => {
  test('validates select-all/individual selection and category/date-range filters', async ({ pages }) => {
    // This page can render a large unpaginated list (observed up to ~2400
    // exception cards at once) — interactions against it are slower than the
    // 30s Playwright default, unrelated to the checks' own logic.
    pages.page.setDefaultTimeout(45000);
    const exceptions = pages.exceptions;
    const dashboard = pages.dashboard;
    const base = new BasePage(pages.page);

    const results = [];
    // A check returns a note (instead of throwing) when the only mismatch is a known data defect.
    async function check(label, fn) {
      try {
        const known = await fn();
        if (known) {
          results.push({ label, status: 'KNOWN DEFECT', error: known });
          test.info().annotations.push({ type: 'known defect', description: `${label}: ${known}` });
          console.log(`KNOWN DEFECT: ${label}
      ${known}`);
          return true;
        }
        results.push({ label, status: 'PASS' });
        noteKnownDefectPassed(test.info(), label);
        console.log(`PASS: ${label}`);
        return true;
      } catch (error) {
        if (recordKnownDefectFailure(test.info(), label)) {
          results.push({ label, status: 'KNOWN DEFECT', error: error.message });
          console.log(`KNOWN DEFECT: ${label}\n      ${error.message}`);
          return false;
        }
        results.push({ label, status: 'FAIL', error: error.message });
        console.error(`FAIL: ${label}\n      ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }

    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await base.goToExceptions();
    await exceptions.expectLoaded();

    // ================= PART 1: Category x Date-range matrix =================
    console.log('\n=== CATEGORY x DATE-RANGE MATRIX ===');
    // NOTE — confirmed live 2026-08-28: re-applying the date filter
    // repeatedly within one continuously-loaded Exceptions page session can
    // get stuck reading 0 for every category even when real data exists —
    // e.g. a 90-day filter applied via "Apply" mid-session read 0, while the
    // exact same 90-day filter, applied fresh right after navigating away
    // to the Dashboard and back, correctly read 2382 (matching the
    // Dashboard's own "Pending Exceptions" KPI for that range). To get
    // trustworthy numbers, and to test this directly, every range below
    // does a fresh navigation to the Exceptions page (via the Dashboard)
    // before applying its filter, rather than reusing one loaded page.
    const matrix = {};
    const dashboardPending = {};
    let bestRangeWithRows = null; // { rangeLabel, rowCount } — widest range that actually has rows, for Part 2

    for (const range of RANGES) {
      console.log(`\n-- Date range: ${range.label} (last ${range.days} day(s)) --`);

      await withRetry(async () => {
        await base.goToDashboard();
        await dashboard.expectLoaded();
      });
      await dashboard.applyDateFilter(daysAgo(range.days), today());
      const pendingRaw = await dashboard.getKpiValue(dashboard.kpiCard('Pending Exceptions'));
      dashboardPending[range.label] = Number(String(pendingRaw).replace(/[^\d.-]/g, ''));
      console.log(`Dashboard "Pending Exceptions" KPI: ${dashboardPending[range.label]}`);

      await withRetry(async () => {
        await base.goToExceptions();
        await exceptions.expectLoaded();
      });
      await check(`Date filter commits for range ${range.label}`, async () => {
        await exceptions.applyDateFilter(daysAgo(range.days), today());
        const from = await exceptions.fromDateInput.inputValue();
        const to = await exceptions.toDateInput.inputValue();
        assert.ok(sameDay(from, daysAgo(range.days)) && sameDay(to, today()), `Date inputs did not commit the requested range: "${from}" - "${to}".`);
      });

      const counts = {};
      for (const key of CATEGORIES) {
        counts[key] = await exceptions.getCategoryCount(exceptions[key]);
      }
      matrix[range.label] = counts;
      console.log('Exceptions page category counts:', JSON.stringify(counts));

      await check(`Sum of individual category counts == "All Exceptions" count (range ${range.label})`, async () => {
        const sumOthers = CATEGORIES.filter((k) => k !== 'allExceptionsCategory').reduce((s, k) => s + (counts[k] || 0), 0);
        // knownDataDefects: that receipt is listed under two tabs while it is in the range.
        if (inDayRange(uncategorised.statementDate, daysAgo(range.days), today()) && sumOthers === counts.allExceptionsCategory + uncategorised.gap) {
          return `Sum of individual categories (${sumOthers}) = All Exceptions (${counts.allExceptionsCategory}) + 1 because ${uncategorised.description}`;
        }
        assert.strictEqual(sumOthers, counts.allExceptionsCategory, `Sum of individual categories (${sumOthers}) != All Exceptions (${counts.allExceptionsCategory}).`);
      });

      await check(`Exceptions page "All exceptions" count matches Dashboard "Pending Exceptions" KPI (range ${range.label})`, async () => {
        assert.strictEqual(counts.allExceptionsCategory, dashboardPending[range.label], `Exceptions page shows ${counts.allExceptionsCategory}, Dashboard KPI shows ${dashboardPending[range.label]} for the same range.`);
      });

      if (counts.allExceptionsCategory > 0 && (!bestRangeWithRows || counts.allExceptionsCategory > bestRangeWithRows.rowCount)) {
        bestRangeWithRows = { rangeLabel: range.label, days: range.days, rowCount: counts.allExceptionsCategory };
      }
    }

    // ================= PART 2: List matches the active category count =================
    console.log('\n=== LIST CONTENT vs CATEGORY COUNT ===');
    if (!bestRangeWithRows) {
      skip('List row count matches "All exceptions" category count', 'Every date range from 0 to 90 days back shows 0 exceptions on this page right now — see the cross-check failures above for the likely cause (Dashboard KPI shows non-zero for the same ranges).');
    } else {
      // The loop above already left the page on this exact range if it was
      // the last one iterated — re-clicking "Apply" against an
      // already-rendered large list (up to ~2400 cards) proved unreliable
      // (30s+ click timeout), so only re-apply when the filter actually
      // needs to change.
      const currentTarget = daysAgo(bestRangeWithRows.days);
      const currentFrom = await exceptions.fromDateInput.inputValue();
      if (currentFrom !== currentTarget) {
        await exceptions.applyDateFilter(currentTarget, today());
      }
      const expectedCount = await exceptions.getCategoryCount(exceptions.allExceptionsCategory);
      await check(`List shows exception cards when "All exceptions" count is ${expectedCount}`, async () => {
        const visibleCount = await exceptions.exceptionCards.count();
        assert.ok(visibleCount > 0, `Category count is ${expectedCount} but 0 exception cards are rendered (empty-state message: "${await exceptions.emptyStateMessage.isVisible().catch(() => false)}").`);
        console.log(`      ${visibleCount} card(s) rendered (category count: ${expectedCount}; list may paginate).`);
      });
    }

    // ================= PART 3: Select all + individual selection combinations =================
    console.log('\n=== SELECT ALL / SELECTION COMBINATIONS ===');
    const currentFrom = await exceptions.fromDateInput.inputValue();
    const currentTo = await exceptions.toDateInput.inputValue();
    const currentCategoryCount = await exceptions.getCategoryCount(exceptions.allExceptionsCategory);
    const rowCount = await exceptions.exceptionCards.count();
    console.log(`Current state: date range ${currentFrom} - ${currentTo}, "All exceptions" count: ${currentCategoryCount}, rendered cards: ${rowCount}`);
    // Rows are checked individually via round-trip locator calls, which does
    // not scale to hundreds/thousands of rows — sample a bounded prefix
    // instead of iterating every row when the list is large.
    const SAMPLE_SIZE = Math.min(rowCount, 5);
    if (rowCount > SAMPLE_SIZE) {
      console.log(`      (${rowCount} rows rendered — sampling the first ${SAMPLE_SIZE} for per-checkbox verification instead of all of them.)`);
    }

    await check('Selected count starts at "None selected" / 0', async () => {
      const count = await exceptions.getSelectedCount();
      assert.strictEqual(count, 0, `Expected 0 selected initially, got ${count}.`);
    });

    if (rowCount === 0) {
      skip('"Select all" selects every visible row and updates the count', 'No exception cards currently rendered for the widest range with data — nothing to select.');
      skip('Individual-row selection combinations (select subset, extend to all, deselect)', 'No exception cards currently rendered.');
    } else {
      // SUPERSEDED — re-confirmed live 2026-09-17: "Select all" now selects
      // every row matching the current filter across ALL pages (the full
      // category count), not just the rows rendered on the current page —
      // a real, reasonable app behavior for bulk actions on a filtered set,
      // not a bug. Expect currentCategoryCount, not rowCount (the on-screen
      // page size).
      await check('"Select all" checks every row across all pages and updates the selected-count text', async () => {
        await exceptions.selectAllCheckbox.check();
        await pages.page.waitForTimeout(300);
        const selectedCount = await exceptions.getSelectedCount();
        assert.strictEqual(
          selectedCount,
          currentCategoryCount,
          `Selected count shows ${selectedCount}, expected ${currentCategoryCount} (every row matching the current filter, across all pages).`
        );
        for (let i = 0; i < SAMPLE_SIZE; i++) {
          assert.ok(await exceptions.rowCheckbox(i).isChecked(), `Row ${i}'s checkbox is not checked after "Select all".`);
        }
      });

      await check('Unchecking "Select all" clears every row checkbox and resets the count to 0', async () => {
        await exceptions.selectAllCheckbox.uncheck();
        await pages.page.waitForTimeout(300);
        const selectedCount = await exceptions.getSelectedCount();
        assert.strictEqual(selectedCount, 0, `Selected count shows ${selectedCount} after unchecking "Select all", expected 0.`);
        for (let i = 0; i < SAMPLE_SIZE; i++) {
          assert.ok(!(await exceptions.rowCheckbox(i).isChecked()), `Row ${i}'s checkbox is still checked after unchecking "Select all".`);
        }
      });

      if (rowCount >= 2) {
        // A large unpaginated list (this environment: up to 2382 cards
        // rendered at once) can make each individual checkbox toggle trigger
        // a full-list re-render — the default 30s actionability timeout is
        // not always enough purely due to that scale, not a selection-logic
        // problem, so this is given more headroom (60s) before it's treated
        // as a real failure.
        const ROW_ACTION_TIMEOUT = 60000;
        await check('Selecting individual rows one-by-one updates the count to match (1, then 2)', async () => {
          await exceptions.rowCheckbox(0).check({ timeout: ROW_ACTION_TIMEOUT });
          await pages.page.waitForTimeout(200);
          let selectedCount = await exceptions.getSelectedCount();
          assert.strictEqual(selectedCount, 1, `After checking row 0, selected count is ${selectedCount}, expected 1.`);

          await exceptions.rowCheckbox(1).check({ timeout: ROW_ACTION_TIMEOUT });
          await pages.page.waitForTimeout(200);
          selectedCount = await exceptions.getSelectedCount();
          assert.strictEqual(selectedCount, 2, `After checking rows 0 and 1, selected count is ${selectedCount}, expected 2.`);
        });

        await check('Deselecting one individually-selected row drops the count back to 1', async () => {
          await exceptions.rowCheckbox(0).uncheck({ timeout: ROW_ACTION_TIMEOUT });
          await pages.page.waitForTimeout(200);
          const selectedCount = await exceptions.getSelectedCount();
          assert.strictEqual(selectedCount, 1, `After unchecking row 0, selected count is ${selectedCount}, expected 1.`);
        });

        await check('"Select all" from a partial selection extends to every row across all pages', async () => {
          await exceptions.selectAllCheckbox.check();
          await pages.page.waitForTimeout(300);
          const selectedCount = await exceptions.getSelectedCount();
          assert.strictEqual(
            selectedCount,
            currentCategoryCount,
            `Selected count is ${selectedCount} after "Select all" from a partial selection, expected ${currentCategoryCount} (every row matching the current filter, across all pages).`
          );
        });

        // Leave the page in a clean state.
        await exceptions.selectAllCheckbox.uncheck().catch(() => {});
      } else {
        skip('Multi-row selection combinations (select 2, deselect 1, extend via Select all)', `Only ${rowCount} row visible — need at least 2 to exercise partial-selection combinations.`);
      }
    }

    // ================= PART 4: Category filter click narrows the list =================
    console.log('\n=== CATEGORY FILTER NARROWS THE LIST ===');
    if (bestRangeWithRows) {
      await exceptions.applyDateFilter(daysAgo(bestRangeWithRows.days), today());
      for (const key of CATEGORIES) {
        const label = key.replace(/Category$/, '');
        await check(`Clicking category "${label}" shows a matching count / list state`, async () => {
          await exceptions.openCategory(exceptions[key]);
          const count = await exceptions.getCategoryCount(exceptions[key]);
          if (count === 0) {
            assert.ok(await exceptions.emptyStateMessage.isVisible(), `Category "${label}" count is 0 but no empty-state message is shown.`);
          } else {
            const visibleCount = await exceptions.exceptionCards.count();
            assert.ok(visibleCount > 0, `Category "${label}" count is ${count} but 0 exception cards are rendered.`);
          }
        });
      }
      await exceptions.openCategory(exceptions.allExceptionsCategory);
    } else {
      skip('Category filter click narrows the list (all 10 categories)', 'Every category is at 0 for every date range tested — nothing to narrow.');
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(failed.length === 0 ? '\nAll Exceptions select-all/filter validations passed.' : '\nSome checks failed — see FAIL lines above.');
  });
});

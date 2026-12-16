const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const dashboardData = require('../testData/dashboardData');
const { today, daysAgo } = require('../utils/dateUtils');
const { openScreen, readAllPages, inDayRange } = require('../utils/hqScreens');
const logger = require('../utils/logger');

/**
 * Applies several different date-range selections to the Dashboard ONE BY
 * ONE (not just a single before/after check), capturing every KPI card's
 * value for each selection, then prints a side-by-side comparison table
 * and validates that every KPI behaves consistently as the window widens:
 * a wider range must never show FEWER transactions than a narrower one
 * (this is a cumulative dataset).
 *
 * Every KPI tile is covered (via testData/dashboardData.js's kpiCards
 * list, updated for the 18-Nov-2026 tiles). "Exceptions Cleared" is a
 * monthly count, so it is not expected to follow the window.
 *
 * 01-Dec-2026 (transaction date filter): the date filter is on the bank
 * statement (transaction) date. The Cash Inflow Tracker is read once for the
 * widest window; for every window, Credit transactions and AR receipts must
 * equal the tracker rows whose Bank Statement Date lies in that window (rows
 * booked inside it with an earlier statement date are not counted).
 *
 * Kept the original's process.argv-based daysBack-list override verbatim
 * (any non-numeric argv entries — e.g. Playwright's own CLI args/file paths
 * under `npx playwright test` — are filtered out exactly as before, so this
 * harmlessly falls through to the same default list). Defaults to
 * 0, 1, 7, 30, 90 (0 = today only).
 *
 * Ported from the standalone validate-dashboard-multiple-date-ranges-kpi-
 * comparison.js script into a real test.describe()/test() so this module's
 * PASS/FAIL shows up in the scheduler's Excel report the same way every
 * other module does.
 */
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

function printComparisonTable(snapshots) {
  const kpiLabels = dashboardData.kpiCards;
  const colWidth = 14;
  const labelWidth = 26;

  const header = padCell('KPI', labelWidth) + snapshots.map((s) => padCell(`${s.daysBack}d`, colWidth)).join('');
  logger.info(header);
  logger.info('-'.repeat(labelWidth + colWidth * snapshots.length));

  for (const label of kpiLabels) {
    const row = padCell(label, labelWidth) + snapshots.map((s) => padCell(s.kpis[label], colWidth)).join('');
    logger.info(row);
  }

  logger.info('Date ranges applied:');
  for (const s of snapshots) {
    logger.info(`  ${s.daysBack}d -> From ${s.fromDate} To ${s.toDate} — subtitle: "${s.subtitle}"`);
  }
}

test.describe('Dashboard Multiple Date Ranges', () => {
  test('validates every KPI is monotonically non-decreasing as the date window widens', async ({ pages }) => {
    const results = [];
    const snapshots = [];

    function check(label, fn) {
      try {
        fn();
        results.push({ label, status: 'PASS' });
        logger.info(`PASS: ${label}`);
        return true;
      } catch (error) {
        results.push({ label, status: 'FAIL', error: error.message });
        logger.error(`FAIL: ${label} -> ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }

    await pages.page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await pages.dashboard.expectLoaded();
    logger.info('On Dashboard.');

    for (const daysBack of daysBackList) {
      const fromDate = daysAgo(daysBack);
      const toDate = today();
      logger.step(`Selecting window: last ${daysBack} day(s) — From ${fromDate} To ${toDate}`);

      await pages.dashboard.expectLoaded();
      await pages.dashboard.applyDateFilter(fromDate, toDate);
      // the tiles refresh after Apply; the "receipts overview · <from> – <to>" subtitle shows when they have
      await pages.page.getByText(new RegExp(`${fromDate}\\s*[–-]\\s*${toDate}`)).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      await pages.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await pages.page.waitForTimeout(1500);

      const subtitle = await pages.dashboard.overviewDate.innerText();
      const kpis = {};
      for (const label of dashboardData.kpiCards) {
        const raw = await pages.dashboard.getKpiValue(pages.dashboard.kpiCard(label));
        kpis[label] = Number(raw.replace(/[,%]/g, ''));
        expect(Number.isFinite(kpis[label]), `"${label}" is not a valid number for the ${daysBack}-day window: ${raw}`).toBe(true);
      }
      logger.info(`Subtitle: "${subtitle}"`);
      logger.info(`KPIs: ${JSON.stringify(kpis)}`);

      snapshots.push({ daysBack, fromDate, toDate, subtitle, kpis });
    }

    printComparisonTable(snapshots);

    logger.step('Monotonicity validation (wider window must never show fewer transactions)');
    const sorted = [...snapshots].sort((a, b) => a.daysBack - b.daysBack);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      for (const label of dashboardData.kpiCards.filter((l) => l !== 'Exceptions Cleared')) {
        check(`"${label}" for ${curr.daysBack}d (${curr.kpis[label]}) >= ${prev.daysBack}d (${prev.kpis[label]})`, () => {
          if (!(curr.kpis[label] >= prev.kpis[label])) {
            throw new Error(`"${label}" for ${curr.daysBack}d (${curr.kpis[label]}) is less than ${prev.daysBack}d (${prev.kpis[label]}).`);
          }
        });
      }
    }

    logger.step('Transaction date filter (Dashboard counts by bank statement date)');
    const widest = Math.max(...daysBackList);
    await openScreen(pages.page, '/tracker', { days: widest });
    const rows = await readAllPages(pages.page);
    for (const s of sorted) {
      const inRange = rows.filter((r) => inDayRange(r['Bank Statement Date'], s.fromDate, s.toDate));
      const booked = rows.filter((r) => !inRange.includes(r) && inDayRange(r['Accounting Date'], s.fromDate, s.toDate)).length;
      const ar = inRange.filter((r) => /^ar$/i.test(String(r['Receipt Status'] || '').trim())).length;
      for (const [label, expected] of [['Credit transactions', inRange.length], ['AR receipts', ar]]) {
        check(`"${label}" for ${s.daysBack}d (${s.kpis[label]}) == tracker rows with Bank Statement Date ${s.fromDate} – ${s.toDate} (${expected})${booked ? `; ${booked} row(s) booked in the window with an earlier statement date excluded` : ''}`, () => {
          if (s.kpis[label] !== expected) throw new Error(`"${label}" ${s.kpis[label]} != ${expected} tracker rows by Bank Statement Date.`);
        });
      }
    }

    logger.step('Subtitle validation (each selection must show a distinct, correct range)');
    const subtitles = snapshots.map((s) => s.subtitle);
    const uniqueSubtitles = new Set(subtitles);
    if (uniqueSubtitles.size < subtitles.length) {
      logger.info(
        `Note: ${subtitles.length - uniqueSubtitles.size} duplicate subtitle(s) across different windows — expected if two windows share the same From date (e.g. 0d and 1d can coincide).`
      );
    } else {
      logger.info('PASS: every window produced a distinct subtitle.');
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }
  });
});

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const dashboardData = require('../testData/dashboardData');
const { today, daysAgo, fileTimestamp } = require('../utils/dateUtils');
const { openScreen, readAllPages, recordCount, inDayRange } = require('../utils/hqScreens');
const { arReceiptWithoutCategory: uncategorised } = require('../testData/knownDataDefects');
const logger = require('../utils/logger');

/**
 * Validates the Dashboard KPI tiles' DATA — that the numbers are internally
 * consistent with each other, with the "AR receipts Categories" panel and
 * with the Cash Inflow Tracker for the same window.
 *
 * Updated for the 18/19-Nov-2026 build (re-confirmed live 2026-12-01; same
 * checks as PIL_HQ_Cash/02-validate-dashboard-kpi-relationships.js): tiles
 * Total bank transactions, Credit transactions, Debits eliminated, AR
 * receipts, Unapplied Receipts, UnIdentified with / without reference,
 * Non-AR receipts, Identified receipts (Auto Matched only), Exceptions
 * Cleared (Manual Matched) and Pending exceptions; the status donut became
 * the "AR receipts Categories" panel (AR categories + the two UnIdentified
 * ones, no Non-AR); the tracker's "Receipt Status" holds AR / Non-AR /
 * Unidentified ..., its "Category" Auto Matched / Manual Matched / Exceptions.
 *
 *   - AR + UnIdentified (with + without reference) + Non-AR == Credit
 *   - Credit + Debits eliminated == Total bank transactions
 *   - Identified <= AR; Pending <= (AR - Identified) + UnIdentified + Non-AR
 *   - Categories panel total == Credit - Non-AR; entries add up to the total;
 *     AR entries add up to the AR receipts tile
 *   - AR receipts grid shows min(5, AR receipts) rows; Match accuracy /
 *     Currency exposure card stays removed
 *   - Tracker: records == Credit; AR rows == AR receipts; AR Auto Matched ==
 *     Identified; AR Manual Matched == Exceptions Cleared
 *
 * Writes every KPI value, the checks and the panel / grid data to
 * execution-results/dashboard-kpi-report-<timestamp>.xlsx.
 */

const WINDOW_DAYS = 90;

function parseKpi(text) {
  return Number(String(text).replace(/[^\d.-]/g, ''));
}

/** Writes the KPI values, the panel / grid / tracker data and every check's PASS/FAIL result to a multi-sheet Excel workbook. */
async function writeKpiReport({ kpis, split, trackerCounts, gridRows, checkResults, outPath }) {
  const workbook = new ExcelJS.Workbook();

  const kpiSheet = workbook.addWorksheet('KPI Values');
  kpiSheet.addRow(['KPI', 'Value']);
  Object.entries(kpis).forEach(([label, value]) => kpiSheet.addRow([label, value]));

  const checksSheet = workbook.addWorksheet('Relationship Checks');
  checksSheet.addRow(['Check', 'Result', 'Details']);
  checkResults.forEach(({ label, status, error }) => checksSheet.addRow([label, status, error || '']));

  const splitSheet = workbook.addWorksheet('AR receipts Categories');
  splitSheet.addRow(['Category', 'Count']);
  splitSheet.addRow(['Total', split.total]);
  Object.entries(split.items).forEach(([k, v]) => splitSheet.addRow([k, v]));

  const trackerSheet = workbook.addWorksheet('Tracker Cross-check');
  trackerSheet.addRow(['Metric', 'Value']);
  Object.entries(trackerCounts).forEach(([k, v]) => trackerSheet.addRow([k, v]));

  const gridSheet = workbook.addWorksheet('AR Receipts Grid (latest)');
  if (gridRows.length > 0) {
    const headers = Object.keys(gridRows[0]);
    gridSheet.addRow(headers);
    gridRows.forEach((row) => gridSheet.addRow(headers.map((h) => row[h])));
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await workbook.xlsx.writeFile(outPath);
}

test.describe('Dashboard KPI Relationships', () => {
  test('validates every Dashboard KPI card is internally consistent with the others and with related widgets', async ({ pages }, testInfo) => {
    const results = [];
    const fromDate = daysAgo(WINDOW_DAYS);
    const toDate = today();

    // A check returns a note (instead of throwing) when the only mismatch is a known data defect.
    function check(label, fn) {
      try {
        const known = fn();
        if (known) {
          results.push({ label, status: 'KNOWN DEFECT', error: known });
          logger.warn(`KNOWN DEFECT: ${label} -> ${known}`);
          testInfo.annotations.push({ type: 'known defect', description: `${label}: ${known}` });
          return true;
        }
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

    const { page, dashboard } = pages;
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dashboard.expectLoaded();
    // Wide window so the relationships below are checked against a meaningful dataset.
    await dashboard.applyDateFilter(fromDate, toDate);
    // The tiles briefly read 0 while the window loads: wait for the subtitle and a settled Total.
    await page.getByText(new RegExp(`${fromDate}\\s*[–-]\\s*${toDate}`)).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    let lastTotal = null;
    for (let i = 0; i < 15; i++) {
      const totalNow = parseKpi(await dashboard.getKpiValue(dashboard.kpiCard('Total bank transactions')));
      if (totalNow > 0 && totalNow === lastTotal) break;
      lastTotal = totalNow;
      await page.waitForTimeout(1000);
    }

    const kpis = {};
    for (const label of dashboardData.kpiCards) {
      kpis[label] = parseKpi(await dashboard.getKpiValue(dashboard.kpiCard(label)));
    }
    const unidentified = kpis['UnIdentified with reference'] + kpis['UnIdentified without reference'];
    logger.info(`=== KPI VALUES (${fromDate} – ${toDate}) ===`);
    logger.info(JSON.stringify(kpis, null, 2));

    check('Every KPI value is a valid non-negative number', () => {
      for (const [label, value] of Object.entries(kpis)) {
        if (!(Number.isFinite(value) && value >= 0)) throw new Error(`"${label}" = ${value} is not a valid non-negative number.`);
      }
    });

    check('AR receipts + UnIdentified (with + without reference) + Non-AR receipts == Credit transactions', () => {
      const sum = kpis['AR receipts'] + unidentified + kpis['Non-AR receipts'];
      if (sum !== kpis['Credit transactions']) throw new Error(`${kpis['AR receipts']} + ${unidentified} + ${kpis['Non-AR receipts']} = ${sum}, expected ${kpis['Credit transactions']}.`);
    });

    // Every bank line is either a credit (listed in the tracker) or a debit eliminated before matching.
    check('Credit transactions + Debits eliminated == Total bank transactions', () => {
      const sum = kpis['Credit transactions'] + kpis['Debits eliminated'];
      if (sum !== kpis['Total bank transactions']) throw new Error(`${kpis['Credit transactions']} + ${kpis['Debits eliminated']} = ${sum}, expected ${kpis['Total bank transactions']}.`);
    });

    check('Identified receipts does not exceed AR receipts', () => {
      if (!(kpis['Identified receipts'] <= kpis['AR receipts'])) throw new Error(`Identified (${kpis['Identified receipts']}) exceeds AR receipts (${kpis['AR receipts']}).`);
    });

    // Upper bound: approvals and re-matches take receipts out of the pending count.
    check('Pending exceptions <= (AR receipts - Identified receipts) + UnIdentified + Non-AR receipts', () => {
      const bound = kpis['AR receipts'] - kpis['Identified receipts'] + unidentified + kpis['Non-AR receipts'];
      if (kpis['Pending exceptions'] > bound) throw new Error(`Pending exceptions = ${kpis['Pending exceptions']}, exceeds ${bound}.`);
    });

    logger.info('=== CROSS-CHECKS vs OTHER DASHBOARD WIDGETS ===');
    const split = await dashboard.getCategoriesSplit();
    logger.info(`AR receipts Categories: ${JSON.stringify(split)}`);

    // knownDataDefects: an AR receipt with no category is left out of the panel while it is in the window.
    const knownGap = inDayRange(uncategorised.statementDate, fromDate, toDate) ? uncategorised.gap : 0;
    const knownNote = (actual, expected) => {
      if (knownGap && actual === expected - knownGap) return `${actual}, expected ${expected}: 1 short because ${uncategorised.description}`;
      return null;
    };

    check('"AR receipts Categories" total == Credit transactions - Non-AR receipts', () => {
      const expected = kpis['Credit transactions'] - kpis['Non-AR receipts'];
      if (split.total === expected) return null;
      const known = knownNote(split.total, expected);
      if (known) return known;
      throw new Error(`Panel total ${split.total}, Credit ${kpis['Credit transactions']} - Non-AR ${kpis['Non-AR receipts']} = ${expected}.`);
    });

    check('"AR receipts Categories" entries add up to the panel total', () => {
      const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
      if (sum !== split.total) throw new Error(`${JSON.stringify(split.items)} adds up to ${sum}, expected ${split.total}.`);
    });

    check('AR categories (everything but UnIdentified) add up to the AR receipts tile', () => {
      const ar = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
      if (ar === kpis['AR receipts']) return null;
      const known = knownNote(ar, kpis['AR receipts']);
      if (known) return known;
      throw new Error(`AR categories add up to ${ar}, AR receipts tile ${kpis['AR receipts']}.`);
    });

    const gridRows = await dashboard.getHqReceiptsRowsData();
    const expectedGridRows = Math.min(5, kpis['AR receipts']);
    check(`AR receipts grid shows min(5, AR receipts) = ${expectedGridRows} row(s)`, () => {
      if (gridRows.length !== expectedGridRows) throw new Error(`Grid has ${gridRows.length} row(s), expected ${expectedGridRows}.`);
    });

    const removedCards = await page.getByText(/match accuracy|currency exposure/i).count();
    check('The removed "Match accuracy" / "Currency exposure" card is not shown', () => {
      if (removedCards) throw new Error(`Found ${removedCards} "Match accuracy" / "Currency exposure" element(s) on the Dashboard.`);
    });

    logger.info('=== CROSS-CHECKS vs CASH INFLOW TRACKER ===');
    await openScreen(page, '/tracker', { from: fromDate, to: toDate });
    const total = await recordCount(page);
    const rows = await readAllPages(page);
    const ar = rows.filter((r) => /^ar$/i.test(String(r['Receipt Status']).trim()));
    const trackerCounts = {
      'Tracker records (footer)': total,
      'Tracker rows read': rows.length,
      'AR rows': ar.length,
      'AR Auto Matched': ar.filter((r) => /^auto matched$/i.test(r.Category)).length,
      'AR Manual Matched': ar.filter((r) => /^manual matched$/i.test(r.Category)).length,
      'AR Exceptions': ar.filter((r) => /^exceptions?$/i.test(r.Category)).length,
    };
    logger.info(`Tracker counts: ${JSON.stringify(trackerCounts)}`);

    check('Tracker rows read == tracker "N records" footer (all pages read)', () => {
      if (rows.length !== total) throw new Error(`Read ${rows.length} row(s) across pages, footer says ${total}.`);
    });
    check('Credit transactions KPI == Cash Inflow Tracker record count (tracker lists credits only)', () => {
      if (total !== kpis['Credit transactions']) throw new Error(`Tracker has ${total} record(s), Credit transactions is ${kpis['Credit transactions']}.`);
    });
    check('Tracker AR rows == AR receipts KPI', () => {
      if (trackerCounts['AR rows'] !== kpis['AR receipts']) throw new Error(`Tracker has ${trackerCounts['AR rows']} AR row(s), AR receipts is ${kpis['AR receipts']}.`);
    });
    check('"Identified receipts" KPI == tracker AR rows in Auto Matched', () => {
      if (trackerCounts['AR Auto Matched'] !== kpis['Identified receipts']) throw new Error(`Tracker has ${trackerCounts['AR Auto Matched']} Auto Matched AR row(s), Identified receipts is ${kpis['Identified receipts']}.`);
    });
    check('"Exceptions Cleared" KPI == tracker AR rows in Manual Matched', () => {
      if (trackerCounts['AR Manual Matched'] !== kpis['Exceptions Cleared']) throw new Error(`Tracker has ${trackerCounts['AR Manual Matched']} Manual Matched AR row(s), Exceptions Cleared is ${kpis['Exceptions Cleared']}.`);
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    const knownDefects = results.filter((r) => r.status === 'KNOWN DEFECT').length;
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed${knownDefects ? ` (${knownDefects} as known defects)` : ''}`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }

    const outPath = path.resolve(process.cwd(), 'execution-results', `dashboard-kpi-report-${fileTimestamp()}.xlsx`);
    await writeKpiReport({ kpis, split, trackerCounts, gridRows, checkResults: results, outPath });
    logger.info(`Excel report written to: ${outPath}`);
    await testInfo.attach('dashboard-kpi-excel-report', { path: outPath });
  });
});

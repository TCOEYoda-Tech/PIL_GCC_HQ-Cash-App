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
 * Sweeps the Dashboard's date filter across 5 windows (0d/1d/7d/30d/90d),
 * applying each one by one, and builds a KPI comparison table across all
 * ranges — plus the same relationship checks as
 * 02-validate-dashboard-kpi-relationships.spec.js, re-run at every range so
 * the "All validations passed" line reflects every window, not just one.
 *
 * Updated for the 18/19-Nov-2026 build (re-confirmed live 2026-12-01): the
 * tiles of testData/dashboardData.js and the "AR receipts Categories" panel
 * (no Non-AR), as in PIL_HQ_Cash/03-validate-dashboard-kpi-date-range-
 * comparison.js.
 *
 * 01-Dec-2026 (transaction date filter): the date filter on the Dashboard,
 * Cash Inflow Tracker and Exceptions is on the bank statement (transaction)
 * date. For every range the tracker and Exceptions are read for the same
 * range: every row listed must have its Bank Statement Date in the range,
 * and Credit transactions must equal the tracker's record count.
 */

const RANGES = [
  { label: '0d', days: 0 },
  { label: '1d', days: 1 },
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: '90d', days: 90 },
];

function parseKpi(text) {
  return Number(String(text).replace(/[^\d.-]/g, ''));
}

/**
 * Same relationship checks as 02-validate-dashboard-kpi-relationships.spec.js, parameterized by one range's KPI + panel data.
 * A check returns a note (instead of throwing) when the only mismatch is a known data defect (testData/knownDataDefects.js).
 */
function runRelationshipChecks(kpis, split, from, to) {
  const results = [];
  const track = (label, fn) => {
    try {
      const known = fn();
      results.push({ label, passed: true, message: known || '', known: !!known });
    } catch (error) {
      results.push({ label, passed: false, message: error.message });
    }
  };
  const unidentified = kpis['UnIdentified with reference'] + kpis['UnIdentified without reference'];

  track('Every KPI value is a valid non-negative number', () => {
    for (const [label, value] of Object.entries(kpis)) {
      if (!(Number.isFinite(value) && value >= 0)) throw new Error(`"${label}" = ${value} is not a valid non-negative number.`);
    }
  });

  track('AR receipts + UnIdentified (with + without reference) + Non-AR receipts == Credit transactions', () => {
    const sum = kpis['AR receipts'] + unidentified + kpis['Non-AR receipts'];
    if (sum !== kpis['Credit transactions']) throw new Error(`${sum} != ${kpis['Credit transactions']}.`);
  });

  track('Credit transactions + Debits eliminated == Total bank transactions', () => {
    const sum = kpis['Credit transactions'] + kpis['Debits eliminated'];
    if (sum !== kpis['Total bank transactions']) throw new Error(`${sum} != ${kpis['Total bank transactions']}.`);
  });

  track('Identified receipts does not exceed AR receipts', () => {
    if (!(kpis['Identified receipts'] <= kpis['AR receipts'])) throw new Error(`${kpis['Identified receipts']} > ${kpis['AR receipts']}.`);
  });

  track('Pending exceptions <= (AR receipts - Identified receipts) + UnIdentified + Non-AR receipts', () => {
    const bound = kpis['AR receipts'] - kpis['Identified receipts'] + unidentified + kpis['Non-AR receipts'];
    if (kpis['Pending exceptions'] > bound) throw new Error(`${kpis['Pending exceptions']} > ${bound}.`);
  });

  // An AR receipt with no category is left out of the panel while it is in the range.
  const knownGap = inDayRange(uncategorised.statementDate, from, to) ? uncategorised.gap : 0;
  const knownNote = (actual, expected) => (knownGap && actual === expected - knownGap
    ? `${actual} != ${expected}: 1 short because ${uncategorised.description}`
    : null);

  // The panel lists the AR categories and the two UnIdentified ones; Non-AR receipts are not part of it.
  track('"AR receipts Categories" total == Credit transactions - Non-AR receipts', () => {
    const expected = kpis['Credit transactions'] - kpis['Non-AR receipts'];
    if (split.total === expected) return null;
    const known = knownNote(split.total, expected);
    if (known) return known;
    throw new Error(`${split.total} != ${kpis['Credit transactions']} - ${kpis['Non-AR receipts']} = ${expected}.`);
  });

  track('AR categories (everything but UnIdentified) add up to the AR receipts tile', () => {
    const ar = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
    if (ar === kpis['AR receipts']) return null;
    const known = knownNote(ar, kpis['AR receipts']);
    if (known) return known;
    throw new Error(`${ar} != ${kpis['AR receipts']}.`);
  });

  return results;
}

/**
 * Transaction date filter (01-Dec-2026): the tracker and Exceptions list, for
 * the same range, only rows whose Bank Statement Date is in the range, and
 * Credit transactions is the tracker's row count for that range.
 */
async function runDateBasisChecks(page, kpis, from, to) {
  const results = [];
  const track = (label, fn) => {
    try {
      fn();
      results.push({ label, passed: true, message: '' });
    } catch (error) {
      results.push({ label, passed: false, message: error.message });
    }
  };
  const outside = (rows) => rows.filter((r) => !inDayRange(r['Bank Statement Date'], from, to))
    .map((r) => `${r['Receipt ID']} (statement ${r['Bank Statement Date']}, accounting ${r['Accounting Date']})`);

  await openScreen(page, '/tracker', { from, to });
  const total = await recordCount(page);
  const tracker = await readAllPages(page);
  track(`Cash Inflow Tracker ${from} – ${to}: every row's Bank Statement Date is in the range`, () => {
    const bad = outside(tracker);
    if (bad.length) throw new Error(`${bad.length} of ${tracker.length} row(s) outside the range: ${bad.slice(0, 5).join('; ')}`);
  });
  track('Credit transactions == Cash Inflow Tracker rows for the same range (bank statement date)', () => {
    const count = Number.isFinite(total) ? total : tracker.length;
    if (count !== kpis['Credit transactions']) throw new Error(`Tracker lists ${count} row(s), Credit transactions ${kpis['Credit transactions']}.`);
  });

  await openScreen(page, '/exceptions', { from, to });
  const exceptions = await readAllPages(page);
  track(`Exceptions ${from} – ${to}: every row's Bank Statement Date is in the range`, () => {
    const bad = outside(exceptions);
    if (bad.length) throw new Error(`${bad.length} of ${exceptions.length} row(s) outside the range: ${bad.slice(0, 5).join('; ')}`);
  });

  await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return results;
}

/** Pads a cell to a fixed column width for the console comparison table. */
function padCell(text, width) {
  const s = String(text);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function printComparisonTable(kpiLabels, matrix) {
  const kpiColWidth = Math.max(...kpiLabels.map((l) => l.length), 'KPI'.length) + 2;
  const rangeColWidth = 6;

  let header = padCell('KPI', kpiColWidth);
  RANGES.forEach((r) => {
    header += '| ' + padCell(r.label, rangeColWidth - 2);
  });
  logger.info(header);
  logger.info('-'.repeat(header.length));

  kpiLabels.forEach((label) => {
    let row = padCell(label, kpiColWidth);
    RANGES.forEach((r) => {
      row += '| ' + padCell(matrix[label][r.label], rangeColWidth - 2);
    });
    logger.info(row);
  });
}

async function writeComparisonReport({ kpiLabels, matrix, allRangeResults, outPath }) {
  const workbook = new ExcelJS.Workbook();

  const cmpSheet = workbook.addWorksheet('KPI Comparison by Date Range');
  cmpSheet.addRow(['KPI', ...RANGES.map((r) => r.label)]);
  kpiLabels.forEach((label) => {
    cmpSheet.addRow([label, ...RANGES.map((r) => matrix[label][r.label])]);
  });

  const checksSheet = workbook.addWorksheet('Relationship Checks (ranges)');
  checksSheet.addRow(['Date range', 'Check', 'Result', 'Details']);
  allRangeResults.forEach(({ range, results }) => {
    results.forEach(({ label, passed, message, known }) => {
      checksSheet.addRow([range, label, known ? 'KNOWN DEFECT' : passed ? 'PASS' : 'FAIL', message || '']);
    });
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await workbook.xlsx.writeFile(outPath);
}

test.describe('Dashboard KPI Date Range Comparison', () => {
  test('sweeps the Dashboard date filter across 0d/1d/7d/30d/90d and validates KPI relationships hold at every range', async ({ pages }, testInfo) => {
    let allPassed = true;
    const { page, dashboard } = pages;

    const kpiLabels = [...dashboardData.kpiCards];
    const matrix = {};
    kpiLabels.forEach((label) => {
      matrix[label] = {};
    });
    const allRangeResults = [];

    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dashboard.expectLoaded();

    for (const range of RANGES) {
      const from = daysAgo(range.days);
      const to = today();
      logger.step(`Applying date range: ${range.label} (${from} – ${to})`);
      await dashboard.expectLoaded();
      await dashboard.applyDateFilter(from, to);
      // the tiles refresh after Apply; the "receipts overview · <from> – <to>" subtitle shows when they have
      await page.getByText(new RegExp(`${from}\\s*[–-]\\s*${to}`)).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1500);

      const kpis = {};
      for (const label of dashboardData.kpiCards) {
        kpis[label] = parseKpi(await dashboard.getKpiValue(dashboard.kpiCard(label)));
        matrix[label][range.label] = kpis[label];
      }

      const split = await dashboard.getCategoriesSplit();
      const results = runRelationshipChecks(kpis, split, from, to);
      results.push(...await runDateBasisChecks(page, kpis, from, to));
      results.forEach(({ label, passed, message, known }) => {
        const fullLabel = `[${range.label}] ${label}`;
        if (known) {
          logger.warn(`  KNOWN DEFECT: ${fullLabel}
        ${message}`);
          testInfo.annotations.push({ type: 'known defect', description: `${fullLabel}: ${message}` });
          return;
        }
        logger.info(`  ${passed ? 'PASS' : 'FAIL'}: ${fullLabel}${passed ? '' : `\n        ${message}`}`);
        if (!passed) {
          allPassed = false;
          expect.soft(message, fullLabel).toBe(undefined);
        }
      });
      allRangeResults.push({ range: range.label, results });
    }

    logger.info(`Comparison table (all ${kpiLabels.length} KPIs across ${RANGES.length} date-range selections applied one by one):`);
    printComparisonTable(kpiLabels, matrix);

    const outPath = path.resolve(process.cwd(), 'execution-results', `dashboard-kpi-date-range-comparison-${fileTimestamp()}.xlsx`);
    await writeComparisonReport({ kpiLabels, matrix, allRangeResults, outPath });
    logger.info(`Excel report written to: ${outPath}`);
    await testInfo.attach('dashboard-kpi-date-range-comparison-excel-report', { path: outPath });

    logger.info(`All validations passed: ${allPassed}`);
  });
});

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const dashboardData = require('./testData/dashboardData');
const { today, daysAgo, fileTimestamp } = require('./utils/dateUtils');
const { readScreenRows, inStatementRange } = require('./utils/appCompat');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Sweeps the Dashboard's date filter across 5 windows (0d/1d/7d/30d/90d),
 * applying each one by one, and builds a KPI comparison table across all
 * ranges — plus the same relationship checks as
 * 02_validate-dashboard-kpi-relationships.js, re-run at every range so the
 * "All validations passed" line reflects every window, not just one.
 *
 * "Ready for Oracle Upload" is kept as a row for format parity with the
 * original 9-KPI layout, but reported as N/A: confirmed live 2026-08-24 (and
 * re-confirmed 2026-08-28) that card no longer exists on the Dashboard — see
 * testData/dashboardData.js.
 *
 * 01-Dec-2026 (Screens and filters — transaction date filter): the date
 * filter on the Dashboard, Cash Inflow Tracker and Exceptions is on the bank
 * statement (transaction) date, not the accounting / upload date. For every
 * range the script also reads the tracker and Exceptions for the same range
 * and checks that every row listed has its Bank Statement Date in the range
 * and that Credit transactions equals the tracker rows of that range.
 *
 * Run with: node validate-dashboard-kpi-date-range-comparison.js
 * Requires a captured session (npm run auth:login).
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

function report(label, fn) {
  return fn()
    .then(() => ({ ok: true, message: '' }))
    .catch((err) => ({ ok: false, message: err.message }));
}

/** Same relationship checks as 02_validate-dashboard-kpi-relationships.js, parameterized by one range's KPI+split data. */
async function runRelationshipChecks(kpis, split) {
  const results = [];
  const track = async (label, fn) => {
    const { ok, message } = await report(label, fn);
    results.push({ label, passed: ok, message });
  };

  await track('Every KPI value is a valid non-negative number', async () => {
    for (const [label, value] of Object.entries(kpis)) {
      assert.ok(Number.isFinite(value) && value >= 0, `"${label}" = ${value} is not a valid non-negative number.`);
    }
  });

  // 18-Nov-2026 tiles: AR receipts / UnIdentified with + without reference / Non-AR receipts / Identified
  // receipts (was HQ / UnIdentified / Non-AR / Auto Matched); the status donut became the "AR receipts
  // Categories" panel, whose total is every credit and whose non-UnIdentified entries make up AR receipts.
  const unidentified = kpis['UnIdentified with reference'] + kpis['UnIdentified without reference'];
  await track('AR receipts + UnIdentified (with + without reference) + Non-AR receipts == Credit transactions', async () => {
    const sum = kpis['AR receipts'] + unidentified + kpis['Non-AR receipts'];
    assert.strictEqual(sum, kpis['Credit transactions'], `${sum} != ${kpis['Credit transactions']}.`);
  });

  await track('Credit transactions + Debits eliminated == Total bank transactions', async () => {
    const sum = kpis['Credit transactions'] + kpis['Debits eliminated'];
    assert.strictEqual(sum, kpis['Total bank transactions'], `${kpis['Credit transactions']} + ${kpis['Debits eliminated']} = ${sum} != ${kpis['Total bank transactions']}.`);
  });

  await track('Identified receipts does not exceed AR receipts', async () => {
    assert.ok(kpis['Identified receipts'] <= kpis['AR receipts'], `${kpis['Identified receipts']} > ${kpis['AR receipts']}.`);
  });

  await track('Pending exceptions <= (AR receipts - Identified receipts) + UnIdentified + Non-AR receipts', async () => {
    const bound = kpis['AR receipts'] - kpis['Identified receipts'] + unidentified + kpis['Non-AR receipts'];
    assert.ok(kpis['Pending exceptions'] <= bound, `${kpis['Pending exceptions']} > ${bound}.`);
  });

  // The panel lists the AR categories and the two UnIdentified ones; Non-AR receipts are not part of it.
  await track('"AR receipts Categories" total == Credit transactions - Non-AR receipts', async () => {
    const expected = kpis['Credit transactions'] - kpis['Non-AR receipts'];
    assert.strictEqual(split.total, expected, `${split.total} != ${kpis['Credit transactions']} - ${kpis['Non-AR receipts']} = ${expected}.`);
  });

  await track('"AR receipts Categories" entries add up to the panel total', async () => {
    const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
    assert.strictEqual(sum, split.total, `${JSON.stringify(split.items)} = ${sum} != ${split.total}.`);
  });

  await track('AR categories (all but UnIdentified) add up to AR receipts', async () => {
    const ar = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
    assert.strictEqual(ar, kpis['AR receipts'], `${ar} != ${kpis['AR receipts']}.`);
  });

  return results;
}

/**
 * Transaction date filter (01-Dec-2026): the tracker and Exceptions list, for the
 * same range, only rows whose Bank Statement Date is in the range, and the
 * Dashboard's Credit transactions is the tracker's row count for that range.
 */
async function runDateBasisChecks(page, kpis, from, to) {
  const results = [];
  const track = async (label, fn) => {
    const { ok, message } = await report(label, fn);
    results.push({ label, passed: ok, message });
  };
  const outside = (rows) => rows.filter((r) => !inStatementRange(r, from, to))
    .map((r) => `${r['Receipt ID']} (statement ${r['Bank Statement Date']}, accounting ${r['Accounting Date']})`);

  const tracker = await readScreenRows(page, '/tracker', from, to);
  await track(`Cash Inflow Tracker ${from} – ${to}: every row's Bank Statement Date is in the range`, async () => {
    const bad = outside(tracker.rows);
    assert.deepStrictEqual(bad, [], `${bad.length} of ${tracker.rows.length} row(s) outside the range (filter not on the transaction date): ${bad.slice(0, 5).join('; ')}`);
  });
  await track('Credit transactions == Cash Inflow Tracker rows for the same range (bank statement date)', async () => {
    const count = tracker.total ?? tracker.rows.length;
    assert.strictEqual(count, kpis['Credit transactions'], `Tracker lists ${count} row(s), Credit transactions ${kpis['Credit transactions']}.`);
  });

  const exceptions = await readScreenRows(page, '/exceptions', from, to);
  await track(`Exceptions ${from} – ${to}: every row's Bank Statement Date is in the range`, async () => {
    const bad = outside(exceptions.rows);
    assert.deepStrictEqual(bad, [], `${bad.length} of ${exceptions.rows.length} row(s) outside the range (filter not on the transaction date): ${bad.slice(0, 5).join('; ')}`);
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
  console.log(header);
  console.log('-'.repeat(header.length));

  kpiLabels.forEach((label) => {
    let row = padCell(label, kpiColWidth);
    RANGES.forEach((r) => {
      row += '| ' + padCell(matrix[label][r.label], rangeColWidth - 2);
    });
    console.log(row);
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
    results.forEach(({ label, passed, message }) => {
      checksSheet.addRow([range, label, passed ? 'PASS' : 'FAIL', message || '']);
    });
  });

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await workbook.xlsx.writeFile(outPath);
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);

  const kpiLabels = [...dashboardData.kpiCards, 'Ready for Oracle Upload'];
  const matrix = {};
  kpiLabels.forEach((label) => {
    matrix[label] = {};
  });
  const allRangeResults = [];

  try {
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dashboard.expectLoaded();

    for (const range of RANGES) {
      console.log(`\n=== Applying date range: ${range.label} (last ${range.days} day(s)) ===`);
      await dashboard.applyDateFilter(daysAgo(range.days), today());
      // the tiles refresh after Apply; the "receipts overview · <from> – <to>" subtitle shows when they have
      await page.getByText(new RegExp(`${daysAgo(range.days)}\\s*[–-]\\s*${today()}`)).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1500);

      const kpis = {};
      for (const label of dashboardData.kpiCards) {
        const raw = await dashboard.getKpiValue(dashboard.kpiCard(label));
        kpis[label] = parseKpi(raw);
        matrix[label][range.label] = kpis[label];
      }
      // Card confirmed removed from the live Dashboard — see file header comment.
      matrix['Ready for Oracle Upload'][range.label] = 'N/A';

      const split = await dashboard.getCategoriesSplit();
      const results = await runRelationshipChecks(kpis, split);
      results.push(...await runDateBasisChecks(page, kpis, daysAgo(range.days), today()));
      await dashboard.expectLoaded();
      results.forEach(({ label, passed, message }) => {
        console.log(`  ${passed ? 'PASS' : 'FAIL'}: ${label}${passed ? '' : `\n        ${message}`}`);
        if (!passed) allPassed = false;
      });
      allRangeResults.push({ range: range.label, results });
    }

    console.log('\nComparison table (all 9 KPIs across 5 date-range selections applied one by one):');
    printComparisonTable(kpiLabels, matrix);

    const outPath = path.resolve(process.cwd(), 'execution-results', `dashboard-kpi-date-range-comparison-${fileTimestamp()}.xlsx`);
    await writeComparisonReport({ kpiLabels, matrix, allRangeResults, outPath });
    console.log(`\nExcel report written to: ${outPath}`);

    console.log(`\nAll validations passed: ${allPassed}`);
  } catch (error) {
    console.error(`\nUnexpected script error: ${error.message}`);
    allPassed = false;
  }

  await browser.close();
  process.exit(allPassed ? 0 : 1);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

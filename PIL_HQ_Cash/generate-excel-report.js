/**
 * Generates an Excel test-execution report from the Playwright JSON reporter
 * output (execution-results/results.json, configured in playwright.config.js).
 *
 * Run after a test run:
 *   npm test && npm run report:excel
 *
 * Produces:
 *   execution-results/Execution_Report_<timestamp>.xlsx   — Summary + All Tests + Passed + Failed sheets
 *   execution-results/Pass/Passed_Tests_<timestamp>.xlsx   — passed tests only
 *   execution-results/Fail/Failed_Tests_<timestamp>.xlsx   — failed tests only
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const RESULTS_JSON_PATH = path.resolve(process.cwd(), 'execution-results', 'results.json');
const EXECUTION_RESULTS_DIR = path.resolve(process.cwd(), 'execution-results');
const PASS_DIR = path.join(EXECUTION_RESULTS_DIR, 'Pass');
const FAIL_DIR = path.join(EXECUTION_RESULTS_DIR, 'Fail');

const STATUS_COLORS = {
  Passed: 'FFC6EFCE', // light green
  Failed: 'FFFFC7CE', // light red
  Skipped: 'FFFFEB9C', // light amber
};
const STATUS_FONT_COLORS = {
  Passed: 'FF006100',
  Failed: 'FF9C0006',
  Skipped: 'FF9C6500',
};

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function mapStatus(rawStatus) {
  switch (rawStatus) {
    case 'passed':
      return 'Passed';
    case 'failed':
    case 'timedOut':
    case 'interrupted':
      return 'Failed';
    case 'skipped':
      return 'Skipped';
    default:
      return rawStatus ? rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1) : 'Unknown';
  }
}

function extractTestCaseId(title) {
  const match = title.match(/^([A-Za-z]+(?:_[A-Za-z0-9]+)+)\s*-\s*/);
  return match ? match[1] : '';
}

function moduleNameFromFile(filePath) {
  if (!filePath) return '';
  return path.basename(filePath).replace(/\.spec\.[jt]s$/, '');
}

/** Recursively flattens Playwright's nested suite/spec tree into one row per test result. */
function collectRows(suite, inheritedFile, rows) {
  const currentFile = suite.file || inheritedFile;

  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      const results = test.results || [];
      const last = results[results.length - 1] || {};
      const status = mapStatus(last.status || test.status);
      const errorMessage = last.error ? String(last.error.message || last.error).split('\n')[0] : '';

      rows.push({
        testCaseId: extractTestCaseId(spec.title),
        module: moduleNameFromFile(currentFile),
        title: spec.title,
        status,
        durationMs: last.duration || 0,
        retries: Math.max(results.length - 1, 0),
        error: errorMessage,
      });
    }
  }

  for (const childSuite of suite.suites || []) {
    collectRows(childSuite, currentFile, rows);
  }
}

function loadResults() {
  if (!fs.existsSync(RESULTS_JSON_PATH)) {
    console.error(
      `\nNo Playwright JSON results found at ${RESULTS_JSON_PATH}.\n` +
        `Run the test suite first (e.g. "npm test"), then re-run "npm run report:excel".\n`
    );
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(RESULTS_JSON_PATH, 'utf8'));
  const rows = [];
  for (const fileSuite of raw.suites || []) {
    collectRows(fileSuite, fileSuite.file, rows);
  }
  return { raw, rows };
}

const ROW_COLUMNS = [
  { header: 'Test Case ID', key: 'testCaseId', width: 16 },
  { header: 'Module', key: 'module', width: 20 },
  { header: 'Test Title', key: 'title', width: 70 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Duration (ms)', key: 'durationMs', width: 14 },
  { header: 'Retries', key: 'retries', width: 10 },
  { header: 'Error Message', key: 'error', width: 60 },
];

function styleHeaderRow(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  headerRow.alignment = { vertical: 'middle' };
  headerRow.commit();
}

function addResultsSheet(workbook, sheetName, rows) {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = ROW_COLUMNS;
  sheet.addRows(rows);
  styleHeaderRow(sheet);
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(65 + ROW_COLUMNS.length - 1)}1` };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  for (let r = 2; r <= rows.length + 1; r++) {
    const statusCell = sheet.getCell(`D${r}`);
    const color = STATUS_COLORS[statusCell.value];
    if (color) {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      statusCell.font = { bold: true, color: { argb: STATUS_FONT_COLORS[statusCell.value] } };
    }
    sheet.getCell(`G${r}`).alignment = { wrapText: true };
    sheet.getCell(`C${r}`).alignment = { wrapText: true };
  }
  return sheet;
}

function addSummarySheet(workbook, rows, raw) {
  const total = rows.length;
  const passed = rows.filter((r) => r.status === 'Passed').length;
  const failed = rows.filter((r) => r.status === 'Failed').length;
  const skipped = rows.filter((r) => r.status === 'Skipped').length;
  const passRate = total > 0 ? ((passed / total) * 100).toFixed(1) : '0.0';
  const runDurationSec = raw.stats && raw.stats.duration ? (raw.stats.duration / 1000).toFixed(1) : 'N/A';
  const startedAt = raw.stats && raw.stats.startTime ? new Date(raw.stats.startTime).toLocaleString() : 'N/A';

  const sheet = workbook.addWorksheet('Summary');
  sheet.columns = [
    { header: 'Metric', key: 'metric', width: 28 },
    { header: 'Value', key: 'value', width: 40 },
  ];
  sheet.addRows([
    { metric: 'Run started at', value: startedAt },
    { metric: 'Total run duration (s)', value: runDurationSec },
    { metric: 'Total tests', value: total },
    { metric: 'Passed', value: passed },
    { metric: 'Failed', value: failed },
    { metric: 'Skipped', value: skipped },
    { metric: 'Pass rate (%)', value: passRate },
  ]);
  styleHeaderRow(sheet);

  const byModule = {};
  for (const row of rows) {
    const key = row.module || '(unknown)';
    byModule[key] = byModule[key] || { total: 0, passed: 0, failed: 0, skipped: 0 };
    byModule[key].total++;
    if (row.status === 'Passed') byModule[key].passed++;
    else if (row.status === 'Failed') byModule[key].failed++;
    else if (row.status === 'Skipped') byModule[key].skipped++;
  }

  sheet.addRow([]);
  const breakdownHeaderRow = sheet.addRow(['Module', 'Total', 'Passed', 'Failed', 'Skipped']);
  breakdownHeaderRow.font = { bold: true };
  breakdownHeaderRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } };
  });
  Object.entries(byModule)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([mod, stats]) => {
      sheet.addRow([mod, stats.total, stats.passed, stats.failed, stats.skipped]);
    });

  return sheet;
}

async function writeWorkbook(filePath, buildFn) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'generate-excel-report.js';
  workbook.created = new Date();
  buildFn(workbook);
  await workbook.xlsx.writeFile(filePath);
  return filePath;
}

async function main() {
  const { raw, rows } = loadResults();
  const stamp = timestamp();

  const passedRows = rows.filter((r) => r.status === 'Passed');
  const failedRows = rows.filter((r) => r.status === 'Failed');

  const mainReportPath = path.join(EXECUTION_RESULTS_DIR, `Execution_Report_${stamp}.xlsx`);
  await writeWorkbook(mainReportPath, (wb) => {
    addSummarySheet(wb, rows, raw);
    addResultsSheet(wb, 'All Tests', rows);
    addResultsSheet(wb, 'Passed', passedRows);
    addResultsSheet(wb, 'Failed', failedRows);
  });

  const passReportPath = path.join(PASS_DIR, `Passed_Tests_${stamp}.xlsx`);
  await writeWorkbook(passReportPath, (wb) => addResultsSheet(wb, 'Passed', passedRows));

  const failReportPath = path.join(FAIL_DIR, `Failed_Tests_${stamp}.xlsx`);
  await writeWorkbook(failReportPath, (wb) => addResultsSheet(wb, 'Failed', failedRows));

  const total = rows.length;
  const passRate = total > 0 ? ((passedRows.length / total) * 100).toFixed(1) : '0.0';

  console.log(`\nTest execution summary: ${passedRows.length}/${total} passed (${passRate}%), ${failedRows.length} failed.`);
  console.log(`\nReports written:`);
  console.log(`  ${mainReportPath}`);
  console.log(`  ${passReportPath}`);
  console.log(`  ${failReportPath}`);
}

main().catch((err) => {
  console.error('Failed to generate Excel report:', err);
  process.exit(1);
});

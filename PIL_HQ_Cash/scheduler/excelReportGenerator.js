/**
 * Builds Playwright-Test-Report.xlsx from a single run's raw Playwright JSON
 * reporter output. Schema and behaviour are fixed by spec:
 *   Test Case ID | Test Name | Status | Date | Start Time | End Time | Duration |
 *   Environment | Browser | Step Details | Screenshot | Error Details |
 *   Execution Machine | Scheduler Run ID
 *
 * "Hide Screenshot column for PASS and show for FAIL" is implemented as: the
 * Screenshot cell is left blank for passed tests and holds an embedded
 * thumbnail (or a file-path fallback if no screenshot attachment exists) for
 * failed tests — Excel has no concept of hiding a cell per-row, only whole
 * columns, so a shared, conditionally-populated column is the correct reading
 * of that requirement.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const STATUS_COLORS = { Passed: 'FFC6EFCE', Failed: 'FFFFC7CE', Skipped: 'FFFFEB9C' };
const STATUS_FONT_COLORS = { Passed: 'FF006100', Failed: 'FF9C0006', Skipped: 'FF9C6500' };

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

function formatDuration(ms) {
  if (!ms && ms !== 0) return '';
  const totalSec = ms / 1000;
  return `${totalSec.toFixed(1)}s`;
}

function formatStepDetails(steps) {
  if (!Array.isArray(steps) || steps.length === 0) return '';
  return steps
    .map((step, i) => `${i + 1}. ${step.title}${step.duration ? ` (${step.duration}ms)` : ''}`)
    .join('\n');
}

function formatError(result) {
  const err = result.error || (Array.isArray(result.errors) && result.errors[0]);
  if (!err) return '';
  const message = err.message || String(err);
  return message.split('\n').slice(0, 6).join('\n');
}

function findScreenshotAttachment(result) {
  if (!Array.isArray(result.attachments)) return null;
  return result.attachments.find((a) => a.name === 'screenshot' && a.path && fs.existsSync(a.path)) || null;
}

/** Recursively flattens Playwright's nested suite/spec tree into one row per test result. */
function collectRows(suite, inheritedFile, rows) {
  const currentFile = suite.file || inheritedFile;

  for (const spec of suite.specs || []) {
    for (const test of spec.tests || []) {
      const results = test.results || [];
      const last = results[results.length - 1] || {};
      const startTime = last.startTime ? new Date(last.startTime) : null;
      const endTime = startTime && last.duration ? new Date(startTime.getTime() + last.duration) : null;

      rows.push({
        testCaseId: extractTestCaseId(spec.title),
        testName: spec.title,
        module: path.basename(currentFile || '').replace(/\.spec\.[jt]s$/, ''),
        status: mapStatus(last.status || test.status),
        date: startTime ? startTime.toLocaleDateString() : '',
        startTime: startTime ? startTime.toLocaleTimeString() : '',
        endTime: endTime ? endTime.toLocaleTimeString() : '',
        duration: formatDuration(last.duration),
        browser: test.projectName || '',
        stepDetails: formatStepDetails(last.steps),
        screenshotPath: findScreenshotAttachment(last)?.path || null,
        errorDetails: formatError(last),
        attachments: Array.isArray(last.attachments) ? last.attachments : [],
      });
    }
  }

  for (const childSuite of suite.suites || []) {
    collectRows(childSuite, currentFile, rows);
  }
}

function loadRows(rawJsonPath) {
  if (!fs.existsSync(rawJsonPath)) {
    throw new Error(`Playwright JSON results not found at ${rawJsonPath}.`);
  }
  const raw = JSON.parse(fs.readFileSync(rawJsonPath, 'utf8'));
  const rows = [];
  for (const fileSuite of raw.suites || []) {
    collectRows(fileSuite, fileSuite.file, rows);
  }
  return { raw, rows };
}

const COLUMN_DEFS = [
  { header: 'Test Case ID', key: 'testCaseId', width: 16 },
  { header: 'Test Name', key: 'testName', width: 60 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Date', key: 'date', width: 14 },
  { header: 'Start Time', key: 'startTime', width: 14 },
  { header: 'End Time', key: 'endTime', width: 14 },
  { header: 'Duration', key: 'duration', width: 10 },
  { header: 'Environment', key: 'environment', width: 12 },
  { header: 'Browser', key: 'browser', width: 12 },
  { header: 'Step Details', key: 'stepDetails', width: 45 },
  { header: 'Screenshot', key: 'screenshotCol', width: 20 },
  { header: 'Error Details', key: 'errorDetails', width: 45 },
  { header: 'Execution Machine', key: 'executionMachine', width: 18 },
  { header: 'Scheduler Run ID', key: 'schedulerRunId', width: 24 },
];

function styleHeaderRow(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
  headerRow.alignment = { vertical: 'middle' };
}

/**
 * @param {string} rawJsonPath   Path to this run's raw Playwright JSON reporter output.
 * @param {object} context       { environment, executionMachine, schedulerRunId }
 * @param {string} outputXlsxPath Where to write Playwright-Test-Report.xlsx.
 */
async function generateReport(rawJsonPath, context, outputXlsxPath) {
  const { rows, raw } = loadRows(rawJsonPath);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'scheduler/excelReportGenerator.js';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Test Report');
  sheet.columns = COLUMN_DEFS;

  const screenshotColIndex = COLUMN_DEFS.findIndex((c) => c.key === 'screenshotCol') + 1;
  let rowNumber = 2; // header is row 1

  for (const row of rows) {
    sheet.addRow({
      testCaseId: row.testCaseId,
      testName: row.testName,
      status: row.status,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      duration: row.duration,
      environment: context.environment,
      browser: row.browser,
      stepDetails: row.stepDetails,
      screenshotCol: row.status === 'Failed' && !row.screenshotPath ? '(no screenshot captured)' : '',
      errorDetails: row.errorDetails,
      executionMachine: context.executionMachine,
      schedulerRunId: context.schedulerRunId,
    });

    const statusCell = sheet.getCell(`C${rowNumber}`);
    const color = STATUS_COLORS[statusCell.value];
    if (color) {
      statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      statusCell.font = { bold: true, color: { argb: STATUS_FONT_COLORS[statusCell.value] } };
    }

    // Screenshot only populated (embedded) for failed tests — blank for passed/skipped.
    if (row.status === 'Failed' && row.screenshotPath) {
      const ext = path.extname(row.screenshotPath).replace('.', '') || 'png';
      const imageId = workbook.addImage({ filename: row.screenshotPath, extension: ext === 'jpg' ? 'jpeg' : ext });
      sheet.addImage(imageId, {
        tl: { col: screenshotColIndex - 1 + 0.1, row: rowNumber - 1 + 0.1 },
        ext: { width: 140, height: 90 },
      });
      sheet.getRow(rowNumber).height = 70;
    }

    ['J', 'L'].forEach((col) => {
      sheet.getCell(`${col}${rowNumber}`).alignment = { wrapText: true, vertical: 'top' };
    });
    sheet.getCell(`B${rowNumber}`).alignment = { wrapText: true, vertical: 'top' };

    rowNumber++;
  }

  styleHeaderRow(sheet);
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + COLUMN_DEFS.length)}1` };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  // Run summary sheet
  const summarySheet = workbook.addWorksheet('Run Summary');
  const passed = rows.filter((r) => r.status === 'Passed').length;
  const failed = rows.filter((r) => r.status === 'Failed').length;
  const skipped = rows.filter((r) => r.status === 'Skipped').length;
  const total = rows.length;
  summarySheet.columns = [
    { header: 'Metric', key: 'k', width: 26 },
    { header: 'Value', key: 'v', width: 40 },
  ];
  summarySheet.addRows([
    { k: 'Scheduler Run ID', v: context.schedulerRunId },
    { k: 'Environment', v: context.environment },
    { k: 'Execution Machine', v: context.executionMachine },
    { k: 'Total tests', v: total },
    { k: 'Passed', v: passed },
    { k: 'Failed', v: failed },
    { k: 'Skipped', v: skipped },
    { k: 'Pass rate (%)', v: total > 0 ? ((passed / total) * 100).toFixed(1) : '0.0' },
    { k: 'Run duration (s)', v: raw.stats && raw.stats.duration ? (raw.stats.duration / 1000).toFixed(1) : 'N/A' },
  ]);
  styleHeaderRow(summarySheet);

  fs.mkdirSync(path.dirname(outputXlsxPath), { recursive: true });
  await workbook.xlsx.writeFile(outputXlsxPath);

  return { outputXlsxPath, total, passed, failed, skipped, rows };
}

module.exports = { generateReport, loadRows };

/**
 * Renders execution-results/history/execution-history.jsonl into an Excel
 * view for anyone who'd rather browse run history in a spreadsheet than JSON.
 *
 * Run manually any time:
 *   node scheduler/exportHistoryToExcel.js
 */
const path = require('path');
const ExcelJS = require('exceljs');
const { loadConfig } = require('./configLoader');
const { readHistory } = require('./executionHistory');

async function main() {
  const config = loadConfig();
  const historyPath = path.resolve(process.cwd(), config.paths.historyFile);
  const records = readHistory(historyPath);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Execution History');
  sheet.columns = [
    { header: 'Run ID', key: 'runId', width: 24 },
    { header: 'Schedule/Group Name', key: 'scheduleName', width: 22 },
    { header: 'Suite Name', key: 'suiteName', width: 20 },
    { header: 'Start Time', key: 'startTime', width: 22 },
    { header: 'End Time', key: 'endTime', width: 22 },
    { header: 'Duration (s)', key: 'durationSec', width: 12 },
    { header: 'Passed', key: 'passed', width: 10 },
    { header: 'Failed', key: 'failed', width: 10 },
    { header: 'Skipped', key: 'skipped', width: 10 },
    { header: 'Machine', key: 'machine', width: 18 },
    { header: 'User', key: 'user', width: 16 },
    { header: 'Report Path', key: 'reportPath', width: 60 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.addRows(records);
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const outPath = path.join(path.dirname(historyPath), 'Execution_History.xlsx');
  await workbook.xlsx.writeFile(outPath);
  console.log(`Wrote ${records.length} run(s) to ${outPath}`);
}

main().catch((err) => {
  console.error('Failed to export execution history:', err);
  process.exit(1);
});

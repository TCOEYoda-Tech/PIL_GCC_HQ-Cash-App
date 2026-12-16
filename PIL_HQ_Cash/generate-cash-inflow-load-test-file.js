const fs = require('fs');
const path = require('path');
const { HEADERS, buildPreamble, buildDbsBankStatementRows } = require('./testData/dbsBankStatementLoadTestTemplates');
const { buildReceiptFile } = require('./utils/receiptFileBuilder');
const { fileTimestamp } = require('./utils/dateUtils');

/**
 * Generates a raw DBS bank-statement-format Excel file (same schema as the
 * user-provided seed "DBS bank statements_Sept2.xlsx" — metadata preamble +
 * Date/Value Date/Transaction Description 1&2/Debit/Credit/Running Balance
 * table) with a large batch of varied transaction rows, for emailing to
 * gcc-touchless-ar-test@yoda-tech.com via send-cash-inflow-load-test-email.js.
 * Replaces the earlier flat "Cash Inflow Tracker" schema
 * (testData/cashInflowLoadTestTemplates.js) as the load test's data format.
 *
 * Run with: node generate-cash-inflow-load-test-file.js [count] [outPath]
 *   Defaults to 200 rows, load-test-files/cash-inflow-load-test-<timestamp>.xlsx
 */
(async () => {
  const count = Number(process.argv[2]) || 200;
  const outPath = process.argv[3]
    ? path.resolve(process.cwd(), process.argv[3])
    : path.resolve(process.cwd(), 'load-test-files', `cash-inflow-load-test-${fileTimestamp()}.xlsx`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const openingBalance = 42405415.08;
  const rows = buildDbsBankStatementRows(count, openingBalance);
  // Value Date (column index 1) cycles across a spread of days rather than
  // running strictly chronologically — derive the preamble's "Statement as
  // at / To" span from the actual min/max instead of assuming row order.
  const valueDates = rows.map((r) => r[1]);
  const byDate = (a, b) => new Date(a.replace(/-/g, ' ')) - new Date(b.replace(/-/g, ' '));
  const preamble = buildPreamble({
    fromDate: [...valueDates].sort(byDate)[0],
    toDate: [...valueDates].sort(byDate)[valueDates.length - 1],
    openingBalance,
  });
  await buildReceiptFile(outPath, HEADERS, rows, 'xlsx', preamble);

  console.log(`Generated ${rows.length} row(s) at ${outPath}`);
})();

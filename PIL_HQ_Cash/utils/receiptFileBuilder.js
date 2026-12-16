const ExcelJS = require('exceljs');

/**
 * Writes headers+rows to a real .xlsx or .csv file at filePath, matching
 * what a spreadsheet export would actually contain. `preambleRows`
 * (optional) are written before `headers` as-is — for formats like a raw
 * bank statement dump that carry a metadata block (account/statement-date/
 * balance lines) above the real column header row.
 */
async function buildReceiptFile(filePath, headers, rows, extension, preambleRows = []) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');
  preambleRows.forEach((row) => sheet.addRow(row));
  if (headers.length) sheet.addRow(headers);
  rows.forEach((row) => sheet.addRow(row));

  if (extension === 'csv') {
    await workbook.csv.writeFile(filePath);
  } else {
    await workbook.xlsx.writeFile(filePath);
  }
}

module.exports = { buildReceiptFile };

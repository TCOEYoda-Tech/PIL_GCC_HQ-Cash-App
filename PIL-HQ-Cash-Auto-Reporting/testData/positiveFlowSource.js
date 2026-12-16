const ExcelJS = require('exceljs');
const { parseArAgeingDynamic } = require('./preDeclarationInterimSource');

/**
 * Parses the "7. AR ageing" report (CUSTOMER AGING REPORT export) into
 * lookup indexes keyed by Invoice Reference and BL Number.
 *
 * Delegates to the header-name-based parser: the previous fixed column
 * index for Outstanding Amount (Payable Currency) — 27 — was actually the
 * ">365 Days" bucket in both "7. AR ageing (4).xlsx" and
 * "7. AR ageing (12) (2) (6).xlsx" (the real column is 28), so amount-based
 * disambiguation between AR lines sharing a token was comparing against the
 * wrong figure.
 */
async function parseArAgeing(filePath) {
  return parseArAgeingDynamic(filePath);
}

/**
 * Parses a DBS-format bank statement export (preamble + Date/Value Date/
 * Transaction Description 1&2/Debit/Credit/Running Balance table) into its
 * preamble metadata and transaction rows.
 *
 * Real layout confirmed against "DBS_USD_2026_Sep15 (4).xlsx": rows 1-5 are
 * the account/period/balance preamble, row 6 is the real header, data
 * starts row 7. Column positions (1-based): Date=1, Value Date=2,
 * Transaction Description 1=3, Transaction Description 2=4, Debit=5,
 * Credit=6, Running Balance=7.
 */
async function parseDbsStatement(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];

  const accountName = cellText(sheet.getRow(1), 2);
  const statementFrom = cellText(sheet.getRow(2), 2);
  const statementTo = cellText(sheet.getRow(2), 4);
  const openingBalance = cellNumber(sheet.getRow(3), 2);

  const rows = [];
  for (let r = 7; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const description1 = cellText(row, 3);
    const description2 = cellText(row, 4);
    if (!description1 && !description2) continue;
    rows.push({
      rowIndex: r,
      date: cellText(row, 1),
      valueDate: cellText(row, 2),
      description1,
      description2,
      debit: cellNumber(row, 5),
      credit: cellNumber(row, 6),
      runningBalance: cellNumber(row, 7),
    });
  }

  return { preamble: { accountName, statementFrom, statementTo, openingBalance }, rows };
}

/**
 * The core "positive flow" logic: for every DEPOSIT row that actually
 * carries a credit amount, tokenizes Transaction Description 2 on
 * whitespace and looks for a token that is an *exact* match against the AR
 * ageing report's Invoice Reference or BL Number sets — mirroring how a
 * remittance advice embeds a structured reference inside free text.
 *
 * Returns:
 *   - expected: one entry per DBS deposit that found an AR match — this is
 *     the set of receipts that should surface as HQ receipts (BL Number OR
 *     Invoice Reference equal to the AR ageing report) once ingested.
 *   - unmatchedDeposits: DEPOSIT rows with no AR counterpart — these should
 *     NOT appear as matched HQ receipts (useful context, not asserted on
 *     by the positive-flow script, but logged for visibility).
 */
function deriveExpectedHqReceipts({ dbsRows, arIndex }) {
  const expected = [];
  const unmatchedDeposits = [];

  for (const row of dbsRows) {
    if (row.description1 !== 'DEPOSIT') continue;
    if (!row.credit) continue;

    const tokens = row.description2.split(/\s+/).filter(Boolean);
    let match = null;
    for (const token of tokens) {
      if (arIndex.invoiceRefIndex.has(token)) {
        match = { matchedField: 'Invoice Reference', matchedToken: token, arRecords: arIndex.invoiceRefIndex.get(token) };
        break;
      }
      if (arIndex.blNumberIndex.has(token)) {
        match = { matchedField: 'BL Number', matchedToken: token, arRecords: arIndex.blNumberIndex.get(token) };
        break;
      }
    }

    if (!match) {
      unmatchedDeposits.push(row);
      continue;
    }

    // A token can legitimately appear on more than one AR ageing line
    // (e.g. re-used invoice numbers across customers/entities). Prefer the
    // AR record whose customer name is actually echoed in the bank
    // statement's own description text (DBS remittance text embeds the
    // payer/payee name) and whose outstanding amount matches the credit
    // amount — falling back to the first record if nothing disambiguates.
    const best =
      match.arRecords.find(
        (rec) => rec.customerName && row.description2.toUpperCase().includes(rec.customerName.toUpperCase()) && closeEnough(rec.outstandingAmount, row.credit)
      ) ||
      match.arRecords.find((rec) => rec.customerName && row.description2.toUpperCase().includes(rec.customerName.toUpperCase())) ||
      match.arRecords.find((rec) => closeEnough(rec.outstandingAmount, row.credit)) ||
      match.arRecords[0];

    expected.push({
      source: row,
      matchedField: match.matchedField,
      matchedToken: match.matchedToken,
      arRecord: best,
      candidateArRecords: match.arRecords,
      expectedCreditAmount: row.credit,
      expectedCustomerName: best.customerName,
      expectedInvoiceReference: best.invoiceReference,
      expectedBlNumber: best.blNumber,
      expectedCurrency: best.invoiceCurrency || 'USD',
    });
  }

  return { expected, unmatchedDeposits };
}

function closeEnough(a, b, tolerance = 0.01) {
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance;
}

function cellText(row, col) {
  const v = row.getCell(col).value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && v.richText) return v.richText.map((t) => t.text).join('').trim();
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

function cellNumber(row, col) {
  const v = row.getCell(col).value;
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

module.exports = { parseArAgeing, parseDbsStatement, deriveExpectedHqReceipts };

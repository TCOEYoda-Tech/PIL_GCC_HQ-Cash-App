const ExcelJS = require('exceljs');

/**
 * Parses the "Pre Declaration Form" workbook into a flat object.
 *
 * Real layout confirmed against "Pre_Declaration_automatch (4) (1).xlsx"
 * and "Pre_Declaration_automatch_p (1).xlsx": a label/value form on the
 * first sheet, label in column 1 and value in column 2, starting around
 * row 8. Rows are located by label text rather than fixed position so a
 * re-ordered or re-spaced form still parses. Payment Date arrives as a real
 * Date in one fixture and as an ISO string in the other — both handled.
 */
async function parsePreDeclarationForm(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];

  const fields = new Map(); // normalized label -> raw cell value
  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const label = normalizeLabel(cellText(row, 1));
    if (!label || fields.has(label)) continue;
    fields.set(label, row.getCell(2).value);
  }

  const text = (label) => rawToText(fields.get(normalizeLabel(label)));

  return {
    transactionReferenceNumber: text('Transaction Reference Number'),
    entity: text('Entity'),
    paymentDate: toDate(fields.get(normalizeLabel('Payment Date'))),
    paymentMethod: text('Payment method'),
    remittedBankName: text('Remitted Bank Name'),
    remittedBankAccountNumber: text('Remitted Bank account number'),
    paymentAmount: toNumber(fields.get(normalizeLabel('Payment Amount'))),
    paymentCurrency: text('Payment Currency').toUpperCase(),
    invoiceOrBl: text('Payment detail (Invoices/BL)'),
    remarks: text('Remarks'),
  };
}

/**
 * Parses the MT942 "Transaction statement" export (Interim Bank Statement).
 *
 * Real layout confirmed against "Interim Bank Statement (1) (3).xlsx": the
 * single sheet is a stack of per-account blocks, each one a 3-row banner
 * ("Account: <code> <bank>_<CCY>_<acct no>", "Company: ...") followed by
 * its own header row (BTC / Transaction date / Value date / Description /
 * Complementary info / Reference / Other reference / Debit (CCY) /
 * Credit (CCY) / Statement Id / Statement date / Direction) and then
 * Opening balance / transaction / Closing balance rows. The currency only
 * appears in the banner and the Debit/Credit header text, so every
 * transaction row is tagged with the block it sits in.
 */
async function parseInterimBankStatement(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];

  const rows = [];
  const accounts = [];
  let account = null;
  let cols = null;

  for (let r = 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const first = cellText(row, 1);

    if (/^Account:/i.test(first)) {
      account = parseAccountBanner(first);
      accounts.push(account);
      cols = null;
      continue;
    }

    const header = headerColumns(row);
    if (header.has('transaction date') && [...header.keys()].some((k) => k.startsWith('credit'))) {
      cols = header;
      if (account) {
        const creditHeader = [...header.keys()].find((k) => k.startsWith('credit'));
        const ccy = (creditHeader.match(/\(([a-z]{3})\)/) || [])[1];
        if (ccy && !account.currency) account.currency = ccy.toUpperCase();
      }
      continue;
    }

    if (!cols) continue;
    const description = cellText(row, cols.get('description'));
    if (/^(opening|closing) balance$/i.test(description)) continue;

    const transactionDate = toDate(row.getCell(cols.get('transaction date')).value);
    const credit = toNumber(row.getCell(colStartingWith(cols, 'credit')).value);
    const debit = toNumber(row.getCell(colStartingWith(cols, 'debit')).value);
    if (!transactionDate && credit === null && debit === null) continue;

    rows.push({
      rowIndex: r,
      accountCode: account ? account.accountCode : '',
      bankName: account ? account.bankName : '',
      accountNumber: account ? account.accountNumber : '',
      currency: account ? account.currency : '',
      btc: cellText(row, cols.get('btc')),
      transactionDate,
      valueDate: toDate(row.getCell(cols.get('value date')).value),
      description: [description, cellText(row, cols.get('complementary info'))].filter(Boolean).join(' | '),
      reference: cellText(row, cols.get('reference')),
      otherReference: cellText(row, cols.get('other reference')),
      credit,
      debit,
      direction: cellText(row, cols.get('direction')),
    });
  }

  return { accounts, rows };
}

/**
 * Parses the "7. AR ageing" CUSTOMER AGING REPORT export by header name
 * rather than fixed column index.
 *
 * positiveFlowSource.parseArAgeing hard-codes Outstanding Amount (Payable
 * Currency) at column 27, which is right for "7. AR ageing (4).xlsx" but
 * wrong for "7. AR ageing (12).xlsx" (column 28 there — an extra ">365
 * Days" bucket column shifted it). This locates the header row (the first
 * row carrying "Invoice Reference" within the top 20) and maps columns from
 * it. Duplicate header names (the aging buckets appear twice, payable then
 * functional currency) resolve to their first occurrence.
 */
async function parseArAgeingDynamic(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];

  let headerRow = 0;
  let cols = null;
  for (let r = 1; r <= Math.min(sheet.rowCount, 20); r++) {
    const header = headerColumns(sheet.getRow(r));
    if (header.has('invoice reference')) {
      headerRow = r;
      cols = header;
      break;
    }
  }
  if (!cols) throw new Error(`No "Invoice Reference" header row found in the first 20 rows of ${filePath}`);

  const required = ['customer name', 'invoice reference', 'bl number', 'invoice currency', 'outstanding amount (payable currency)'];
  const missing = required.filter((h) => !cols.has(h));
  if (missing.length) throw new Error(`AR ageing header row ${headerRow} is missing column(s): ${missing.join(', ')}`);

  const invoiceRefIndex = new Map(); // invoiceReference -> record[]
  const blNumberIndex = new Map(); // blNumber -> record[]
  const records = [];

  for (let r = headerRow + 1; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const customerName = cellText(row, cols.get('customer name'));
    const invoiceReference = cellText(row, cols.get('invoice reference'));
    const blNumber = cellText(row, cols.get('bl number'));
    if (!customerName && !invoiceReference && !blNumber) continue; // skip fully blank rows

    const record = {
      rowIndex: r,
      legalEntity: cellText(row, cols.get('legal entity')),
      customerCode: cellText(row, cols.get('customer code')),
      customerName,
      invoiceReference,
      blNumber,
      invoiceCurrency: cellText(row, cols.get('invoice currency')).toUpperCase(),
      outstandingAmount: toNumber(row.getCell(cols.get('outstanding amount (payable currency)')).value),
      originalInvoiceAmount: cols.has('original invoice amount') ? toNumber(row.getCell(cols.get('original invoice amount')).value) : null,
    };
    records.push(record);

    if (invoiceReference) {
      if (!invoiceRefIndex.has(invoiceReference)) invoiceRefIndex.set(invoiceReference, []);
      invoiceRefIndex.get(invoiceReference).push(record);
    }
    if (blNumber) {
      if (!blNumberIndex.has(blNumber)) blNumberIndex.set(blNumber, []);
      blNumberIndex.get(blNumber).push(record);
    }
  }

  return { records, invoiceRefIndex, blNumberIndex };
}

/**
 * The 3-way reconciliation gate:
 *
 *   Leg 1 -> 2: an Interim Bank Statement credit on the Pre-Declaration's
 *     Payment Date for the Payment Amount — and, when the form states an
 *     invoice/BL, that row's text must also carry it.
 *   Leg 2 -> 3: the invoice/BL (stated on the form, or otherwise resolved
 *     from the matched interim row's reference/description tokens) must
 *     exist in the AR Ageing Master as an Invoice Reference or BL Number.
 *
 * Returns { status: 'Auto Matched' | 'Not Auto Matched', reason, ... }.
 * On a positive outcome resolvedToken/resolvedField name the invoice/BL the
 * live receipt is expected to reference.
 */
function deriveExpectedAutoMatch({ preDecl, interimRows, arIndex }) {
  const base = {
    status: 'Not Auto Matched',
    reason: '',
    resolvedToken: null,
    resolvedField: null,
    interimRow: null,
    interimCandidates: [],
    arRecord: null,
    expectedCreditAmount: preDecl.paymentAmount,
    expectedCurrency: preDecl.paymentCurrency,
    expectedCustomerName: null,
  };

  if (!preDecl.paymentDate) return { ...base, reason: 'Pre-Declaration has no parseable Payment Date' };
  if (preDecl.paymentAmount === null) return { ...base, reason: 'Pre-Declaration has no parseable Payment Amount' };

  const formDate = isoDay(preDecl.paymentDate);
  const statedToken = preDecl.invoiceOrBl ? preDecl.invoiceOrBl.trim() : '';

  // Leg 2: interim statement correlate.
  const sameDateAmount = interimRows.filter((row) => row.credit && isoDay(row.transactionDate) === formDate && closeEnough(row.credit, preDecl.paymentAmount));
  const candidates = statedToken ? sameDateAmount.filter((row) => rowText(row).includes(compact(statedToken))) : sameDateAmount;

  if (!candidates.length) {
    const why = sameDateAmount.length
      ? `${sameDateAmount.length} interim credit(s) of ${preDecl.paymentAmount} on ${formDate} exist, but none reference the stated invoice/BL "${statedToken}"`
      : `no Interim Bank Statement credit of ${preDecl.paymentAmount} on ${formDate}`;
    return { ...base, interimCandidates: sameDateAmount, reason: `Leg 2 failed: ${why}` };
  }

  // Currency must match too (workbook TC-PW-028: "payment date, invoice
  // no/BL, credit invoice amount and ... currency"). Confirmed live
  // 2026-10-20: a USD form against an SGD interim credit lands as
  // "Exception", not "Auto Matched".
  const sameCurrency = candidates.filter((row) => !row.currency || row.currency === preDecl.paymentCurrency);
  if (!sameCurrency.length) {
    const found = [...new Set(candidates.map((row) => row.currency))].join('/');
    return { ...base, interimCandidates: candidates, reason: `Leg 2 failed: the matching interim credit(s) are in ${found}, the Pre-Declaration says ${preDecl.paymentCurrency}` };
  }

  // Prefer the candidate on the form's own currency and remitting account,
  // then currency alone, then the first.
  const interimRow =
    sameCurrency.find((row) => preDecl.remittedBankAccountNumber && row.accountNumber.endsWith(preDecl.remittedBankAccountNumber)) ||
    sameCurrency[0];

  // Leg 3: AR ageing record for the invoice/BL.
  const tokens = statedToken ? [statedToken] : tokenize(interimRow);
  let match = null;
  for (const token of tokens) {
    if (arIndex.invoiceRefIndex.has(token)) {
      match = { field: 'Invoice Reference', token, records: arIndex.invoiceRefIndex.get(token) };
      break;
    }
    if (arIndex.blNumberIndex.has(token)) {
      match = { field: 'BL Number', token, records: arIndex.blNumberIndex.get(token) };
      break;
    }
  }

  if (!match) {
    const what = statedToken ? `stated invoice/BL "${statedToken}"` : `no reference token on interim row ${interimRow.rowIndex}`;
    return { ...base, interimRow, interimCandidates: candidates, reason: `Leg 3 failed: ${what} found in AR Ageing Master (Invoice Reference or BL Number)` };
  }

  const arRecord = match.records.find((rec) => closeEnough(rec.outstandingAmount, preDecl.paymentAmount)) || match.records[0];

  return {
    ...base,
    status: 'Auto Matched',
    reason: `Interim row ${interimRow.rowIndex} (${interimRow.accountCode || interimRow.accountNumber}, ${formDate}, ${interimRow.credit} ${interimRow.currency}) and AR Ageing row ${arRecord.rowIndex} (${match.field} "${match.token}") both agree with the Pre-Declaration`,
    resolvedToken: match.token,
    resolvedField: match.field,
    interimRow,
    interimCandidates: candidates,
    arRecord,
    expectedCreditAmount: interimRow.credit,
    expectedCurrency: interimRow.currency || preDecl.paymentCurrency,
    expectedCustomerName: arRecord.customerName,
  };
}

function parseAccountBanner(text) {
  // e.g. "Account: 102DBSUSD022 DBS BANK LTD_USD_0001000079019022"
  const body = text.replace(/^Account:\s*/i, '').trim();
  const [accountCode, ...rest] = body.split(/\s+/);
  const parts = rest.join(' ').split('_');
  return {
    accountCode: accountCode || '',
    bankName: parts[0] || '',
    currency: (parts[1] || '').toUpperCase(),
    accountNumber: parts[2] || '',
  };
}

function headerColumns(row) {
  const cols = new Map();
  row.eachCell({ includeEmpty: false }, (cell, col) => {
    const key = cellText(row, col).toLowerCase().replace(/\s+/g, ' ');
    if (key && !cols.has(key)) cols.set(key, col);
  });
  return cols;
}

function colStartingWith(cols, prefix) {
  const key = [...cols.keys()].find((k) => k.startsWith(prefix));
  return key ? cols.get(key) : undefined;
}

function rowText(row) {
  return compact([row.description, row.reference, row.otherReference].join(' '));
}

function tokenize(row) {
  return [row.reference, row.otherReference, row.description]
    .join(' ')
    .split(/[^A-Za-z0-9]+/)
    .filter((t) => t.length >= 5);
}

function compact(s) {
  return String(s || '').toUpperCase().replace(/\s+/g, '');
}

function normalizeLabel(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function isoDay(d) {
  return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

function closeEnough(a, b, tolerance = 0.01) {
  return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tolerance;
}

function rawToText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && v.richText) return v.richText.map((t) => t.text).join('').trim();
  if (typeof v === 'object' && v.result !== undefined) return rawToText(v.result);
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

function cellText(row, col) {
  if (!col) return '';
  return rawToText(row.getCell(col).value);
}

function toNumber(v) {
  if (v && typeof v === 'object' && v.result !== undefined) v = v.result;
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Accepts a Date, an ISO string, or dd-mm-yyyy / dd/mm/yyyy (the AR/form exports' local format). */
function toDate(v) {
  if (v && typeof v === 'object' && v.result !== undefined) v = v.result;
  if (v instanceof Date) return v;
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmy) return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

module.exports = { parsePreDeclarationForm, parseInterimBankStatement, parseArAgeingDynamic, deriveExpectedAutoMatch };

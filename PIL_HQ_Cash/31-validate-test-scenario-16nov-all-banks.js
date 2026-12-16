const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ExcelJS = require('exceljs');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext, SessionExpiredError } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { ExceptionsPage } = require('./pages/ExceptionsPage');
const { AuditLogPage } = require('./pages/AuditLogPage');
const { today, fileTimestamp, fillDateInput } = require('./utils/dateUtils');
const logger = require('./utils/logger');
const { normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow, readReceiptDetail } = require('./utils/appCompat');

/**
 * "Test Scenario 16.11.xlsx" (sheet "Observation 16.11.26", 25 rows; expected counts from Sheet1)
 * on all four bank statements of 13-Nov-2026, seeded after the masters:
 *   Customer Master Data (5).xlsx -> Agent Mapping - Ramya File 1.xlsx -> AR ageing_17Nov.xlsx ->
 *   CITI USD 2026_17Nov.xls (54: 51 C / 3 D) -> DBS SGD 2026.xls (21: 20 C / 1 D) ->
 *   DBS USD 2026.xls (4 C) -> SCB USD 2026 - PIL.xlsx (7: 1 C / 6 D)
 * One test case per observation row (TC01-TC25).
 *
 *   All Screens          TC01 date filter works on the bank statement date
 *   Audit Trail          TC02-TC08 each master / statement email shows a sync entry; Pre Declaration screen
 *   Dashboard            TC09-TC16 counts for the 13-Nov lines of all banks vs Sheet1 / statement rule
 *   Cash Inflow tracker  TC17-TC23 accounting date, duplicates, category counts, status labels, currency
 *   Exceptions           TC24-TC25 customer name (KASE LOGISTICS), invoice captured (DC RICH)
 *
 * Expected counts (Sheet1): 86 lines (76 C / 10 D — the sheet's debit total says 7 but its rows add up
 * to 3 + 1 + 6 = 10, as the "Debits eliminated: 10 lines" observation), 30 AR-applied (CITI 18, DBS SGD 12),
 * 14 Non-AR (CITI 13, SCB 1), 22 UnIdentified, so 40 HQ (the sheet's 41 / 77 add the pre-declaration line
 * taken from the Interim Statement, which must not be counted as a bank transaction). Per line, a credit is
 * HQ when an ageing invoice / BL is in its reference, Non-AR when an agency name is the remitter, else
 * UnIdentified (sheet "Statement lines"). The Tracker export lists every receipt; the Matching workspace
 * (/ar/matching/<id>) is opened for each 13-Nov receipt to read the detected invoice / BL / customer and
 * the suggested action. Read only: no row action, Approve match, Send query or menu item is clicked.
 *
 * Run with: node 31-validate-test-scenario-16nov-all-banks.js
 * Env overrides:
 *   TS_SEED              set to send the seed files first (in the order above), CC SEED_CC
 *   TS_UPLOAD_DAY        day the statement was synced (default: today)
 *   SEED_CC              default: "anupreethi.kb@yoda-tech.com"
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.TS_STATEMENT_FILE || 'CITI USD 2026_17Nov.xls');
const AGEING_FILE = path.resolve(process.cwd(), process.env.TS_AGEING_FILE || 'AR ageing_17Nov.xlsx');
const AGENCY_FILE = path.resolve(process.cwd(), process.env.TS_AGENCY_FILE || 'Agent Mapping - Ramya File 1.xlsx');
const CUSTOMER_FILE = path.resolve(process.cwd(), process.env.TS_CUSTOMER_FILE || 'Customer Master Data (5).xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), 'BANK STATEMENT - Composite ID.xlsx');
const STMT_DATE = process.env.TS_STATEMENT_DATE || '13/Nov/2026';
const HOLIDAYS = (process.env.TS_HOLIDAYS || '09/Nov/2026').split(',').map((s) => s.trim()).filter(Boolean);
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com';
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SEED = flag('TS_SEED');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const TIMEOUT_MS = 20 * 60 * 1000;
const WORK_DIR = path.join(os.tmpdir(), `ts16-all-${fileTimestamp()}`);
const REF_COLUMNS = ['Customer Reference', 'Remittance Information', 'Payment Details', 'Extra Information', 'Ordering Party Name'];

const DBS_SGD_FILE = path.resolve(process.cwd(), process.env.TS_DBS_SGD_FILE || 'DBS SGD 2026.xls');
const DBS_USD_FILE = path.resolve(process.cwd(), process.env.TS_DBS_USD_FILE || 'DBS USD 2026.xls');
const SCB_FILE = path.resolve(process.cwd(), process.env.TS_SCB_FILE || 'SCB USD 2026 - PIL.xlsx');

/** Expected counts (Sheet1), all banks and per bank. */
const EXP = { total: 86, credit: 76, debit: 10, auto: 30, nonAr: 14, unidentified: 22, hq: 40 };
const EXP_BANK = {
  CITI: { total: 54, credit: 51, debit: 3, auto: 18, nonAr: 13 },
  'DBS USD': { total: 4, credit: 4, debit: 0 },
  'DBS SGD': { total: 21, credit: 20, debit: 1, auto: 12 },
  SCB: { total: 7, credit: 1, debit: 6, nonAr: 1 },
};
const STMT_SYNC = /^(?!.*interim).*bank statement sync/i;
const SEEDS = [
  { file: CUSTOMER_FILE, subject: 'Customer master', re: /customer/i, label: 'Customer Master' },
  { file: AGENCY_FILE, subject: 'Agent file', re: /agent/i, label: 'Agent Master file' },
  { file: AGEING_FILE, subject: 'Aging Report', re: /ag(e)?ing/i, label: 'Ageing Report' },
  { file: STATEMENT_FILE, subject: 'AR Cash App', re: STMT_SYNC, label: 'CITI USD Bank statement' },
  { file: DBS_SGD_FILE, subject: 'AR Cash App', re: STMT_SYNC, label: 'DBS SGD Bank statement' },
  { file: DBS_USD_FILE, subject: 'AR Cash App', re: STMT_SYNC, label: 'DBS USD Bank statement' },
  { file: SCB_FILE, subject: 'AR Cash App', re: STMT_SYNC, label: 'SCB Bank statement' },
];

const results = [];
const tcRows = [];
/** One UAT test case: runs `fn` (returns the actual text), records PASS / FAIL with expected / actual. */
function tc(id, screen, description, uatObservation, uatStatus, expected, fn) {
  let actual = ''; let status = 'PASS'; let error = '';
  try {
    const out = fn();
    actual = out && typeof out === 'object' ? out.actual : out;
    if (out && typeof out === 'object' && out.ok === false) { status = 'FAIL'; error = out.actual; }
    if (out && typeof out === 'object' && out.ok === null) { status = 'N/R'; error = out.actual; }
  } catch (e) {
    status = 'FAIL'; error = e.message; actual = actual || e.message;
  }
  tcRows.push({ id, screen, description, uatObservation, uatStatus, expected, actual, status });
  results.push({ label: `${id} ${screen}: ${description}`, status: status === 'N/R' ? 'SKIP' : status, error });
  logger[status === 'FAIL' ? 'error' : 'info'](`${status}: ${id} ${screen} — ${description}${status === 'FAIL' ? ` — ${error}` : ''}`);
}
/** ok: true PASS, false FAIL, null N/R (the scenario cannot be reproduced with the loaded data). */
const verdict = (ok, actual) => ({ ok, actual });

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const normName = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sameName = (a, b) => !!a && !!b && b.split(' / ').some((x) => normName(x) === normName(a));
const tokens = (s) => String(s || '').toUpperCase().match(/[A-Z0-9]{6,}/g) || [];
const toAppDate = (v) => { const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[2].padStart(2, '0')}/${MONTHS[Number(m[1]) - 1]}/${m[3]}` : String(v); };
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
const appDateText = (d) => `${String(d.getUTCDate()).padStart(2, '0')}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const countBy = (items, fn) => items.reduce((m, x) => m.set(fn(x), (m.get(fn(x)) || 0) + 1), new Map());
const fmtCounts = (m) => [...m].map(([k, n]) => `${k || '—'} ${n}`).join(', ') || '—';
const isUnidentified = (r) => /unidentified/i.test(r.category) && !/^hq$/i.test(r.category);
const hasCurrency = (s) => /[A-Z]{3}\s*$/.test(String(s || '').trim());
const describe = (r) => (r ? `${r.where} | Category ${r.category || '—'} | HQ Status ${r.hqStatus || '—'} | ${r.where === 'Tracker' ? `Status ${r.status}` : `Exception ${r.exception}`} | Customer "${r.customer || ''}" | Invoice "${r.invoice || ''}" | BL "${r.bl || ''}"` : 'receipt not found');

const isWorkingDay = (d) => ![0, 6].includes(d.getUTCDay()) && !HOLIDAYS.includes(appDateText(d));
/** The day itself when it is a working day, else the next working day (weekends and HOLIDAYS skipped). */
function workingDayFrom(date) {
  let d = appDateValue(date);
  while (!isWorkingDay(d)) d = addDays(d, 1);
  return appDateText(d);
}

function runExcel(scriptBody) {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const ps1 = path.join(WORK_DIR, `excel-${Date.now()}.ps1`);
  fs.writeFileSync(ps1, `$x = New-Object -ComObject Excel.Application\n$x.DisplayAlerts = $false\ntry {\n${scriptBody}\n} finally { $x.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($x) }\n`);
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Excel step failed: ${r.stderr || r.stdout}`);
}
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function readRows(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const rows = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, (row, n) => { rows[n] = row.values; });
  return rows;
}

// ---------------------------------------------------------------- sources (as script 28)
async function readEligibleAccounts(file) {
  const eligible = new Set((await readRows(file)).filter((v) => v && /^eligible account$/i.test(str(v[2])) && /^\d+$/.test(str(v[1]))).map((v) => str(v[1])));
  if (!eligible.size) throw new Error(`No CITI eligible accounts in ${file}.`);
  return eligible;
}

async function readAgeing(file) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && str(v[17]) === 'Invoice Reference');
  if (headerRow < 0) throw new Error(`No "Invoice Reference" header (column Q) in ${file}.`);
  const byInvoice = new Map(); const byBl = new Map();
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || !str(v[17])) continue;
    const rec = { invoice: str(v[17]).toUpperCase(), bl: str(v[18]).toUpperCase(), customer: str(v[3]), row: n };
    if (!byInvoice.has(rec.invoice)) byInvoice.set(rec.invoice, []);
    byInvoice.get(rec.invoice).push(rec);
    if (rec.bl.length >= 6) { if (!byBl.has(rec.bl)) byBl.set(rec.bl, []); byBl.get(rec.bl).push(rec); }
  }
  return { byInvoice, byBl };
}

async function readAgencyNames(file) {
  const rows = await readRows(file);
  const names = new Set(rows.slice(2).filter(Boolean).map((v) => normName(str(v[2]))).filter(Boolean));
  if (!names.size) throw new Error(`No remitter names in column B of ${file}.`);
  return names;
}

function findRefs(toks, map) {
  const out = [];
  for (const t of toks) {
    if (map.has(t)) { out.push(t); continue; }
    for (let k = 1; k <= 4 && t.length - k >= 8; k++) if (map.has(t.slice(k))) { out.push(t.slice(k)); break; }
  }
  return [...new Set(out)];
}

/** Eligible lines of the statement date, in file order. */
async function parseStatement(file, eligible, ageing, agency) {
  const xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
  runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  const rows = await readRows(xlsx);
  const headerRow = rows.findIndex((v) => v && str(v[3]) === 'Account Number');
  if (headerRow < 0) throw new Error(`No "Account Number" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.indexOf(name);
  const lines = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    const dc = v && str(v[col('Debit / Credit')]);
    if (!v || !/^[CD]$/.test(dc)) continue;
    const line = {
      row: n,
      account: str(v[col('Account Number')]),
      currency: str(v[col('Account Currency')]),
      appDate: toAppDate(str(v[col('Statement Date')])),
      direction: dc,
      amount: Math.abs(money(v[col(dc === 'C' ? 'Transaction Amount - Credit' : 'Transaction Amount - Debit')])),
      bankRef: str(v[col('Bank Reference')]),
      remittance: str(v[col('Remittance Information')]),
    };
    if (!eligible.has(line.account) || line.appDate !== STMT_DATE) continue;
    const from = (line.remittance.match(/^FROM\s+(.+?)(?:\s{2,}|$)/i) || [])[1] || '';
    line.remitter = str(v[col('Ordering Party Name')]).split(/\s{2,}/)[0] || (/[A-Z]{3}/i.test(from) ? from.trim() : '');
    if (dc === 'C') {
      const toks = tokens(REF_COLUMNS.filter((c) => col(c) > 0).map((c) => str(v[col(c)])).join(' '));
      line.invoiceRefs = findRefs(toks, ageing.byInvoice);
      line.blRefs = findRefs(toks, ageing.byBl).filter((b) => !line.invoiceRefs.includes(b));
      line.reference = line.invoiceRefs[0] || line.blRefs[0] || '';
      const recs = line.invoiceRefs.length ? line.invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : line.blRefs.flatMap((b) => ageing.byBl.get(b));
      line.ageingCustomer = [...new Set(recs.map((r) => r.customer))].join(' / ');
      line.nonAr = agency.has(normName(line.remitter));
    }
    line.bank = 'CITI';
    lines.push(line);
  }
  return lines;
}

const cellDate = (v) => (v instanceof Date ? appDateText(v) : (() => { const m = str(v).match(/^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{2,4})$/); return m ? `${m[1].padStart(2, '0')}/${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}/${m[3].length === 2 ? `20${m[3]}` : m[3]}` : str(v); })());

/** HQ / Non-AR references of a DBS / SCB line (no remitter column: agency names searched in the description). */
function classifyByDescription(line, ageing, agency) {
  const toks = tokens(line.remittance);
  line.invoiceRefs = findRefs(toks, ageing.byInvoice);
  line.blRefs = findRefs(toks, ageing.byBl).filter((b) => !line.invoiceRefs.includes(b));
  line.reference = line.invoiceRefs[0] || line.blRefs[0] || '';
  const recs = line.invoiceRefs.length ? line.invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : line.blRefs.flatMap((b) => ageing.byBl.get(b));
  line.ageingCustomer = [...new Set(recs.map((r) => r.customer))].join(' / ');
  const desc = normName(line.remittance);
  line.remitter = [...agency].find((a) => a.length >= 10 && desc.includes(a)) || '';
  line.nonAr = !!line.remitter;
}

/** DBS statement (Date | Value Date | Transaction Description 1 | 2 | Debit | Credit), lines of STMT_DATE. */
async function parseDbs(file, bank, currency, ageing, agency) {
  const xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
  runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  const rows = await readRows(xlsx);
  const headerRow = rows.findIndex((v) => v && str(v[1]) === 'Date' && /transaction description/i.test(str(v[3])));
  if (headerRow < 0) throw new Error(`No "Date | Value Date | Transaction Description" header in ${file}.`);
  const lines = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || cellDate(v[1]) !== STMT_DATE) continue;
    const debit = money(v[5]); const credit = money(v[6]);
    const line = { row: n, bank, account: bank, currency, appDate: STMT_DATE, direction: credit ? 'C' : 'D', amount: Math.abs(credit || debit), remittance: [str(v[3]), str(v[4]) !== str(v[3]) ? str(v[4]) : ''].filter(Boolean).join(' ') };
    if (line.direction === 'C') classifyByDescription(line, ageing, agency);
    lines.push(line);
  }
  return lines;
}

/** SCB statement (Account Number | ... | Currency | Date | Description | Withdrawal | Deposit), lines of STMT_DATE. */
async function parseScb(file, ageing, agency) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && v.some((c) => str(c) === 'Account Number') && v.some((c) => str(c) === 'Deposit'));
  if (headerRow < 0) throw new Error(`No "Account Number ... Deposit" header in ${file}.`);
  const h = rows[headerRow].map(str);
  const col = (name) => h.indexOf(name);
  const lines = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || cellDate(v[col('Date')]) !== STMT_DATE) continue;
    const deposit = money(v[col('Deposit')]); const withdrawal = money(v[col('Withdrawal')]);
    const line = { row: n, bank: 'SCB', account: str(v[col('Account Number')]), currency: str(v[col('Currency')]), appDate: STMT_DATE, direction: deposit ? 'C' : 'D', amount: Math.abs(deposit || withdrawal), remittance: str(v[col('Description')]) };
    if (line.direction === 'C') classifyByDescription(line, ageing, agency);
    lines.push(line);
  }
  return lines;
}

// ---------------------------------------------------------------- app readers
const sidebar = (page, name) => page.locator('aside, nav, .ant-layout-sider').getByText(name, { exact: true }).first();
const pickerValues = async (page) => page.locator('.ant-picker input').evaluateAll((els) => els.slice(0, 2).map((e) => e.value));

/** Cash Inflow Tracker export rows for a date range (raw columns kept). */
async function readTracker(page, from, to) {
  const tracker = new CashInflowTrackerPage(page);
  let file;
  for (let attempt = 1; !file; attempt++) {
    try {
      await new DashboardPage(page).gotoArModule();
      await page.getByRole('link', { name: /cash inflow tracker/i }).first().click();
      await tracker.expectLoaded();
      await tracker.applyDateFilter(from, to);
      await page.waitForTimeout(2500);
      file = await tracker.exportCashInflowTrackerExcel();
    } catch (error) {
      if (attempt >= 3) throw error;
      logger.info(`Tracker export attempt ${attempt} failed (${error.message.split('\n')[0]}) — retrying.`);
    }
  }
  const gridAmounts = await page.locator('tbody tr').evaluateAll((trs) => trs.slice(0, 5).map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim())));
  const gridHeaders = (await page.locator('thead th').allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').trim());
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet('Cash Inflow Tracker') || wb.worksheets[0];
  const headers = ws.getRow(1).values.map(str);
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const o = {};
    headers.forEach((h, i) => { if (h) o[h] = str(row.values[i]); });
    normalizeTrackerRow(o); // old field names on the 19-Nov columns (utils/appCompat)
    if (!o['Receipt ID']) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    rows.push({
      id: o['Receipt ID'], where: 'Tracker', raw: o, bank: o['Bank Name'], date: o['Bank Statement Date'], accountingDate: o['Accounting Date'],
      amount: amt ? money(amt[1]) : 0, currency: (amt && amt[2]) || o.Currency, customer: o['Name of Customer'], invoice: o.Invoice, bl: o['BL Number'],
      status: o.Status, category: o.Category, hqStatus: o['HQ Status'], exception: '',
    });
  });
  return { rows, headers, gridHeaders, gridAmounts };
}

/** Exceptions list rows for a date range, all pages (read only). */
async function readExceptions(page, from, to) {
  const ex = new ExceptionsPage(page);
  await page.goto(`${AR_URL}/exceptions`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  await ex.applyDateFilter(from, to);
  await page.waitForTimeout(4000);
  const headers = (await ex.gridHeaders.allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').trim());
  const rows = [];
  for (let p = 0; p < 60; p++) {
    const cells = await ex.gridRows.evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => {
      const o = {};
      headers.forEach((h, i) => { if (h) o[h] = c[i]; });
      normalizeExceptionRow(o);
      if (!o.Receipt) return;
      const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      rows.push({
        id: o.Receipt, where: 'Exceptions', raw: o, bank: o['Bank Name'], date: o['Bank Statement Date'], amount: amt ? money(amt[1]) : 0, currency: amt && amt[2],
        customer: /unassigned/i.test(o.Customer || '') ? '' : o.Customer, invoice: /not found/i.test(o['Suggested invoice'] || '') ? '' : o['Suggested invoice'],
        bl: /^[—-]?$/.test(o['BL Number'] || '') ? '' : o['BL Number'], status: 'Exception', category: o.Category, hqStatus: /^[—-]$/.test(o['HQ Status'] || '') ? '' : o['HQ Status'],
        exception: o.Exception, remarks: o.Remarks,
      });
    });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return { rows, headers };
}

async function readDashboard(page, from, to) {
  const dashboard = new DashboardPage(page);
  await dashboard.gotoArModule();
  await dashboard.applyDateFilter(from, to);
  await page.waitForTimeout(3000);
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const cards = {};
  stats.forEach((s) => { const m = s.match(/^(.*?)\s+(\d[\d,]*)$/); if (m) cards[m[1].trim()] = Number(m[2].replace(/,/g, '')); });
  return cards;
}

/** Audit Trails rows for a range, all pages. */
async function readAudit(page, from, to) {
  const audit = new AuditLogPage(page);
  await page.goto(`${AR_URL}/audit`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await audit.applyDateFilter(from, to);
  const rows = [];
  for (let p = 0; p < 80; p++) {
    rows.push(...await audit.getRowsData());
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  return rows;
}

/** Pre Declaration rows (payment date range), all pages. */
async function readPreDeclarations(page, from, to) {
  await page.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  const inputs = page.locator('.ant-picker input');
  await fillDateInput(inputs.nth(0), from);
  await fillDateInput(inputs.nth(1), to);
  await page.getByRole('button', { name: /^apply$/i }).click();
  await page.waitForTimeout(4000);
  const headers = (await page.locator('table thead th').allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').trim());
  const rows = [];
  for (let p = 0; p < 40; p++) {
    const cells = await page.locator('table tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = c[i]; }); normalizePreDeclarationRow(o); if (o.Entity && (o['Pre-declaration Amount'] || o.Amount)) rows.push(o); });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  return rows;
}

/**
 * Receipt detail page of one receipt (read only): detected invoice / BL / customer and the receipt's
 * status. The 30-Nov layout has no "Suggested action" card any more — utils/appCompat reads the new
 * one, and its `action` / `actionTitle` carry Category / Sub-Category (or Receipt Status) instead.
 */
function readWorkspace(page, id) {
  return readReceiptDetail(page, id);
}

// ---------------------------------------------------------------- seeding (optional)
function sendFile(file, subject) {
  logger.step(`Sending "${path.basename(file)}" (subject "${subject}", CC ${SEED_CC})`);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'send-seed-emails.js')], {
    cwd: __dirname, encoding: 'utf8', env: { ...process.env, SEED_FILE: file, SEED_SUBJECT: subject, SEED_CC },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0 || !/SENT /.test(out)) throw new Error(`Sending ${path.basename(file)} failed: ${out.slice(-500)}`);
}

async function sendAndWait(page, seed) {
  const key = (r) => JSON.stringify(r);
  const seen = new Set((await readAudit(page, today(), today())).map(key));
  sendFile(seed.file, seed.subject);
  for (const end = Date.now() + TIMEOUT_MS; Date.now() < end;) {
    await page.waitForTimeout(30000);
    const hit = (await readAudit(page, today(), today()).catch(() => [])).find((r) => seed.re.test(r.Action || '') && !seen.has(key(r)));
    if (hit) { await page.waitForTimeout(/statement/i.test(seed.label) ? 240000 : 60000); return hit; }
  }
  throw new Error(`No "${seed.label}" sync entry in the Audit Trails within ${TIMEOUT_MS / 60000} min.`);
}

// ---------------------------------------------------------------- report
/** NAR / HQ / UnIdentified bucket of an app receipt. */
/** CITI / DBS SGD / DBS USD / SCB key of an app receipt (statement lines carry the same key in .bank). */
const bankKey = (r) => (/citi/i.test(r.bank || '') ? 'CITI' : /dbs/i.test(r.bank || '') ? `DBS ${r.currency}` : /scb|standard/i.test(r.bank || '') ? 'SCB' : r.bank || '');
const catOf = (r) => (/^(nar|non-?ar)$/i.test(r.category) ? 'NAR' : /^hq$/i.test(r.category) ? 'HQ' : isUnidentified(r) ? 'UnIdentified' : r.category);

async function writeExcelReport({ lines, appRows, startedAt, finishedAt, notes, seeded }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'test-scenario-16nov-all-banks');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `test-scenario-16nov-all-banks-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const head = (ws) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const fill = (cell, s) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s === 'PASS' ? 'FFC6EFCE' : s === 'FAIL' ? 'FFF8CBAD' : 'FFFFEB9C' } }; };
  const passed = tcRows.filter((r) => r.status === 'PASS').length;
  const failedCount = tcRows.filter((r) => r.status === 'FAIL').length;

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Item', key: 'm', width: 42 }, { header: 'Value', key: 'v', width: 110 }];
  s.addRows([
    { m: 'Scope', v: `Test Scenario 16.11.xlsx — observations on the CITI, DBS SGD, DBS USD and SCB statements, statement date ${STMT_DATE}` },
    { m: 'Seed files (in order)', v: SEEDS.map((x) => path.basename(x.file)).join(' -> ') },
    { m: 'Seeding', v: Object.keys(seeded).length ? Object.entries(seeded).map(([k, a]) => `${k}: ${a.Timestamp} ${a.Action} "${a.Details}"`).join(' | ') : 'Not sent by this run (TS_SEED not set)' },
    { m: 'CC', v: SEED_CC },
    { m: `Eligible lines on ${STMT_DATE} (C / D)`, v: `${lines.length} (${lines.filter((l) => l.direction === 'C').length} / ${lines.filter((l) => l.direction === 'D').length}) — ${fmtCounts(countBy(lines, (l) => `${l.bank} ${l.direction}`))}` },
    { m: 'App receipts paired to the credit lines', v: `${lines.filter((l) => l.app).length}` },
    { m: 'Started / finished', v: `${startedAt.toISOString()} / ${finishedAt.toISOString()}` },
    { m: 'Test cases run / passed / failed / not reproducible', v: `${tcRows.length} / ${passed} / ${failedCount} / ${tcRows.length - passed - failedCount}` },
    { m: 'Overall result', v: failedCount ? 'FAIL' : 'PASS' },
    ...notes.map((n, i) => ({ m: i ? '' : 'Notes', v: n })),
  ]);
  head(s);
  s.getColumn('v').alignment = { wrapText: true, vertical: 'top' };

  const t = wb.addWorksheet('Test cases');
  t.columns = [['TC', 'id', 7], ['Screen', 'screen', 20], ['Description', 'description', 34], ['Observation - 16/11', 'uatObservation', 50], ['Status (sheet)', 'uatStatus', 11], ['Expected', 'expected', 60], ['Actual (automation)', 'actual', 85], ['Result', 'status', 9]]
    .map(([header, key, width]) => ({ header, key, width }));
  tcRows.forEach((r) => { const row = t.addRow(r); row.alignment = { wrapText: true, vertical: 'top' }; fill(row.getCell('status'), r.status); });
  head(t);

  const d = wb.addWorksheet('Statement lines');
  d.columns = [['#', 'n', 4], ['Bank', 'bank', 9], ['Stmt row', 'row', 8], ['Account', 'account', 10], ['Ccy', 'currency', 5], ['Amount', 'amount', 13], ['Remitter', 'remitter', 32], ['Invoice / BL in ageing', 'reference', 16], ['Ageing customer', 'ageingCustomer', 30], ['Expected category', 'expCat', 14],
    ['Receipt ID', 'id', 40], ['App category', 'cat', 26], ['HQ Status', 'hq', 11], ['Status', 'st', 13], ['Exception', 'exc', 16], ['Category as expected', 'ok', 10], ['App customer', 'cust', 30], ['App invoice', 'inv', 14], ['App BL', 'bl', 14],
    ['Workspace: invoice', 'wsInv', 14], ['Workspace: BL', 'wsBl', 14], ['Workspace: customer', 'wsCust', 30], ['Workspace: suggested action', 'wsAct', 30], ['Remittance', 'remittance', 70]]
    .map(([header, key, width]) => ({ header, key, width }));
  lines.forEach((l, i) => {
    const r = l.app;
    const ok = r && catOf(r) === l.expCat;
    const row = d.addRow({
      ...l, n: i + 1, amount: l.direction === 'D' ? -l.amount : l.amount, expCat: l.direction === 'D' ? 'Debit (eliminated)' : l.expCat,
      id: r?.id || (l.direction === 'D' ? '(debit — no receipt expected)' : 'NO RECEIPT'), cat: r?.category, hq: r?.hqStatus, st: r?.status, exc: r?.exception,
      ok: l.direction === 'D' ? '' : ok ? 'Yes' : 'No', cust: r?.customer, inv: r?.invoice, bl: r?.bl,
      wsInv: r?.ws?.invoice, wsBl: r?.ws?.bl, wsCust: r?.ws?.customer, wsAct: r?.ws?.action,
    });
    if (l.direction === 'C') fill(row.getCell('ok'), ok ? 'PASS' : 'FAIL');
  });
  head(d);

  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let lines = [];
  let appRows = [];
  const notes = [];
  const seeded = {};

  try {
    logger.step(`Reading the statement (${STMT_DATE} lines of the eligible accounts), the ageing and the agency file`);
    const ageing = await readAgeing(AGEING_FILE);
    const agency = await readAgencyNames(AGENCY_FILE);
    const eligible = await readEligibleAccounts(COMPOSITE_ID_FILE);
    lines = [
      ...await parseStatement(STATEMENT_FILE, eligible, ageing, agency),
      ...await parseDbs(DBS_SGD_FILE, 'DBS SGD', 'SGD', ageing, agency),
      ...await parseDbs(DBS_USD_FILE, 'DBS USD', 'USD', ageing, agency),
      ...await parseScb(SCB_FILE, ageing, agency),
    ];
    logger.info(`Statement lines on ${STMT_DATE}: ${fmtCounts(countBy(lines, (l) => `${l.bank} ${l.direction}`))}`);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }
  const credits = lines.filter((l) => l.direction === 'C');
  const debits = lines.filter((l) => l.direction === 'D');
  credits.forEach((l) => { l.expCat = l.nonAr ? 'NAR' : l.reference ? 'HQ' : 'UnIdentified'; });
  const expHq = credits.filter((l) => l.expCat === 'HQ').length;
  const expUnid = credits.filter((l) => l.expCat === 'UnIdentified').length;
  logger.info(`${lines.length} eligible line(s) on ${STMT_DATE}: ${credits.length} C / ${debits.length} D; file rule: Non-AR ${credits.length - expHq - expUnid}, HQ ${expHq}, UnIdentified ${expUnid}.`);

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });

    if (SEED) for (const sd of SEEDS) { seeded[sd.label] = await sendAndWait(page, sd); logger.info(`${sd.label}: ${JSON.stringify(seeded[sd.label])}`); }
    const uploadDay = SEED ? today() : (process.env.TS_UPLOAD_DAY || today());

    // ---- read the app: tracker export (every receipt) + Exceptions list, joined by Receipt ID
    logger.step(`Reading the Cash Inflow Tracker and Exceptions (bank statement date ${STMT_DATE})`);
    const tracker = await readTracker(page, STMT_DATE, today());
    const exceptions = await readExceptions(page, STMT_DATE, today());
    const excById = new Map(exceptions.rows.map((r) => [r.id, r]));
    const allRows = tracker.rows.filter((r) => r.date === STMT_DATE);
    allRows.forEach((r) => { const e = excById.get(r.id); r.inExceptions = !!e; r.exception = e?.exception || ''; r.remarks = e?.remarks || ''; r.excHq = e?.hqStatus || ''; r.excRaw = e?.raw; });
    exceptions.rows.filter((e) => e.date === STMT_DATE && !allRows.some((r) => r.id === e.id)).forEach((e) => allRows.push({ ...e, inExceptions: true, excHq: e.hqStatus, excRaw: e.raw }));
    allRows.forEach((r) => { r.bankKey = bankKey(r); r.source = r.raw?.Source || ''; });
    // receipts of the bank statements; anything else dated 13-Nov (e.g. Interim / pre-declaration) is reported apart
    appRows = allRows.filter((r) => !/interim|pre.?decl/i.test(r.source));
    const otherRows = allRows.filter((r) => /interim|pre.?decl/i.test(r.source));
    logger.info(`App receipts (${STMT_DATE}): ${appRows.length} — ${fmtCounts(countBy(appRows, (r) => r.bankKey))}; ${fmtCounts(countBy(appRows, (r) => `${r.category}/${r.hqStatus || '—'}/${r.status}`))}; other sources ${otherRows.length}`);

    logger.step(`Reading the Matching workspace of the ${appRows.length} receipt(s) (read only)`);
    for (const r of appRows) r.ws = await readWorkspace(page, r.id).catch((e) => ({ action: `not read: ${e.message.split('\n')[0]}` }));

    // pair the credit lines with the app receipts: amount + currency, then the workspace description
    const pool = [...appRows];
    for (const l of credits) {
      const score = (r) => tokens(r.ws?.description).filter((x) => tokens(l.remittance).includes(x)).length;
      const same = pool.filter((r) => r.bankKey === l.bank && fmtAmt(r.amount) === fmtAmt(l.amount) && r.currency === l.currency).sort((a, b) => score(b) - score(a));
      if (same[0]) { l.app = same[0]; pool.splice(pool.indexOf(same[0]), 1); }
    }
    const lineBy = (amount, ccy, hint) => credits.find((l) => fmtAmt(l.amount) === fmtAmt(amount) && l.currency === ccy && `${l.remitter} ${l.remittance}`.toUpperCase().includes(hint));

    // ---- TC01 All Screens: date filter on the bank statement date
    logger.step('TC01: date filter on the bank statement date');
    const tStmt = (await readTracker(page, STMT_DATE, STMT_DATE)).rows;
    const eStmt = (await readExceptions(page, STMT_DATE, STMT_DATE)).rows;
    const dStmt = await readDashboard(page, STMT_DATE, STMT_DATE);
    tc('TC01', 'All Screens', 'Date Filter', 'Date filer shows as per when data pushed to BOT, not based on the  statement/transaction date in bank statement', 'Fail',
      `Filter ${STMT_DATE} - ${STMT_DATE} (statement date) lists the ${credits.length} credits of the ${STMT_DATE} statements on the Tracker and the Dashboard counts them`,
      () => {
        const t13 = tStmt.filter((r) => r.date === STMT_DATE).length;
        const e13 = eStmt.filter((r) => r.date === STMT_DATE).length;
        const ok = t13 === credits.length && (dStmt['Credit transactions'] || 0) >= credits.length;
        return verdict(ok, `Filter ${STMT_DATE}: Tracker ${tStmt.length} row(s) (${t13} with statement date ${STMT_DATE}); Exceptions ${eStmt.length} (${e13}); Dashboard Total ${dStmt['Total bank transactions'] ?? '—'} / Credit ${dStmt['Credit transactions'] ?? '—'} / CITI ${dStmt['CITI Bank'] ?? '—'}. The ${appRows.length} receipts carry Accounting Date ${fmtCounts(countBy(appRows, (r) => r.accountingDate))} — the filter works on the Accounting Date (upload day).`);
      });

    // ---- TC02-TC08 Audit Trail
    logger.step('TC02-TC08: Audit Trails entries and Pre Declaration screen');
    const auditDay = await readAudit(page, uploadDay, uploadDay);
    const auditNov = await readAudit(page, '01/Nov/2026', today());
    const auditCase = (id, desc, sd) => tc(id, 'Audit Trail', desc, 'Received by BOT - Can see in Audit trail', 'Pass',
      `"${sd.subject}" email (${path.basename(sd.file)}) -> a sync entry in the Audit Trails on ${uploadDay}, "1 attachment received"`,
      () => {
        const rows = auditDay.filter((r) => sd.re.test(r.Action || ''));
        const mine = seeded[sd.label];
        if (!rows.length && !mine) return verdict(false, `No matching sync entry on ${uploadDay}. Sync actions that day: ${fmtCounts(countBy(auditDay, (r) => r.Action))}`);
        const top = mine || rows[0];
        return verdict(/^1 attachment received$/i.test((top.Details || '').trim()), `${mine ? 'This run' : 'Latest'}: ${top.Timestamp} ${top.Actor} — ${top.Action} — "${top.Details}" (${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} on ${uploadDay})`);
      });
    auditCase('TC02', 'Customer Master', SEEDS[0]);
    auditCase('TC03', 'Agent Master file', SEEDS[1]);
    auditCase('TC04', 'Ageing Report', SEEDS[2]);
    const pdSyncs = auditNov.filter((r) => /pre.?declaration sync/i.test(r.Action || ''));
    tc('TC05', 'Audit Trail', 'Pre Declaration', 'Received by BOT - Can see in Audit trail', 'Pass', '"Pre-declaration" emails -> "Pre Declaration sync" entries in the Audit Trails',
      () => verdict(pdSyncs.length > 0, pdSyncs.length ? `${pdSyncs.length} Pre Declaration sync entr${pdSyncs.length === 1 ? 'y' : 'ies'} since 01/Nov/2026; latest ${pdSyncs[0].Timestamp} ${pdSyncs[0].Actor} "${pdSyncs[0].Details}" (not sent by this run)` : 'No Pre Declaration sync entry since 01/Nov/2026'));
    const pdRows = await readPreDeclarations(page, '01/Oct/2026', '31/Dec/2026');
    tc('TC06', 'Pre Declaration', 'Pre Declaration screen', 'Received by BOT - Can see in Audit trail', 'Pass', 'Pre-declarations received by the bot are listed on the Pre Declaration screen',
      () => verdict(pdRows.length > 0, `${pdRows.length} pre-declaration(s) listed (payment date Oct-Dec 2026): ${fmtCounts(countBy(pdRows, (r) => `payment ${r['Payment Date']} ${r.Statu || r.Status || r.IsOpen || ''} (${r['Matched Source'] || '—'})`))}`));
    const interim = auditNov.filter((r) => /interim bank statement sync/i.test(r.Action || ''));
    tc('TC07', 'Audit Trail', 'Interim Bank Statement', 'Received by BOT - Can see in Audit trail', 'Pass', '"Interim Bank Statement" emails -> "Interim Bank Statement sync" entries in the Audit Trails',
      () => verdict(interim.length > 0, interim.length ? `${interim.length} Interim Bank Statement sync entr${interim.length === 1 ? 'y' : 'ies'} since 01/Nov/2026; latest ${interim[0].Timestamp} ${interim[0].Actor} "${interim[0].Details}" (not sent by this run)` : 'No Interim Bank Statement sync entry since 01/Nov/2026'));
    auditCase('TC08', 'CITI USD BANK ST.', SEEDS[3]);
    notes.push(`Bank Statement sync entries on ${uploadDay}: ${auditDay.filter((r) => STMT_SYNC.test(r.Action || '')).map((r) => `${r.Timestamp} "${r.Details}"`).join('; ')}`);

    // ---- TC09-TC16 Dashboard (CITI lines of the statement date)
    logger.step('TC09-TC16: Dashboard counts for the statement lines');
    const app = {
      credit: appRows.length,
      debitAsReceipt: debits.filter((d) => appRows.some((r) => r.bankKey === d.bank && fmtAmt(r.amount) === fmtAmt(d.amount) && r.currency === d.currency)).length,
      hq: appRows.filter((r) => catOf(r) === 'HQ'),
      unid: appRows.filter((r) => catOf(r) === 'UnIdentified'),
      nar: appRows.filter((r) => catOf(r) === 'NAR'),
      auto: appRows.filter((r) => /auto matched/i.test(r.status)),
      pending: appRows.filter((r) => /exception/i.test(r.status) || r.inExceptions),
      unapplied: appRows.filter((r) => /unapplied/i.test(r.hqStatus)),
    };
    const wrongCat = (bucket) => credits.filter((l) => l.expCat === bucket && (!l.app || catOf(l.app) !== bucket)).map((l) => `${l.bank} ${l.remitter || l.reference || l.remittance.slice(0, 24)} ${fmtAmt(l.amount)} ${l.currency} -> ${l.app ? catOf(l.app) : 'no receipt'}`);
    const dashToday = await readDashboard(page, today(), today());
    notes.push(`Dashboard ${today()} (all uploads of the day, all banks): ${JSON.stringify(dashToday)}`);
    const byBank = (items, fn = (x) => x.bankKey || x.bank) => fmtCounts(countBy(items, fn));
    const expBank = (k) => Object.entries(EXP_BANK).filter(([, e]) => e[k] != null).map(([b, e]) => `${b} ${e[k]}`).join(', ');
    const noReceipt = credits.filter((l) => !l.app);
    const otherNote = otherRows.length ? ` + ${otherRows.length} receipt(s) from ${byBank(otherRows, (r) => r.source)} dated ${STMT_DATE}` : '';
    tc('TC09', 'Dashboard', 'Total bank transactions', 'BOT capture 87 lines including the pre-declaration identified from Interim Statement', 'Fail', `${EXP.total} lines (${EXP.credit} C + ${EXP.debit} D: ${expBank('total')}); no pre-declaration / interim line counted in`,
      () => verdict(lines.length === EXP.total && app.credit === EXP.credit && app.debitAsReceipt === 0 && !otherRows.length, `Statements ${lines.length} lines (${byBank(lines)}); app ${app.credit} credit receipts (${byBank(appRows)}) + ${debits.length} debits eliminated = ${app.credit + debits.length - app.debitAsReceipt}${otherNote}`));
    tc('TC10', 'Dashboard', 'Credit transactions', 'BOT capture 77 Credit lines including the pre-declaration identified from Interim Statement', 'Fail', `${EXP.credit} credit receipts, one per credit line (${expBank('credit')}); no pre-declaration / interim line counted in`,
      () => verdict(app.credit === EXP.credit && !noReceipt.length && !otherRows.length, `${app.credit} credit receipts (${byBank(appRows)})${otherNote}; ${noReceipt.length} credit line(s) without a receipt${noReceipt.length ? `: ${noReceipt.map((l) => `${l.bank} ${fmtAmt(l.amount)} ${l.currency}`).join('; ')}` : ''}`));
    tc('TC11', 'Dashboard', 'Debits eliminated', '10 lines Captured correctly', 'Pass', `${EXP.debit} debit lines eliminated (${expBank('debit')}), none created as a receipt`,
      () => verdict(debits.length === EXP.debit && app.debitAsReceipt === 0, `${debits.length} debit line(s) (${byBank(debits)}); ${app.debitAsReceipt} found as a receipt`));
    tc('TC12', 'Dashboard', 'HQ receipts', 'Out of 41 lines, BOT identified 22 lines', 'Fail', `${EXP.hq} HQ receipts (76 credits - 14 Non-AR - 22 UnIdentified; the sheet's 41 adds the pre-declaration line). Statement rule: ${expHq} (ageing invoice / BL in the reference)`,
      () => verdict(app.hq.length === EXP.hq, `${app.hq.length} HQ (${byBank(app.hq)}; Applied ${app.hq.filter((r) => /^applied$/i.test(r.hqStatus)).length}, UnApplied ${app.hq.filter((r) => /unapplied/i.test(r.hqStatus)).length}). Ageing reference found but not HQ: ${wrongCat('HQ').join('; ') || '—'}`));
    tc('TC13', 'Dashboard', 'UnIdentified receipts', 'Out of 22 lines, BOT identified 52 lines', 'Fail', `${EXP.unidentified} UnIdentified (Sheet1). Statement rule: ${expUnid} (no ageing invoice / BL, not an agency)`,
      () => verdict(app.unid.length === EXP.unidentified, `${app.unid.length} UnIdentified (${byBank(app.unid)}; with reference ${app.unid.filter((r) => /with reference/i.test(r.category)).length}, without ${app.unid.filter((r) => /without reference/i.test(r.category)).length}). No reference but not UnIdentified: ${wrongCat('UnIdentified').join('; ') || '—'}`));
    tc('TC14', 'Dashboard', 'Non-AR receipts', 'Out of 14 lines, BOT not identified any line/s', 'Fail', `${EXP.nonAr} Non-AR (${expBank('nonAr')}); the agency file matches ${credits.filter((l) => l.nonAr).length} remitters`,
      () => verdict(app.nar.length === EXP.nonAr, `${app.nar.length} Non-AR (${byBank(app.nar)}). Agency remitters: ${credits.filter((l) => l.nonAr).map((l) => `${l.bank} ${l.remitter} ${fmtAmt(l.amount)} -> ${l.app ? catOf(l.app) : 'no receipt'}`).join('; ')}`));
    tc('TC15', 'Dashboard', 'Auto matched', 'Out of 30 lines, BOT identified 22 lines', 'Fail', `${EXP.auto} Auto matched (AR-applied per bank statement: ${expBank('auto')})`,
      () => verdict(app.auto.length === EXP.auto, `${app.auto.length} Auto Matched (${byBank(app.auto)}): ${app.auto.map((r) => `${r.bankKey} ${r.customer} ${fmtAmt(r.amount)} ${r.currency}`).join('; ') || '—'}`));
    const gridClash = appRows.filter((r) => r.inExceptions && /unapplied/i.test(r.excHq || r.hqStatus) && /unidentified/i.test(r.exception));
    tc('TC16', 'Dashboard', 'Pending exceptions', 'Exception line showing as unapplied on the line, when opened it shows as unidentified', 'Fail',
      'Exceptions list: a receipt with HQ Status UnApplied is not shown as exception "UnIdentified"',
      () => verdict(!gridClash.length, `${app.pending.length} pending exception(s) (${fmtCounts(countBy(app.pending, (r) => r.exception || r.status))}); ${gridClash.length} show HQ Status UnApplied with exception UnIdentified: ${gridClash.map((r) => `${r.id.slice(-12)} "${r.customer}" ${fmtAmt(r.amount)} ${r.currency}`).join('; ') || '—'}`));

    // ---- TC17-TC23 Cash Inflow tracker
    logger.step('TC17-TC23: Cash Inflow tracker');
    const expAcc = workingDayFrom(uploadDay);
    tc('TC17', 'Cash Inflow tracker', 'Accouting Date incorrect', '(no observation text in the sheet)', '',
      `Accounting Date = upload day (${uploadDay}), moved to the next working day on a weekend / holiday -> ${expAcc}`,
      () => verdict(appRows.length > 0 && appRows.every((r) => r.accountingDate === expAcc), `Accounting Date: ${fmtCounts(countBy(appRows, (r) => r.accountingDate))} (${appRows.length} receipt(s))`));
    const dupKey = (l) => `${l.account}|${fmtAmt(l.amount)}|${l.remittance}`;
    const fileDup = [...countBy(credits, dupKey)].filter(([, n]) => n > 1);
    const appDup = [...countBy(appRows, (r) => `${fmtAmt(r.amount)}|${r.currency}|${r.ws?.description || r.id}`)].filter(([, n]) => n > 1);
    tc('TC18', 'Cash Inflow tracker', 'Duplicate Line', 'Out of 41 lines, BOT identified 22 lines', 'Fail',
      'Each statement line gives exactly one receipt (no duplicate receipt); identical statement lines are flagged as duplicate',
      () => {
        const flagged = fileDup.map(([k]) => credits.filter((l) => dupKey(l) === k)).filter((ls) => ls.some((l) => l.app && /duplicate/i.test(`${l.app.exception} ${l.app.remarks} ${l.app.status}`)));
        return verdict(!appDup.length && appRows.length === credits.length && flagged.length === fileDup.length,
          `${appRows.length} receipts for ${credits.length} credit lines; duplicate receipts (same amount + description): ${appDup.length ? appDup.map(([k, n]) => `${k.split('|').slice(0, 2).join(' ')} x${n}`).join('; ') : 'none'}; identical lines in the statement: ${fileDup.length ? `${fileDup.length}, flagged ${flagged.length}` : 'none'}`);
      });
    const lineName = (l) => `${l.bank} ${l.remitter || l.reference || l.remittance.slice(0, 24)} ${fmtAmt(l.amount)}`;
    tc('TC19', 'Cash Inflow tracker', 'Auto-matched Cases', 'Out of 30 lines, BOT identified 22 lines', 'Fail', `${EXP.auto} Auto Matched rows in the tracker (${expBank('auto')})`,
      () => verdict(app.auto.length === EXP.auto, `${app.auto.length} Auto Matched (${byBank(app.auto)}); ageing-reference lines not auto matched: ${credits.filter((l) => l.expCat === 'HQ' && !(l.app && /auto matched/i.test(l.app.status))).map((l) => `${lineName(l)} (${l.app ? `${l.app.hqStatus || '—'} / ${l.app.exception || l.app.status}` : 'no receipt'})`).join('; ') || '—'}`));
    tc('TC20', 'Cash Inflow tracker', 'Non-AR', 'Out of 14 lines, BOT not identified any line/s', 'Fail', `${EXP.nonAr} Non-AR (${expBank('nonAr')})`,
      () => verdict(app.nar.length === EXP.nonAr, `${app.nar.length} Non-AR (${byBank(app.nar)}); agency file matches ${credits.filter((l) => l.nonAr).length} (${byBank(credits.filter((l) => l.nonAr))})`));
    tc('TC21', 'Cash Inflow tracker', 'Unidentified', 'Out of 22 lines, BOT identified 52 lines', 'Fail', `${EXP.unidentified} UnIdentified (Sheet1)`,
      () => verdict(app.unid.length === EXP.unidentified, `${app.unid.length} UnIdentified (${byBank(app.unid)}); expected HQ / Non-AR by the statement rule: ${credits.filter((l) => l.expCat !== 'UnIdentified' && l.app && catOf(l.app) === 'UnIdentified').map((l) => `${lineName(l)} (expected ${l.expCat})`).join('; ') || '—'}`));
    const wsClash = appRows.filter((r) => /unapplied/i.test(r.hqStatus) && /unidentified/i.test(r.ws?.actionTitle || ''));
    tc('TC22', 'Cash Inflow tracker', 'Unapplied', 'Exception line showing as unapplied on the line, when opened it shows as unidentified', 'Fail',
      'A receipt shown as HQ - UnApplied in the tracker shows "UnApplied" (not "Unidentified") as its status when opened (receipt detail page)',
      () => verdict(!wsClash.length, `${app.unapplied.length} HQ - UnApplied; detail page status: ${fmtCounts(countBy(app.unapplied, (r) => r.ws?.action))}. Shown as Unidentified when opened: ${wsClash.map((r) => `${r.id.slice(-12)} "${r.customer}" ${fmtAmt(r.amount)}`).join('; ') || 'none'}`));
    tc('TC23', 'Cash Inflow tracker', 'Receipt Amount, Entered Amount, Variance', 'To remove currency (USD/SGD)', 'Fail',
      'Receipt Amount, Entered Amount and Variance show the number only (currency is its own column) in the tracker grid, the export and Exceptions',
      () => {
        const amountCols = ['Receipt Amount', 'Entered Amount', 'Variance'];
        const exp = appRows.filter((r) => r.raw && r.where === 'Tracker').flatMap((r) => amountCols.filter((c) => hasCurrency(r.raw[c])).map((c) => `${c} "${r.raw[c]}"`));
        const gi = amountCols.map((c) => tracker.gridHeaders.indexOf(c));
        const grid = tracker.gridAmounts.flatMap((cells) => gi.filter((i) => i >= 0 && hasCurrency(cells[i])).map((i) => `"${cells[i]}"`));
        const exc = appRows.filter((r) => r.excRaw).flatMap((r) => amountCols.filter((c) => hasCurrency(r.excRaw[c])).map((c) => `"${r.excRaw[c]}"`));
        return verdict(!exp.length && !grid.length && !exc.length, `With currency — export ${exp.length} (e.g. ${exp.slice(0, 2).join(', ') || '—'}), grid ${grid.length} (e.g. ${grid.slice(0, 2).join(', ') || '—'}), Exceptions ${exc.length} (e.g. ${exc.slice(0, 2).join(', ') || '—'})`);
      });

    // ---- TC24-TC25 Exceptions (receipt ids in the sheet are from the UAT environment; same lines here)
    logger.step('TC24-TC25: Exceptions — customer name / invoice captured');
    const kase = lineBy(600, 'SGD', 'KASE');
    tc('TC24', 'Exceptions', 'Name of Customer incorrect - RCT-01a1e43b-7a5b-731a-b75c-f662b4d32bef (UAT) = KASE LOGISTICS 600.00 SGD', 'BOT identified customer name with BL from ageing under "Raw bank statement"', 'Fail',
      `Statement "FROM KASE LOGISTICS S PTE. LTD. SG5279566" -> customer = the remitter KASE LOGISTICS S PTE. LTD. (not the ageing customer of SG5279566, ${kase?.ageingCustomer || 'S-CHEM INTERNATIONAL (S) PTE LTD'}) in the tracker and the Matching workspace`,
      () => {
        if (!kase) return verdict(false, 'Statement line not found');
        const r = kase.app;
        if (!r) return verdict(false, `No app receipt for 600.00 SGD on ${STMT_DATE}`);
        const ok = [r.customer, r.ws?.customer].every((c) => normName(c).startsWith('KASELOGISTICS'));
        return verdict(ok, `${r.id} — tracker customer "${r.customer}", workspace "Customer detected" "${r.ws?.customer || ''}", invoice "${r.invoice}", ${r.category} / ${r.hqStatus || '—'} / ${r.status}`);
      });
    const dcr = lineBy(1600, 'USD', 'SG5278464');
    tc('TC25', 'Exceptions', 'Invoice details not captured - RCT-01a1e43b-7a5b-731a-b75d-9805f5b9a420 (UAT) = DC RICH 1,600.00 USD', 'Invoice ref available in bank statement, not captured by BOT.', 'Fail',
      `Statement "OCEAN FREIGHT (SG5278464)" -> invoice SG5278464 detected (ageing customer ${dcr?.ageingCustomer || '—'}) in the tracker and the Matching workspace`,
      () => {
        if (!dcr) return verdict(false, 'Statement line not found');
        const r = dcr.app;
        if (!r) return verdict(false, `No app receipt for 1600.00 USD on ${STMT_DATE}`);
        const ok = tokens(r.invoice).includes('SG5278464') && tokens(r.ws?.invoice).includes('SG5278464');
        return verdict(ok, `${r.id} — tracker invoice "${r.invoice}", workspace "Invoice number detected" "${r.ws?.invoice || 'Not detected'}", customer "${r.customer}", ${r.category} / ${r.hqStatus || '—'} / ${r.status}`);
      });

    notes.push(`Expected counts: Sheet1 — 86 lines (76 C / 10 D; the sheet's debit total 7 does not add up, its rows give 3 + 1 + 6 = 10), 30 AR-applied (CITI 18, DBS SGD 12), 14 Non-AR (CITI 13, SCB 1), 22 UnIdentified -> 40 HQ. The observation's 87 / 77 / 41 include the pre-declaration line from the Interim Statement. Statement rule per line (sheet "Statement lines"): HQ ${expHq}, UnIdentified ${expUnid}, Non-AR ${credits.length - expHq - expUnid}.`);
    if (otherRows.length) notes.push(`Receipts dated ${STMT_DATE} from other sources (not counted as bank lines): ${otherRows.map((r) => `${r.id} ${r.source} ${r.bankKey} ${fmtAmt(r.amount)} ${r.currency} ${r.category}`).join('; ')}`);
    notes.push('The receipt ids in the Exceptions rows are from the UAT environment (gcc-digitalfactory-automation-uat); TC24 / TC25 check the same statement lines (KASE LOGISTICS 600 SGD, DC RICH 1,600 USD) in this environment.');
    notes.push('TC05 / TC06 / TC07: the Pre-declaration and Interim Bank Statement emails were not sent by this run (pre-declarations are seeded with the current date only); the entries already in the app are checked.');
  } catch (error) {
    logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
    exitCode = 1;
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  logger.step(`Summary: ${results.filter((r) => r.status === 'PASS').length}/${results.length} test cases passed, ${failed.length} failed, ${results.filter((r) => r.status === 'SKIP').length} not reproducible`);
  if (failed.length) {
    exitCode = 1;
    logger.error(`${failed.length} test case(s) failed:`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  }
  const reportPath = await writeExcelReport({ lines, appRows, startedAt, finishedAt: new Date(), notes, seeded });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

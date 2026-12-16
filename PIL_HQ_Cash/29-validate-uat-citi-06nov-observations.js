const assert = require('assert');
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
const { normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow } = require('./utils/appCompat');

/**
 * UAT observations on the CITI USD bank statement, statement date 06-Nov-2026
 * ("CITI USD 2026 (1).xls" + "AR ageing (5).xlsx"): 51 lines on the eligible accounts
 * (48 credits / 3 debits). Each UAT row is one test case (TC01-TC30), identified by the
 * statement line (remitter / amount / reference), not by the UAT sheet row number.
 *
 *   All Screens          TC01 date filter is kept per screen
 *   Audit Trail          TC02 bank statement sync shows the real number of attachments
 *   Dashboard            TC03-TC10 cards vs the UAT expected counts for the 06-Nov lines
 *   Cash Inflow tracker  TC11-TC28 accounting date (holiday), description, duplicates,
 *                        category counts, currency in amounts, customer / BL extraction,
 *                        short payment, Receipt ID format
 *   Pre-Declaration      TC29-TC30 payment confirmation only for fully matched receipts;
 *                        status labels agree (tracker / exception)
 *
 * The statement is already loaded in the app (Bank Statement sync, 11-Nov). By default nothing
 * is sent; UAT_SEED=1 re-sends the ageing and the statement first (composite key: the lines
 * already loaded must not be added again). The Dashboard filters by upload date, so the 06-Nov
 * card values are taken from the app's own receipts for that statement date (tracker export +
 * Exceptions list), which is what the cards show for an upload of that statement alone.
 * Read only: no row action, edit, resolve or menu item is clicked.
 *
 * Run with: node 29-validate-uat-citi-06nov-observations.js
 * Env overrides:
 *   UAT_STATEMENT_FILE   default: "CITI USD 2026 (1).xls"
 *   UAT_AGEING_FILE      default: "AR ageing (5).xlsx"
 *   UAT_AGENCY_FILE      default: "Agent Mapping - Ramya File 1.xlsx"
 *   UAT_STATEMENT_DATE   default: 06/Nov/2026
 *   UAT_HOLIDAYS         default: 09/Nov/2026 (Deepavali, observed) — comma separated
 *   UAT_RECEIPT_ID_REGEX expected Receipt ID pattern; default: anything but the old RCT-<uuid>
 *   UAT_SEED             set to re-send the ageing and the statement first
 *   SEED_CC              default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.UAT_STATEMENT_FILE || 'CITI USD 2026 (1).xls');
const AGEING_FILE = path.resolve(process.cwd(), process.env.UAT_AGEING_FILE || 'AR ageing (5).xlsx');
const AGENCY_FILE = path.resolve(process.cwd(), process.env.UAT_AGENCY_FILE || 'Agent Mapping - Ramya File 1.xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), 'BANK STATEMENT - Composite ID.xlsx');
const STMT_DATE = process.env.UAT_STATEMENT_DATE || '06/Nov/2026';
const HOLIDAYS = (process.env.UAT_HOLIDAYS || '09/Nov/2026').split(',').map((s) => s.trim()).filter(Boolean);
const RECEIPT_ID_REGEX = process.env.UAT_RECEIPT_ID_REGEX ? new RegExp(process.env.UAT_RECEIPT_ID_REGEX) : null;
const OLD_RECEIPT_ID = /^RCT-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SEED = flag('UAT_SEED');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const TIMEOUT_MS = 15 * 60 * 1000;
const WORK_DIR = path.join(os.tmpdir(), `uat-citi-${fileTimestamp()}`);
const REF_COLUMNS = ['Customer Reference', 'Remittance Information', 'Payment Details', 'Extra Information', 'Ordering Party Name'];

/** UAT expected counts for the 06-Nov lines (from the UAT sheet). */
const UAT = { total: 51, credit: 48, debit: 3, hq: 37, unidentified: 2, nonAr: 7, auto: 18, pending: 21, unapplied: 18 };

/**
 * Line-level UAT cases. `pick` finds the statement line; `hints` pick the app receipt among
 * receipts with the same amount / currency.
 */
const LINE_CASES = [
  { tc: 'TC19', uatRow: 36, title: 'Name of Customer - ALI', amount: 7439.75, ccy: 'USD', hints: ['ALI', 'MANNG448279'],
    expect: 'No remitter / reference in the statement -> UnIdentified, no customer name', check: (r) => isUnidentified(r) && !r.customer },
  { tc: 'TC20', uatRow: 24, title: 'Name of Customer - BL (exact customer)', amount: 480, ccy: 'SGD', hints: ['BKK601877600', 'NGO CHEW'], bl: 'BKK601877600',
    expect: 'BL BKK601877600 found in the ageing (customer NGO CHEW EDIBLE OIL, exact match) -> customer from the ageing, invoice detected, Applied (not "BL" / UnApplied)',
    check: (r, l) => !/^BL$/i.test(r.customer) && sameName(r.customer, l.ageingCustomer) && !!r.invoice && !/unapplied/i.test(r.hqStatus) },
  { tc: 'TC21', uatRow: 3, title: 'Name of Customer - BL (different customer)', amount: 930, ccy: 'SGD', hints: ['BKK601787800', 'CADOR', 'PSC CORP'], bl: 'BKK601787800',
    expect: 'BL BKK601787800 found in the ageing (customer PSC CORPORATION, differs from remitter CADOR) -> invoice detected, customer not "BL", not UnApplied',
    check: (r) => !/^BL$/i.test(r.customer) && !!r.invoice && !/unapplied/i.test(r.hqStatus) },
  { tc: 'TC22', uatRow: 23, title: 'Name of Customer - CY', amount: 9180, ccy: 'SGD', hints: ['CY', 'RHENUS'],
    expect: 'No invoice / BL (reference 052575R01CYR) -> UnIdentified, no bogus customer "CY"', check: (r) => isUnidentified(r) && !/^CY$/i.test(r.customer) },
  { tc: 'TC23', uatRow: 31, title: 'Name of Customer - C3', amount: 1680, ccy: 'SGD', hints: ['C3', 'PANTOS'],
    expect: 'No invoice / BL (reference C30026110600033) -> UnIdentified, no bogus customer "C3"', check: (r) => isUnidentified(r) && !/^C3$/i.test(r.customer) },
  { tc: 'TC24', uatRow: 13, title: 'Short payment (KILMECOR, SG5276189)', amount: 1440, ccy: 'SGD', hints: ['SG5276189', 'KILMECOR'],
    expect: 'Receipt 1,440.00 < invoice 1,820.00 -> HQ - Short Paid (not HQ - Applied)', check: (r) => /short/i.test(r.hqStatus) },
  { tc: 'TC25', uatRow: 45, title: 'Short payment (HUI XIN, SG5278025)', amount: 550, ccy: 'SGD', hints: ['SG5278025', 'HUI XIN'],
    expect: 'Receipt 550.00 < invoice amount -> HQ - Short Paid (not HQ - Applied)', check: (r) => /short/i.test(r.hqStatus) },
  { tc: 'TC26', uatRow: 21, title: 'BL Incorrect (BLUESKYE)', amount: 930, ccy: 'SGD', hints: ['SUB6004199', 'BLUESKYE'], bl: 'SUB600419900',
    expect: 'Statement "PIL - SUB600419900" -> BL Number SUB600419900 (complete)', check: (r) => r.bl.toUpperCase() === 'SUB600419900' },
  { tc: 'TC27', uatRow: 11, title: 'BL Incorrect (JBB GROUPAGE)', amount: 307.93, ccy: 'SGD', hints: ['SIN6018978', 'JBB'], bl: 'SIN601897800',
    expect: 'Statement "JBB - SIN601897800" -> BL Number SIN601897800 (complete)', check: (r) => r.bl.toUpperCase() === 'SIN601897800' },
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
    line.remitter = str(v[col('Ordering Party Name')]) || (/[A-Z]{3}/i.test(from) ? from.trim() : '');
    if (dc === 'C') {
      const toks = tokens(REF_COLUMNS.filter((c) => col(c) > 0).map((c) => str(v[col(c)])).join(' '));
      line.invoiceRefs = findRefs(toks, ageing.byInvoice);
      line.blRefs = findRefs(toks, ageing.byBl).filter((b) => !line.invoiceRefs.includes(b));
      line.reference = line.invoiceRefs[0] || line.blRefs[0] || '';
      const recs = line.invoiceRefs.length ? line.invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : line.blRefs.flatMap((b) => ageing.byBl.get(b));
      line.ageingCustomer = [...new Set(recs.map((r) => r.customer))].join(' / ');
      line.nonAr = agency.has(normName(line.remitter));
    }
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
    cells.forEach((c) => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = c[i]; }); if (o.Amount) rows.push(o); });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  return rows;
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

async function sendAndWait(page, file, subject, re) {
  const count = async () => (await readAudit(page, today(), today())).filter((r) => re.test(r.Action || '')).length;
  const before = await count();
  sendFile(file, subject);
  for (const end = Date.now() + TIMEOUT_MS; Date.now() < end;) {
    await page.waitForTimeout(30000);
    const rows = (await readAudit(page, today(), today()).catch(() => [])).filter((r) => re.test(r.Action || ''));
    if (rows.length > before) { await page.waitForTimeout(90000); return rows[0]; }
  }
  return null;
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ lines, appRows, startedAt, finishedAt, notes }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'uat-citi-06nov');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `uat-citi-06nov-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const head = (ws) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const fill = (cell, s) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s === 'PASS' ? 'FFC6EFCE' : s === 'FAIL' ? 'FFF8CBAD' : 'FFFFEB9C' } }; };
  const passed = tcRows.filter((r) => r.status === 'PASS').length;
  const failedCount = tcRows.filter((r) => r.status === 'FAIL').length;

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Item', key: 'm', width: 42 }, { header: 'Value', key: 'v', width: 110 }];
  s.addRows([
    { m: 'Scope', v: `UAT observations — CITI USD bank statement, statement date ${STMT_DATE}` },
    { m: 'Statement file', v: STATEMENT_FILE },
    { m: 'Ageing file', v: AGEING_FILE },
    { m: 'Agency file (Non-AR, column B)', v: AGENCY_FILE },
    { m: `Eligible lines on ${STMT_DATE} (C / D)`, v: `${lines.length} (${lines.filter((l) => l.direction === 'C').length} / ${lines.filter((l) => l.direction === 'D').length})` },
    { m: 'App receipts paired to the credit lines', v: `${lines.filter((l) => l.app).length}` },
    { m: 'Seeding', v: SEED ? 'Ageing + statement re-sent (UAT_SEED)' : 'Not re-sent — statement already loaded in the app (Bank Statement sync, 11-Nov-2026)' },
    { m: 'Started / finished', v: `${startedAt.toISOString()} / ${finishedAt.toISOString()}` },
    { m: 'Test cases run / passed / failed / not reproducible', v: `${tcRows.length} / ${passed} / ${failedCount} / ${tcRows.length - passed - failedCount}` },
    { m: 'Overall result', v: failedCount ? 'FAIL' : 'PASS' },
    ...notes.map((n, i) => ({ m: i ? '' : 'Notes', v: n })),
  ]);
  head(s);

  const t = wb.addWorksheet('Test cases');
  t.columns = [['TC', 'id', 7], ['Screen', 'screen', 20], ['Description', 'description', 34], ['UAT observation', 'uatObservation', 55], ['UAT status', 'uatStatus', 10], ['Expected', 'expected', 60], ['Actual (automation)', 'actual', 80], ['Result', 'status', 9]]
    .map(([header, key, width]) => ({ header, key, width }));
  tcRows.forEach((r) => { const row = t.addRow(r); row.alignment = { wrapText: true, vertical: 'top' }; fill(row.getCell('status'), r.status); });
  head(t);

  const d = wb.addWorksheet('Credit lines');
  d.columns = [['#', 'n', 4], ['Stmt row', 'row', 8], ['Account', 'account', 10], ['Ccy', 'currency', 5], ['Amount', 'amount', 13], ['Remitter', 'remitter', 34], ['Invoice / BL in ageing', 'reference', 18], ['Ageing customer', 'ageingCustomer', 32], ['Agency col B', 'na', 9],
    ['Receipt ID', 'id', 40], ['Where', 'where', 11], ['Category', 'cat', 26], ['HQ Status', 'hq', 11], ['Status / Exception', 'st', 16], ['App customer', 'cust', 30], ['App invoice', 'inv', 14], ['App BL', 'bl', 14], ['Remittance', 'remittance', 70]]
    .map(([header, key, width]) => ({ header, key, width }));
  lines.forEach((l, i) => d.addRow({
    ...l, n: i + 1, amount: l.direction === 'D' ? -l.amount : l.amount, na: l.nonAr ? 'Yes' : '', id: l.app?.id || (l.direction === 'D' ? '(debit — no receipt expected)' : ''), where: l.app?.where, cat: l.app?.category,
    hq: l.app?.hqStatus, st: l.app ? (l.app.where === 'Tracker' ? l.app.status : l.app.exception) : '', cust: l.app?.customer, inv: l.app?.invoice, bl: l.app?.bl,
  }));
  head(d);

  const a = wb.addWorksheet(`App receipts ${STMT_DATE.slice(0, 6).replace('/', '-')}`);
  a.columns = [['Receipt ID', 'id', 40], ['Where', 'where', 11], ['Amount', 'amount', 13], ['Ccy', 'currency', 5], ['Category', 'category', 26], ['HQ Status', 'hqStatus', 11], ['Status', 'status', 14], ['Exception', 'exception', 16], ['Customer', 'customer', 30], ['Invoice', 'invoice', 14], ['BL', 'bl', 14], ['Accounting date', 'accountingDate', 14]]
    .map(([header, key, width]) => ({ header, key, width }));
  appRows.forEach((r) => a.addRow(r));
  head(a);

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

  try {
    logger.step(`Reading the statement (${STMT_DATE} lines of the eligible accounts), the ageing and the agency file`);
    const ageing = await readAgeing(AGEING_FILE);
    const agency = await readAgencyNames(AGENCY_FILE);
    const eligible = await readEligibleAccounts(COMPOSITE_ID_FILE);
    lines = await parseStatement(STATEMENT_FILE, eligible, ageing, agency);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }
  const credits = lines.filter((l) => l.direction === 'C');
  const debits = lines.filter((l) => l.direction === 'D');
  logger.info(`${lines.length} eligible line(s) on ${STMT_DATE}: ${credits.length} C / ${debits.length} D; file Non-AR (agency col B) ${credits.filter((l) => l.nonAr).length}, invoice/BL in ageing ${credits.filter((l) => l.reference).length}.`);
  const nextDay = appDateText(addDays(appDateValue(STMT_DATE), 1));

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });

    let seededSync = null;
    if (SEED) {
      await sendAndWait(page, AGEING_FILE, 'Aging Report', /aging report sync/i);
      seededSync = await sendAndWait(page, STATEMENT_FILE, 'AR Cash App', /^(?!.*interim).*bank statement sync/i);
    }

    // ---- read the app: the Tracker / Exceptions date filter works on the Accounting Date (upload
    // day), so read from the statement date to today and keep the rows of the bank statement date
    logger.step(`Reading the Cash Inflow Tracker and Exceptions (bank statement date ${STMT_DATE})`);
    const tracker = await readTracker(page, STMT_DATE, today());
    const exceptions = await readExceptions(page, STMT_DATE, today());
    const stmtDayOnly = (await readTracker(page, STMT_DATE, STMT_DATE)).rows.filter((r) => r.date === STMT_DATE).length;
    appRows = [...tracker.rows, ...exceptions.rows].filter((r) => r.date === STMT_DATE && /citi/i.test(r.bank || ''));
    logger.info(`App receipts (CITI, ${STMT_DATE}): ${appRows.length} — tracker ${fmtCounts(countBy(appRows.filter((r) => r.where === 'Tracker'), (r) => `${r.category}/${r.hqStatus}/${r.status}`))}; Exceptions ${fmtCounts(countBy(appRows.filter((r) => r.where === 'Exceptions'), (r) => `${r.category}/${r.hqStatus || '—'}/${r.exception}`))}`);

    // pair the credit lines with the app receipts (amount + currency, references first)
    const pool = [...appRows];
    const refOf = (l) => [l.reference, ...(l.blRefs || []), ...tokens(l.remittance)].filter(Boolean);
    for (const l of [...credits].sort((a, b) => !!b.reference - !!a.reference)) {
      const same = pool.filter((r) => fmtAmt(r.amount) === fmtAmt(l.amount) && r.currency === l.currency);
      const hit = same.find((r) => refOf(l).some((t) => tokens(`${r.invoice} ${r.bl}`).some((x) => x === t || t.startsWith(x)))) || same.find((r) => sameName(r.customer, l.ageingCustomer || l.remitter)) || same[0];
      if (hit) { l.app = hit; pool.splice(pool.indexOf(hit), 1); }
    }
    const lineFor = (c) => {
      const cands = credits.filter((l) => fmtAmt(l.amount) === fmtAmt(c.amount) && l.currency === c.ccy);
      return cands.find((l) => c.hints.some((h) => `${l.remitter} ${l.remittance}`.toUpperCase().includes(h))) || (cands.length === 1 ? cands[0] : null);
    };
    const receiptFor = (c) => {
      const cands = appRows.filter((r) => fmtAmt(r.amount) === fmtAmt(c.amount) && r.currency === c.ccy);
      return cands.find((r) => c.hints.some((h) => `${r.customer}|${r.invoice}|${r.bl}`.toUpperCase().split('|').some((f) => f === h || (h.length > 4 && f.includes(h))))) || lineFor(c)?.app || (cands.length === 1 ? cands[0] : null);
    };

    // ---- TC01 All Screens: date filter per screen
    logger.step('TC01: date filter kept per screen');
    const dash = new DashboardPage(page);
    await dash.gotoArModule();
    await dash.applyDateFilter('01/Nov/2026', '03/Nov/2026');
    await page.waitForTimeout(2000);
    const dashSet = await pickerValues(page);
    await sidebar(page, 'Cash Inflow Tracker').click();
    await page.waitForTimeout(3000);
    const trackerSeen = await pickerValues(page);
    await new CashInflowTrackerPage(page).applyDateFilter('04/Nov/2026', '05/Nov/2026');
    await page.waitForTimeout(2000);
    await sidebar(page, 'Exceptions').click();
    await page.waitForTimeout(3000);
    const excSeen = await pickerValues(page);
    await sidebar(page, 'Dashboard').click();
    await page.waitForTimeout(3000);
    const dashBack = await pickerValues(page);
    tc('TC01', 'All Screens', 'Date Filter', 'The date filter should be fixed independently for each screen. Any modification made in one screen should not be reflected across all screens.', 'Fail',
      'Dashboard set to 01/Nov-03/Nov; the Tracker does not take it over; Tracker set to 04/Nov-05/Nov; Exceptions does not take it over; the Dashboard keeps 01/Nov-03/Nov',
      () => {
        const carried = [];
        if (trackerSeen.join() === dashSet.join()) carried.push(`Tracker opened with the Dashboard range ${trackerSeen.join(' - ')}`);
        if (excSeen.join() === '04/Nov/2026,05/Nov/2026') carried.push(`Exceptions opened with the Tracker range ${excSeen.join(' - ')}`);
        if (dashBack.join() === '04/Nov/2026,05/Nov/2026') carried.push(`Dashboard took the Tracker range ${dashBack.join(' - ')}`);
        const kept = dashBack.join() === dashSet.join() ? 'kept its range' : `reset to ${dashBack.join(' - ')} (own range not kept)`;
        return verdict(!carried.length, `${carried.length ? `${carried.join('; ')}. ` : 'No range carried over. '}Dashboard set ${dashSet.join(' - ')}; Tracker opened with ${trackerSeen.join(' - ')}; Exceptions opened with ${excSeen.join(' - ')}; Dashboard on return ${kept}`);
      });

    // ---- TC02 Audit Trail: attachments received
    logger.step('TC02: Audit Trails attachments count');
    const syncDay = SEED ? today() : (process.env.UAT_UPLOAD_DAY || '11/Nov/2026');
    const audit = await readAudit(page, syncDay, syncDay);
    const stmtSyncs = audit.filter((r) => /^(?!.*interim).*bank statement sync/i.test(r.Action || ''));
    tc('TC02', 'Audit Trail', 'CITI USD BANK ST.', 'Details showing as 6 attachments received', 'Fail',
      'Each bank statement email carries 1 attachment -> every "Bank Statement sync" entry shows "1 attachment received" (not 6)',
      () => {
        const counts = countBy(stmtSyncs, (r) => r.Details);
        const bad = stmtSyncs.filter((r) => !/^1 attachment received$/i.test((r.Details || '').trim()));
        if (!stmtSyncs.length) return verdict(false, `No Bank Statement sync entry on ${syncDay}`);
        return verdict(!bad.length, `${stmtSyncs.length} Bank Statement sync entr${stmtSyncs.length === 1 ? 'y' : 'ies'} on ${syncDay}${seededSync ? ` (this run: "${seededSync.Details}")` : ''}: ${fmtCounts(counts)}`);
      });

    // ---- TC03-TC10 Dashboard
    logger.step('TC03-TC10: Dashboard cards for the statement lines');
    const dashStmt = await readDashboard(page, STMT_DATE, nextDay);
    const byStmtDate = Object.values(dashStmt).some((v) => v > 0);
    notes.push(byStmtDate ? `Dashboard ${STMT_DATE}-${nextDay} shows values: ${JSON.stringify(dashStmt)}` : `Dashboard filters by upload date (${STMT_DATE}-${nextDay} shows 0 on every card); 06-Nov card values are taken from the app's receipts for that statement date.`);
    const app = {
      credit: appRows.length,
      debitAsReceipt: debits.filter((d) => appRows.some((r) => fmtAmt(r.amount) === fmtAmt(d.amount) && r.currency === d.currency)).length,
      hq: appRows.filter((r) => /^hq$/i.test(r.category)).length,
      unidentified: appRows.filter(isUnidentified).length,
      unidWith: appRows.filter((r) => /with reference/i.test(r.category)).length,
      unidWithout: appRows.filter((r) => /without reference/i.test(r.category)).length,
      nonAr: appRows.filter((r) => /^(nar|non-?ar)$/i.test(r.category)).length,
      auto: appRows.filter((r) => /auto matched/i.test(r.status)).length,
      pending: appRows.filter((r) => r.where === 'Exceptions').length,
      unapplied: appRows.filter((r) => /unapplied/i.test(r.hqStatus)).length,
      applied: appRows.filter((r) => /^applied$/i.test(r.hqStatus)).length,
      inTracker: appRows.filter((r) => r.where === 'Tracker').length,
    };
    const fileNar = credits.filter((l) => l.nonAr);
    const total = app.credit + debits.length - app.debitAsReceipt;
    tc('TC03', 'Dashboard', 'Total bank transactions', '51 lines Captured correctly', 'Pass', `${UAT.total} lines (48 C + 3 D)`,
      () => verdict(lines.length === UAT.total && app.credit === UAT.credit && app.debitAsReceipt === 0, `Statement ${lines.length} eligible lines; app ${app.credit} credit receipts + ${debits.length} debits eliminated = ${total}`));
    tc('TC04', 'Dashboard', 'Credit transactions', '48 lines Captured correctly', 'Pass', `${UAT.credit} credit receipts`,
      () => verdict(app.credit === UAT.credit, `${app.credit} credit receipts (${app.inTracker} in the tracker, ${app.pending} in Exceptions); ${credits.filter((l) => !l.app).length} credit line(s) without a receipt`));
    tc('TC05', 'Dashboard', 'Debits eliminated', '3 lines Captured correctly', 'Pass', `${UAT.debit} debit lines, none created as a receipt`,
      () => verdict(debits.length === UAT.debit && app.debitAsReceipt === 0, `${debits.length} debit line(s) (${debits.map((d) => fmtAmt(d.amount)).join(', ')} USD); ${app.debitAsReceipt} found as a receipt`));
    tc('TC06', 'Dashboard', 'HQ receipts', 'Out of 37 lines, BOT identified 16 lines', '', `${UAT.hq} HQ receipts`,
      () => verdict(app.hq === UAT.hq, `${app.hq} receipts with Category HQ (Applied ${app.applied}, UnApplied ${app.unapplied})`));
    tc('TC07', 'Dashboard', 'UnIdentified receipts', 'BOT identified 32 lines as unidentified instead of 2 lines', '', `${UAT.unidentified} UnIdentified receipts`,
      () => verdict(app.unidentified === UAT.unidentified, `${app.unidentified} UnIdentified (with reference ${app.unidWith}, without reference ${app.unidWithout})`));
    tc('TC08', 'Dashboard', 'Non-AR receipts', 'Out of 7 lines, BOT not identified any line/s', '', `${UAT.nonAr} Non-AR receipts`,
      () => verdict(app.nonAr === UAT.nonAr, `${app.nonAr} Non-AR receipts. Remitters in agency col B: ${fileNar.map((l) => `${l.remitter} ${fmtAmt(l.amount)} -> ${l.app ? l.app.category : 'no receipt'}`).join('; ')}`));
    tc('TC09', 'Dashboard', 'Auto matched', 'Out of 18 lines, BOT identified 3 lines', '', `${UAT.auto} Auto matched`,
      () => verdict(app.auto === UAT.auto, `${app.auto} Auto Matched: ${appRows.filter((r) => /auto matched/i.test(r.status)).map((r) => `${r.customer} ${fmtAmt(r.amount)} ${r.currency}`).join('; ')}`));
    tc('TC10', 'Dashboard', 'Pending exceptions', 'BOT identified 45 lines as Pending exceptions instead of 21 lines', '', `${UAT.pending} pending exceptions`,
      () => verdict(app.pending === UAT.pending, `${app.pending} receipts in Exceptions: ${fmtCounts(countBy(appRows.filter((r) => r.where === 'Exceptions'), (r) => r.exception))}`));

    // ---- TC11-TC18 Cash Inflow tracker
    logger.step('TC11-TC18: Cash Inflow tracker');
    const trackerRows = appRows.filter((r) => r.where === 'Tracker');
    const syncs = audit.filter((r) => /^(?!.*interim).*bank statement sync/i.test(r.Action || ''));
    const uploadDay = seededSync ? today() : syncDay;
    const expAcc = workingDayFrom(uploadDay);
    tc('TC11', 'Cash Inflow tracker', 'Accounting Date incorrect', 'Accounting Date showing as 9.11.26 instead of 10.11.26 due to holiday', '',
      `Accounting Date = upload day, moved to the next working day when the upload day is a weekend / holiday (${HOLIDAYS.join(', ')}). Upload day ${uploadDay} -> ${expAcc}`,
      () => {
        if (!trackerRows.length) return verdict(false, 'No tracker row for the statement date');
        const got = countBy(trackerRows, (r) => r.accountingDate);
        const ok = trackerRows.every((r) => r.accountingDate === expAcc);
        const text = `Accounting Date: ${fmtCounts(got)} (${trackerRows.length} tracker row(s); ${syncs.length} Bank Statement sync(s) on ${uploadDay})`;
        if (ok && isWorkingDay(appDateValue(uploadDay))) return verdict(null, `${text}. Correct for a working-day upload; the UAT holiday case (upload on 09/Nov/2026) is not reproducible with data uploaded on ${uploadDay}.`);
        return verdict(ok, text);
      });
    const descCols = tracker.headers.filter((h) => /description|remittance|narrative|particular/i.test(h));
    tc('TC12', 'Cash Inflow tracker', 'Bank Statement description (UAT remark)', 'Bank Statement description not captured', '',
      'Tracker grid / export has a bank statement description column filled from the statement (e.g. "FROM PACIFIC HARVEST LOGISTICS PTE. LTD. SIN601423700")',
      () => verdict(descCols.length > 0 && trackerRows.every((r) => descCols.some((c) => r.raw[c])), descCols.length ? `Column(s) ${descCols.join(', ')}` : `No description column. Export columns: ${tracker.headers.filter(Boolean).join(', ')}`));
    const dupGroups = [...countBy(credits, (l) => `${l.account}|${fmtAmt(l.amount)}|${l.remittance}`)].filter(([, n]) => n > 1);
    tc('TC13', 'Cash Inflow tracker', 'Duplicate Line', 'Not identified by BOT Line 6 & 7', '',
      'Identical statement lines (same account, amount and remittance) are flagged as duplicate (exception / remark)',
      () => {
        if (!dupGroups.length) return verdict(false, 'No identical lines in the statement for this date');
        const out = dupGroups.map(([k]) => {
          const ls = credits.filter((l) => `${l.account}|${fmtAmt(l.amount)}|${l.remittance}` === k);
          const flagged = ls.filter((l) => l.app && /duplicate/i.test(`${l.app.exception} ${l.app.remarks || ''} ${l.app.status} ${l.app.category}`));
          return { ok: flagged.length > 0, text: `${ls[0].remitter} ${fmtAmt(ls[0].amount)} ${ls[0].currency} x${ls.length} (stmt rows ${ls.map((l) => l.row).join(', ')}): ${ls.map((l) => (l.app ? `${l.app.category}/${l.app.exception || l.app.status}` : 'no receipt')).join(' | ')}` };
        });
        return verdict(out.every((o) => o.ok), out.map((o) => o.text).join('; '));
      });
    tc('TC14', 'Cash Inflow tracker', 'Auto-matched Cases', 'Out of 18 lines, BOT identified 3 lines', 'N/A', `${UAT.auto} Auto Matched`,
      () => verdict(app.auto === UAT.auto, `${app.auto} Auto Matched (tracker rows for the date: ${app.inTracker})`));
    tc('TC15', 'Cash Inflow tracker', 'Non-AR', 'Out of 7 lines, BOT not identified any line/s', 'N/A', `${UAT.nonAr} Non-AR`,
      () => verdict(app.nonAr === UAT.nonAr, `${app.nonAr} Non-AR (file rule finds ${fileNar.length}: ${fileNar.map((l) => l.remitter).join(', ')})`));
    tc('TC16', 'Cash Inflow tracker', 'Unidentified', 'BOT identified 32 lines as unidentified instead of 2 lines', 'N/A', `${UAT.unidentified} UnIdentified`,
      () => verdict(app.unidentified === UAT.unidentified, `${app.unidentified} UnIdentified (with reference ${app.unidWith}, without reference ${app.unidWithout})`));
    tc('TC17', 'Cash Inflow tracker', 'Unapplied', 'Out of 18 lines, BOT identified 11 lines', 'N/A', `${UAT.unapplied} HQ - UnApplied`,
      () => verdict(app.unapplied === UAT.unapplied, `${app.unapplied} HQ Status UnApplied: ${appRows.filter((r) => /unapplied/i.test(r.hqStatus)).map((r) => `"${r.customer}" ${fmtAmt(r.amount)}`).join('; ')}`));
    tc('TC18', 'Cash Inflow tracker', 'Receipt Amount, Entered Amount, Variance', 'To remove currency (USD/SGD)', '',
      'Receipt Amount, Entered Amount and Variance show the number only (currency is its own column) in the tracker grid, the export and Exceptions',
      () => {
        const amountCols = ['Receipt Amount', 'Entered Amount', 'Variance'];
        const exp = trackerRows.flatMap((r) => amountCols.filter((c) => hasCurrency(r.raw[c])).map((c) => `${c} "${r.raw[c]}"`));
        const gi = amountCols.map((c) => tracker.gridHeaders.indexOf(c));
        const grid = tracker.gridAmounts.flatMap((cells) => gi.filter((i) => i >= 0 && hasCurrency(cells[i])).map((i) => `"${cells[i]}"`));
        const exc = appRows.filter((r) => r.where === 'Exceptions').flatMap((r) => amountCols.filter((c) => hasCurrency(r.raw[c])).map((c) => `"${r.raw[c]}"`));
        return verdict(!exp.length && !grid.length && !exc.length, `With currency — export ${exp.length} (e.g. ${exp.slice(0, 2).join(', ') || '—'}), grid ${grid.length} (e.g. ${grid.slice(0, 2).join(', ') || '—'}), Exceptions ${exc.length} (e.g. ${exc.slice(0, 2).join(', ') || '—'})`);
      });

    // ---- TC19-TC27 line cases
    logger.step('TC19-TC27: customer name / short payment / BL cases');
    const uatText = {
      TC19: 'BOT identified incorrect customer name and parked under HQ - Unapplied instead of Unidentified',
      TC20: 'BL number available in Bank statement & invoice numbder detected by BOT in AR Ageing file, customer name exact match. But BOT identified incorrect customer name as "BL" and parked under HQ - Unapplied',
      TC21: 'BL number available in Bank statement & invoice numbder detected by BOT in AR Ageing file with BL, customer name different in ageing. But BOT identified incorrect customer name as "BL" and parked under HQ - Unapplied',
      TC22: 'BOT identified incorrect customer name and parked under HQ - Unapplied instead of Unidentified',
      TC23: 'BOT identified incorrect customer name and parked under HQ - Unapplied instead of Unidentified',
      TC24: 'BOT identified short payment and marked as HQ - Applied receipt, instead of HQ - Short Paid',
      TC25: 'BOT identified short payment and marked as HQ - Applied receipt, instead of HQ - Short Paid',
      TC26: 'BOT identified Incomplete BL number from Bank statement',
      TC27: 'BOT identified Incomplete BL number from Bank statement',
    };
    for (const c of LINE_CASES) {
      const l = lineFor(c);
      const r = receiptFor(c);
      tc(c.tc, 'Cash Inflow tracker', `${c.title} - UAT row ${c.uatRow}`, uatText[c.tc], '',
        `${l ? `Stmt row ${l.row}: ${l.remitter || '(no remitter)'} ${fmtAmt(c.amount)} ${c.ccy}. ` : ''}${c.expect}`,
        () => {
          if (!l) return verdict(false, 'Statement line not found');
          if (!r) return verdict(false, `No app receipt for ${fmtAmt(c.amount)} ${c.ccy} on ${STMT_DATE}`);
          return verdict(c.check(r, l), `${r.id} — ${describe(r)}`);
        });
    }

    // ---- TC28 Receipt ID format
    tc('TC28', 'Cash Inflow tracker', 'Receipt ID', 'Receipt ID combination still not changed to the format we requested', '',
      RECEIPT_ID_REGEX ? `Receipt ID matches ${RECEIPT_ID_REGEX}` : 'Receipt ID no longer in the old "RCT-<uuid>" format (exact format: set UAT_RECEIPT_ID_REGEX)',
      () => {
        const ids = appRows.map((r) => r.id);
        const bad = ids.filter((id) => (RECEIPT_ID_REGEX ? !RECEIPT_ID_REGEX.test(id) : OLD_RECEIPT_ID.test(id)));
        return verdict(ids.length > 0 && !bad.length, `${bad.length} of ${ids.length} Receipt IDs ${RECEIPT_ID_REGEX ? 'do not match' : 'still in RCT-<uuid> format'} (e.g. ${(bad[0] || ids[0] || '—')})`);
      });

    // ---- TC29-TC30 Pre-Declaration
    logger.step('TC29-TC30: Pre-Declaration — payment confirmation and status labels');
    const pdRows = await readPreDeclarations(page, '01/Nov/2026', today());
    const pd0711 = pdRows.filter((r) => r['Payment Date'] === '07/Nov/2026');
    const auditAll = await readAudit(page, '01/Nov/2026', today());
    const confirmations = auditAll.filter((r) => /payment confirm/i.test(r.Action || ''));
    const allReceipts = [...(await readTracker(page, '01/Oct/2026', today())).rows, ...(await readExceptions(page, '01/Oct/2026', today())).rows];
    tc('TC29', 'Pre-Declaration', 'Payment date 07.11 — payment confirmation', 'BOT identified transaction date with 06.11, in cash-inflow tracker showing as unapplied, inside transaction line showing as unidentifed. Payment confirmation should not be sent.', '',
      'A "Payment confirmed" mail / audit entry exists only for receipts that are fully matched (Auto Matched / Applied, no variance); none for UnApplied / UnIdentified / exception receipts',
      () => {
        const out = confirmations.map((a) => {
          const id = ((a.Details || '').match(/RCT-[0-9a-f-]+/i) || [])[0];
          const r = allReceipts.find((x) => x.id === id);
          const ok = r && r.where === 'Tracker' && /matched/i.test(r.status) && !/unapplied|unidentified/i.test(`${r.hqStatus} ${r.category}`) && Math.abs(money(r.raw.Variance)) < 0.005;
          return { ok, text: `${a.Timestamp} ${id}: ${r ? describe(r) : 'receipt not listed'}` };
        });
        const pdNote = pd0711.length ? `Pre-declarations with payment date 07/Nov/2026: ${pd0711.map((p) => `${p['Invoice/BL Number']} ${p.Amount} ${p.IsOpen}`).join('; ')}. ` : 'The UAT pre-declaration (payment date 07/Nov/2026) is not in this environment. ';
        if (!out.length) return verdict(true, `${pdNote}No "Payment confirmed" entry since 01/Nov/2026.`);
        return verdict(out.every((o) => o.ok), `${pdNote}${out.length} confirmation(s): ${out.map((o) => `${o.ok ? 'OK' : 'NOT MATCHED'} ${o.text}`).join(' || ')}`);
      });
    tc('TC30', 'Pre-Declaration', 'Status shown in tracker vs transaction line', 'In cash-inflow tracker showing as unapplied, inside transaction line showing as unidentifed', '',
      'One status per receipt: an HQ - UnApplied receipt is not shown as "UnIdentified" in its exception / transaction line',
      () => {
        const clash = appRows.filter((r) => /unapplied/i.test(r.hqStatus) && /unidentified/i.test(r.exception));
        return verdict(!clash.length, `${clash.length} receipt(s) show HQ Status UnApplied with exception UnIdentified: ${clash.map((r) => `"${r.customer}" ${fmtAmt(r.amount)} ${r.currency}`).join('; ') || '—'}`);
      });

    notes.push(`Tracker / Exceptions date filter works on the Accounting Date (upload day), not the bank statement date: ${STMT_DATE} to ${STMT_DATE} lists ${stmtDayOnly} tracker row(s); the ${appRows.length} receipts of that statement date were uploaded with Accounting Date ${[...new Set(appRows.map((r) => r.accountingDate).filter(Boolean))].join(', ') || '—'}.`);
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
  const reportPath = await writeExcelReport({ lines, appRows, startedAt, finishedAt: new Date(), notes });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

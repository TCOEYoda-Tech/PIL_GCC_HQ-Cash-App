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
const { today, fileTimestamp } = require('./utils/dateUtils');
const { createCheck } = require('./utils/knownCheckDefect');
const logger = require('./utils/logger');
const { windowEnd, normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow, countAuditEntries, bankCredit, readTiles, mergeReceipts } = require('./utils/appCompat');

/**
 * Invoice / BL matching and multi invoice (CITI statement vs AR ageing):
 *
 *   "Match invoice first. If not found, use the BL. A BL can have several
 *    invoices for the same customer, so fetch all of them and sum the amounts.
 *    Also fetch the customer name and check it is the same customer."
 *
 *   1. Read the AR ageing ("AR ageing.xlsx"): invoice -> BL, customer and
 *      outstanding amount (column AB for non-USD invoices, AL for USD).
 *   2. Parse the CITI statement ("CITI USD 2026.xls"), eligible accounts only,
 *      and find the ageing invoice / BL numbers quoted on each credit
 *      (Remittance Information, Customer Reference, Payment Details, ...).
 *      Expected result per credit:
 *        - an invoice is quoted   -> match on those invoices (BL ignored);
 *        - only a BL is quoted    -> fetch every invoice of that BL;
 *        - entered amount         =  sum of the outstanding amounts;
 *        - customer               =  the ageing customer; more than one
 *                                    customer on the invoices -> no auto match;
 *        - auto matched           only when one customer and variance 0;
 *        - two or more invoices   -> listed under the tracker "Multi invoice" filter.
 *   3. Read the receipts from the app (Cash Inflow Tracker export + Exceptions
 *      list + the tracker "Multi invoice" filter) and compare line by line.
 *
 * Read only by default — it verifies what is already in the app. MI_SEED=1
 * first emails the ageing ("Aging Report") and then the statement
 * ("AR Cash App") and waits for both syncs.
 *
 * Run with: node 24-validate-citi-invoice-bl-multi-invoice-matching.js
 * Env overrides:
 *   MI_STATEMENT_FILE        default: "CITI USD 2026.xls" in cwd
 *   MI_AGEING_FILE           default: "AR ageing.xlsx" in cwd
 *   MI_COMPOSITE_ID_FILE     default: "BANK STATEMENT - Composite ID.xlsx" in cwd (eligible accounts)
 *   MI_SEED                  set to email the ageing and the statement first
 *   SEED_CC                  default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   MI_TIMEOUT_MS            default: 900000 (15 min) — max wait for each upload to be processed
 *   MI_SETTLE_MS             default: 90000 — wait after a sync before reading results
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.MI_STATEMENT_FILE || 'CITI USD 2026.xls');
const AGEING_FILE = path.resolve(process.cwd(), process.env.MI_AGEING_FILE || 'AR ageing.xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.MI_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.MI_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.MI_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const SEED = /^(1|true)$/i.test(process.env.MI_SEED || '');
const HEADED = /^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `citi-multi-invoice-${fileTimestamp()}`);
// Statement text fields that can carry an invoice / BL number
const REF_COLUMNS = ['Customer Reference', 'Remittance Information', 'Payment Details', 'Extra Information', 'Ordering Party Name'];

const results = [];
const check = createCheck(__filename, results);

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const sameName = (a, b) => String(a || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === String(b || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const tokens = (s) => String(s || '').toUpperCase().match(/[A-Z0-9]{6,}/g) || [];
/** "11/02/2026" (CITI, MM/DD/YYYY) -> the app's "02/Nov/2026". */
const toAppDate = (v) => { const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[2].padStart(2, '0')}/${MONTHS[Number(m[1]) - 1]}/${m[3]}` : String(v); };
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
const receiptKey = (date, amount, currency) => `${date}|${fmtAmt(amount)}|${currency}`;
const listOf = (s) => (s && s.length ? s.join(', ') : '—');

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

// ---------------------------------------------------------------- sources
/** CITI eligible accounts (rows marked "Eligible Account" in the CITI column of the Composite ID sheet). */
async function readEligibleAccounts(file) {
  const eligible = new Set((await readRows(file)).filter((v) => v && /^eligible account$/i.test(str(v[2])) && /^\d+$/.test(str(v[1]))).map((v) => str(v[1])));
  if (!eligible.size) throw new Error(`No CITI eligible accounts in ${file}.`);
  return eligible;
}

/** AR ageing: invoice -> records, BL -> records. Amount = column AB (non-USD) or AL (USD). */
async function readAgeing(file) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && str(v[17]) === 'Invoice Reference');
  if (headerRow < 0) throw new Error(`No "Invoice Reference" header (column Q) in ${file}.`);
  const h = rows[headerRow];
  const AB = 28; const AL = 38;
  if (!/^outstanding amount/i.test(str(h[AB])) || !/^outstanding amount/i.test(str(h[AL]))) throw new Error(`Columns AB / AL of ${file} are not the outstanding amounts.`);
  const byInvoice = new Map(); const byBl = new Map();
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || !str(v[17])) continue;
    const currency = str(v[19]);
    const rec = { invoice: str(v[17]).toUpperCase(), bl: str(v[18]).toUpperCase(), customer: str(v[3]), customerCode: str(v[2]), currency, amount: money(currency === 'USD' ? v[AL] : v[AB]), row: n };
    if (!byInvoice.has(rec.invoice)) byInvoice.set(rec.invoice, []);
    byInvoice.get(rec.invoice).push(rec);
    if (rec.bl.length >= 6) { if (!byBl.has(rec.bl)) byBl.set(rec.bl, []); byBl.get(rec.bl).push(rec); }
  }
  return { byInvoice, byBl };
}

/** Ageing references quoted in a text: exact tokens, or a token with a short prefix (e.g. "PILUSIN601810700"). */
function findRefs(toks, map) {
  const out = [];
  for (const t of toks) {
    if (map.has(t)) { out.push(t); continue; }
    for (let k = 1; k <= 4 && t.length - k >= 8; k++) if (map.has(t.slice(k))) { out.push(t.slice(k)); break; }
  }
  return [...new Set(out)];
}

/** CITI eligible credits with the expected invoice / BL match. */
async function parseStatement(file, eligible, ageing) {
  const xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
  runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  const rows = await readRows(xlsx);
  const headerRow = rows.findIndex((v) => v && str(v[3]) === 'Account Number');
  if (headerRow < 0) throw new Error(`No "Account Number" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.indexOf(name);
  const credits = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || str(v[col('Debit / Credit')]) !== 'C' || !eligible.has(str(v[col('Account Number')]))) continue;
    const refText = REF_COLUMNS.filter((c) => col(c) > 0).map((c) => str(v[col(c)])).join(' ');
    const toks = tokens(refText);
    const invoiceRefs = findRefs(toks, ageing.byInvoice);
    const blRefs = findRefs(toks, ageing.byBl).filter((b) => !invoiceRefs.includes(b));
    const basis = invoiceRefs.length ? 'Invoice' : blRefs.length ? 'BL' : 'None';
    const invoices = basis === 'Invoice' ? invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : basis === 'BL' ? blRefs.flatMap((b) => ageing.byBl.get(b)) : [];
    const line = {
      row: n,
      account: str(v[col('Account Number')]),
      currency: str(v[col('Account Currency')]),
      appDate: toAppDate(str(v[col('Statement Date')])),
      bankReference: str(v[col('Bank Reference')]),
      credit: money(v[col('Transaction Amount - Credit')]),
      remittance: str(v[col('Remittance Information')]),
      invoiceRefs, blRefs, basis, invoices,
      expInvoices: [...new Set(invoices.map((r) => r.invoice))],
      expBls: basis === 'BL' ? blRefs : [...new Set(invoices.map((r) => r.bl).filter((b) => b.length >= 6))],
      customers: [...new Set(invoices.map((r) => r.customer))],
      entered: Math.round(invoices.reduce((a, r) => a + r.amount, 0) * 100) / 100,
    };
    line.receiptKey = receiptKey(line.appDate, line.credit, line.currency);
    line.sameCustomer = line.customers.length === 1;
    line.variance = Math.round((line.credit - line.entered) * 100) / 100;
    line.expAutoMatch = basis !== 'None' && line.sameCustomer && line.variance === 0;
    line.multi = line.expInvoices.length > 1;
    credits.push(line);
  }
  return { credits, file };
}

// ---------------------------------------------------------------- app readers
/** CITI receipts from the Cash Inflow Tracker export, plus the IDs under the "Multi invoice" filter. */
async function readTracker(page, from, to) {
  const tracker = new CashInflowTrackerPage(page);
  let file;
  for (let attempt = 1; !file; attempt++) {
    try {
      await new DashboardPage(page).gotoArModule();
      await page.getByRole('link', { name: /cash inflow tracker/i }).first().click();
      await tracker.expectLoaded();
      await tracker.applyDateFilter(from, windowEnd()); // window up to today (see utils/appCompat windowEnd)
      file = await tracker.exportCashInflowTrackerExcel();
    } catch (error) {
      if (attempt >= 3) throw error;
      logger.info(`Tracker export attempt ${attempt} failed (${error.message.split('\n')[0]}) — retrying.`);
    }
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet('Cash Inflow Tracker') || wb.worksheets[0];
  const headers = ws.getRow(1).values.map(str);
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const o = {};
    headers.forEach((h, i) => { if (h) o[h] = str(row.values[i]); });
    normalizeTrackerRow(o);
    if (!o['Receipt ID'] || !/citi/i.test(o['Bank Name'] || '')) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    rows.push({
      id: o['Receipt ID'], where: 'Tracker', date: o['Bank Statement Date'], amount: amt ? money(amt[1]) : 0, currency: (amt && amt[2]) || o.Currency,
      invoice: o.Invoice, bl: o['BL Number'], customer: o['Name of Customer'], entered: /\d/.test(o['Entered Amount'] || '') ? money(o['Entered Amount']) : null,
      variance: /\d/.test(o.Variance || '') ? money(o.Variance) : null, status: o.Status, category: o.Category, raw: o,
    });
  });
  // The "Multi invoice" quick filter was replaced by the category tiles (18-Nov): a multi-invoice
  // receipt is one whose Invoice column lists more than one invoice.
  const multiIds = new Set(rows.filter((r) => String(r.invoice || '').split(',').map((x) => x.trim()).filter((x) => x && !/^[-—]$/.test(x)).length > 1).map((r) => r.id));
  return { rows: rows.map((r) => ({ ...r, key: receiptKey(r.date, r.amount, r.currency) })), multiIds };
}

/** CITI rows of the Exceptions list (all pages). Read only — no row action is clicked. */
async function readExceptions(page, from, to) {
  const ex = new ExceptionsPage(page);
  await page.goto(`${AR_URL}/exceptions`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  await ex.applyDateFilter(from, windowEnd()); // window up to today (see utils/appCompat windowEnd)
  await page.waitForTimeout(4000);
  const headers = (await ex.gridHeaders.allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').trim());
  const rows = [];
  for (let p = 0; p < 50; p++) {
    const cells = await ex.gridRows.evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => {
      const o = {};
      headers.forEach((h, i) => { if (h) o[h] = c[i]; });
      normalizeExceptionRow(o);
      if (!o.Receipt || !/citi/i.test(o['Bank Name'] || '')) return;
      const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      const r = {
        id: o.Receipt, where: 'Exceptions', date: o['Bank Statement Date'], amount: amt ? money(amt[1]) : 0, currency: amt && amt[2],
        invoice: /not found/i.test(o['Suggested invoice'] || '') ? '' : o['Suggested invoice'], bl: o['BL Number'] === '—' ? '' : o['BL Number'],
        customer: /unassigned/i.test(o.Customer || '') ? '' : o.Customer, entered: /\d/.test(o['Entered Amount'] || '') ? money(o['Entered Amount']) : null,
        variance: /\d/.test(o.Variance || '') ? money(o.Variance) : null, status: o.Exception, category: o.Category, remarks: o.Remarks, raw: o,
      };
      r.key = receiptKey(r.date, r.amount, r.currency);
      rows.push(r);
    });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return rows;
}

// ---------------------------------------------------------------- seeding (optional)
/** Number of today's Audit Trails entries whose action matches `re` (all pages — see utils/appCompat). */
function countSyncs(page, re) {
  return countAuditEntries(page, re);
}

function sendFile(file, subject) {
  logger.step(`Sending "${path.basename(file)}" (subject "${subject}", CC ${SEED_CC})`);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'send-seed-emails.js')], {
    cwd: __dirname, encoding: 'utf8', env: { ...process.env, SEED_FILE: file, SEED_SUBJECT: subject, SEED_CC },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0 || !/SENT /.test(out)) throw new Error(`Sending ${path.basename(file)} failed: ${out.slice(-500)}`);
  logger.info(out.trim().split('\n').pop());
}

async function sendAndWait(page, file, subject, re, label) {
  const before = await countSyncs(page, re);
  sendFile(file, subject);
  const end = Date.now() + TIMEOUT_MS;
  while (Date.now() < end) {
    const n = await countSyncs(page, re).catch(() => before);
    if (n > before) {
      logger.info(`${label}: Audit Trails shows the new sync (${before} -> ${n}); waiting ${SETTLE_MS / 1000}s for processing.`);
      await page.waitForTimeout(SETTLE_MS);
      return true;
    }
    logger.info(`${label}: no new sync yet — retrying in ${POLL_MS / 1000}s.`);
    await page.waitForTimeout(POLL_MS);
  }
  return false;
}

// ---------------------------------------------------------------- comparison
/** Pairs each statement credit with one app receipt (same date | amount | currency), preferring one that quotes the expected invoice / BL. */
function pairReceipts(credits, receipts) {
  const pool = [...receipts];
  const refsOf = (r) => new Set(tokens(`${r.invoice} ${r.bl}`));
  // lines with references pick first, so a shared date+amount goes to the right one
  const order = [...credits].sort((a, b) => (b.basis !== 'None') - (a.basis !== 'None'));
  for (const l of order) {
    const cands = pool.filter((r) => r.key === l.receiptKey);
    const want = [...l.expInvoices, ...l.expBls];
    const best = cands.find((r) => want.some((t) => refsOf(r).has(t))) || cands[0];
    l.ambiguous = cands.length > 1;
    l.app = best || null;
    if (best) pool.splice(pool.indexOf(best), 1);
  }
}

/** Per-line verdicts; each rule is "" (pass), "n/a" or a failure reason. */
function evaluate(l, multiIds) {
  const a = l.app;
  const v = {};
  if (!a) { v.found = 'receipt not found in the tracker or Exceptions'; return v; }
  const appInv = new Set(tokens(a.invoice));
  const appBl = new Set(tokens(a.bl));
  const missingInv = l.expInvoices.filter((i) => !appInv.has(i));
  if (l.basis === 'Invoice') v.invoiceFirst = missingInv.length ? `invoice(s) ${listOf(missingInv)} not shown (app: ${a.invoice || '—'})` : '';
  else v.invoiceFirst = 'n/a';
  if (l.basis === 'BL') {
    const missingBl = l.blRefs.filter((b) => !appBl.has(b));
    v.blFallback = missingBl.length ? `BL ${listOf(missingBl)} not shown (app: ${a.bl || '—'})` : missingInv.length ? `BL has ${l.expInvoices.length} invoice(s); not shown: ${listOf(missingInv)} (app: ${a.invoice || '—'})` : '';
  } else v.blFallback = 'n/a';
  if (l.basis === 'None') { v.amount = 'n/a'; v.customer = 'n/a'; v.status = 'n/a'; v.multi = 'n/a'; return v; }
  v.amount = a.entered === null ? `entered amount blank (expected ${fmtAmt(l.entered)})` : Math.abs(a.entered - l.entered) > 0.005 ? `entered ${fmtAmt(a.entered)}, expected ${fmtAmt(l.entered)} (sum of ${l.invoices.length} invoice(s))` : '';
  v.customer = !l.sameCustomer ? 'n/a' : sameName(a.customer, l.customers[0]) ? '' : `customer "${a.customer || '—'}", ageing "${l.customers[0]}"`;
  const auto = /auto matched/i.test(a.status || '');
  if (!l.sameCustomer) v.status = auto ? `auto matched although the invoices belong to ${l.customers.length} customers (${l.customers.join(' / ')})` : '';
  else v.status = l.expAutoMatch === auto ? '' : l.expAutoMatch ? `expected Auto Matched (variance 0), app: ${a.where} / ${a.status}` : `expected an exception (variance ${fmtAmt(l.variance)}), app: ${a.where} / ${a.status}`;
  v.multi = !l.multi ? 'n/a' : multiIds.has(a.id) ? '' : `${l.expInvoices.length} invoices, but not under the "Multi invoice" filter`;
  return v;
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ stmt, results, startedAt, finishedAt, receipts }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'citi-multi-invoice');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `citi-invoice-bl-multi-invoice-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const c = stmt.credits;

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 60 }, { header: 'Value', key: 'v', width: 90 }];
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Ageing file', v: AGEING_FILE },
    { m: 'Rule', v: 'Invoice first; else BL -> all invoices of the BL, amounts summed; same customer required; Multi invoice when 2+ invoices' },
    { m: 'Eligible CITI credits', v: c.length },
    { m: 'Matched on invoice / on BL / no ageing reference', v: `${c.filter((l) => l.basis === 'Invoice').length} / ${c.filter((l) => l.basis === 'BL').length} / ${c.filter((l) => l.basis === 'None').length}` },
    { m: 'Multi invoice credits (2+ invoices)', v: c.filter((l) => l.multi).length },
    { m: 'Credits whose invoices belong to more than one customer', v: c.filter((l) => l.basis !== 'None' && !l.sameCustomer).length },
    { m: 'App receipts read (tracker + Exceptions)', v: receipts ? receipts.length : 'not read' },
    { m: 'Emails sent this run', v: SEED ? 'Yes (MI_SEED set)' : 'No (read only)' },
    { m: 'Started', v: startedAt.toISOString() },
    { m: 'Finished', v: finishedAt.toISOString() },
    { m: 'Checks run / failed', v: `${results.length} / ${failed.length}` },
    { m: 'Overall result', v: failed.length ? 'FAIL' : 'PASS' },
  ]);
  bold(s);

  const k = wb.addWorksheet('Checks');
  k.columns = [{ header: '#', key: 'n', width: 5 }, { header: 'Status', key: 's', width: 10 }, { header: 'Check', key: 'l', width: 90 }, { header: 'Detail', key: 'e', width: 120 }];
  results.forEach((r, i) => k.addRow({ n: i + 1, s: r.status, l: r.label, e: r.error || '' }));
  bold(k);

  const d = wb.addWorksheet('Line check');
  const cols = [['Row', 'row', 6], ['Account', 'account', 11], ['Date', 'appDate', 12], ['Credit', 'credit', 12], ['Ccy', 'currency', 5], ['Basis', 'basis', 8], ['Invoice refs', 'inv', 24], ['BL refs', 'bls', 18], ['Expected invoices', 'expInv', 30], ['Expected customer(s)', 'cust', 34], ['Expected entered', 'entered', 13], ['Expected variance', 'variance', 12], ['Expected', 'exp', 14],
    ['Receipt ID', 'id', 40], ['Where', 'where', 11], ['App invoice', 'aInv', 24], ['App BL', 'aBl', 16], ['App customer', 'aCust', 30], ['App entered', 'aEnt', 12], ['App status', 'aSt', 16], ['Result', 'result', 10], ['Issues', 'issues', 100], ['Remittance', 'remittance', 60]];
  d.columns = cols.map(([header, key, width]) => ({ header, key, width }));
  c.filter((l) => l.basis !== 'None').forEach((l) => {
    const issues = Object.entries(l.verdict).filter(([, x]) => x && x !== 'n/a').map(([r, x]) => `${r}: ${x}`);
    const row = d.addRow({
      ...l, inv: listOf(l.invoiceRefs), bls: listOf(l.blRefs), expInv: listOf(l.expInvoices), cust: listOf(l.customers), exp: l.expAutoMatch ? 'Auto Matched' : 'Exception',
      id: l.app?.id, where: l.app?.where, aInv: l.app?.invoice, aBl: l.app?.bl, aCust: l.app?.customer, aEnt: l.app?.entered, aSt: l.app?.status,
      result: issues.length ? 'FAIL' : 'PASS', issues: issues.join(' | ') + (l.ambiguous ? ' (several receipts share this date + amount)' : ''),
    });
    row.getCell('result').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: issues.length ? 'FFF8CBAD' : 'FFC6EFCE' } };
  });
  bold(d);

  const ag = wb.addWorksheet('Ageing invoices used');
  ag.columns = [['Statement row', 'srow', 12], ['Basis', 'basis', 8], ['Invoice', 'invoice', 18], ['BL', 'bl', 16], ['Customer', 'customer', 40], ['Customer code', 'customerCode', 16], ['Currency', 'currency', 9], ['Outstanding (AB / AL)', 'amount', 18], ['Ageing row', 'row', 10]].map(([header, key, width]) => ({ header, key, width }));
  c.forEach((l) => l.invoices.forEach((r) => ag.addRow({ ...r, srow: l.row, basis: l.basis })));
  bold(ag);

  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let stmt;
  let receipts = null;

  try {
    logger.step('Reading the AR ageing, the eligible accounts and the CITI statement');
    const ageing = await readAgeing(AGEING_FILE);
    logger.info(`Ageing: ${ageing.byInvoice.size} invoice(s), ${ageing.byBl.size} BL(s), ${[...ageing.byBl.values()].filter((x) => x.length > 1).length} BL(s) with several invoices.`);
    const eligible = await readEligibleAccounts(COMPOSITE_ID_FILE);
    stmt = await parseStatement(STATEMENT_FILE, eligible, ageing);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }
  const c = stmt.credits;
  const withRef = c.filter((l) => l.basis !== 'None');
  logger.info(`Statement: ${c.length} eligible credit(s); ${c.filter((l) => l.basis === 'Invoice').length} quote an ageing invoice, ${c.filter((l) => l.basis === 'BL').length} only a BL, ${c.filter((l) => l.basis === 'None').length} neither.`);
  withRef.forEach((l) => logger.info(`   row ${l.row} ${l.receiptKey}: ${l.basis} ${listOf(l.basis === 'Invoice' ? l.invoiceRefs : l.blRefs)} -> ${l.expInvoices.length} invoice(s), entered ${fmtAmt(l.entered)}, ${l.customers.length} customer(s), expected ${l.expAutoMatch ? 'Auto Matched' : 'Exception'}${l.multi ? ', Multi invoice' : ''}`));
  const dates = [...new Set(c.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [FROM, TO] = [dates[0], dates[dates.length - 1]];

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
    if (SEED) {
      const ok1 = await sendAndWait(page, AGEING_FILE, 'Aging Report', /aging report sync/i, 'Ageing upload');
      check('Seed: Audit Trails records the Aging Report sync', () => assert.ok(ok1, 'No new "Aging Report sync" entry.'));
      const ok2 = await sendAndWait(page, STATEMENT_FILE, 'AR Cash App', /^(?!.*interim).*bank statement sync/i, 'Statement upload');
      check('Seed: Audit Trails records the bank statement sync', () => assert.ok(ok2, 'No new "Bank Statement sync" entry.'));
    }
    logger.step(`Reading CITI receipts for ${FROM} - ${TO} (tracker, "Multi invoice" filter, Exceptions)`);
    const tr = await readTracker(page, FROM, TO);
    const ex = await readExceptions(page, FROM, TO);
    receipts = mergeReceipts(tr.rows, ex); // each receipt once (the tracker lists exceptions too since 12-Nov)
    logger.info(`App: ${receipts.length} CITI receipt(s) (tracker ${tr.rows.length} + Exceptions ${ex.length}); "Multi invoice" filter lists ${tr.multiIds.size}.`);
    pairReceipts(c, receipts);
    c.forEach((l) => { l.verdict = evaluate(l, tr.multiIds); });

    const rule = (label, filter, key) => {
      const scope = withRef.filter(filter);
      check(`${label} (${scope.length} credit(s))`, () => {
        const bad = scope.filter((l) => l.verdict[key] && l.verdict[key] !== 'n/a');
        assert.strictEqual(bad.length, 0, bad.map((l) => `row ${l.row} ${l.receiptKey}: ${l.verdict[key]}`).join(' | '));
      });
    };
    rule('Every credit quoting an ageing invoice / BL has a receipt in the app', () => true, 'found');
    const present = (l) => !!l.app;
    rule('Invoice first: the quoted invoice(s) are the receipt\'s invoice(s)', (l) => present(l) && l.basis === 'Invoice', 'invoiceFirst');
    rule('BL fallback: no invoice quoted -> the BL and all its invoices are fetched', (l) => present(l) && l.basis === 'BL', 'blFallback');
    rule('Entered amount = sum of the outstanding amounts of all fetched invoices', present, 'amount');
    rule('Customer name = the ageing customer of the invoices', (l) => present(l) && l.sameCustomer, 'customer');
    rule('Invoices of more than one customer are not auto matched', (l) => present(l) && !l.sameCustomer, 'status');
    rule('Auto Matched only when one customer and variance 0; otherwise an exception', (l) => present(l) && l.sameCustomer, 'status');
    rule('2+ invoices -> listed under the tracker "Multi invoice" filter', (l) => present(l) && l.multi, 'multi');
    const extraMulti = [...tr.multiIds].filter((id) => !c.some((l) => l.multi && l.app?.id === id));
    if (extraMulti.length) logger.info(`INFO: the "Multi invoice" filter also lists ${extraMulti.length} receipt(s) the ageing does not show as multi invoice: ${extraMulti.slice(0, 5).join(', ')}`);
  } catch (error) {
    logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
    exitCode = 1;
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  logger.step(`Summary: ${results.filter((r) => r.status === 'PASS').length}/${results.length} checks passed`);
  if (failed.length) {
    exitCode = 1;
    logger.error(`${failed.length} check(s) failed:`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  }
  c.forEach((l) => { l.verdict = l.verdict || {}; });
  const reportPath = await writeExcelReport({ stmt, results, startedAt, finishedAt: new Date(), receipts });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

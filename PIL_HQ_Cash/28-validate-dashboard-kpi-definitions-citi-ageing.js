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
 * Dashboard KPI cards vs their "To be" definitions (CITI statement + AR ageing):
 *
 *   Total bank transactions  lines (D and C) of the accounts provided to YT (eligible accounts)
 *   Credit transactions      credit lines of the eligible accounts
 *   Debits eliminated        debit lines of the eligible accounts
 *   AR receipts (was HQ)     HQ receipts of the eligible accounts (credits that are not Non-AR)
 *   UnIdentified receipts    no invoice/BL reference and no customer name detected, or a name
 *                            detected that is not in the customer master
 *   Unapplied Receipts (new) no invoice/BL reference, customer name detected and in the customer master
 *   Non-AR receipts          receipts that are not HQ receipts (remitter in the agency file, column B)
 *   Identified (was Auto matched)  invoice/BL reference and customer name
 *   Pending exceptions       open cases in the Exceptions queue
 *
 *   1. Expected values from the files: eligible lines of the CITI statement, invoice / BL
 *      references found in the AR ageing (invoice first, else BL — same rule as script 24),
 *      the remitter name ("Ordering Party Name") and the agency file column B (Non-AR).
 *   2. Email the ageing first ("Aging Report"), then the statement ("AR Cash App"), waiting
 *      for each sync. The Dashboard filters by upload date, so it is read for today before
 *      and after; each card's growth is compared with the definition.
 *   3. The new CITI receipts (Receipt ID diff of tracker export + Exceptions list) are used to
 *      cross-check the cards against what the app itself lists.
 *   4. The "To be" card names (AR receipts, Unapplied Receipts, Identified receipts) are
 *      checked on the Dashboard; until they are deployed, the "As in" card is used for the values.
 *
 * The customer master is not available as a file, so UnIdentified vs Unapplied cannot be split
 * from the files alone: receipts with a remitter name but no reference count towards either.
 *
 * Run with: node 28-validate-dashboard-kpi-definitions-citi-ageing.js
 * Env overrides:
 *   KPI_STATEMENT_FILE       default: "CITI USD 2026.xls" in cwd
 *   KPI_AGEING_FILE          default: "AR ageing (5).xlsx" in cwd
 *   KPI_AGENCY_FILE          default: "Agent Mapping - Ramya File 1.xlsx" in cwd (column B)
 *   KPI_COMPOSITE_ID_FILE    default: "BANK STATEMENT - Composite ID.xlsx" in cwd (eligible accounts)
 *   KPI_SKIP_EMAIL           set to send nothing (the card growth checks are then skipped)
 *   SEED_CC                  default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   KPI_TIMEOUT_MS           default: 900000 (15 min) — max wait for each upload to be processed
 *   KPI_SETTLE_MS            default: 90000 — wait after a sync before reading results
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.KPI_STATEMENT_FILE || 'CITI USD 2026.xls');
const AGEING_FILE = path.resolve(process.cwd(), process.env.KPI_AGEING_FILE || 'AR ageing (5).xlsx');
const AGENCY_FILE = path.resolve(process.cwd(), process.env.KPI_AGENCY_FILE || 'Agent Mapping - Ramya File 1.xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.KPI_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.KPI_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.KPI_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SKIP_EMAIL = flag('KPI_SKIP_EMAIL');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `kpi-definitions-${fileTimestamp()}`);
// Statement text fields that can carry an invoice / BL number (as script 24)
const REF_COLUMNS = ['Customer Reference', 'Remittance Information', 'Payment Details', 'Extra Information', 'Ordering Party Name'];

/** Dashboard cards: "To be" name, its definition, and the "As in" card used until it is renamed. */
const CARDS = [
  { key: 'total', toBe: 'Total bank transactions', asIn: 'Total bank transactions', def: 'Lines (D and C) of the eligible accounts' },
  { key: 'credit', toBe: 'Credit transactions', asIn: 'Credit transactions', def: 'Credit lines of the eligible accounts' },
  { key: 'debit', toBe: 'Debits eliminated', asIn: 'Debits eliminated', def: 'Debit lines of the eligible accounts' },
  { key: 'ar', toBe: 'AR receipts', asIn: 'HQ receipts', def: 'HQ receipts of the eligible accounts (credits that are not Non-AR)' },
  { key: 'unidentified', toBe: 'UnIdentified receipts', asIn: 'UnIdentified receipts', def: 'No invoice/BL reference and no customer name, or a name not in the customer master' },
  { key: 'unapplied', toBe: 'Unapplied Receipts', asIn: null, def: 'No invoice/BL reference, customer name detected and in the customer master' },
  { key: 'nonAr', toBe: 'Non-AR receipts', asIn: 'Non-AR receipts', def: 'Receipts that are not HQ receipts (agency file column B)' },
  { key: 'identified', toBe: 'Identified receipts', asIn: 'Auto matched', def: 'Invoice/BL reference and customer name' },
  { key: 'pending', toBe: 'Pending exceptions', asIn: 'Pending exceptions', def: 'Open cases in the Exceptions queue' },
  { key: 'citi', toBe: 'CITI Bank', asIn: 'CITI Bank', def: 'CITI receipts' },
];

const results = [];
const check = createCheck(__filename, results);
const skip = (label, reason) => {
  results.push({ label, status: 'SKIP', error: reason });
  logger.info(`SKIP: ${label} — ${reason}`);
};

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const normName = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const tokens = (s) => String(s || '').toUpperCase().match(/[A-Z0-9]{6,}/g) || [];
/** "11/02/2026" (CITI, MM/DD/YYYY) -> the app's "02/Nov/2026". */
const toAppDate = (v) => { const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[2].padStart(2, '0')}/${MONTHS[Number(m[1]) - 1]}/${m[3]}` : String(v); };
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
const receiptKey = (date, amount, currency) => `${date}|${fmtAmt(amount)}|${currency}`;
const countBy = (items, fn) => items.reduce((m, x) => m.set(fn(x), (m.get(fn(x)) || 0) + 1), new Map());
const fmtCounts = (m) => [...m].map(([k, n]) => `${k || '—'} ${n}`).join(', ') || '—';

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

/** AR ageing: invoice -> records, BL -> records (columns Q / R, customer C). */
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

/** Agency file column B ("From Bank Statement – Remitter Information"): remitter names that are Non-AR. */
async function readAgencyNames(file) {
  const rows = await readRows(file);
  const names = new Set(rows.slice(2).filter(Boolean).map((v) => normName(str(v[2]))).filter(Boolean));
  if (!names.size) throw new Error(`No remitter names in column B of ${file}.`);
  return names;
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

/** Every CITI line (credits and debits) with its eligibility and, for credits, the expected class. */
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
      amount: money(v[col(dc === 'C' ? 'Transaction Amount - Credit' : 'Transaction Amount - Debit')]),
      remittance: str(v[col('Remittance Information')]),
    };
    // Remitter: "Ordering Party Name" (USD lines), else the name after "FROM" in the remittance
    // information (SGD lines: "FROM RICHWELL GLOBAL FORWARDING PTE.     BUE600191300 ..."); an
    // account number there ("FROM 0/008780/005", interest) is not a name.
    const from = (line.remittance.match(/^FROM\s+(.+?)(?:\s{2,}|$)/i) || [])[1] || '';
    line.remitter = str(v[col('Ordering Party Name')]) || (/[A-Z]{3}/i.test(from) ? from.trim() : '');
    line.eligible = eligible.has(line.account);
    if (dc === 'C') {
      const toks = tokens(REF_COLUMNS.filter((c) => col(c) > 0).map((c) => str(v[col(c)])).join(' '));
      line.invoiceRefs = findRefs(toks, ageing.byInvoice);
      line.blRefs = findRefs(toks, ageing.byBl).filter((b) => !line.invoiceRefs.includes(b));
      line.reference = line.invoiceRefs[0] || line.blRefs[0] || '';
      const recs = line.invoiceRefs.length ? line.invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : line.blRefs.flatMap((b) => ageing.byBl.get(b));
      line.ageingCustomer = [...new Set(recs.map((r) => r.customer))].join(' / ');
      line.nonAr = agency.has(normName(line.remitter));
      // Expected class per the "To be" definitions
      line.expClass = line.nonAr ? 'Non-AR'
        : line.reference ? 'Identified'
          : line.remitter ? 'Unapplied or UnIdentified (customer master)'
            : 'UnIdentified';
      line.receiptKey = receiptKey(line.appDate, line.amount, line.currency);
    }
    lines.push(line);
  }
  return { lines, file };
}

// ---------------------------------------------------------------- app readers
/** All Dashboard cards for the range, as { title: value }. */
async function readDashboard(page, from, to) {
  const dashboard = new DashboardPage(page);
  await dashboard.gotoArModule();
  await dashboard.applyDateFilter(from, to);
  await page.waitForTimeout(3000);
  const cards = await readTiles(page);
  // 18-Nov: "UnIdentified receipts" is split with / without reference, and the "CITI Bank" tile is a Bank filter.
  const w = cards['UnIdentified with reference']; const wo = cards['UnIdentified without reference'];
  if (w !== undefined || wo !== undefined) cards['UnIdentified receipts'] = (w || 0) + (wo || 0);
  const citi = await bankCredit(page, 'CITI');
  if (citi !== null) cards['CITI Bank'] = citi;
  return cards;
}

/** Card value by its "To be" name, else its "As in" name; null when neither is shown. */
function cardValue(cards, card) {
  const find = (name) => Object.keys(cards).find((t) => t.toLowerCase() === String(name).toLowerCase());
  const t = find(card.toBe) || (card.asIn && find(card.asIn));
  return t ? { label: t, value: cards[t] } : null;
}

/** CITI receipts from the Cash Inflow Tracker export. */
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
    const r = {
      id: o['Receipt ID'], where: 'Tracker', date: o['Bank Statement Date'], amount: amt ? money(amt[1]) : 0, currency: (amt && amt[2]) || o.Currency,
      customer: o['Name of Customer'], invoice: o.Invoice, bl: o['BL Number'], status: o.Status, category: o.Category, exception: '',
    };
    r.key = receiptKey(r.date, r.amount, r.currency);
    rows.push(r);
  });
  return rows;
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
        customer: /unassigned/i.test(o.Customer || '') ? '' : o.Customer, invoice: /not found/i.test(o['Suggested invoice'] || '') ? '' : o['Suggested invoice'],
        bl: o['BL Number'] === '—' ? '' : o['BL Number'], status: 'Exception', category: o.Category, exception: o.Exception, remarks: o.Remarks,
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

// ---------------------------------------------------------------- seeding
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

// ---------------------------------------------------------------- report
async function writeExcelReport({ stmt, exp, snapshots, kpiRows, newRows, results, startedAt, finishedAt }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'dashboard-kpi-definitions');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `dashboard-kpi-definitions-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const fill = (cell, ok) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ok ? 'FFC6EFCE' : 'FFF8CBAD' } }; };

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 55 }, { header: 'Value', key: 'v', width: 100 }];
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Ageing file (seeded first)', v: AGEING_FILE },
    { m: 'Agency file (Non-AR, column B)', v: AGENCY_FILE },
    { m: 'Statement lines / eligible (C / D)', v: `${stmt.lines.length} / ${exp.total} (${exp.credit} / ${exp.debit})` },
    { m: 'Expected Non-AR / Identified / name only / UnIdentified (no name)', v: `${exp.nonAr} / ${exp.identified} / ${exp.nameOnly} / ${exp.noName}` },
    { m: 'Customer master', v: 'Not available as a file — "name only" receipts are Unapplied or UnIdentified depending on the master' },
    { m: 'Dashboard date filter', v: `Upload date ${today()} (card growth = after - before)` },
    { m: 'Emails sent', v: SKIP_EMAIL ? 'No (KPI_SKIP_EMAIL set)' : 'Ageing ("Aging Report"), then statement ("AR Cash App")' },
    { m: 'Started', v: startedAt.toISOString() },
    { m: 'Finished', v: finishedAt.toISOString() },
    { m: 'Checks run / failed / skipped', v: `${results.length} / ${failed.length} / ${results.filter((r) => r.status === 'SKIP').length}` },
    { m: 'Overall result', v: failed.length ? 'FAIL' : 'PASS' },
  ]);
  bold(s);

  const k = wb.addWorksheet('KPI cards');
  k.columns = [['As in', 'asIn', 24], ['To be', 'toBe', 24], ['Definition', 'def', 70], ['Card shown', 'shown', 24], ['Before', 'before', 9], ['After', 'after', 9], ['Growth', 'growth', 9], ['Expected (files)', 'expected', 18], ['App rows', 'app', 18], ['Result', 'result', 9], ['Note', 'note', 80]]
    .map(([header, key, width]) => ({ header, key, width }));
  kpiRows.forEach((r) => { const row = k.addRow(r); if (r.result) fill(row.getCell('result'), r.result === 'PASS'); });
  bold(k);

  const c = wb.addWorksheet('Checks');
  c.columns = [{ header: '#', key: 'n', width: 5 }, { header: 'Status', key: 's', width: 10 }, { header: 'Check', key: 'l', width: 95 }, { header: 'Detail', key: 'e', width: 120 }];
  results.forEach((r, i) => c.addRow({ n: i + 1, s: r.status, l: r.label, e: r.error || '' }));
  bold(c);

  const d = wb.addWorksheet('Credit lines');
  d.columns = [['Row', 'row', 6], ['Account', 'account', 11], ['Date', 'appDate', 12], ['Amount', 'amount', 12], ['Ccy', 'currency', 5], ['Remitter (Ordering Party Name / FROM in remittance)', 'remitter', 40], ['Invoice / BL found', 'reference', 18], ['Ageing customer', 'ageingCustomer', 34], ['Agency col B', 'na', 10], ['Expected', 'expClass', 30],
    ['Receipt ID', 'id', 40], ['Where', 'where', 11], ['App category', 'cat', 14], ['App status / exception', 'st', 24], ['App customer', 'cust', 34], ['Remittance', 'remittance', 60]].map(([header, key, width]) => ({ header, key, width }));
  stmt.lines.filter((l) => l.eligible && l.direction === 'C').forEach((l) => d.addRow({
    ...l, na: l.nonAr ? 'Yes' : '', id: l.app?.id, where: l.app?.where, cat: l.app?.category, st: l.app ? (l.app.where === 'Tracker' ? l.app.status : l.app.exception) : '', cust: l.app?.customer,
  }));
  bold(d);

  const nr = wb.addWorksheet('New CITI receipts');
  nr.columns = [['Receipt ID', 'id', 40], ['Where', 'where', 11], ['Date', 'date', 12], ['Amount', 'amount', 12], ['Ccy', 'currency', 5], ['Category', 'category', 14], ['Status', 'status', 14], ['Exception', 'exception', 18], ['Customer', 'customer', 34], ['Invoice', 'invoice', 18], ['BL', 'bl', 16]].map(([header, key, width]) => ({ header, key, width }));
  (newRows || []).forEach((r) => nr.addRow(r));
  bold(nr);

  const sn = wb.addWorksheet('Dashboard snapshots');
  sn.columns = [{ header: 'Step', key: 'step', width: 30 }, { header: 'Cards', key: 'cards', width: 200 }];
  snapshots.forEach((x) => sn.addRow({ step: x.step, cards: Object.entries(x.cards).map(([t, v]) => `${t} ${v}`).join(' ; ') }));
  bold(sn);

  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let stmt;
  const snapshots = [];
  const kpiRows = [];
  let newRows = null;

  try {
    logger.step('Reading the AR ageing, the agency file, the eligible accounts and the CITI statement');
    const ageing = await readAgeing(AGEING_FILE);
    const agency = await readAgencyNames(AGENCY_FILE);
    const eligible = await readEligibleAccounts(COMPOSITE_ID_FILE);
    logger.info(`Ageing: ${ageing.byInvoice.size} invoice(s), ${ageing.byBl.size} BL(s). Agency column B: ${agency.size} name(s). Eligible CITI accounts: ${[...eligible].join(', ')}`);
    stmt = await parseStatement(STATEMENT_FILE, eligible, ageing, agency);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }
  const el = stmt.lines.filter((l) => l.eligible);
  const credits = el.filter((l) => l.direction === 'C');
  const exp = {
    total: el.length,
    credit: credits.length,
    debit: el.length - credits.length,
    nonAr: credits.filter((l) => l.nonAr).length,
    identified: credits.filter((l) => l.expClass === 'Identified').length,
    nameOnly: credits.filter((l) => l.expClass.startsWith('Unapplied')).length,
    noName: credits.filter((l) => l.expClass === 'UnIdentified').length,
  };
  exp.ar = exp.credit - exp.nonAr;
  logger.info(`Statement: ${stmt.lines.length} line(s), ${el.length} on eligible accounts (${exp.credit} C / ${exp.debit} D), ${stmt.lines.length - el.length} on other accounts.`);
  logger.info(`Expected from the files: AR ${exp.ar}, Non-AR ${exp.nonAr}, Identified ${exp.identified}, no reference + name ${exp.nameOnly} (Unapplied or UnIdentified), no reference + no name ${exp.noName} (UnIdentified).`);
  const dates = [...new Set(credits.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [FROM, TO] = [dates[0], dates[dates.length - 1]];
  const DAY = today();

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
    const snapshot = async (step, withRows = true) => {
      const s = { step, cards: await readDashboard(page, FROM, windowEnd()) }; // same window as the receipts
      if (withRows) s.rows = mergeReceipts(await readTracker(page, FROM, TO), await readExceptions(page, FROM, TO)); // each receipt once (12-Nov #12)
      snapshots.push(s);
      logger.info(`${step}: ${Object.entries(s.cards).map(([t, v]) => `${t} ${v}`).join(', ')}${s.rows ? `; CITI receipts ${FROM}-${TO}: ${s.rows.length}` : ''}`);
      return s;
    };

    // ---- 1. To be card names
    const before = await snapshot('Before seeding');
    for (const card of CARDS.filter((x) => x.toBe !== x.asIn)) {
      check(`To be: Dashboard shows the "${card.toBe}" card${card.asIn ? ` (renamed from "${card.asIn}")` : ' (new card)'}`, () => assert.ok(cardValue(before.cards, { toBe: card.toBe }), `Cards shown: ${Object.keys(before.cards).join(', ')}`));
    }
    if (before.rows.length) logger.info(`INFO: ${before.rows.length} CITI receipt(s) for ${FROM}-${TO} are already in the app — lines already loaded are not counted again.`);
    // Lines already in the app (an earlier upload of this statement, e.g. by script 22) add nothing:
    // the expected tile growth is worked out from the lines that are not loaded yet.
    const loaded = new Map();
    before.rows.forEach((r) => loaded.set(r.key, (loaded.get(r.key) || 0) + 1));
    const fresh = credits.filter((l) => { const n = loaded.get(l.receiptKey) || 0; if (n > 0) { loaded.set(l.receiptKey, n - 1); return false; } return true; });
    if (fresh.length < credits.length) {
      logger.info(`INFO: ${credits.length - fresh.length} of ${credits.length} statement credit(s) are already receipts — expecting growth for the other ${fresh.length} only.`);
      exp.credit = fresh.length;
      exp.nonAr = fresh.filter((l) => l.nonAr).length;
      exp.identified = fresh.filter((l) => l.expClass === 'Identified').length;
      exp.nameOnly = fresh.filter((l) => l.expClass.startsWith('Unapplied')).length;
      exp.noName = fresh.filter((l) => l.expClass === 'UnIdentified').length;
      exp.ar = exp.credit - exp.nonAr;
      // debit lines carry no receipt to compare with, so their growth is only known when nothing / everything is new
      exp.debit = fresh.length ? null : 0;
      exp.total = fresh.length ? null : 0;
    }

    if (SKIP_EMAIL) {
      skip('Card growth checks', 'KPI_SKIP_EMAIL is set — nothing was uploaded');
    } else {
      // ---- 2. ageing first, then the statement
      const okA = await sendAndWait(page, AGEING_FILE, 'Aging Report', /aging report sync/i, 'Ageing upload');
      check('Seed: Audit Trails records the Aging Report sync', () => assert.ok(okA, 'No new "Aging Report sync" entry.'));
      const mid = await snapshot('After ageing upload', false);
      // A fresh ageing re-validates the open receipts (4-Nov rule), so receipt tiles may move; transaction tiles must not.
      const TRANSACTION = new Set(['total', 'credit', 'debit', 'nonAr', 'citi']);
      const movedAll = CARDS.map((card) => [card, cardValue(before.cards, card), cardValue(mid.cards, card)]).filter(([, b, a]) => b && a && b.value !== a.value);
      const revalidated = movedAll.filter(([card]) => !TRANSACTION.has(card.key));
      if (revalidated.length) logger.info(`INFO: the ageing upload re-validated open receipts: ${revalidated.map(([card, b, a]) => `${card.toBe} ${b.value} -> ${a.value}`).join(', ')}`);
      check('Ageing upload alone changes no transaction card (Total / Credit / Debits / Non-AR / CITI)', () => {
        const moved = movedAll.filter(([card]) => TRANSACTION.has(card.key));
        assert.strictEqual(moved.length, 0, moved.map(([card, b, a]) => `${card.toBe} ${b.value} -> ${a.value}`).join(', '));
      });
      const okS = await sendAndWait(page, STATEMENT_FILE, 'AR Cash App', /^(?!.*interim).*bank statement sync/i, 'Statement upload');
      check('Seed: Audit Trails records the bank statement sync', () => assert.ok(okS, 'No new "Bank Statement sync" entry.'));
      const after = await snapshot('After statement upload');

      // ---- 3. new CITI receipts (Receipt ID diff) and their pairing with the statement lines
      const oldIds = new Set(before.rows.map((r) => r.id));
      newRows = after.rows.filter((r) => !oldIds.has(r.id));
      const pool = [...after.rows];
      for (const l of [...credits].sort((a, b) => !!b.reference - !!a.reference)) {
        const i = pool.findIndex((r) => r.key === l.receiptKey && (!l.reference || tokens(`${r.invoice} ${r.bl}`).includes(l.reference)));
        const j = i >= 0 ? i : pool.findIndex((r) => r.key === l.receiptKey);
        if (j >= 0) l.app = pool.splice(j, 1)[0];
      }
      const app = {
        credit: newRows.length,
        ar: newRows.filter((r) => r.where === 'Exceptions' || /^hq$/i.test(r.category)).length,
        nonAr: newRows.filter((r) => r.where === 'Tracker' && /^(nar|non-?ar)$/i.test(r.category)).length,
        identified: newRows.filter((r) => /auto matched/i.test(r.status)).length,
        unidentified: newRows.filter((r) => r.where === 'Exceptions' && /unidentified/i.test(r.category)).length,
        pending: newRows.filter((r) => r.where === 'Exceptions').length,
      };
      logger.info(`New CITI receipts: ${newRows.length} — tracker ${fmtCounts(countBy(newRows.filter((r) => r.where === 'Tracker'), (r) => `${r.category}/${r.status}`))}; Exceptions ${fmtCounts(countBy(newRows.filter((r) => r.where === 'Exceptions'), (r) => `${r.category}/${r.exception}`))}`);
      check(`Statement upload: every eligible credit not loaded before is a new receipt (${exp.credit} new expected)`, () => assert.strictEqual(newRows.length, exp.credit, `${newRows.length} new receipt(s)`));

      // ---- 4. card growth vs the definitions
      const growth = (card) => { const b = cardValue(before.cards, card); const a = cardValue(after.cards, card); return b && a ? { label: a.label, before: b.value, after: a.value, growth: a.value - b.value } : null; };
      const cardCheck = (key, expected, appCount, note = '') => {
        const card = CARDS.find((x) => x.key === key);
        const g = growth(card);
        const row = { asIn: card.asIn || '—', toBe: card.toBe, def: card.def, shown: g ? g.label : 'not shown', before: g?.before, after: g?.after, growth: g?.growth, expected: expected === null ? 'n/a' : expected, app: appCount ?? '', note };
        if (!g) {
          row.result = 'FAIL';
          check(`${card.toBe}: card is shown on the Dashboard`, () => assert.fail('Card not shown'));
        } else if (expected !== null) {
          const ok = Array.isArray(expected) ? g.growth >= expected[0] && g.growth <= expected[1] : g.growth === expected;
          row.expected = Array.isArray(expected) ? `${expected[0]} - ${expected[1]}` : expected;
          row.result = ok ? 'PASS' : 'FAIL';
          check(`${card.toBe} ("${g.label}"): grew by ${row.expected} — ${card.def}`, () => assert.ok(ok, `${g.before} -> ${g.after} (+${g.growth})${appCount !== undefined ? `; app rows ${appCount}` : ''}${note ? `; ${note}` : ''}`));
        }
        kpiRows.push(row);
        return g;
      };
      cardCheck('total', exp.total === null ? null : exp.total, undefined, `${stmt.lines.length - el.length} line(s) on non-eligible accounts excluded`);
      cardCheck('credit', exp.credit, app.credit);
      cardCheck('debit', exp.debit, undefined);
      cardCheck('ar', exp.ar, app.ar, `credits ${exp.credit} - Non-AR ${exp.nonAr}`);
      cardCheck('nonAr', exp.nonAr, app.nonAr, 'remitter name listed in the agency file column B');
      cardCheck('identified', exp.identified, app.identified, 'credits quoting an ageing invoice / BL (customer from the ageing)');
      cardCheck('unidentified', [exp.noName, exp.noName + exp.nameOnly], app.unidentified, `no reference: ${exp.noName} without a remitter name, ${exp.nameOnly} with one (UnIdentified unless the name is in the customer master)`);
      cardCheck('unapplied', [0, exp.nameOnly], undefined, `no reference, remitter name in the customer master — at most ${exp.nameOnly}`);
      cardCheck('pending', app.pending, app.pending, 'growth = new CITI receipts listed in the Exceptions queue');
      cardCheck('citi', exp.credit, app.credit);

      // ---- 5. relations between the cards (definitions are complementary)
      // On the tile values after the upload (growth mixes in the ageing re-validation). 18-Nov definitions:
      // every credit is AR, Non-AR or UnIdentified (with / without reference); Identified and Unapplied are parts of AR.
      const g = Object.fromEntries(CARDS.map((card) => [card.key, cardValue(after.cards, card)?.value ?? 0]));
      check('Relation: Total = Credit + Debits eliminated', () => assert.strictEqual(g.total, g.credit + g.debit, `${g.total} vs ${g.credit} + ${g.debit}`));
      check('Relation: Credit = AR receipts + Non-AR receipts + UnIdentified (with + without reference)', () => assert.strictEqual(g.credit, g.ar + g.nonAr + g.unidentified, `${g.credit} vs ${g.ar} + ${g.nonAr} + ${g.unidentified}`));
      check('Relation: AR receipts >= Identified + Unapplied', () => assert.ok(g.ar >= g.identified + g.unapplied, `${g.ar} vs ${g.identified} + ${g.unapplied}`));

      // ---- 6. line level: expected class vs the app's receipt
      const lineRule = (label, filter, ok) => {
        const scope = credits.filter((l) => l.app && filter(l));
        check(`${label} (${scope.length} credit(s))`, () => {
          const bad = scope.filter((l) => !ok(l));
          assert.strictEqual(bad.length, 0, bad.slice(0, 8).map((l) => `row ${l.row} ${l.receiptKey} "${l.remitter}": ${l.app.where} ${l.app.category}/${l.app.where === 'Tracker' ? l.app.status : l.app.exception}`).join(' | '));
        });
      };
      lineRule('Line: remitter in agency column B -> Non-AR receipt', (l) => l.nonAr, (l) => /^(nar|non-?ar)$/i.test(l.app.category));
      lineRule('Line: invoice / BL reference + customer -> Identified (Auto matched)', (l) => !l.nonAr && l.reference, (l) => /auto matched/i.test(l.app.status));
      lineRule('Line: no reference and no remitter name -> UnIdentified', (l) => !l.nonAr && !l.reference && !l.remitter, (l) => /unidentified/i.test(`${l.app.category} ${l.app.exception}`));
      lineRule('Line: no reference -> not Identified (Unapplied or UnIdentified)', (l) => !l.nonAr && !l.reference, (l) => !/auto matched/i.test(l.app.status));
    }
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
  const reportPath = await writeExcelReport({ stmt, exp, snapshots, kpiRows, newRows, results, startedAt, finishedAt: new Date() });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

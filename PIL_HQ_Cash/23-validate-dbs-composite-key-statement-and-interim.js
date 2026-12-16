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
const { windowEnd, normalizeExceptionRow, countAuditEntries, bankTiles, tile, mergeReceipts } = require('./utils/appCompat');

/**
 * DBS Bank composite key validation (statement + interim statement), same flow as script 22 (CITI):
 *
 *   1. Read the DBS composite ID parameters and eligible accounts from
 *      "BANK STATEMENT - Composite ID.xlsx" (DBS Bank column; statement and
 *      Interim Statement sections). DBS key: Date + Transaction Description 1 +
 *      Transaction Description 2 + Debit + Credit (transaction level) + Currency +
 *      Account Number (header level, from "Account Details for :").
 *   2. Parse the DBS statement ("DBS USD 2026 (1).xls") and check the key is
 *      complete and unique. Every credit on an eligible account must become a
 *      receipt; debits are only counted on the Dashboard.
 *   3. Email the statement (subject "AR Cash App") and verify the receipts. The
 *      Cash Inflow Tracker now lists only matched receipts, the rest sit in
 *      Exceptions, so "receipts" = tracker export + Exceptions list.
 *   4. Re-send the same statement: nothing may change (duplicate check).
 *   5. Optional (DBS_CHANGED_CHECK=1): send a copy with one composite key field
 *      changed per line (credit, description 1, description 2, date, debit) and
 *      one non-key change (value date); each key change must add exactly one
 *      receipt, the non-key change none. Leaves the test records in the app.
 *   6. Optional (DBS_HEADER_CHECK=1): send a copy whose header account number is
 *      not eligible; nothing may be added.
 *   7. Parse the interim statement ("Interim Bank Statement.xlsx", DBS blocks)
 *      with the interim key, email it (subject "Interim Bank statement"), re-send
 *      it, and verify each upload is received and changes no receipt.
 *
 * Standalone script (same convention as 01-22-*.js). The .xls statement is read
 * and edited through Excel (COM), so this needs Windows + Excel.
 *
 * Run with: node 23-validate-dbs-composite-key-statement-and-interim.js
 * Env overrides:
 *   DBS_STATEMENT_FILE         default: "DBS USD 2026 (1).xls" in cwd
 *   DBS_INTERIM_FILE           default: "Interim Bank Statement.xlsx" in cwd
 *   DBS_COMPOSITE_ID_FILE      default: "BANK STATEMENT - Composite ID.xlsx" in cwd
 *   DBS_SKIP_EMAIL             set to send nothing and only verify what is already in the app
 *   DBS_CHANGED_CHECK          set to also run the changed-parameter upload (adds test records)
 *   DBS_HEADER_CHECK           set to also send a copy with a non-eligible header account
 *   DBS_SKIP_INTERIM           set to skip the interim statement part
 *   DBS_PICK_OFFSET            rotates the lines edited by DBS_CHANGED_CHECK (default: day number)
 *   SEED_CC                    default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   DBS_TIMEOUT_MS             default: 900000 (15 min) — max wait for each upload to be processed
 *   DBS_SETTLE_MS              default: 90000 — wait after the sync before reading results
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.DBS_STATEMENT_FILE || 'DBS USD 2026 (1).xls');
const INTERIM_FILE = path.resolve(process.cwd(), process.env.DBS_INTERIM_FILE || 'Interim Bank Statement.xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.DBS_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const STATEMENT_SUBJECT = 'AR Cash App';
const INTERIM_SUBJECT = 'Interim Bank statement';
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.DBS_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.DBS_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SKIP_EMAIL = flag('DBS_SKIP_EMAIL');
const CHANGED_CHECK = flag('DBS_CHANGED_CHECK');
const HEADER_CHECK = flag('DBS_HEADER_CHECK');
const SKIP_INTERIM = flag('DBS_SKIP_INTERIM');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const PICK_OFFSET = Number(process.env.DBS_PICK_OFFSET) || Math.floor(Date.now() / 86400000);
const WORK_DIR = path.join(os.tmpdir(), `dbs-composite-${fileTimestamp()}`);

const results = [];
const check = createCheck(__filename, results);
const skip = (label, reason) => {
  results.push({ label, status: 'SKIP', error: reason });
  logger.info(`SKIP: ${label} — ${reason}`);
};

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const acct = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, ''); // "0010040650" == "10040650"
const counter = (items) => items.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
/** a - b over multisets (Maps of key -> count). */
const minus = (a, b) => new Map([...a].map(([k, v]) => [k, v - (b.get(k) || 0)]).filter(([, v]) => v > 0));

/** A Date or "01-Nov-2026" -> the app's "01/Nov/2026". */
function toAppDate(value) {
  if (value instanceof Date) return `${String(value.getUTCDate()).padStart(2, '0')}/${MONTHS[value.getUTCMonth()]}/${value.getUTCFullYear()}`;
  const m = String(value).match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[-/ ](\d{4})$/);
  return m ? `${m[1].padStart(2, '0')}/${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}/${m[3]}` : String(value);
}
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
/** What a receipt shows: statement date | amount | currency (the Exceptions list has no account column). */
const receiptKey = (date, amount, currency) => `${date}|${fmtAmt(amount)}|${currency}`;

/** Runs a PowerShell script through Excel COM (used to read / write the .xls statement). */
function runExcel(scriptBody) {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const ps1 = path.join(WORK_DIR, `excel-${Date.now()}.ps1`);
  fs.writeFileSync(ps1, `$x = New-Object -ComObject Excel.Application\n$x.DisplayAlerts = $false\ntry {\n${scriptBody}\n} finally { $x.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($x) }\n`);
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Excel step failed: ${r.stderr || r.stdout}`);
}
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function readSheet(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  const rows = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => { rows[n] = row.values; });
  return { ws, rows };
}

// ---------------------------------------------------------------- parameters
/** DBS composite ID fields + eligible accounts from the Composite ID workbook (columns C/D). */
async function readCompositeId(file) {
  const { rows } = await readSheet(file);
  const cfg = { statementFields: [], interimFields: [], eligible: new Set() };
  let section = null;
  rows.forEach((v) => {
    if (!v) return;
    if (/^interim statement$/i.test(str(v[1]))) { section = 'interim-wait'; return; }
    const a = str(v[3]);
    const b = str(v[4]);
    if (/^dbs bank - composite id$/i.test(a)) section = section === 'interim-wait' ? 'interim' : 'statement';
    else if (/^eligible/i.test(b) && /^\d+$/.test(acct(a)) && !/[a-z]/i.test(a)) cfg.eligible.add(acct(a));
    else if (a && section === 'statement') cfg.statementFields.push({ label: a, level: b || 'Transaction level' });
    else if (a && section === 'interim') cfg.interimFields.push({ label: a, level: b || 'Transaction level' });
  });
  if (!cfg.statementFields.length || !cfg.eligible.size) throw new Error(`Could not read the DBS composite ID / eligible accounts from ${file}.`);
  return cfg;
}

// ---------------------------------------------------------------- statement
/** Converts an .xls to .xlsx through Excel (an .xlsx is read as is) and parses the DBS layout. */
async function parseDbsStatement(file, cfg) {
  let xlsx = file;
  if (/\.xls$/i.test(file)) {
    xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
    runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  }
  const { rows } = await readSheet(xlsx);
  const details = rows.find((v) => v && /^account details for/i.test(str(v[1])));
  const hm = details && str(details[2]).match(/(\d{6,})\s+([A-Z]{3})\s*$/);
  if (!hm) throw new Error(`No "Account Details for :" account / currency in ${file}.`);
  const [, account, currency] = hm;
  const headerRow = rows.findIndex((v) => v && str(v[1]) === 'Date' && /transaction description 1/i.test(str(v[3])));
  if (headerRow < 0) throw new Error(`No "Date ... Transaction Description 1" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.findIndex((h) => norm(h) === norm(name));
  const header = { accountnumber: account, currency };
  const keyCols = cfg.statementFields.map((f) => {
    if (header[norm(f.label)] !== undefined) return { ...f, header: true };
    if (col(f.label) < 1) throw new Error(`Composite ID field "${f.label}" has no matching column in the statement (${headers.filter(Boolean).join(', ')}).`);
    return { ...f, column: col(f.label) };
  });
  const lines = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || !(v[col('Date')] instanceof Date)) continue; // footer ("Printed By" / "Printed On")
    const debit = money(v[col('Debit')]);
    const credit = money(v[col('Credit')]);
    if (!debit && !credit) continue;
    const line = {
      row: n, account, currency,
      date: v[col('Date')],
      appDate: toAppDate(v[col('Date')]),
      valueDate: v[col('Value Date')],
      description1: str(v[col('Transaction Description 1')]),
      description2: str(v[col('Transaction Description 2')]),
      direction: credit ? 'C' : 'D',
      debit, credit,
    };
    const value = (k) => (k.header ? header[norm(k.label)] : /debit|credit/i.test(k.label) ? fmtAmt(money(v[k.column])) : v[k.column] instanceof Date ? toAppDate(v[k.column]) : str(v[k.column]));
    line.key = keyCols.map(value).join('|');
    line.keyBlank = keyCols.filter((k) => !/debit|credit/i.test(k.label) && !value(k)).map((k) => k.label);
    line.eligible = cfg.eligible.has(acct(account));
    line.receiptKey = receiptKey(line.appDate, credit, currency);
    lines.push(line);
  }
  return { lines, headers, keyCols, account, currency, headerText: str(details[2]), file };
}

// ---------------------------------------------------------------- interim
/** DBS blocks of the interim statement (account / currency at header level). */
async function parseInterim(file, cfg) {
  const { rows } = await readSheet(file);
  const lines = [];
  let account = null; let currency = null; let bank = ''; let headers = null;
  rows.forEach((v, n) => {
    if (!v) return;
    const a = str(v[1]);
    if (a.startsWith('Account:')) { bank = a; account = str(v[5]).replace(/^Account Id:\s*/i, '').trim(); headers = null; return; }
    if (a === 'BTC') { headers = v.map(str); currency = (headers.find((h) => /^Debit \(/.test(h)) || '').replace(/^Debit \((\w+)\)$/, '$1'); return; }
    if (!headers || !/dbs/i.test(bank) || a.startsWith('Report name') || a.startsWith('Company')) return;
    const get = (h) => v[headers.findIndex((x) => x === h)];
    const description = str(get('Description'));
    if (/^(opening|closing) balance$/i.test(description) || /^(opening|closing) balance$/i.test(str(get('Complementary info')))) return;
    const dateOf = (h) => (get(h) instanceof Date ? toAppDate(get(h)) : str(get(h)));
    const line = {
      row: n, account, currency, bank,
      statementDate: dateOf('Statement date'),
      transactionDate: dateOf('Transaction date'),
      complementaryInfo: str(get('Complementary info')),
      direction: str(get('Direction')),
      debit: money(get(`Debit (${currency})`)),
      credit: money(get(`Credit (${currency})`)),
    };
    if (!line.complementaryInfo && !line.debit && !line.credit) return;
    const values = { statementdate: line.statementDate, complementaryinfo: line.complementaryInfo, debit: fmtAmt(line.debit), credit: fmtAmt(line.credit), currency, accountnumber: account };
    line.key = cfg.interimFields.map((f) => values[norm(f.label)] ?? '').join('|');
    line.keyBlank = cfg.interimFields.filter((f) => !values[norm(f.label)] && !/debit|credit/i.test(f.label)).map((f) => f.label);
    line.eligible = cfg.eligible.has(acct(account));
    lines.push(line);
  });
  return { lines, file };
}

// ---------------------------------------------------------------- app readers
// Re-checked 2026-11-30: the date filter is back on the bank statement date (02/Nov-06/Nov lists those
// lines), but a range without statements falls back to other data (today lists everything). Reads use
// one window from the statement's first date up to today: it holds this statement's lines whichever
// date the app filters on, and the Dashboard is compared with tracker / Exceptions rows of that window.
async function readDashboard(page, dashboard, from, to) {
  await dashboard.gotoArModule();
  await dashboard.applyDateFilter(from, to);
  await page.waitForTimeout(2000);
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const val = (re) => { const s = stats.find((t) => re.test(t)); const m = s && s.match(/(\d[\d,]*)\s*$/); return m ? Number(m[1].replace(/,/g, '')) : null; };
  // The "DBS Bank" tile became a Bank filter (18-Nov): read the Credit and Pending tiles narrowed to DBS.
  const bt = await bankTiles(page, 'DBS');
  return { total: val(/^total bank transactions/i), credit: val(/^credit transactions/i), debit: val(/^debits eliminated/i), dbs: tile(bt, 'Credit transactions'), pending: tile(bt, 'Pending exceptions'), raw: stats };
}

/** Cash Inflow Tracker DBS rows for the range, from the "Export Cash Inflow Tracker" download. */
async function readTracker(page, dashboard, tracker, from, to) {
  let file;
  for (let attempt = 1; !file; attempt++) {
    try {
      await dashboard.gotoArModule();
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
    if (!o['Receipt ID'] || !/dbs/i.test(o['Bank Name'] || '')) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    o.amount = amt ? money(amt[1]) : 0;
    o.currency = (amt && amt[2]) || o.Currency;
    o.where = 'Tracker';
    o.key = receiptKey(o['Bank Statement Date'], o.amount, o.currency);
    rows.push(o);
  });
  return rows;
}

/** DBS rows of the Exceptions list for the range (all pages). Read only — no row action is clicked. */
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
      if (!o.Receipt || !/dbs/i.test(o['Bank Name'] || '')) return;
      const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      o['Receipt ID'] = o.Receipt;
      o.amount = amt ? money(amt[1]) : 0;
      o.currency = amt && amt[2];
      o.where = 'Exceptions';
      o.key = receiptKey(o['Bank Statement Date'], o.amount, o.currency);
      rows.push(o);
    });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return rows;
}

/** Number of today's Audit Trails entries whose action matches `re` (all pages — see utils/appCompat). */
function countSyncs(page, re) {
  return countAuditEntries(page, re);
}

/** Emails one file through send-seed-emails.js (SEED_FILE mode, file sent unchanged). */
function sendFile(file, subject) {
  logger.step(`Sending "${path.basename(file)}" (subject "${subject}", CC ${SEED_CC})`);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'send-seed-emails.js')], {
    cwd: __dirname, encoding: 'utf8', env: { ...process.env, SEED_FILE: file, SEED_SUBJECT: subject, SEED_CC },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0 || !/SENT /.test(out)) throw new Error(`Sending ${path.basename(file)} failed: ${out.slice(-500)}`);
  logger.info(out.trim().split('\n').pop());
}

/** Waits until a new Audit Trails sync entry appears, then lets processing settle. */
async function waitForSync(page, re, before, label) {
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

// ---------------------------------------------------------------- changed copies
/** Saves a copy of the statement with the given cell edits ([row, col, value]) as .xls. */
function saveEditedCopy(stmt, suffix, edits) {
  const out = path.join(WORK_DIR, `${path.basename(stmt.file, path.extname(stmt.file))} - ${suffix}.xls`);
  const ps = edits.map(([r, c, value]) => (value instanceof Date
    ? `$s.Cells.Item(${r}, ${c}).Value2 = [double]${(value.getTime() / 86400000 + 25569).toFixed(0)}`
    : typeof value === 'number'
      ? `$s.Cells.Item(${r}, ${c}).Value2 = [double]${value.toFixed(2)}`
      : `$s.Cells.Item(${r}, ${c}).NumberFormat = '@'; $s.Cells.Item(${r}, ${c}).Value2 = ${psq(value)}`));
  runExcel(`$wb = $x.Workbooks.Open(${psq(stmt.file)}, 0, $true)\n$s = $wb.Worksheets.Item(1)\n${ps.join('\n')}\n$wb.SaveAs(${psq(out)}, 56)\n$wb.Close($false)`);
  return out;
}

/**
 * One composite key field changed per credit line (plus one debit and one non-key change).
 * Lines are picked so each one's receipt key is unique in the statement, which makes every
 * expected addition identifiable in the app.
 */
function buildChangedStatement(stmt) {
  const c = (name) => stmt.headers.findIndex((h) => norm(h) === norm(name));
  const keys = counter(stmt.lines.map((l) => l.receiptKey));
  const credits = stmt.lines.filter((l) => l.eligible && l.direction === 'C' && keys.get(l.receiptKey) === 1
    && !keys.has(receiptKey(l.appDate, l.credit + 10, l.currency)));
  const dates = [...new Set(stmt.lines.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  // Rotate the picked lines per run, so a rerun does not repeat the edits of an earlier one
  // (those keys already exist in the app and would add nothing).
  const debits = stmt.lines.filter((l) => l.eligible && l.direction === 'D');
  if (credits.length < 5 || !debits.length) throw new Error('Not enough distinct credit / debit lines for the changed-parameter test.');
  const offset = PICK_OFFSET % (credits.length - 4);
  const [t1, t2, t3, t4, t5] = credits.slice(offset, offset + 5);
  const debit = debits[PICK_OFFSET % debits.length];
  logger.info(`   line pick offset ${PICK_OFFSET} (credits from #${offset + 1}, debit #${(PICK_OFFSET % debits.length) + 1})`);
  const otherDate = (d) => (d === dates[0] ? dates[dates.length - 1] : dates[0]);
  const t4Date = appDateValue(otherDate(t4.appDate));
  const nextDay = new Date(t5.date.getTime() + 86400000);
  const muts = [
    { test: 'T1 credit amount', line: t1, cells: [['Credit', t1.credit + 10]], adds: receiptKey(t1.appDate, t1.credit + 10, t1.currency) },
    { test: 'T2 transaction description 1', line: t2, cells: [['Transaction Description 1', `${t2.description1} TEST`]], adds: t2.receiptKey },
    { test: 'T3 transaction description 2', line: t3, cells: [['Transaction Description 2', `${t3.description2} TEST`]], adds: t3.receiptKey },
    { test: 'T4 date', line: t4, cells: [['Date', t4Date]], adds: receiptKey(toAppDate(t4Date), t4.credit, t4.currency) },
    { test: 'T5 value date only (not in key)', line: t5, cells: [['Value Date', nextDay]], adds: null },
    { test: 'T6 debit amount', line: debit, cells: [['Debit', debit.debit - 0.1]], adds: null, debit: true },
  ];
  const edits = muts.flatMap((m) => m.cells.map(([name, value]) => {
    if (c(name) < 1) throw new Error(`Column "${name}" not found for ${m.test}.`);
    return [m.line.row, c(name), value];
  }));
  const file = saveEditedCopy(stmt, 'changed', edits);
  muts.forEach((m) => logger.info(`   ${m.test}: statement row ${m.line.row} ${m.cells.map(([n, v]) => `${n} -> ${v instanceof Date ? toAppDate(v) : typeof v === 'number' ? v.toFixed(2) : `"…${String(v).slice(-20)}"`}`).join(', ')}`));
  return { file, muts };
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ cfg, stmt, interim, snapshots, results, startedAt, finishedAt, receipts }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'dbs-composite-key');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `dbs-composite-key-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const el = stmt.lines.filter((l) => l.eligible);

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 55 }, { header: 'Value', key: 'v', width: 90 }];
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Interim file', v: interim ? interim.file : 'not run' },
    { m: 'Composite ID file', v: COMPOSITE_ID_FILE },
    { m: 'Statement composite key', v: stmt.keyCols.map((k) => `${k.label} (${k.level})`).join(' + ') },
    { m: 'Interim composite key', v: cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ') },
    { m: 'Eligible accounts', v: [...cfg.eligible].join(', ') },
    { m: 'Statement account / currency (header)', v: `${stmt.account} / ${stmt.currency} — ${cfg.eligible.has(acct(stmt.account)) ? 'eligible' : 'NOT eligible'}` },
    { m: 'Statement transaction lines', v: stmt.lines.length },
    { m: 'Credits (receipts) / debits expected', v: `${el.filter((l) => l.direction === 'C').length} / ${el.filter((l) => l.direction === 'D').length}` },
    { m: 'Interim eligible DBS lines (credits / debits)', v: interim ? `${interim.lines.filter((l) => l.eligible).length} (${interim.lines.filter((l) => l.eligible && l.direction === 'C').length} / ${interim.lines.filter((l) => l.eligible && l.direction === 'D').length})` : 'not run' },
    { m: 'Emails sent this run', v: SKIP_EMAIL ? 'No (DBS_SKIP_EMAIL set)' : 'Yes' },
    { m: 'Started', v: startedAt.toISOString() },
    { m: 'Finished', v: finishedAt.toISOString() },
    { m: 'Checks run / failed', v: `${results.length} / ${failed.length}` },
    { m: 'Overall result', v: failed.length ? 'FAIL' : 'PASS' },
  ]);
  bold(s);

  const c = wb.addWorksheet('Checks');
  c.columns = [{ header: '#', key: 'n', width: 5 }, { header: 'Status', key: 's', width: 14 }, { header: 'Check', key: 'l', width: 100 }, { header: 'Detail', key: 'e', width: 100 }];
  results.forEach((r, i) => c.addRow({ n: i + 1, s: r.status, l: r.label, e: r.error || '' }));
  bold(c);

  const snap = wb.addWorksheet('Dashboard snapshots');
  snap.columns = [['Step', 'step', 40], ['Total', 'total', 10], ['Credit', 'credit', 10], ['Debits', 'debit', 10], ['DBS Bank', 'dbs', 10], ['Pending exceptions', 'pending', 18], ['Tracker DBS rows', 'tr', 16], ['Exceptions DBS rows', 'ex', 18]].map(([header, key, width]) => ({ header, key, width }));
  snapshots.forEach((x) => snap.addRow({ step: x.step, ...x.dash, tr: x.tracker.length, ex: x.exceptions.length }));
  bold(snap);

  const e = wb.addWorksheet('Statement lines');
  e.columns = [['Row', 'row', 7], ['Account', 'account', 13], ['Currency', 'currency', 9], ['Date', 'appDate', 13], ['D/C', 'direction', 5], ['Debit', 'debit', 12], ['Credit', 'credit', 12], ['Eligible', 'eligible', 9], ['Composite ID', 'key', 90], ['Found in', 'found', 14]].map(([header, key, width]) => ({ header, key, width }));
  const pool = receipts ? receipts.map((r) => ({ ...r })) : [];
  stmt.lines.forEach((l) => {
    let found = '';
    if (l.direction === 'C' && pool.length) {
      const i = pool.findIndex((r) => r.key === l.receiptKey);
      found = i < 0 ? 'NOT FOUND' : pool.splice(i, 1)[0].where;
    }
    e.addRow({ ...l, eligible: l.eligible ? 'Yes' : 'No', found });
  });
  bold(e);

  if (receipts) {
    const r = wb.addWorksheet('App receipts');
    r.columns = [['Receipt ID', 'id', 42], ['Where', 'where', 12], ['Statement date', 'date', 14], ['Amount', 'amount', 12], ['Currency', 'currency', 9], ['Category', 'cat', 14], ['Status / Exception', 'st', 22]].map(([header, key, width]) => ({ header, key, width }));
    receipts.forEach((x) => r.addRow({ id: x['Receipt ID'], where: x.where, date: x['Bank Statement Date'], amount: x.amount, currency: x.currency, cat: x.Category, st: x.Status || x.Exception }));
    bold(r);
  }

  if (interim) {
    const w = wb.addWorksheet('Interim lines');
    w.columns = [['Row', 'row', 7], ['Account', 'account', 13], ['Currency', 'currency', 9], ['Statement date', 'statementDate', 13], ['Transaction date', 'transactionDate', 14], ['Direction', 'direction', 9], ['Debit', 'debit', 12], ['Credit', 'credit', 12], ['Eligible', 'eligible', 9], ['Composite ID', 'key', 90]].map(([header, key, width]) => ({ header, key, width }));
    interim.lines.forEach((l) => w.addRow({ ...l, eligible: l.eligible ? 'Yes' : 'No' }));
    bold(w);
  }
  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let cfg; let stmt; let interim = null;
  const snapshots = [];

  try {
    logger.step('Reading the DBS composite ID parameters and the source files');
    cfg = await readCompositeId(COMPOSITE_ID_FILE);
    logger.info(`Statement key: ${cfg.statementFields.map((f) => `${f.label} (${f.level})`).join(' + ')}`);
    logger.info(`Interim key:   ${cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ')}`);
    logger.info(`Eligible accounts: ${[...cfg.eligible].join(', ')}`);
    stmt = await parseDbsStatement(STATEMENT_FILE, cfg);
    if (!SKIP_INTERIM) interim = await parseInterim(INTERIM_FILE, cfg);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }

  const el = stmt.lines.filter((l) => l.eligible);
  const expCredits = el.filter((l) => l.direction === 'C');
  const expDebits = el.filter((l) => l.direction === 'D');
  const dates = [...new Set(stmt.lines.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [FROM, TO] = [dates[0], dates[dates.length - 1]];
  // one receipt per composite key: identical lines in the file collapse into one
  const expReceipts = counter([...new Map(expCredits.map((l) => [l.key, l.receiptKey])).values()]);
  logger.info(`Statement: account ${stmt.account} ${stmt.currency}; ${stmt.lines.length} transaction line(s); eligible ${el.length} (${expCredits.length} credits, ${expDebits.length} debits); dates ${FROM} - ${TO}.`);

  check(`Statement: the header account ${stmt.account} is an eligible DBS account`, () => assert.ok(cfg.eligible.has(acct(stmt.account)), `Eligible: ${[...cfg.eligible].join(', ')}`));
  check('Statement: every line has all composite key fields filled', () => {
    const blank = el.filter((l) => l.keyBlank.length);
    assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
  });
  // Identical lines in the file share one composite key, so the app keeps one receipt for them — logged, not failed.
  const dupKeys = [...counter(el.map((l) => l.key))].filter(([, n]) => n > 1);
  if (dupKeys.length) logger.info(`INFO: ${dupKeys.length} composite key(s) appear on identical lines (${dupKeys.slice(0, 3).map(([k, n]) => `${k} x${n}`).join(' || ')}) — one receipt is expected for each.`);
  else check('Statement: the composite key is unique across lines', () => assert.ok(true));
  const sameVisible = [...expReceipts].filter(([, n]) => n > 1);
  if (sameVisible.length) logger.info(`INFO: ${sameVisible.length} date+amount combination(s) occur on more than one credit (${sameVisible.slice(0, 4).map(([k, n]) => `${k} x${n}`).join(', ')}) — only the descriptions keep those lines apart.`);
  if (interim) {
    const iel = interim.lines.filter((l) => l.eligible);
    logger.info(`Interim: ${interim.lines.length} DBS line(s); eligible ${iel.length} (${iel.filter((l) => l.direction === 'C').length} credits, ${iel.filter((l) => l.direction === 'D').length} debits).`);
    check('Interim: every eligible DBS line has all composite key fields filled', () => {
      const blank = iel.filter((l) => l.keyBlank.length);
      assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
    });
    check('Interim: the composite key is unique across eligible DBS lines', () => {
      const dup = [...counter(iel.map((l) => l.key))].filter(([, n]) => n > 1);
      assert.strictEqual(dup.length, 0, `Duplicate keys: ${dup.slice(0, 5).map(([k]) => k).join('; ')}`);
    });
    check('Interim: the Direction flag agrees with the Debit / Credit columns', () => {
      const bad = iel.filter((l) => (l.direction === 'C') !== (l.credit !== 0));
      assert.strictEqual(bad.length, 0, `Rows: ${bad.map((l) => l.row).join(', ')}`);
    });
    const stmtAmounts = new Map(el.map((l) => [`${acct(l.account)}|${fmtAmt(l.direction === 'C' ? l.credit : l.debit)}`, l]));
    const overlap = iel.filter((l) => stmtAmounts.has(`${acct(l.account)}|${fmtAmt(l.direction === 'C' ? l.credit : l.debit)}`));
    if (overlap.length) logger.info(`INFO: ${overlap.length} interim line(s) carry the same account and amount as a statement line (e.g. ${overlap.slice(0, 3).map((l) => `${fmtAmt(l.credit || l.debit)} ${l.currency}`).join(', ')}) — the keys differ, so they would double count if interim lines became receipts.`);
  }

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  let after = null;
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
    const dashboard = new DashboardPage(page);
    const tracker = new CashInflowTrackerPage(page);
    // The Dashboard filters by upload date (aligned with Audit Trails), the tracker and Exceptions
    // by bank statement date — so the Dashboard is read for today's uploads.
    const DASH_DAY = today();
    const snapshot = async (step) => {
      const s = { step, dash: await readDashboard(page, dashboard, FROM, windowEnd()), tracker: await readTracker(page, dashboard, tracker, FROM, TO), exceptions: await readExceptions(page, FROM, TO) };
      s.rows = mergeReceipts(s.tracker, s.exceptions); // each receipt once (the tracker lists exceptions too since 12-Nov)
      snapshots.push(s);
      logger.info(`${step}: Dashboard total ${s.dash.total}, credit ${s.dash.credit}, debits ${s.dash.debit}, DBS ${s.dash.dbs}, pending exceptions ${s.dash.pending}; DBS receipts ${s.rows.length} (tracker ${s.tracker.length} + exceptions ${s.exceptions.length})`);
      return s;
    };
    const stmtSync = /^(?!.*interim).*bank statement sync/i;

    // ---- 1. statement upload
    const before = await snapshot('Before statement upload');
    const newCredits = minus(expReceipts, counter(before.rows.map((r) => r.key)));
    after = before;
    if (SKIP_EMAIL) {
      logger.info('SKIP: DBS_SKIP_EMAIL is set — verifying against what is already in the app.');
    } else {
      const n0 = await countSyncs(page, stmtSync);
      sendFile(STATEMENT_FILE, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n0, 'Statement upload');
      check('Statement upload: Audit Trails records the bank statement sync', () => assert.ok(ok, `No new "Bank Statement sync" entry within ${TIMEOUT_MS / 60000} min.`));
      after = await snapshot('After statement upload');
    }

    const rowsNow = counter(after.rows.map((r) => r.key));
    check(`Receipts: every credit is present in the tracker or Exceptions (${expCredits.length} expected)`, () => {
      const missing = minus(expReceipts, rowsNow);
      assert.strictEqual(total(missing), 0, `${total(missing)} missing, e.g. ${[...missing.keys()].slice(0, 5).join('; ')}`);
    });
    check('Receipts: no credit is listed more often than it occurs in the statement (no duplicates)', () => {
      const over = [...rowsNow].filter(([k, n]) => expReceipts.has(k) && n > expReceipts.get(k));
      assert.strictEqual(over.length, 0, over.slice(0, 5).map(([k, n]) => `${k} x${n} (statement x${expReceipts.get(k)})`).join('; '));
    });
    // Since 12-Nov (#12) the tracker lists every credit, exceptions included.
    check('Receipts: every Exceptions receipt is also listed in the tracker', () => {
      const ids = new Set(after.tracker.map((r) => r['Receipt ID']));
      const missing = after.exceptions.filter((r) => !ids.has(r['Receipt ID']));
      assert.strictEqual(missing.length, 0, missing.map((r) => r['Receipt ID']).join(', '));
    });
    check('Tracker: no DBS row on a non-eligible account', () => {
      const bad = after.tracker.filter((r) => !cfg.eligible.has(acct(r['Bank Acc No'])));
      assert.strictEqual(bad.length, 0, `${bad.length} row(s), accounts ${[...new Set(bad.map((r) => r['Bank Acc No']))].join(', ')}`);
    });
    check('Receipts: no debit line is listed as a receipt', () => {
      const debitKeys = new Set(expDebits.map((l) => receiptKey(l.appDate, l.debit, l.currency)));
      const hit = after.rows.filter((r) => debitKeys.has(r.key));
      assert.strictEqual(hit.length, 0, `Debit amounts found as receipts: ${hit.map((r) => `${r['Receipt ID']} (${r.key})`).join(', ')}`);
    });
    const extra = minus(rowsNow, expReceipts);
    if (total(extra)) logger.info(`INFO: ${total(extra)} DBS receipt(s) in ${FROM}-${TO} are not lines of this statement (e.g. earlier test uploads): ${[...extra.keys()].slice(0, 5).join('; ')}`);
    // Dashboard with the Bank filter on DBS, same window as the receipts (FROM - today).
    check(`Dashboard (${FROM} - today, Bank = DBS): Credit transactions equals the DBS receipts (tracker + Exceptions)`, () => assert.strictEqual(after.dash.dbs, after.rows.length, `DBS ${after.dash.dbs}, receipts ${after.rows.length}`));
    check(`Dashboard (${FROM} - today, Bank = DBS): Pending exceptions equals the DBS Exceptions rows`, () => assert.strictEqual(after.dash.pending, after.exceptions.length, `tile ${after.dash.pending}, rows ${after.exceptions.length}`));
    if (!SKIP_EMAIL) {
      const nNew = total(newCredits);
      check(`Dashboard: Credit transactions grew by the new credits (${nNew})`, () => assert.strictEqual(after.dash.credit - before.dash.credit, nNew));
      if (nNew === expCredits.length || nNew === 0) {
        const dExp = nNew ? expDebits.length : 0;
        check(`Dashboard: Debits eliminated grew by the debit lines (${dExp})`, () => assert.strictEqual(after.dash.debit - before.dash.debit, dExp));
        check(`Dashboard: Total bank transactions grew by ${nNew ? el.length : 0}`, () => assert.strictEqual(after.dash.total - before.dash.total, nNew ? el.length : 0));
      } else {
        skip('Dashboard: debit delta for this upload', `${nNew} of ${expCredits.length} credits were new, so the expected debit change is not determinable`);
      }
    }
    const byStatementDate = await readDashboard(page, dashboard, FROM, TO);
    logger.info(`INFO: Dashboard for the statement dates ${FROM}-${TO} shows DBS ${byStatementDate.dbs} (total ${byStatementDate.total}).`);

    // ---- 2. resend (duplicate check)
    if (!SKIP_EMAIL) {
      const n1 = await countSyncs(page, stmtSync);
      sendFile(STATEMENT_FILE, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n1, 'Statement resend');
      check('Statement resend: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new sync entry.'));
      const re = await snapshot('After statement resend');
      check('Statement resend: no new receipt (same Receipt IDs)', () => {
        const ids = new Set(after.rows.map((r) => r['Receipt ID']));
        const added = re.rows.filter((r) => !ids.has(r['Receipt ID']));
        assert.strictEqual(added.length, 0, `${added.length} new: ${added.slice(0, 5).map((r) => r.key).join('; ')}`);
      });
      check('Statement resend: Dashboard counts unchanged', () => assert.deepStrictEqual([re.dash.total, re.dash.credit, re.dash.debit, re.dash.dbs], [after.dash.total, after.dash.credit, after.dash.debit, after.dash.dbs]));
      after = re;
    } else skip('Statement resend duplicate check', 'DBS_SKIP_EMAIL is set');

    // ---- 3. changed composite key parameters (optional)
    if (CHANGED_CHECK && !SKIP_EMAIL) {
      logger.step('Building a statement copy with changed composite key parameters');
      const changed = buildChangedStatement(stmt);
      const n2 = await countSyncs(page, stmtSync);
      sendFile(changed.file, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n2, 'Changed statement');
      check('Changed statement: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new sync entry.'));
      const ch = await snapshot('After changed statement');
      const ids = new Set(after.rows.map((r) => r['Receipt ID']));
      const addedRows = ch.rows.filter((r) => !ids.has(r['Receipt ID']));
      const added = counter(addedRows.map((r) => r.key));
      addedRows.forEach((r) => logger.info(`   new receipt ${r['Receipt ID']} (${r.key}) in ${r.where}`));
      for (const m of changed.muts.filter((x) => x.adds)) {
        check(`Changed statement ${m.test}: adds one new receipt (${m.adds})`, () => assert.strictEqual(added.get(m.adds) || 0, 1));
      }
      const t5 = changed.muts.find((m) => m.test.startsWith('T5'));
      check(`Changed statement ${t5.test}: adds no receipt (${t5.line.receiptKey})`, () => assert.strictEqual(added.get(t5.line.receiptKey) || 0, 0));
      const expectedAdds = changed.muts.filter((m) => m.adds).length;
      check(`Changed statement: exactly ${expectedAdds} new receipt(s) in total`, () => assert.strictEqual(addedRows.length, expectedAdds, `Added: ${[...added.keys()].join('; ')}`));
      check('Changed statement T6 debit amount: Debits eliminated grew by 1', () => assert.strictEqual(ch.dash.debit - after.dash.debit, 1));
      check('Changed statement: original receipts are kept unchanged (new records are added, not updated)', () => {
        const now = new Map(ch.rows.map((r) => [r['Receipt ID'], r.key]));
        const changedRows = after.rows.filter((r) => now.get(r['Receipt ID']) !== r.key);
        assert.strictEqual(changedRows.length, 0, `${changedRows.length} existing receipt(s) changed or removed: ${changedRows.slice(0, 5).map((r) => r['Receipt ID']).join(', ')}`);
      });
      after = ch;
    } else if (CHANGED_CHECK) skip('Changed-parameter upload', 'DBS_SKIP_EMAIL is set');
    else skip('Changed-parameter upload', 'set DBS_CHANGED_CHECK=1 to run it (it leaves test records in the app)');

    // ---- 4. non-eligible header account (optional)
    if (HEADER_CHECK && !SKIP_EMAIL) {
      const fake = `${stmt.account.slice(0, -1)}${stmt.account.slice(-1) === '9' ? '8' : '9'}`;
      const file = saveEditedCopy(stmt, 'non-eligible account', [[1, 2, String(stmt.headerText || '').replace(stmt.account, fake) || `PACIFIC INT'L LINES PTE LTD ${fake} ${stmt.currency}`]]);
      logger.info(`   header account ${stmt.account} -> ${fake}`);
      const n3 = await countSyncs(page, stmtSync);
      sendFile(file, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n3, 'Non-eligible account statement');
      check('Non-eligible account statement: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new sync entry.'));
      const ne = await snapshot('After non-eligible account statement');
      // Only the DBS figures are compared: the overall cards also move with other banks' uploads.
      check('Non-eligible account statement: no DBS receipt added and the DBS Bank card unchanged', () => {
        assert.deepStrictEqual([ne.dash.dbs, ne.rows.length], [after.dash.dbs, after.rows.length]);
      });
      if (ne.dash.total !== after.dash.total) logger.info(`INFO: Total bank transactions moved ${after.dash.total} -> ${ne.dash.total} (credit ${after.dash.credit} -> ${ne.dash.credit}, debits ${after.dash.debit} -> ${ne.dash.debit}) — check Audit Trails for another bank's upload in the same window.`);
      after = ne;
    } else if (HEADER_CHECK) skip('Non-eligible header account upload', 'DBS_SKIP_EMAIL is set');

    // ---- 5. interim statement
    if (interim && !SKIP_EMAIL) {
      const interimSync = /interim bank statement sync/i;
      for (const step of ['Interim upload', 'Interim resend']) {
        const n = await countSyncs(page, interimSync);
        sendFile(INTERIM_FILE, INTERIM_SUBJECT);
        const ok = await waitForSync(page, interimSync, n, step);
        check(`${step}: Audit Trails records the interim statement sync`, () => assert.ok(ok, 'No new "Interim Bank Statement sync" entry.'));
        const s = await snapshot(`After ${step.toLowerCase()}`);
        check(`${step}: Dashboard and receipts unchanged (interim lines do not create receipts by themselves)`, () => {
          assert.deepStrictEqual([s.dash.total, s.dash.credit, s.dash.debit, s.rows.length], [after.dash.total, after.dash.credit, after.dash.debit, after.rows.length]);
        });
        after = s;
      }
      skip(`Interim: the backend holds exactly ${interim.lines.filter((l) => l.eligible).length} eligible DBS lines after upload and resend`, 'interim lines are not exposed in the app (no Interim screen or API) — needs DB access or the Interim Statement tracker');
    } else if (interim) skip('Interim upload / resend', 'DBS_SKIP_EMAIL is set');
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
  const reportPath = await writeExcelReport({ cfg, stmt, interim, snapshots, results, startedAt, finishedAt: new Date(), receipts: after && after.rows });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

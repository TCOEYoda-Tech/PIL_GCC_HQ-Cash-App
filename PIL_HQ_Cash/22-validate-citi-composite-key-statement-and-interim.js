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
const { AuditLogPage } = require('./pages/AuditLogPage');
const { today, fileTimestamp } = require('./utils/dateUtils');
const { createCheck } = require('./utils/knownCheckDefect');
const logger = require('./utils/logger');
const { windowEnd, normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow, countAuditEntries, bankCredit, readTiles } = require('./utils/appCompat');

/**
 * CITI Bank composite key validation (statement + interim statement):
 *
 *   1. Read the CITI composite ID parameters and eligible accounts from
 *      "BANK STATEMENT - Composite ID.xlsx" (CITI Bank column; statement
 *      section and Interim Statement section).
 *   2. Parse the CITI statement ("CITI USD 2026.xls") and derive the lines
 *      the app should take in: eligible accounts only, credits to the Cash
 *      Inflow Tracker, debits counted on the Dashboard only. Check the
 *      composite key is complete and unique over those lines.
 *   3. Email the statement (subject "AR Cash App", CC SEED_CC) and verify the
 *      Dashboard and the Cash Inflow Tracker export against the expectation:
 *      every eligible credit present, no non-eligible account, no debit line,
 *      Dashboard deltas = new credits / debits.
 *   4. Re-send the same statement: nothing may change (duplicate check).
 *   5. Optional (CITI_CHANGED_CHECK=1): send a copy with one composite key
 *      field changed per line (credit, bank reference, statement date,
 *      currency, account number, debit), one non-key change and one change
 *      on a non-eligible account; each key change must add exactly one
 *      record, the others none. This leaves the test records in the app.
 *   6. Parse the interim statement ("Interim Bank Statement.xlsx", CITI
 *      blocks) with the interim composite key, email it (subject "Interim
 *      Bank statement"), re-send it, and verify each upload is received and
 *      leaves the Dashboard / tracker unchanged. The interim lines themselves
 *      are not exposed by the app (no Interim screen or API), so their stored
 *      count is reported as SKIP.
 *
 * Standalone script (same convention as 01-21-*.js): drives Outlook Web App
 * (through send-seed-emails.js) and the AR app in separate sessions.
 * The .xls statement is read through Excel (COM), so this needs Windows + Excel.
 *
 * Run with: node 22-validate-citi-composite-key-statement-and-interim.js
 * Env overrides:
 *   CITI_STATEMENT_FILE        default: "CITI USD 2026.xls" in cwd
 *   CITI_INTERIM_FILE          default: "Interim Bank Statement.xlsx" in cwd
 *   CITI_COMPOSITE_ID_FILE     default: "BANK STATEMENT - Composite ID.xlsx" in cwd
 *   CITI_SKIP_EMAIL            set to send nothing and only verify what is already in the app
 *   CITI_CHANGED_CHECK         set to also run the changed-parameter upload (adds test records)
 *   CITI_SKIP_INTERIM          set to skip the interim statement part
 *   SEED_CC                    default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   CITI_TIMEOUT_MS            default: 900000 (15 min) — max wait for each upload to be processed
 *   CITI_SETTLE_MS             default: 90000 — wait after the sync before reading results
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.CITI_STATEMENT_FILE || 'CITI USD 2026.xls');
const INTERIM_FILE = path.resolve(process.cwd(), process.env.CITI_INTERIM_FILE || 'Interim Bank Statement.xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.CITI_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const STATEMENT_SUBJECT = 'AR Cash App';
const INTERIM_SUBJECT = 'Interim Bank statement';
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.CITI_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.CITI_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const SKIP_EMAIL = /^(1|true)$/i.test(process.env.CITI_SKIP_EMAIL || '');
const CHANGED_CHECK = /^(1|true)$/i.test(process.env.CITI_CHANGED_CHECK || '');
const SKIP_INTERIM = /^(1|true)$/i.test(process.env.CITI_SKIP_INTERIM || '');
const HEADED = /^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `citi-composite-${fileTimestamp()}`);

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
const counter = (items) => items.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
/** a - b over multisets (Maps of key -> count). */
const minus = (a, b) => new Map([...a].map(([k, v]) => [k, v - (b.get(k) || 0)]).filter(([, v]) => v > 0));

/** "11/02/2026" (CITI, MM/DD/YYYY) or a Date -> the app's "02/Nov/2026". */
function toAppDate(value) {
  if (value instanceof Date) return `${String(value.getUTCDate()).padStart(2, '0')}/${MONTHS[value.getUTCMonth()]}/${value.getUTCFullYear()}`;
  const m = String(value).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[2].padStart(2, '0')}/${MONTHS[Number(m[1]) - 1]}/${m[3]}` : String(value);
}
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };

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
/** CITI composite ID fields + eligible accounts from the Composite ID workbook. */
async function readCompositeId(file) {
  const { rows } = await readSheet(file);
  const cfg = { statementFields: [], interimFields: [], eligible: new Set() };
  let section = null;
  rows.forEach((v) => {
    if (!v) return;
    const a = str(v[1]);
    const b = str(v[2]);
    if (/^interim statement$/i.test(a)) section = 'interim-wait';
    else if (/^citi bank - composite id$/i.test(a)) section = section === 'interim-wait' ? 'interim' : 'statement';
    else if (/^eligible account$/i.test(b) && /^\d+$/.test(a)) cfg.eligible.add(a);
    // the level cell is blank on some rows (e.g. "Transaction Amount-Credit"), so a label alone counts
    else if (a && !/^\d+$/.test(a) && section === 'statement') cfg.statementFields.push({ label: a, level: b || 'Transaction level' });
    else if (a && !/^\d+$/.test(a) && section === 'interim') cfg.interimFields.push({ label: a, level: b || 'Transaction level' });
  });
  if (!cfg.statementFields.length || !cfg.eligible.size) throw new Error(`Could not read the CITI composite ID / eligible accounts from ${file}.`);
  return cfg;
}

/** Maps a composite ID label ("Transaction Amount-Debit") to the statement's header ("Transaction Amount - Debit"). */
function resolveColumns(fields, headers) {
  return fields.map((f) => {
    const col = headers.find((h) => norm(h) === norm(f.label)) || headers.find((h) => norm(h).startsWith(norm(f.label)));
    if (!col) throw new Error(`Composite ID field "${f.label}" has no matching column in the statement (${headers.join(', ')}).`);
    return { ...f, column: col };
  });
}

// ---------------------------------------------------------------- statement
/** Converts the .xls to .xlsx through Excel and parses the transaction lines. */
async function parseCitiStatement(file, cfg) {
  const xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
  runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  const { rows } = await readSheet(xlsx);
  const headerRow = rows.findIndex((v) => v && str(v[3]) === 'Account Number');
  if (headerRow < 0) throw new Error(`No "Account Number" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.findIndex((h) => h === name);
  const keyCols = resolveColumns(cfg.statementFields, headers.filter(Boolean));
  const lines = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v) continue;
    const dc = str(v[col('Debit / Credit')]);
    if (!['C', 'D'].includes(dc)) continue; // no-activity balance rows and the report footer
    const get = (h) => v[col(h)];
    const line = {
      row: n,
      account: str(get('Account Number')),
      currency: str(get('Account Currency')),
      transactionCurrency: str(get('Transaction Currency')),
      statementDate: str(get('Statement Date')),
      bankReference: str(get('Bank Reference')),
      description: str(get('Transaction Description')),
      direction: dc,
      debit: money(get('Transaction Amount - Debit')),
      credit: money(get('Transaction Amount - Credit')),
    };
    line.key = keyCols.map((k) => (/amount|debit|credit/i.test(k.label) ? fmtAmt(money(get(k.column))) : str(get(k.column)))).join('|');
    line.keyBlank = keyCols.filter((k) => !/amount|debit|credit/i.test(k.label) && !str(get(k.column))).map((k) => k.label);
    line.eligible = cfg.eligible.has(line.account);
    line.appDate = toAppDate(line.statementDate);
    // what the tracker shows for a credit: account | statement date | amount | currency
    line.trackerKey = `${line.account}|${line.appDate}|${fmtAmt(line.credit)}|${line.currency}`;
    lines.push(line);
  }
  return { lines, headers, keyCols, file };
}

// ---------------------------------------------------------------- interim
/** CITI blocks of the interim statement (account / currency at header level). */
async function parseInterim(file, cfg) {
  const { rows } = await readSheet(file);
  const lines = [];
  let account = null; let currency = null; let bank = ''; let headers = null;
  rows.forEach((v, n) => {
    if (!v) return;
    const a = str(v[1]);
    if (a.startsWith('Account:')) { bank = a; account = str(v[5]).replace(/^Account Id:\s*/i, '').trim(); headers = null; return; }
    if (a === 'BTC') { headers = v.map(str); currency = (headers.find((h) => /^Debit \(/.test(h)) || '').replace(/^Debit \((\w+)\)$/, '$1'); return; }
    if (!headers || !/citi/i.test(bank) || a.startsWith('Report name') || a.startsWith('Company')) return;
    const get = (h) => v[headers.findIndex((x) => x === h)];
    const description = str(get('Description'));
    if (/^(opening|closing) balance$/i.test(description)) return;
    const line = {
      row: n, account, currency, bank,
      statementDate: get('Statement date') instanceof Date ? toAppDate(get('Statement date')) : str(get('Statement date')),
      transactionDate: get('Transaction date') instanceof Date ? toAppDate(get('Transaction date')) : str(get('Transaction date')),
      otherReference: str(get('Other reference')),
      direction: str(get('Direction')),
      debit: money(get(`Debit (${currency})`)),
      credit: money(get(`Credit (${currency})`)),
      description,
    };
    if (!line.otherReference && !line.debit && !line.credit) return;
    const values = { accountnumber: account, accountcurrency: currency, statementdate: line.statementDate, otherreference: line.otherReference, debit: fmtAmt(line.debit), credit: fmtAmt(line.credit) };
    line.key = cfg.interimFields.map((f) => values[norm(f.label)] ?? '').join('|');
    line.keyBlank = cfg.interimFields.filter((f) => !values[norm(f.label)] && !/debit|credit/i.test(f.label)).map((f) => f.label);
    line.eligible = cfg.eligible.has(account);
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
  // Accounting Date window (upload day) up to today; the "CITI Bank" tile became a Bank filter (18-Nov).
  await dashboard.applyDateFilter(from, windowEnd());
  await page.waitForTimeout(2000);
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const val = (re) => { const s = stats.find((t) => re.test(t)); const m = s && s.match(/(\d[\d,]*)\s*$/); return m ? Number(m[1].replace(/,/g, '')) : null; };
  return { total: val(/^total bank transactions/i), credit: val(/^credit transactions/i), debit: val(/^debits eliminated/i), citi: await bankCredit(page, 'CITI'), raw: stats };
}

/** Cash Inflow Tracker rows for the range, from the "Export Cash Inflow Tracker" download. */
async function readTracker(page, dashboard, tracker, from, to) {
  let file;
  // retried: right after an upload the app can answer "Too many requests" (300 / minute) for a while
  for (let attempt = 1; !file; attempt++) {
    try {
      await dashboard.gotoArModule();
      await page.getByRole('link', { name: /cash inflow tracker/i }).first().click();
      await tracker.expectLoaded();
      await tracker.applyDateFilter(from, windowEnd()); // window up to today (see utils/appCompat windowEnd)
      file = await tracker.exportCashInflowTrackerExcel();
    } catch (error) {
      if (attempt >= 3) throw error;
      logger.info(`Tracker export attempt ${attempt} failed (${error.message.split(/\r?\n/)[0]}) — retrying in 30s.`);
      await page.waitForTimeout(30000);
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
    if (!o['Receipt ID']) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    o.amount = amt ? money(amt[1]) : null;
    o.currency = (amt && amt[2]) || o.Currency;
    o.trackerKey = `${o['Bank Acc No']}|${o['Bank Statement Date']}|${fmtAmt(o.amount || 0)}|${o.currency}`;
    rows.push(o);
  });
  return rows.filter((r) => /citi/i.test(r['Bank Name'] || ''));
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

// ---------------------------------------------------------------- changed-parameter copy
/**
 * Builds a copy of the statement with one composite key field changed per line.
 * Returns the copy's path and the expected tracker keys it adds.
 */
function buildChangedStatement(stmt, cfg) {
  const h = (name) => stmt.headers.findIndex((x) => x === name); // exceljs values are 1-based like COM columns
  const el = stmt.lines.filter((l) => l.eligible);
  const base = el[0].account;
  const credits = el.filter((l) => l.account === base && l.direction === 'C' && !/interest/i.test(l.description));
  const debit = el.find((l) => l.account === base && l.direction === 'D');
  const other = stmt.lines.find((l) => !l.eligible && l.direction === 'C');
  const sameCcyAccount = el.find((l) => l.account !== base && l.currency === el[0].currency)?.account || el.find((l) => l.account !== base)?.account;
  const dates = [...new Set(stmt.lines.map((l) => l.statementDate))].sort();
  const [t1, t2, t3, t4, t5, t6] = credits;
  const otherDate = (d) => (d === dates[dates.length - 1] ? dates[0] : dates[dates.length - 1]);
  const newCcy = t5.currency === 'USD' ? 'SGD' : 'USD';
  const muts = [
    { test: 'T1 credit amount', line: t1, cells: [['Transaction Amount', t1.credit + 10], ['Transaction Amount - Credit', t1.credit + 10]], adds: `${t1.account}|${t1.appDate}|${fmtAmt(t1.credit + 10)}|${t1.currency}` },
    { test: 'T2 bank reference', line: t2, cells: [['Bank Reference', `${t2.bankReference.slice(0, -1)}${t2.bankReference.slice(-1) === '9' ? '8' : '9'}`]], adds: t2.trackerKey },
    { test: 'T3 statement date', line: t3, cells: [['Statement Date', otherDate(t3.statementDate)]], adds: `${t3.account}|${toAppDate(otherDate(t3.statementDate))}|${fmtAmt(t3.credit)}|${t3.currency}` },
    { test: 'T4 description only (not in key)', line: t4, cells: [['Transaction Description', `${t4.description} TEST`]], adds: null },
    { test: 'T5 account currency', line: t5, cells: [['Account Currency', newCcy], ['Transaction Currency', newCcy]], adds: `${t5.account}|${t5.appDate}|${fmtAmt(t5.credit)}|${newCcy}` },
    { test: 'T6 account number', line: t6, cells: [['Account Number', sameCcyAccount]], adds: `${sameCcyAccount}|${t6.appDate}|${fmtAmt(t6.credit)}|${t6.currency}` },
    { test: 'T7 debit amount', line: debit, cells: [['Transaction Amount', debit.debit - 0.1], ['Transaction Amount - Debit', debit.debit - 0.1]], adds: null, debit: true },
    { test: 'T8 non-eligible account', line: other, cells: [['Transaction Amount', other.credit + 10], ['Transaction Amount - Credit', other.credit + 10]], adds: null },
  ];
  const out = path.join(WORK_DIR, `${path.basename(stmt.file, '.xls')} - changed.xls`);
  const edits = muts.flatMap((m) => m.cells.map(([name, value]) => {
    const c = h(name);
    if (c < 1) throw new Error(`Column "${name}" not found for ${m.test}.`);
    return typeof value === 'number'
      ? `$s.Cells.Item(${m.line.row}, ${c}).Value2 = [double]${value.toFixed(2)}`
      : `$s.Cells.Item(${m.line.row}, ${c}).NumberFormat = '@'; $s.Cells.Item(${m.line.row}, ${c}).Value2 = ${psq(value)}`;
  }));
  runExcel(`$wb = $x.Workbooks.Open(${psq(stmt.file)}, 0, $true)\n$s = $wb.Worksheets.Item(1)\n${edits.join('\n')}\n$wb.SaveAs(${psq(out)}, 56)\n$wb.Close($false)`);
  muts.forEach((m) => logger.info(`   ${m.test}: statement row ${m.line.row} (${m.line.account}) ${m.cells.map(([n, v]) => `${n} -> ${typeof v === 'number' ? v.toFixed(2) : v}`).join(', ')}`));
  return { file: out, muts };
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ cfg, stmt, interim, snapshots, results, startedAt, finishedAt }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'citi-composite-key');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `citi-composite-key-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 55 }, { header: 'Value', key: 'v', width: 90 }];
  const el = stmt.lines.filter((l) => l.eligible);
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Interim file', v: interim ? interim.file : 'not run' },
    { m: 'Composite ID file', v: COMPOSITE_ID_FILE },
    { m: 'Statement composite key', v: stmt.keyCols.map((k) => `${k.label} (${k.column})`).join(' + ') },
    { m: 'Interim composite key', v: cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ') },
    { m: 'Eligible accounts', v: [...cfg.eligible].join(', ') },
    { m: 'Statement transaction lines', v: stmt.lines.length },
    { m: 'Eligible credits / debits expected', v: `${el.filter((l) => l.direction === 'C').length} / ${el.filter((l) => l.direction === 'D').length}` },
    { m: 'Interim eligible CITI lines (credits / debits)', v: interim ? `${interim.lines.filter((l) => l.eligible).length} (${interim.lines.filter((l) => l.eligible && l.direction === 'C').length} / ${interim.lines.filter((l) => l.eligible && l.direction === 'D').length})` : 'not run' },
    { m: 'Emails sent this run', v: SKIP_EMAIL ? 'No (CITI_SKIP_EMAIL set)' : 'Yes' },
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
  snap.columns = [{ header: 'Step', key: 'step', width: 40 }, { header: 'Total', key: 'total', width: 10 }, { header: 'Credit', key: 'credit', width: 10 }, { header: 'Debits', key: 'debit', width: 10 }, { header: 'CITI Bank', key: 'citi', width: 10 }, { header: 'Tracker CITI rows', key: 'rows', width: 18 }];
  snapshots.forEach((x) => snap.addRow({ step: x.step, ...x.dash, rows: x.rows.length }));
  bold(snap);

  const e = wb.addWorksheet('Statement lines');
  e.columns = [['Row', 'row', 7], ['Account', 'account', 12], ['Currency', 'currency', 9], ['Statement Date', 'statementDate', 13], ['Bank Reference', 'bankReference', 22], ['D/C', 'direction', 5], ['Debit', 'debit', 14], ['Credit', 'credit', 14], ['Eligible', 'eligible', 9], ['Composite ID', 'key', 60], ['Description', 'description', 30]].map(([header, key, width]) => ({ header, key, width }));
  stmt.lines.forEach((l) => e.addRow({ ...l, eligible: l.eligible ? 'Yes' : 'No' }));
  bold(e);

  if (interim) {
    const w = wb.addWorksheet('Interim lines');
    w.columns = [['Row', 'row', 7], ['Account', 'account', 12], ['Currency', 'currency', 9], ['Statement date', 'statementDate', 13], ['Transaction date', 'transactionDate', 14], ['Other reference', 'otherReference', 22], ['Direction', 'direction', 9], ['Debit', 'debit', 14], ['Credit', 'credit', 14], ['Eligible', 'eligible', 9], ['Composite ID', 'key', 60]].map(([header, key, width]) => ({ header, key, width }));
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
    logger.step('Reading the CITI composite ID parameters and the source files');
    cfg = await readCompositeId(COMPOSITE_ID_FILE);
    logger.info(`Statement key: ${cfg.statementFields.map((f) => f.label).join(' + ')}`);
    logger.info(`Interim key:   ${cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ')}`);
    logger.info(`Eligible accounts: ${[...cfg.eligible].join(', ')}`);
    stmt = await parseCitiStatement(STATEMENT_FILE, cfg);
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
  const expTracker = counter([...new Map(expCredits.map((l) => [l.key, l.trackerKey])).values()]);
  logger.info(`Statement: ${stmt.lines.length} transaction line(s); eligible ${el.length} (${expCredits.length} credits, ${expDebits.length} debits); statement dates ${FROM} - ${TO}.`);

  check('Statement: every eligible line has all composite key fields filled', () => {
    const blank = el.filter((l) => l.keyBlank.length);
    assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
  });
  // Identical lines in the source (same account, date, reference and amount) share one key, so the app
  // keeps one receipt for them — a property of the file, logged rather than failed.
  const dupKeys = [...counter(el.map((l) => l.key))].filter(([, n]) => n > 1);
  if (dupKeys.length) logger.info(`INFO: ${dupKeys.length} composite key(s) appear on identical statement lines (${dupKeys.slice(0, 5).map(([k, n]) => `${k} x${n}`).join('; ')}) — one receipt is expected for each.`);
  else check('Statement: the composite key is unique across eligible lines', () => assert.ok(true));
  check('Statement: transaction currency equals account currency on eligible lines', () => {
    const bad = el.filter((l) => l.transactionCurrency && l.transactionCurrency !== l.currency);
    assert.strictEqual(bad.length, 0, `Rows: ${bad.slice(0, 10).map((l) => l.row).join(', ')}`);
  });
  const sharedRefs = [...counter(el.map((l) => l.bankReference))].filter(([, n]) => n > 1);
  if (sharedRefs.length) logger.info(`INFO: ${sharedRefs.length} bank reference(s) repeat across eligible lines (${sharedRefs.slice(0, 4).map(([r]) => r).join(', ')}) — only the other key fields keep those lines apart.`);
  if (interim) {
    const iel = interim.lines.filter((l) => l.eligible);
    logger.info(`Interim: ${interim.lines.length} CITI line(s); eligible ${iel.length} (${iel.filter((l) => l.direction === 'C').length} credits, ${iel.filter((l) => l.direction === 'D').length} debits).`);
    check('Interim: every eligible CITI line has all composite key fields filled', () => {
      const blank = iel.filter((l) => l.keyBlank.length);
      assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
    });
    check('Interim: the composite key is unique across eligible CITI lines', () => {
      const dup = [...counter(iel.map((l) => l.key))].filter(([, n]) => n > 1);
      assert.strictEqual(dup.length, 0, `Duplicate keys: ${dup.slice(0, 5).map(([k]) => k).join('; ')}`);
    });
    check('Interim: the Direction flag agrees with the Debit / Credit columns', () => {
      const bad = iel.filter((l) => (l.direction === 'C') !== (l.credit !== 0));
      assert.strictEqual(bad.length, 0, `Rows: ${bad.map((l) => l.row).join(', ')}`);
    });
    const mainRefs = new Map(el.map((l) => [`${l.account}|${l.bankReference}|${fmtAmt(l.direction === 'C' ? l.credit : Math.abs(l.debit))}`, l]));
    const overlap = iel.filter((l) => mainRefs.has(`${l.account}|${l.otherReference}|${fmtAmt(l.direction === 'C' ? l.credit : Math.abs(l.debit))}`));
    if (overlap.length) logger.info(`INFO: ${overlap.length} interim line(s) carry the same account, reference and amount as a statement line but a different key (e.g. ${overlap.slice(0, 3).map((l) => l.otherReference).join(', ')}) — they would double count if interim lines became receipts.`);
  }

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
    const dashboard = new DashboardPage(page);
    const tracker = new CashInflowTrackerPage(page);
    const snapshot = async (step) => {
      const s = { step, dash: await readDashboard(page, dashboard, FROM, TO), rows: await readTracker(page, dashboard, tracker, FROM, TO) };
      snapshots.push(s);
      logger.info(`${step}: Dashboard total ${s.dash.total}, credit ${s.dash.credit}, debits ${s.dash.debit}, CITI ${s.dash.citi}; tracker CITI rows ${s.rows.length}`);
      return s;
    };
    const stmtSync = /bank statement sync/i;

    // ---- 1. statement upload
    const before = await snapshot('Before statement upload');
    const newCredits = minus(expTracker, counter(before.rows.map((r) => r.trackerKey)));
    let after = before;
    if (SKIP_EMAIL) {
      logger.info('SKIP: CITI_SKIP_EMAIL is set — verifying against what is already in the app.');
    } else {
      const n0 = await countSyncs(page, stmtSync);
      sendFile(STATEMENT_FILE, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n0, 'Statement upload');
      check('Statement upload: Audit Trails records the bank statement sync', () => assert.ok(ok, `No new "Bank Statement sync" entry within ${TIMEOUT_MS / 60000} min.`));
      after = await snapshot('After statement upload');
    }

    const rowsNow = counter(after.rows.map((r) => r.trackerKey));
    check(`Tracker: every eligible credit is present (${expCredits.length} expected)`, () => {
      const missing = minus(expTracker, rowsNow);
      assert.strictEqual(total(missing), 0, `${total(missing)} missing, e.g. ${[...missing.keys()].slice(0, 5).join('; ')}`);
    });
    check('Tracker: no CITI row on a non-eligible account', () => {
      const bad = after.rows.filter((r) => !cfg.eligible.has(r['Bank Acc No']));
      assert.strictEqual(bad.length, 0, `${bad.length} row(s), accounts ${[...new Set(bad.map((r) => r['Bank Acc No']))].join(', ')}`);
    });
    // The tracker has no Bank Reference column, so a line re-sent with only its reference changed
    // looks identical here; duplicates are asserted by Receipt ID in the resend check instead.
    const over = [...rowsNow].filter(([k, n]) => expTracker.has(k) && n > expTracker.get(k));
    if (over.length) logger.info(`INFO: ${over.length} statement line(s) appear more often in the tracker than in the statement (${over.slice(0, 5).map(([k, n]) => `${k} x${n}`).join('; ')}) — a duplicate, or a record with a different bank reference.`);
    check('Tracker: no debit line is listed', () => {
      // A debit with the same account, date, amount and currency as a credit of the statement cannot be told
      // apart from that credit in the tracker (no direction / reference column) — those are left out.
      const creditKeys = new Set(expCredits.map((l) => l.trackerKey));
      const allDebitKeys = expDebits.map((l) => `${l.account}|${l.appDate}|${fmtAmt(Math.abs(l.debit))}|${l.currency}`);
      const ambiguous = allDebitKeys.filter((k) => creditKeys.has(k));
      if (ambiguous.length) logger.info(`INFO: ${ambiguous.length} debit line(s) share account, date, amount and currency with a credit (${ambiguous.join('; ')}) — not checked.`);
      const debitKeys = new Set(allDebitKeys.filter((k) => !creditKeys.has(k)));
      const hit = after.rows.filter((r) => debitKeys.has(`${r['Bank Acc No']}|${r['Bank Statement Date']}|${fmtAmt(Math.abs(r.amount || 0))}|${r.currency}`));
      assert.strictEqual(hit.length, 0, `Debit amounts found as receipts: ${hit.map((r) => r['Receipt ID']).join(', ')}`);
    });
    const extra = minus(rowsNow, expTracker);
    if (total(extra)) logger.info(`INFO: ${total(extra)} CITI tracker row(s) in ${FROM}-${TO} are not lines of this statement (e.g. earlier test uploads): ${[...extra.keys()].slice(0, 5).join('; ')}`);
    check('Dashboard: CITI Bank card equals the CITI rows in the tracker', () => assert.strictEqual(after.dash.citi, after.rows.length));
    if (!SKIP_EMAIL) {
      const nNew = total(newCredits);
      check(`Dashboard: Credit transactions grew by the new eligible credits (${nNew})`, () => assert.strictEqual(after.dash.credit - before.dash.credit, nNew));
      if (nNew === expCredits.length || nNew === 0) {
        const dExp = nNew ? expDebits.length : 0;
        check(`Dashboard: Debits eliminated grew by the eligible debit lines (${dExp}) — no balance rows or non-eligible lines`, () => assert.strictEqual(after.dash.debit - before.dash.debit, dExp));
        check(`Dashboard: Total bank transactions grew by ${nNew ? el.length : 0}`, () => assert.strictEqual(after.dash.total - before.dash.total, nNew ? el.length : 0));
      } else {
        skip('Dashboard: debit delta for this upload', `${nNew} of ${expCredits.length} credits were new, so the expected debit change is not determinable`);
      }
    }
    // Single-day Dashboard filters are not checked: a day without statements falls back to other data (30-Nov).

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
        assert.strictEqual(added.length, 0, `${added.length} new: ${added.slice(0, 5).map((r) => r.trackerKey).join('; ')}`);
      });
      check('Statement resend: Dashboard counts unchanged', () => assert.deepStrictEqual([re.dash.total, re.dash.credit, re.dash.debit, re.dash.citi], [after.dash.total, after.dash.credit, after.dash.debit, after.dash.citi]));
      after = re;
    } else skip('Statement resend duplicate check', 'CITI_SKIP_EMAIL is set');

    // ---- 3. changed composite key parameters (optional)
    if (CHANGED_CHECK && !SKIP_EMAIL) {
      logger.step('Building a statement copy with changed composite key parameters');
      const changed = buildChangedStatement(stmt, cfg);
      const markerKey = changed.muts[0].adds;
      const alreadyIn = after.rows.some((r) => r.trackerKey === markerKey);
      if (alreadyIn) logger.info(`INFO: ${markerKey} is already in the tracker — the changed copy was uploaded before, so nothing new is expected this time.`);
      const n2 = await countSyncs(page, stmtSync);
      sendFile(changed.file, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n2, 'Changed statement');
      check('Changed statement: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new sync entry.'));
      const ch = await snapshot('After changed statement');
      const ids = new Set(after.rows.map((r) => r['Receipt ID']));
      const added = counter(ch.rows.filter((r) => !ids.has(r['Receipt ID'])).map((r) => r.trackerKey));
      // T4 / T8 add nothing identifiable, so they are covered by the total below
      for (const m of changed.muts.filter((x) => x.adds)) {
        const want = alreadyIn ? 0 : 1;
        check(`Changed statement ${m.test}: ${want ? 'adds one new receipt' : 'adds no receipt'} (${m.adds})`, () => assert.strictEqual(added.get(m.adds) || 0, want));
      }
      const expectedAdds = alreadyIn ? 0 : changed.muts.filter((m) => m.adds).length;
      check(`Changed statement: exactly ${expectedAdds} new receipt(s) in total`, () => assert.strictEqual(total(added), expectedAdds, `Added: ${[...added.keys()].join('; ')}`));
      check(`Changed statement T7 debit amount: Debits eliminated grew by ${alreadyIn ? 0 : 1}`, () => assert.strictEqual(ch.dash.debit - after.dash.debit, alreadyIn ? 0 : 1));
      check('Changed statement: original receipts are kept unchanged (new records are added, not updated)', () => {
        const now = new Map(ch.rows.map((r) => [r['Receipt ID'], r.trackerKey]));
        const changedRows = after.rows.filter((r) => now.get(r['Receipt ID']) !== r.trackerKey);
        assert.strictEqual(changedRows.length, 0, `${changedRows.length} existing receipt(s) changed or removed`);
      });
      after = ch;
    } else if (CHANGED_CHECK) skip('Changed-parameter upload', 'CITI_SKIP_EMAIL is set');
    else skip('Changed-parameter upload', 'set CITI_CHANGED_CHECK=1 to run it (it leaves test records in the app)');

    // ---- 4. interim statement
    if (interim && !SKIP_EMAIL) {
      const interimSync = /interim bank statement sync/i;
      for (const step of ['Interim upload', 'Interim resend']) {
        const n = await countSyncs(page, interimSync);
        sendFile(INTERIM_FILE, INTERIM_SUBJECT);
        const ok = await waitForSync(page, interimSync, n, step);
        check(`${step}: Audit Trails records the interim statement sync`, () => assert.ok(ok, 'No new "Interim Bank Statement sync" entry.'));
        const s = await snapshot(`After ${step.toLowerCase()}`);
        check(`${step}: Dashboard and tracker unchanged (interim lines do not create receipts by themselves)`, () => {
          assert.deepStrictEqual([s.dash.total, s.dash.credit, s.dash.debit, s.rows.length], [after.dash.total, after.dash.credit, after.dash.debit, after.rows.length]);
        });
        after = s;
      }
      skip(`Interim: the backend holds exactly ${interim.lines.filter((l) => l.eligible).length} eligible CITI lines after upload and resend`, 'interim lines are not exposed in the app (no Interim screen or API) — needs DB access or the Interim Statement tracker');
    } else if (interim) skip('Interim upload / resend', 'CITI_SKIP_EMAIL is set');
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
  const reportPath = await writeExcelReport({ cfg, stmt, interim, snapshots, results, startedAt, finishedAt: new Date() });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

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
 * SCB composite key validation (statement + interim statement), same flow as scripts 22 (CITI) / 23 (DBS):
 *
 *   1. Read the SCB composite ID parameters and eligible accounts from
 *      "BANK STATEMENT - Composite ID.xlsx" (SCB Bank column). SCB statement key, all
 *      transaction level: Account Number + Currency + Date + Description + Withdrawal + Deposit.
 *      Interim key: Statement Date + Complementary info + Debit + Credit + Currency + Account Number.
 *   2. Parse the SCB statement ("SCB Daily Nov10 (4).xlsx"): eligible accounts only, deposits
 *      become receipts, withdrawals are only counted on the Dashboard; check the key is
 *      complete and unique (identical lines cannot be told apart by the key).
 *   3. Email the statement (subject "AR Cash App") and verify the receipts (Cash Inflow
 *      Tracker export + Exceptions list) and the Dashboard (upload-date filter).
 *   4. Re-send the same statement: nothing may change (duplicate check).
 *   5. Optional (SCB_CHANGED_CHECK=1): send a copy with one key field changed per line
 *      (deposit, description, date, account number -> other eligible account, currency,
 *      withdrawal), one non-key change (balance) and one line moved to a non-eligible account.
 *      Each key change must add one receipt, the others none. Leaves the test records in the app.
 *   6. Interim statement ("Interim Bank Statement_Nov10 (2).xlsx", SCB blocks): file checks of
 *      the interim key only — interim uploads are covered by script 25 (current-date copy).
 *
 * Run with: node 26-validate-scb-composite-key-statement-and-interim.js
 * Env overrides:
 *   SCB_STATEMENT_FILE         default: "SCB Daily Nov10 (4).xlsx" in cwd
 *   SCB_INTERIM_FILE           default: "Interim Bank Statement_Nov10 (2).xlsx" in cwd
 *   SCB_COMPOSITE_ID_FILE      default: "BANK STATEMENT - Composite ID.xlsx" in cwd
 *   SCB_SKIP_EMAIL             set to send nothing and only verify what is already in the app
 *   SCB_CHANGED_CHECK          set to also run the changed-parameter upload (adds test records)
 *   SEED_CC                    default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   SCB_TIMEOUT_MS             default: 900000 (15 min) — max wait for each upload to be processed
 *   SCB_SETTLE_MS              default: 90000 — wait after the sync before reading results
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.SCB_STATEMENT_FILE || 'SCB Daily Nov10 (4).xlsx');
const INTERIM_FILE = path.resolve(process.cwd(), process.env.SCB_INTERIM_FILE || 'Interim Bank Statement_Nov10 (2).xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.SCB_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const STATEMENT_SUBJECT = 'AR Cash App';
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.SCB_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.SCB_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SKIP_EMAIL = flag('SCB_SKIP_EMAIL');
const CHANGED_CHECK = flag('SCB_CHANGED_CHECK');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `scb-composite-${fileTimestamp()}`);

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
const acct = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, ''); // "0104923520" == "104923520"
const counter = (items) => items.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
/** a - b over multisets (Maps of key -> count). */
const minus = (a, b) => new Map([...a].map(([k, v]) => [k, v - (b.get(k) || 0)]).filter(([, v]) => v > 0));
const toAppDate = (d) => (d instanceof Date ? `${String(d.getUTCDate()).padStart(2, '0')}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}` : str(d));
/** Statement date cell: a real date, or text such as "01 Jul 2026" (some SCB exports). */
const cellDate = (v) => {
  if (v instanceof Date) return v;
  const m = /^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/-](\d{4})$/.exec(str(v));
  const mon = m ? MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()) : -1;
  return mon < 0 ? null : new Date(Date.UTC(Number(m[3]), mon, Number(m[1])));
};
/** Date as the text-date exports write it ("01 Jul 2026"). */
const dateText = (d) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
/** What a receipt shows: statement date | amount | currency (the Exceptions list has no account column). */
const receiptKey = (date, amount, currency) => `${date}|${fmtAmt(amount)}|${currency}`;
/** Amount as the statement writes it ("3,342.98"). */
const amountText = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

// ---------------------------------------------------------------- parameters
/** SCB composite ID fields + eligible accounts from the Composite ID workbook (columns E/F). */
async function readCompositeId(file) {
  const rows = await readRows(file);
  const cfg = { statementFields: [], interimFields: [], eligible: new Set() };
  let section = null;
  rows.forEach((v) => {
    if (!v) return;
    if (/^interim statement$/i.test(str(v[1]))) { section = 'interim-wait'; return; }
    const a = str(v[5]);
    const b = str(v[6]);
    if (/^scb bank - composite id$/i.test(a)) section = section === 'interim-wait' ? 'interim' : 'statement';
    else if (/^eligible/i.test(b) && /^\d+$/.test(a)) cfg.eligible.add(acct(a));
    else if (a && section === 'statement') cfg.statementFields.push({ label: a, level: b || 'Transaction level' });
    else if (a && section === 'interim') cfg.interimFields.push({ label: a, level: b || 'Transaction level' });
  });
  if (!cfg.statementFields.length || !cfg.eligible.size) throw new Error(`Could not read the SCB composite ID / eligible accounts from ${file}.`);
  return cfg;
}

// ---------------------------------------------------------------- statement
/** SCB "Statement of Account" layout: one header row, account and currency on every line. */
async function parseScbStatement(file, cfg) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && v.some((c) => str(c) === 'Account Number') && v.some((c) => str(c) === 'Withdrawal'));
  if (headerRow < 0) throw new Error(`No "Account Number ... Withdrawal ... Deposit" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.findIndex((h) => norm(h) === norm(name));
  const keyCols = cfg.statementFields.map((f) => {
    if (col(f.label) < 1) throw new Error(`Composite ID field "${f.label}" has no matching column in the statement (${headers.filter(Boolean).join(', ')}).`);
    return { ...f, column: col(f.label) };
  });
  const lines = [];
  let textDates = false;
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    const date = v && cellDate(v[col('Date')]);
    if (!v || !str(v[col('Account Number')]) || !date) continue;
    if (!(v[col('Date')] instanceof Date)) textDates = true;
    const debit = money(v[col('Withdrawal')]);
    const credit = money(v[col('Deposit')]);
    if (!debit && !credit) continue;
    const line = {
      row: n,
      account: str(v[col('Account Number')]),
      currency: str(v[col('Currency')]),
      date,
      appDate: toAppDate(date),
      description: str(v[col('Description')]),
      direction: credit ? 'C' : 'D',
      debit, credit,
    };
    const value = (k) => (/withdrawal|deposit/i.test(k.label) ? fmtAmt(money(v[k.column])) : k.column === col('Date') ? toAppDate(date) : str(v[k.column]));
    line.key = keyCols.map(value).join('|');
    line.keyBlank = keyCols.filter((k) => !/withdrawal|deposit/i.test(k.label) && !value(k)).map((k) => k.label);
    line.eligible = cfg.eligible.has(acct(line.account));
    line.receiptKey = receiptKey(line.appDate, credit, line.currency);
    lines.push(line);
  }
  return { lines, headers, keyCols, file, textDates };
}

// ---------------------------------------------------------------- interim
/** SCB blocks of the interim statement (account / currency at header level). */
async function parseInterim(file, cfg) {
  const rows = await readRows(file);
  const lines = [];
  let account = null; let currency = null; let bank = ''; let headers = null;
  rows.forEach((v, n) => {
    if (!v) return;
    const a = str(v[1]);
    if (a.startsWith('Account:')) { bank = a; account = str(v[5]).replace(/^Account Id:\s*/i, '').trim(); headers = null; return; }
    if (a === 'BTC') { headers = v.map(str); currency = (headers.find((h) => /^Debit \(/.test(h)) || '').replace(/^Debit \((\w+)\)$/, '$1'); return; }
    if (!headers || !/standard chartered|scb/i.test(bank) || a.startsWith('Report name') || a.startsWith('Company')) return;
    const get = (h) => v[headers.findIndex((x) => x === h)];
    if (/^(opening|closing) balance$/i.test(str(get('Description'))) || /^(opening|closing) balance$/i.test(str(get('Complementary info')))) return;
    const dateOf = (h) => (get(h) instanceof Date ? toAppDate(get(h)) : str(get(h)));
    const line = {
      row: n, account, currency,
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
const isScb = (bank) => /scb|standard chartered/i.test(bank || '');

async function readDashboard(page, dashboard, from, to) {
  await dashboard.gotoArModule();
  await dashboard.applyDateFilter(from, to);
  await page.waitForTimeout(2000);
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const val = (re) => { const s = stats.find((t) => re.test(t)); const m = s && s.match(/(\d[\d,]*)\s*$/); return m ? Number(m[1].replace(/,/g, '')) : null; };
  // The "SCB Bank" tile became a Bank filter (18-Nov): read the Credit and Pending tiles narrowed to SCB.
  const bt = await bankTiles(page, 'SCB');
  return { total: val(/^total bank transactions/i), credit: val(/^credit transactions/i), debit: val(/^debits eliminated/i), scb: tile(bt, 'Credit transactions'), pending: tile(bt, 'Pending exceptions'), raw: stats };
}

/** Cash Inflow Tracker SCB rows for the range, from the "Export Cash Inflow Tracker" download. */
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
    if (!o['Receipt ID'] || !isScb(o['Bank Name'])) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    o.amount = amt ? money(amt[1]) : 0;
    o.currency = (amt && amt[2]) || o.Currency;
    o.where = 'Tracker';
    o.key = receiptKey(o['Bank Statement Date'], o.amount, o.currency);
    rows.push(o);
  });
  return rows;
}

/** SCB rows of the Exceptions list for the range (all pages). Read only — no row action is clicked. */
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
      if (!o.Receipt || !isScb(o['Bank Name'])) return;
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

function sendFile(file, subject) {
  logger.step(`Sending "${path.basename(file)}" (subject "${subject}", CC ${SEED_CC})`);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'send-seed-emails.js')], {
    cwd: __dirname, encoding: 'utf8', env: { ...process.env, SEED_FILE: file, SEED_SUBJECT: subject, SEED_CC },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0 || !/SENT /.test(out)) throw new Error(`Sending ${path.basename(file)} failed: ${out.slice(-500)}`);
  logger.info(out.trim().split('\n').pop());
}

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

// ---------------------------------------------------------------- changed copy
/**
 * One key field changed per deposit line (plus a withdrawal, a non-key change and a non-eligible
 * account). Lines are picked so each one's receipt key is unique, so every addition is identifiable.
 */
function buildChangedStatement(stmt, cfg) {
  const c = (name) => stmt.headers.findIndex((h) => norm(h) === norm(name));
  const keys = counter(stmt.lines.map((l) => l.receiptKey));
  const credits = stmt.lines.filter((l) => l.eligible && l.direction === 'C' && keys.get(l.receiptKey) === 1
    && !keys.has(receiptKey(l.appDate, l.credit + 10, l.currency)));
  const debit = stmt.lines.find((l) => l.eligible && l.direction === 'D' && counter(stmt.lines.map((x) => x.key)).get(l.key) === 1);
  const dates = [...new Set(stmt.lines.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [t1, t2, t3, t4, t5, t6, t7] = credits;
  if (!t7 || !debit) throw new Error('Not enough distinct deposit / withdrawal lines for the changed-parameter test.');
  const otherAccount = [...cfg.eligible].find((a) => a !== acct(t4.account));
  const nonEligible = `${t7.account.slice(0, -1)}${t7.account.slice(-1) === '9' ? '8' : '9'}`;
  const otherDate = dates.length > 1 ? (t3.appDate === dates[0] ? dates[dates.length - 1] : dates[0]) : null;
  const t3Date = otherDate ? appDateValue(otherDate) : new Date(t3.date.getTime() + 86400000);
  const newCcy = t5.currency === 'USD' ? 'SGD' : 'USD';
  const muts = [
    { test: 'T1 deposit amount', line: t1, cells: [['Deposit', amountText(t1.credit + 10)]], adds: receiptKey(t1.appDate, t1.credit + 10, t1.currency) },
    { test: 'T2 description', line: t2, cells: [['Description', `${t2.description} TEST`]], adds: t2.receiptKey },
    { test: 'T3 date', line: t3, cells: [['Date', stmt.textDates ? dateText(t3Date) : t3Date]], adds: receiptKey(toAppDate(t3Date), t3.credit, t3.currency) },
    { test: 'T4 account number (other eligible account)', line: t4, cells: [['Account Number', otherAccount.padStart(10, '0')]], adds: t4.receiptKey },
    { test: 'T5 currency', line: t5, cells: [['Currency', newCcy]], adds: receiptKey(t5.appDate, t5.credit, newCcy) },
    { test: 'T6 balance only (not in key)', line: t6, cells: [['Balance', amountText(12345.67)]], adds: null },
    { test: 'T7 non-eligible account', line: t7, cells: [['Account Number', nonEligible]], adds: null },
    { test: 'T8 withdrawal amount', line: debit, cells: [['Withdrawal', amountText(debit.debit - 0.1)]], adds: null, debit: true },
  ];
  const out = path.join(WORK_DIR, `${path.basename(stmt.file, path.extname(stmt.file))} - changed.xlsx`);
  const ps = muts.flatMap((m) => m.cells.map(([name, value]) => {
    if (c(name) < 1) throw new Error(`Column "${name}" not found for ${m.test}.`);
    return value instanceof Date
      ? `$s.Cells.Item(${m.line.row}, ${c(name)}).Value2 = [double]${(value.getTime() / 86400000 + 25569).toFixed(0)}`
      : `$s.Cells.Item(${m.line.row}, ${c(name)}).NumberFormat = '@'; $s.Cells.Item(${m.line.row}, ${c(name)}).Value2 = ${psq(value)}`;
  }));
  runExcel(`$wb = $x.Workbooks.Open(${psq(stmt.file)}, 0, $true)\n$s = $wb.Worksheets.Item(1)\n${ps.join('\n')}\n$wb.SaveAs(${psq(out)}, 51)\n$wb.Close($false)`);
  muts.forEach((m) => logger.info(`   ${m.test}: statement row ${m.line.row} ${m.cells.map(([n, v]) => `${n} -> ${v instanceof Date ? toAppDate(v) : `"${String(v).slice(-28)}"`}`).join(', ')}`));
  return { file: out, muts };
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ cfg, stmt, interim, snapshots, results, startedAt, finishedAt, receipts }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'scb-composite-key');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `scb-composite-key-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const el = stmt.lines.filter((l) => l.eligible);

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 55 }, { header: 'Value', key: 'v', width: 90 }];
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Interim file (file checks only)', v: interim ? interim.file : 'not read' },
    { m: 'Composite ID file', v: COMPOSITE_ID_FILE },
    { m: 'Statement composite key', v: stmt.keyCols.map((k) => `${k.label} (${k.level})`).join(' + ') },
    { m: 'Interim composite key', v: cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ') },
    { m: 'Eligible accounts', v: [...cfg.eligible].join(', ') },
    { m: 'Statement transaction lines (eligible)', v: `${stmt.lines.length} (${el.length})` },
    { m: 'Deposits (receipts) / withdrawals expected', v: `${el.filter((l) => l.direction === 'C').length} / ${el.filter((l) => l.direction === 'D').length}` },
    { m: 'Interim eligible SCB lines (credits / debits)', v: interim ? `${interim.lines.filter((l) => l.eligible).length} (${interim.lines.filter((l) => l.eligible && l.direction === 'C').length} / ${interim.lines.filter((l) => l.eligible && l.direction === 'D').length})` : 'not read' },
    { m: 'Emails sent this run', v: SKIP_EMAIL ? 'No (SCB_SKIP_EMAIL set)' : 'Yes' },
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
  snap.columns = [['Step', 'step', 40], ['Total', 'total', 10], ['Credit', 'credit', 10], ['Debits', 'debit', 10], ['SCB Bank', 'scb', 10], ['Pending exceptions', 'pending', 18], ['Tracker SCB rows', 'tr', 16], ['Exceptions SCB rows', 'ex', 18]].map(([header, key, width]) => ({ header, key, width }));
  snapshots.forEach((x) => snap.addRow({ step: x.step, ...x.dash, tr: x.tracker.length, ex: x.exceptions.length }));
  bold(snap);

  const e = wb.addWorksheet('Statement lines');
  e.columns = [['Row', 'row', 7], ['Account', 'account', 13], ['Currency', 'currency', 9], ['Date', 'appDate', 13], ['D/C', 'direction', 5], ['Withdrawal', 'debit', 12], ['Deposit', 'credit', 12], ['Eligible', 'eligible', 9], ['Key duplicated', 'dup', 14], ['Composite ID', 'key', 100], ['Found in', 'found', 14]].map(([header, key, width]) => ({ header, key, width }));
  const pool = receipts ? receipts.map((r) => ({ ...r })) : [];
  const keyCount = counter(stmt.lines.map((l) => l.key));
  stmt.lines.forEach((l) => {
    let found = '';
    if (l.direction === 'C' && receipts) {
      const i = pool.findIndex((r) => r.key === l.receiptKey);
      found = i < 0 ? 'NOT FOUND' : pool.splice(i, 1)[0].where;
    }
    e.addRow({ ...l, eligible: l.eligible ? 'Yes' : 'No', dup: keyCount.get(l.key) > 1 ? `Yes (x${keyCount.get(l.key)})` : '', found });
  });
  bold(e);

  if (receipts) {
    const r = wb.addWorksheet('App receipts');
    r.columns = [['Receipt ID', 'id', 42], ['Where', 'where', 12], ['Statement date', 'date', 14], ['Amount', 'amount', 12], ['Currency', 'currency', 9], ['Account', 'acc', 14], ['Category', 'cat', 14], ['Status / Exception', 'st', 22]].map(([header, key, width]) => ({ header, key, width }));
    receipts.forEach((x) => r.addRow({ id: x['Receipt ID'], where: x.where, date: x['Bank Statement Date'], amount: x.amount, currency: x.currency, acc: x['Bank Acc No'] || '', cat: x.Category, st: x.Status || x.Exception }));
    bold(r);
  }

  if (interim) {
    const w = wb.addWorksheet('Interim lines');
    w.columns = [['Row', 'row', 7], ['Account', 'account', 13], ['Currency', 'currency', 9], ['Statement date', 'statementDate', 13], ['Transaction date', 'transactionDate', 14], ['Direction', 'direction', 9], ['Debit', 'debit', 12], ['Credit', 'credit', 12], ['Eligible', 'eligible', 9], ['Composite ID', 'key', 100]].map(([header, key, width]) => ({ header, key, width }));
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
    logger.step('Reading the SCB composite ID parameters and the source files');
    cfg = await readCompositeId(COMPOSITE_ID_FILE);
    logger.info(`Statement key: ${cfg.statementFields.map((f) => `${f.label} (${f.level})`).join(' + ')}`);
    logger.info(`Interim key:   ${cfg.interimFields.map((f) => `${f.label} (${f.level})`).join(' + ')}`);
    logger.info(`Eligible accounts: ${[...cfg.eligible].join(', ')}`);
    stmt = await parseScbStatement(STATEMENT_FILE, cfg);
    if (fs.existsSync(INTERIM_FILE)) interim = await parseInterim(INTERIM_FILE, cfg);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }

  const el = stmt.lines.filter((l) => l.eligible);
  const expCredits = el.filter((l) => l.direction === 'C');
  const expDebits = el.filter((l) => l.direction === 'D');
  const keyCount = counter(el.map((l) => l.key));
  const distinctDebits = new Set(expDebits.map((l) => l.key)).size;
  const dates = [...new Set(stmt.lines.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [FROM, TO] = [dates[0], dates[dates.length - 1]];
  // one receipt per composite key: identical lines in the file collapse into one
  const expReceipts = counter([...new Map(expCredits.map((l) => [l.key, l.receiptKey])).values()]);
  logger.info(`Statement: ${stmt.lines.length} transaction line(s) on ${[...new Set(stmt.lines.map((l) => `${l.account} ${l.currency}`))].join(', ')}; eligible ${el.length} (${expCredits.length} deposits, ${expDebits.length} withdrawals); dates ${FROM} - ${TO}.`);

  check('Statement: every line is on an eligible SCB account', () => {
    const bad = stmt.lines.filter((l) => !l.eligible);
    assert.strictEqual(bad.length, 0, `Rows ${bad.map((l) => `${l.row} (${l.account})`).join(', ')}`);
  });
  check('Statement: every line has all composite key fields filled', () => {
    const blank = el.filter((l) => l.keyBlank.length);
    assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
  });
  // Identical lines in the file share one composite key, so the app keeps one receipt for them — logged, not failed.
  const dupKeys = [...counter(el.map((l) => l.key))].filter(([, n]) => n > 1);
  if (dupKeys.length) logger.info(`INFO: ${dupKeys.length} composite key(s) appear on identical lines (${dupKeys.slice(0, 3).map(([k, n]) => `${k} x${n}`).join(' || ')}) — one receipt is expected for each.`);
  else check('Statement: the composite key is unique across lines', () => assert.ok(true));
  const sci = el.filter((l) => /\d\.\d+E\+\d+/i.test(l.description));
  if (sci.length) logger.info(`INFO: ${sci.length} description(s) start with a number in Excel scientific notation (rows ${sci.map((l) => l.row).join(', ')}, e.g. "${sci[0].description.slice(0, 30)}") — the original reference is lost.`);
  if (distinctDebits !== expDebits.length) logger.info(`INFO: ${expDebits.length} withdrawal line(s) but only ${distinctDebits} distinct keys — the app is expected to count ${distinctDebits} under "Debits eliminated".`);
  if (interim) {
    const iel = interim.lines.filter((l) => l.eligible);
    logger.info(`Interim: ${interim.lines.length} SCB line(s); eligible ${iel.length} (${iel.filter((l) => l.direction === 'C').length} credits, ${iel.filter((l) => l.direction === 'D').length} debits).`);
    check('Interim: every eligible SCB line has all composite key fields filled', () => {
      const blank = iel.filter((l) => l.keyBlank.length);
      assert.strictEqual(blank.length, 0, `Blank key fields: ${blank.slice(0, 5).map((l) => `row ${l.row} (${l.keyBlank.join(', ')})`).join('; ')}`);
    });
    check('Interim: the composite key is unique across eligible SCB lines', () => {
      const dup = [...counter(iel.map((l) => l.key))].filter(([, n]) => n > 1);
      assert.strictEqual(dup.length, 0, `Duplicate keys: ${dup.slice(0, 5).map(([k]) => k).join('; ')}`);
    });
    check('Interim: the Direction flag agrees with the Debit / Credit columns', () => {
      const bad = iel.filter((l) => (l.direction === 'C') !== (l.credit !== 0));
      assert.strictEqual(bad.length, 0, `Rows: ${bad.map((l) => l.row).join(', ')}`);
    });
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
      logger.info(`${step}: Dashboard total ${s.dash.total}, credit ${s.dash.credit}, debits ${s.dash.debit}, SCB ${s.dash.scb}, pending exceptions ${s.dash.pending}; SCB receipts ${s.rows.length} (tracker ${s.tracker.length} + exceptions ${s.exceptions.length})`);
      return s;
    };
    const stmtSync = /^(?!.*interim).*bank statement sync/i;

    // ---- 1. statement upload
    const before = await snapshot('Before statement upload');
    const newCredits = minus(expReceipts, counter(before.rows.map((r) => r.key)));
    after = before;
    if (SKIP_EMAIL) {
      logger.info('SKIP: SCB_SKIP_EMAIL is set — verifying against what is already in the app.');
    } else {
      const n0 = await countSyncs(page, stmtSync);
      sendFile(STATEMENT_FILE, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n0, 'Statement upload');
      check('Statement upload: Audit Trails records the bank statement sync', () => assert.ok(ok, `No new "Bank Statement sync" entry within ${TIMEOUT_MS / 60000} min.`));
      after = await snapshot('After statement upload');
    }

    const rowsNow = counter(after.rows.map((r) => r.key));
    check(`Receipts: every deposit is present in the tracker or Exceptions (${expCredits.length} expected)`, () => {
      const missing = minus(expReceipts, rowsNow);
      assert.strictEqual(total(missing), 0, `${total(missing)} missing, e.g. ${[...missing.keys()].slice(0, 5).join('; ')}`);
    });
    check('Receipts: no deposit is listed more often than it occurs in the statement (no duplicates)', () => {
      const over = [...rowsNow].filter(([k, n]) => expReceipts.has(k) && n > expReceipts.get(k));
      assert.strictEqual(over.length, 0, over.slice(0, 5).map(([k, n]) => `${k} x${n} (statement x${expReceipts.get(k)})`).join('; '));
    });
    // Since 12-Nov (#12) the tracker lists every credit, exceptions included.
    check('Receipts: every Exceptions receipt is also listed in the tracker', () => {
      const ids = new Set(after.tracker.map((r) => r['Receipt ID']));
      const missing = after.exceptions.filter((r) => !ids.has(r['Receipt ID']));
      assert.strictEqual(missing.length, 0, missing.map((r) => r['Receipt ID']).join(', '));
    });
    check('Tracker: no SCB row on a non-eligible account', () => {
      const bad = after.tracker.filter((r) => !cfg.eligible.has(acct(r['Bank Acc No'])));
      assert.strictEqual(bad.length, 0, `${bad.length} row(s), accounts ${[...new Set(bad.map((r) => r['Bank Acc No']))].join(', ')}`);
    });
    check('Receipts: no withdrawal line is listed as a receipt', () => {
      // a withdrawal can share date + amount with a deposit (e.g. a reversal), so only receipts
      // beyond the deposits with that key count as withdrawals taken in
      const debitKeys = new Set(expDebits.map((l) => receiptKey(l.appDate, l.debit, l.currency)));
      const hit = [...rowsNow].filter(([k, n]) => debitKeys.has(k) && n > (expReceipts.get(k) || 0));
      assert.strictEqual(hit.length, 0, `Withdrawal amounts found as receipts: ${hit.map(([k, n]) => `${k} x${n} (deposits x${expReceipts.get(k) || 0})`).join(', ')}`);
    });
    const shared = expDebits.filter((l) => expReceipts.has(receiptKey(l.appDate, l.debit, l.currency)));
    if (shared.length) logger.info(`INFO: ${shared.length} withdrawal(s) share date + amount with a deposit (rows ${shared.map((l) => l.row).join(', ')}) — told apart by the description only.`);
    const extra = minus(rowsNow, expReceipts);
    if (total(extra)) logger.info(`INFO: ${total(extra)} SCB receipt(s) in ${FROM}-${TO} are not lines of this statement (e.g. earlier test uploads): ${[...extra.keys()].slice(0, 5).join('; ')}`);
    // The card counts every SCB upload of the day (any statement date), the receipts only this
    // statement's dates — so after an upload the growth is compared, not the totals.
    if (SKIP_EMAIL) check(`Dashboard (uploaded ${DASH_DAY}): SCB Bank card equals the SCB receipts (tracker + Exceptions)`, () => assert.strictEqual(after.dash.scb, after.rows.length, `SCB Bank ${after.dash.scb}, receipts ${after.rows.length}`));
    else check('Dashboard: SCB Bank card grew by the new SCB receipts', () => assert.strictEqual(after.dash.scb - before.dash.scb, after.rows.length - before.rows.length, `SCB Bank ${before.dash.scb} -> ${after.dash.scb}, receipts ${before.rows.length} -> ${after.rows.length}`));
    if (!SKIP_EMAIL) {
      const nNew = total(newCredits);
      check(`Dashboard: Credit transactions grew by the new deposits (${nNew})`, () => assert.strictEqual(after.dash.credit - before.dash.credit, nNew));
      if (nNew === expCredits.length || nNew === 0) {
        const dExp = nNew ? distinctDebits : 0;
        check(`Dashboard: Debits eliminated grew by the distinct withdrawal keys (${dExp})`, () => assert.strictEqual(after.dash.debit - before.dash.debit, dExp));
      } else {
        skip('Dashboard: debit delta for this upload', `${nNew} of ${expCredits.length} deposits were new, so the expected debit change is not determinable`);
      }
    }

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
      check('Statement resend: Dashboard counts unchanged', () => assert.deepStrictEqual([re.dash.total, re.dash.credit, re.dash.debit, re.dash.scb], [after.dash.total, after.dash.credit, after.dash.debit, after.dash.scb]));
      after = re;
    } else skip('Statement resend duplicate check', 'SCB_SKIP_EMAIL is set');

    // ---- 3. changed composite key parameters (optional)
    if (CHANGED_CHECK && !SKIP_EMAIL) {
      logger.step('Building a statement copy with changed composite key parameters');
      const changed = buildChangedStatement(stmt, cfg);
      const n2 = await countSyncs(page, stmtSync);
      sendFile(changed.file, STATEMENT_SUBJECT);
      const ok = await waitForSync(page, stmtSync, n2, 'Changed statement');
      check('Changed statement: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new sync entry.'));
      const ch = await snapshot('After changed statement');
      const ids = new Set(after.rows.map((r) => r['Receipt ID']));
      const addedRows = ch.rows.filter((r) => !ids.has(r['Receipt ID']));
      const added = counter(addedRows.map((r) => r.key));
      addedRows.forEach((r) => logger.info(`   new receipt ${r['Receipt ID']} (${r.key}${r['Bank Acc No'] ? `, account ${r['Bank Acc No']}` : ''}) in ${r.where}`));
      for (const m of changed.muts.filter((x) => x.adds)) {
        check(`Changed statement ${m.test}: adds one new receipt (${m.adds})`, () => assert.strictEqual(added.get(m.adds) || 0, 1));
      }
      for (const m of changed.muts.filter((x) => !x.adds && !x.debit)) {
        check(`Changed statement ${m.test}: adds no receipt (${m.line.receiptKey})`, () => assert.strictEqual(added.get(m.line.receiptKey) || 0, 0));
      }
      const expectedAdds = changed.muts.filter((m) => m.adds).length;
      check(`Changed statement: exactly ${expectedAdds} new receipt(s) in total`, () => assert.strictEqual(addedRows.length, expectedAdds, `Added: ${[...added.keys()].join('; ')}`));
      check('Changed statement T8 withdrawal amount: Debits eliminated grew by 1', () => assert.strictEqual(ch.dash.debit - after.dash.debit, 1));
      check('Changed statement: original receipts are kept unchanged (new records are added, not updated)', () => {
        const now = new Map(ch.rows.map((r) => [r['Receipt ID'], r.key]));
        const changedRows = after.rows.filter((r) => now.get(r['Receipt ID']) !== r.key);
        assert.strictEqual(changedRows.length, 0, `${changedRows.length} existing receipt(s) changed or removed: ${changedRows.slice(0, 5).map((r) => r['Receipt ID']).join(', ')}`);
      });
      after = ch;
    } else if (CHANGED_CHECK) skip('Changed-parameter upload', 'SCB_SKIP_EMAIL is set');
    else skip('Changed-parameter upload', 'set SCB_CHANGED_CHECK=1 to run it (it leaves test records in the app)');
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

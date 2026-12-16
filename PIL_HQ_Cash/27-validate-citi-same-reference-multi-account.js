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
 * CITI composite key — same bank reference and multi-account statements:
 *
 *   "Lines with the same bank reference but a different transaction date are not duplicates.
 *    A statement with several accounts (SCB, Citi) creates several composite keys."
 *
 *   1. Parse the CITI statement ("CITI USD 2026.xls"; key Account Number + Account Currency +
 *      Statement Date + Bank Reference + Debit + Credit) and list the natural cases: one bank
 *      reference on several dates, and one bank reference on several accounts.
 *   2. Verify in the app that every natural-case credit is its own receipt (tracker + Exceptions).
 *   3. Send a copy with appended test lines (subject "AR Cash App"):
 *        S1 credit copied, same reference + amount, other statement date   -> 1 new receipt
 *        S2 credit copied, same reference + date + amount, other eligible
 *           account (same currency)                                        -> 1 new receipt
 *        S3 credit copied exactly                                          -> no receipt (duplicate)
 *        S4 debit copied, same reference + amount, other statement date    -> Debits eliminated +1
 *        S5 credit copied, description changed only (not in the key)       -> no receipt
 *      and verify the receipts and Dashboard deltas. Leaves the S1 / S2 / S4 test records in the app.
 *
 * Run with: node 27-validate-citi-same-reference-multi-account.js
 * Env overrides:
 *   CITI_STATEMENT_FILE      default: "CITI USD 2026.xls" in cwd
 *   CITI_COMPOSITE_ID_FILE   default: "BANK STATEMENT - Composite ID.xlsx" in cwd
 *   SR_SKIP_EMAIL            set to send nothing (natural cases only)
 *   SEED_CC                  default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   SR_TIMEOUT_MS / SR_SETTLE_MS   default: 900000 / 90000
 */

const STATEMENT_FILE = path.resolve(process.cwd(), process.env.CITI_STATEMENT_FILE || 'CITI USD 2026.xls');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.CITI_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.SR_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.SR_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const SKIP_EMAIL = /^(1|true)$/i.test(process.env.SR_SKIP_EMAIL || '');
const HEADED = /^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `citi-same-ref-${fileTimestamp()}`);

const results = [];
const check = createCheck(__filename, results);

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const counter = (items) => items.reduce((m, k) => m.set(k, (m.get(k) || 0) + 1), new Map());
/** "11/02/2026" (CITI, MM/DD/YYYY) -> the app's "02/Nov/2026". */
const toAppDate = (v) => { const m = String(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[2].padStart(2, '0')}/${MONTHS[Number(m[1]) - 1]}/${m[3]}` : String(v); };
const appDateValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return new Date(Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd))); };
const receiptKey = (date, amount, currency) => `${date}|${fmtAmt(amount)}|${currency}`;
const isCiti = (bank) => /citi/i.test(bank || '');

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
async function readCompositeId(file) {
  const rows = await readRows(file);
  const cfg = { fields: [], eligible: new Set() };
  let section = null;
  rows.forEach((v) => {
    if (!v) return;
    const a = str(v[1]); const b = str(v[2]);
    if (/^interim statement$/i.test(a)) section = 'interim';
    else if (/^citi bank - composite id$/i.test(a)) section = section === 'interim' ? 'interim' : 'statement';
    else if (/^eligible account$/i.test(b) && /^\d+$/.test(a)) cfg.eligible.add(a);
    else if (a && !/^\d+$/.test(a) && section === 'statement') cfg.fields.push(a);
  });
  if (!cfg.fields.length || !cfg.eligible.size) throw new Error(`Could not read the CITI composite ID / eligible accounts from ${file}.`);
  return cfg;
}

/** CITI statement (.xls through Excel) -> transaction lines with the composite key. */
async function parseStatement(file, cfg) {
  const xlsx = path.join(WORK_DIR, `${path.basename(file, path.extname(file))}-${Date.now()}.xlsx`);
  runExcel(`$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)\n$wb.SaveAs(${psq(xlsx)}, 51)\n$wb.Close($false)`);
  const rows = await readRows(xlsx);
  const headerRow = rows.findIndex((v) => v && str(v[3]) === 'Account Number');
  if (headerRow < 0) throw new Error(`No "Account Number" header row in ${file}.`);
  const headers = rows[headerRow].map(str);
  const col = (name) => headers.indexOf(name);
  const keyCols = cfg.fields.map((f) => {
    const c = headers.findIndex((h) => norm(h) === norm(f)) >= 0 ? headers.findIndex((h) => norm(h) === norm(f)) : headers.findIndex((h) => norm(h).startsWith(norm(f)));
    if (c < 1) throw new Error(`Composite ID field "${f}" has no matching column.`);
    return { label: f, column: c };
  });
  const lines = [];
  let lastRow = headerRow;
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (v && v.some((x) => str(x))) lastRow = n;
    const dc = v ? str(v[col('Debit / Credit')]) : '';
    if (!['C', 'D'].includes(dc)) continue;
    const line = {
      row: n, account: str(v[col('Account Number')]), currency: str(v[col('Account Currency')]),
      statementDate: str(v[col('Statement Date')]), bankReference: str(v[col('Bank Reference')]),
      description: str(v[col('Transaction Description')]), direction: dc,
      debit: money(v[col('Transaction Amount - Debit')]), credit: money(v[col('Transaction Amount - Credit')]),
    };
    line.appDate = toAppDate(line.statementDate);
    line.key = keyCols.map((k) => (/amount|debit|credit/i.test(k.label) ? fmtAmt(money(v[k.column])) : str(v[k.column]))).join('|');
    line.eligible = cfg.eligible.has(line.account);
    line.receiptKey = receiptKey(line.appDate, line.credit, line.currency);
    lines.push(line);
  }
  return { lines, headers, lastRow, file };
}

// ---------------------------------------------------------------- app readers
// Re-checked 2026-11-30: the date filter is back on the bank statement date (02/Nov-06/Nov lists those
// lines), but a range without statements falls back to other data (today lists everything). Reads use
// one window from the statement's first date up to today: it holds this statement's lines whichever
// date the app filters on, and the Dashboard is compared with tracker / Exceptions rows of that window.
async function readDashboard(page, day) {
  const dashboard = new DashboardPage(page);
  await dashboard.gotoArModule();
  // `day` is the first statement date: read FROM - today (see the note above); "CITI Bank" is the Bank filter now.
  await dashboard.applyDateFilter(day, windowEnd());
  await page.waitForTimeout(2000);
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const val = (re) => { const s = stats.find((t) => re.test(t)); const m = s && s.match(/(\d[\d,]*)\s*$/); return m ? Number(m[1].replace(/,/g, '')) : null; };
  return { total: val(/^total bank transactions/i), credit: val(/^credit transactions/i), debit: val(/^debits eliminated/i), citi: await bankCredit(page, 'CITI') };
}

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
    if (!o['Receipt ID'] || !isCiti(o['Bank Name'])) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    const amount = amt ? money(amt[1]) : 0; const currency = (amt && amt[2]) || o.Currency;
    rows.push({ id: o['Receipt ID'], where: 'Tracker', account: o['Bank Acc No'], date: o['Bank Statement Date'], amount, currency, key: receiptKey(o['Bank Statement Date'], amount, currency) });
  });
  return rows;
}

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
      if (!o.Receipt || !isCiti(o['Bank Name'])) return;
      const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      const amount = amt ? money(amt[1]) : 0; const currency = amt && amt[2];
      rows.push({ id: o.Receipt, where: 'Exceptions', account: '', date: o['Bank Statement Date'], amount, currency, key: receiptKey(o['Bank Statement Date'], amount, currency) });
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

// ---------------------------------------------------------------- test copy
/** Copy of the statement with S1-S5 appended below the last row (each a copy of an existing line). */
function buildTestStatement(stmt, cfg) {
  const c = (name) => stmt.headers.indexOf(name);
  const keys = counter(stmt.lines.map((l) => l.receiptKey));
  const dates = [...new Set(stmt.lines.map((l) => l.statementDate))].sort();
  const otherDate = (d) => dates.find((x) => x !== d);
  const candidates = stmt.lines.filter((l) => l.eligible && l.direction === 'C' && keys.get(l.receiptKey) === 1 && !/interest/i.test(l.description));
  const used = new Set();
  const take = (pred) => { const l = candidates.find((x) => !used.has(x.row) && pred(x)); if (l) used.add(l.row); return l; };
  const s1 = take((l) => dates.some((d) => d !== l.statementDate && !keys.has(receiptKey(toAppDate(d), l.credit, l.currency))));
  const s1Date = dates.find((d) => d !== s1.statementDate && !keys.has(receiptKey(toAppDate(d), s1.credit, s1.currency)));
  const s2 = take((l) => [...cfg.eligible].some((a) => a !== l.account && stmt.lines.some((x) => x.account === a && x.currency === l.currency)));
  const s2Account = [...cfg.eligible].find((a) => a !== s2.account && stmt.lines.some((x) => x.account === a && x.currency === s2.currency));
  const s3 = take(() => true);
  const s5 = take(() => true);
  // a debit whose reference already repeats on another date is the closest to the rule
  const refDates = new Map();
  stmt.lines.forEach((l) => refDates.set(l.bankReference, new Set([...(refDates.get(l.bankReference) || []), l.statementDate])));
  const s4 = stmt.lines.find((l) => l.eligible && l.direction === 'D' && refDates.get(l.bankReference).size > 1) || stmt.lines.find((l) => l.eligible && l.direction === 'D');
  const s4Date = dates.find((d) => !refDates.get(s4.bankReference).has(d)) || otherDate(s4.statementDate);
  const cases = [
    { id: 'S1', why: 'same bank reference + amount, other statement date', line: s1, cells: [['Statement Date', s1Date]], adds: receiptKey(toAppDate(s1Date), s1.credit, s1.currency) },
    { id: 'S2', why: `same bank reference + date + amount, other eligible account (${s2Account})`, line: s2, cells: [['Account Number', s2Account]], adds: s2.receiptKey },
    { id: 'S3', why: 'exact copy of an existing line (true duplicate)', line: s3, cells: [], adds: null },
    { id: 'S4', why: `debit, same bank reference ${s4.bankReference} + amount, other statement date (${s4Date})`, line: s4, cells: [['Statement Date', s4Date]], adds: null, debit: true },
    { id: 'S5', why: 'description changed only (not in the key)', line: s5, cells: [['Transaction Description', `${s5.description} TEST`]], adds: null },
  ];
  const out = path.join(WORK_DIR, `${path.basename(stmt.file, path.extname(stmt.file))} - same reference test.xls`);
  const ps = [`$wb = $x.Workbooks.Open(${psq(stmt.file)}, 0, $true)`, '$s = $wb.Worksheets.Item(1)'];
  cases.forEach((t, i) => {
    t.newRow = stmt.lastRow + 1 + i;
    ps.push(`[void]$s.Rows(${t.line.row}).Copy($s.Rows(${t.newRow}))`);
    t.cells.forEach(([name, value]) => ps.push(`$s.Cells.Item(${t.newRow}, ${c(name)}).NumberFormat = '@'; $s.Cells.Item(${t.newRow}, ${c(name)}).Value2 = ${psq(value)}`));
  });
  ps.push(`$wb.SaveAs(${psq(out)}, 56)`, '$wb.Close($false)');
  runExcel(ps.join('\n'));
  cases.forEach((t) => logger.info(`   ${t.id}: copy of row ${t.line.row} (${t.line.account} ${t.line.currency} ${t.line.statementDate} ref ${t.line.bankReference} ${fmtAmt(t.line.credit || t.line.debit)}) as row ${t.newRow}${t.cells.length ? `, ${t.cells.map(([n, v]) => `${n} -> ${String(v).slice(-24)}`).join(', ')}` : ', unchanged'}`));
  return { file: out, cases };
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ stmt, natural, test, snapshots, results, startedAt, finishedAt }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'citi-same-reference');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `citi-same-reference-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 55 }, { header: 'Value', key: 'v', width: 100 }];
  s.addRows([
    { m: 'Statement file', v: stmt.file },
    { m: 'Rule', v: 'Same bank reference on a different date is not a duplicate; each account in a statement has its own composite keys' },
    { m: 'Eligible lines / accounts', v: `${stmt.lines.filter((l) => l.eligible).length} / ${[...new Set(stmt.lines.filter((l) => l.eligible).map((l) => `${l.account} ${l.currency}`))].join(', ')}` },
    { m: 'Bank references on several dates / on several accounts', v: `${natural.multiDate.length} / ${natural.multiAccount.length}` },
    { m: 'Emails sent this run', v: SKIP_EMAIL ? 'No (SR_SKIP_EMAIL set)' : 'Yes' },
    { m: 'Started', v: startedAt.toISOString() },
    { m: 'Finished', v: finishedAt.toISOString() },
    { m: 'Checks run / failed', v: `${results.length} / ${failed.length}` },
    { m: 'Overall result', v: failed.length ? 'FAIL' : 'PASS' },
  ]);
  bold(s);
  const k = wb.addWorksheet('Checks');
  k.columns = [{ header: '#', key: 'n', width: 5 }, { header: 'Status', key: 's', width: 10 }, { header: 'Check', key: 'l', width: 100 }, { header: 'Detail', key: 'e', width: 100 }];
  results.forEach((r, i) => k.addRow({ n: i + 1, s: r.status, l: r.label, e: r.error || '' }));
  bold(k);
  const n = wb.addWorksheet('Natural cases');
  n.columns = [['Case', 'case', 18], ['Bank Reference', 'bankReference', 20], ['Row', 'row', 7], ['Account', 'account', 12], ['Ccy', 'currency', 5], ['Statement Date', 'statementDate', 13], ['D/C', 'direction', 5], ['Debit', 'debit', 12], ['Credit', 'credit', 14], ['Description', 'description', 30], ['In app', 'found', 14]].map(([header, key, width]) => ({ header, key, width }));
  [...natural.multiDate.map((l) => ({ ...l, case: 'Several dates' })), ...natural.multiAccount.map((l) => ({ ...l, case: 'Several accounts' }))].forEach((l) => n.addRow(l));
  bold(n);
  if (test) {
    const t = wb.addWorksheet('Test lines');
    t.columns = [['Case', 'id', 6], ['Why', 'why', 60], ['Copied row', 'src', 10], ['New row', 'newRow', 9], ['Change', 'change', 40], ['Expected', 'exp', 22], ['Actual', 'act', 40]].map(([header, key, width]) => ({ header, key, width }));
    test.cases.forEach((c) => t.addRow({ id: c.id, why: c.why, src: c.line.row, newRow: c.newRow, change: c.cells.map(([a, b]) => `${a} -> ${b}`).join(', ') || 'none', exp: c.adds ? '1 new receipt' : c.debit ? 'Debits eliminated +1' : 'no new receipt', act: c.actual || '' }));
    bold(t);
  }
  const snap = wb.addWorksheet('Snapshots');
  snap.columns = [['Step', 'step', 32], ['Total', 'total', 8], ['Credit', 'credit', 8], ['Debits', 'debit', 8], ['CITI Bank', 'citi', 10], ['CITI receipts', 'rows', 14]].map(([header, key, width]) => ({ header, key, width }));
  snapshots.forEach((x) => snap.addRow({ step: x.step, ...x.dash, rows: x.rows.length }));
  bold(snap);
  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let stmt; let cfg; let test = null;
  const snapshots = [];
  try {
    logger.step('Reading the CITI composite ID parameters and the statement');
    cfg = await readCompositeId(COMPOSITE_ID_FILE);
    logger.info(`Key: ${cfg.fields.join(' + ')}; eligible accounts ${[...cfg.eligible].join(', ')}`);
    stmt = await parseStatement(STATEMENT_FILE, cfg);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }
  const el = stmt.lines.filter((l) => l.eligible);
  const byRef = new Map();
  el.forEach((l) => { if (!byRef.has(l.bankReference)) byRef.set(l.bankReference, []); byRef.get(l.bankReference).push(l); });
  const natural = {
    multiDate: [...byRef.values()].filter((g) => new Set(g.map((l) => l.statementDate)).size > 1).flat(),
    multiAccount: [...byRef.values()].filter((g) => new Set(g.map((l) => l.account)).size > 1).flat(),
  };
  logger.info(`Statement: ${el.length} eligible line(s) on ${new Set(el.map((l) => l.account)).size} account(s); ${new Set(natural.multiDate.map((l) => l.bankReference)).size} bank reference(s) on several dates, ${new Set(natural.multiAccount.map((l) => l.bankReference)).size} on several accounts.`);
  [...natural.multiDate, ...natural.multiAccount].forEach((l) => logger.info(`   ref ${l.bankReference}: row ${l.row} ${l.account} ${l.currency} ${l.statementDate} ${l.direction} ${fmtAmt(l.credit || l.debit)}`));
  // Identical lines in the file share a key (one receipt for them) — logged, not failed.
  const dupKeys = [...counter(el.map((l) => l.key))].filter(([, n]) => n > 1);
  if (dupKeys.length) logger.info(`INFO: ${dupKeys.length} composite key(s) appear on identical lines (${dupKeys.map(([k, n]) => `${k} x${n}`).join('; ')}) — one receipt is expected for each.`);
  check('File: lines on different accounts get different composite keys (several accounts -> several keys)', () => {
    const byKey = new Map();
    el.forEach((l) => { const a = byKey.get(l.key) || new Set(); a.add(l.account); byKey.set(l.key, a); });
    const shared = [...byKey].filter(([, a]) => a.size > 1);
    assert.strictEqual(shared.length, 0, shared.map(([k]) => k).join('; '));
  });
  check('File: lines sharing a bank reference on different dates have different composite keys', () => {
    const groups = [...byRef.values()].filter((g) => new Set(g.map((l) => l.statementDate)).size > 1);
    assert.ok(groups.length, 'no bank reference repeats on another date in this statement');
    groups.forEach((g) => assert.strictEqual(new Set(g.map((l) => l.key)).size, g.length, `ref ${g[0].bankReference}`));
  });
  check('File: lines sharing a bank reference on different accounts have different composite keys', () => {
    const groups = [...byRef.values()].filter((g) => new Set(g.map((l) => l.account)).size > 1);
    assert.ok(groups.length, 'no bank reference repeats on another account in this statement');
    groups.forEach((g) => assert.strictEqual(new Set(g.map((l) => l.key)).size, g.length, `ref ${g[0].bankReference}`));
  });

  const dates = [...new Set(stmt.lines.map((l) => l.appDate))].sort((a, b) => appDateValue(a) - appDateValue(b));
  const [FROM, TO] = [dates[0], dates[dates.length - 1]];
  const DASH_DAY = FROM; // Dashboard window FROM - today (readDashboard)
  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
    const snapshot = async (step) => {
      const s = { step, dash: await readDashboard(page, DASH_DAY) };
      s.rows = mergeReceipts(await readTracker(page, FROM, TO), await readExceptions(page, FROM, TO)); // each receipt once (12-Nov #12)
      snapshots.push(s);
      logger.info(`${step}: Dashboard (${DASH_DAY}) total ${s.dash.total}, credit ${s.dash.credit}, debits ${s.dash.debit}, CITI ${s.dash.citi}; CITI receipts ${FROM}-${TO}: ${s.rows.length}`);
      return s;
    };
    const before = await snapshot('Before');
    const have = counter(before.rows.map((r) => r.key));
    const pool = new Map(have);
    [...natural.multiDate, ...natural.multiAccount].filter((l) => l.direction === 'C').forEach((l) => {
      const n = pool.get(l.receiptKey) || 0;
      l.found = n ? 'Yes' : 'NOT FOUND';
      if (n) pool.set(l.receiptKey, n - 1);
    });
    natural.multiDate.filter((l) => l.direction === 'D').forEach((l) => { l.found = 'debit (Dashboard only)'; });
    check('App: every credit of a bank reference used on several dates is its own receipt', () => {
      const miss = natural.multiDate.filter((l) => l.direction === 'C' && l.found !== 'Yes');
      assert.strictEqual(miss.length, 0, miss.map((l) => `row ${l.row} ${l.receiptKey}`).join('; '));
    });
    check('App: every credit of a bank reference used on several accounts is its own receipt', () => {
      const miss = natural.multiAccount.filter((l) => l.direction === 'C' && l.found !== 'Yes');
      assert.strictEqual(miss.length, 0, miss.map((l) => `row ${l.row} ${l.receiptKey}`).join('; '));
    });

    if (!SKIP_EMAIL) {
      logger.step('Building the statement copy with the appended same-reference test lines');
      test = buildTestStatement(stmt, cfg);
      const stmtSync = /^(?!.*interim).*bank statement sync/i;
      const n0 = await countSyncs(page, stmtSync);
      sendFile(test.file, 'AR Cash App');
      const ok = await waitForSync(page, stmtSync, n0, 'Test statement');
      check('Test statement: Audit Trails records the bank statement sync', () => assert.ok(ok, 'No new "Bank Statement sync" entry.'));
      const after = await snapshot('After test statement');
      const ids = new Set(before.rows.map((r) => r.id));
      const addedRows = after.rows.filter((r) => !ids.has(r.id));
      const added = counter(addedRows.map((r) => r.key));
      addedRows.forEach((r) => logger.info(`   new receipt ${r.id} (${r.key}${r.account ? `, account ${r.account}` : ''}) in ${r.where}`));
      for (const t of test.cases) {
        if (t.adds) {
          t.actual = `${added.get(t.adds) || 0} new receipt(s) ${t.adds}`;
          check(`${t.id} (${t.why}): adds one new receipt`, () => assert.strictEqual(added.get(t.adds) || 0, 1, t.actual));
        } else if (!t.debit) {
          t.actual = `${added.get(t.line.receiptKey) || 0} new receipt(s) ${t.line.receiptKey}`;
          check(`${t.id} (${t.why}): adds no receipt`, () => assert.strictEqual(added.get(t.line.receiptKey) || 0, 0, t.actual));
        }
      }
      const expectedAdds = test.cases.filter((t) => t.adds).length;
      check(`Test statement: exactly ${expectedAdds} new receipt(s)`, () => assert.strictEqual(addedRows.length, expectedAdds, [...added.keys()].join('; ')));
      const s4 = test.cases.find((t) => t.debit);
      s4.actual = `Debits eliminated ${before.dash.debit} -> ${after.dash.debit}`;
      check(`${s4.id} (${s4.why}): Debits eliminated grew by 1`, () => assert.strictEqual(after.dash.debit - before.dash.debit, 1, s4.actual));
      check(`Dashboard: CITI Bank grew by ${expectedAdds} and Total bank transactions by ${expectedAdds + 1}`, () => {
        assert.strictEqual(after.dash.citi - before.dash.citi, expectedAdds, `CITI ${before.dash.citi} -> ${after.dash.citi}`);
        assert.strictEqual(after.dash.total - before.dash.total, expectedAdds + 1, `total ${before.dash.total} -> ${after.dash.total}`);
      });
      check('Original receipts are unchanged', () => {
        const now = new Map(after.rows.map((r) => [r.id, r.key]));
        const changed = before.rows.filter((r) => now.get(r.id) !== r.key);
        assert.strictEqual(changed.length, 0, `${changed.length} changed or removed`);
      });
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
  const reportPath = await writeExcelReport({ stmt, natural, test, snapshots, results, startedAt, finishedAt: new Date() });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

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
const { today, daysAgo, fileTimestamp, fillDateInput } = require('./utils/dateUtils');
const { createCheck } = require('./utils/knownCheckDefect');
const logger = require('./utils/logger');
const { windowEnd, normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow, countAuditEntries, bankCredit, readTiles, mergeReceipts } = require('./utils/appCompat');

/**
 * Interim bank statement -> pre-declaration -> AR ageing -> Cash Inflow Tracker:
 *
 *   An interim credit becomes a receipt in the Cash Inflow Tracker only when
 *     (1) its invoice / BL matches an open pre-declaration,
 *     (2) that invoice / BL is in the AR ageing, and
 *     (3) the ageing amount (column AL for USD invoices, AB otherwise) equals the
 *         pre-declaration Payment Amount.
 *
 *   Interim format: account number / currency at header level ("Account Id",
 *   "Debit (CCY)"), "Transaction date", separate Debit / Credit columns, opening /
 *   closing balance lines ignored, eligible-account check and composite key as in
 *   "BANK STATEMENT - Composite ID.xlsx" (interim section, per bank).
 *
 *   1. Parse the interim statement and the ageing; pick test lines automatically:
 *        P1 invoice, non-USD  pre-declaration = ageing (AB) = credit      -> added
 *        P2 BL only           pre-declaration = ageing (AB) = credit      -> added
 *        P3 USD invoice       pre-declaration = ageing (AL) = credit      -> added
 *        N1 amount mismatch   pre-declaration = credit + 20 (<> ageing)   -> not added
 *        N2 ageing <> bank    pre-declaration = credit (<> ageing)        -> not added
 *        N3 not in ageing     pre-declaration quotes a non-ageing ref     -> not added
 *      Lines with an ageing match but no pre-declaration are the control group
 *      (not added), as are lines on non-eligible accounts.
 *   2. Build one pre-declaration per case from the template and email them
 *      (subject "Pre-declaration"), then email the interim statement (subject
 *      "Interim Bank statement"). Both always carry the current date: the
 *      pre-declaration Payment Date, and every Transaction / Value / Statement
 *      date of the interim (sent as a copy under the same file name).
 *   3. Compare the receipts (tracker + Exceptions, all banks) before and after:
 *      exactly P1-P3 are new and sit in the Cash Inflow Tracker; then re-send the
 *      interim statement and verify nothing more is added.
 *
 * Run with: node 25-validate-interim-predeclaration-ageing-match.js
 * Env overrides:
 *   IP_INTERIM_FILE        default: "Interim Bank Statement_Nov10 (2).xlsx" in cwd
 *   IP_AGEING_FILE         default: "AR ageing.xlsx" in cwd
 *   IP_TEMPLATE_FILE       default: "Pre_Declaration_automatch (4) (1).xlsx" in cwd (pre-declaration template)
 *   IP_COMPOSITE_ID_FILE   default: "BANK STATEMENT - Composite ID.xlsx" in cwd
 *   IP_SEED_AGEING         set to email the ageing first ("Aging Report")
 *   IP_SKIP_EMAIL          set to only parse, pick the cases and build the pre-declarations
 *   IP_MODE=mismatch       run the mismatch scenarios M1-M6 instead of P1-P3 / N1-N3 (all must stay
 *                          Open on the Pre Declaration screen and add no receipt)
 *   IP_PREDECL_CHECK_ONLY  set to send nothing and only check the Pre Declaration screen
 *                          (matched cases closed, the others still Open) for today's cases
 *   SEED_CC                default: "anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com"
 *   IP_TIMEOUT_MS / IP_SETTLE_MS   default: 900000 / 90000
 */

const INTERIM_FILE = path.resolve(process.cwd(), process.env.IP_INTERIM_FILE || 'Interim Bank Statement_Nov10 (2).xlsx');
const AGEING_FILE = path.resolve(process.cwd(), process.env.IP_AGEING_FILE || 'AR ageing.xlsx');
const TEMPLATE_FILE = path.resolve(process.cwd(), process.env.IP_TEMPLATE_FILE || 'Pre_Declaration_automatch (4) (1).xlsx');
const COMPOSITE_ID_FILE = path.resolve(process.cwd(), process.env.IP_COMPOSITE_ID_FILE || 'BANK STATEMENT - Composite ID.xlsx');
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com,Pratham.mehra@yoda-tech.com';
const TIMEOUT_MS = Number(process.env.IP_TIMEOUT_MS) || 15 * 60 * 1000;
const SETTLE_MS = Number(process.env.IP_SETTLE_MS) || 90 * 1000;
const POLL_MS = 30 * 1000;
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SKIP_EMAIL = flag('IP_SKIP_EMAIL');
const SEED_AGEING = flag('IP_SEED_AGEING');
const PREDECL_CHECK_ONLY = flag('IP_PREDECL_CHECK_ONLY');
const MODE = /^mismatch$/i.test(process.env.IP_MODE || '') ? 'mismatch' : 'standard';
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const WORK_DIR = path.join(os.tmpdir(), `interim-predeclaration-${fileTimestamp()}`);
const OUT_DIR = path.resolve(process.cwd(), 'execution-results', 'interim-predeclaration');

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
const acct = (s) => String(s ?? '').replace(/\D/g, '').replace(/^0+/, '');
const tokens = (s) => [...new Set(String(s || '').toUpperCase().match(/[A-Z0-9]{6,}/g) || [])];
const toAppDate = (d) => (d instanceof Date ? `${String(d.getUTCDate()).padStart(2, '0')}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}` : str(d));
const amountKey = (amount, currency) => `${fmtAmt(amount)}|${currency}`;
const sameName = (a, b) => String(a || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === String(b || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function runExcel(scriptBody) {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const ps1 = path.join(WORK_DIR, `excel-${Date.now()}.ps1`);
  fs.writeFileSync(ps1, `$x = New-Object -ComObject Excel.Application\n$x.DisplayAlerts = $false\ntry {\n${scriptBody}\n} finally { $x.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($x) }\n`);
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Excel step failed: ${r.stderr || r.stdout}`);
}
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;
/** "10/Nov/2026" -> Excel serial date. */
const oaDateOf = (appDate) => { const [dd, mon, yyyy] = appDate.split('/'); return Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd)) / 86400000 + 25569; };

/**
 * Copy of the interim statement (same file name, in WORK_DIR) with every Transaction date,
 * Value date and Statement date set to the current date — interim statements are always
 * sent with today's date.
 */
async function buildCurrentDateInterim(file) {
  const rows = await readRows(file);
  const cells = [];
  let headers = null;
  rows.forEach((v, n) => {
    if (!v) return;
    if (str(v[1]) === 'BTC') { headers = v.map(str); return; }
    if (!headers || str(v[1]).startsWith('Report name') || str(v[1]).startsWith('Account:') || str(v[1]).startsWith('Company')) return;
    ['Transaction date', 'Value date', 'Statement date'].forEach((h) => {
      const c = headers.indexOf(h);
      if (c > 0 && v[c] instanceof Date) cells.push([n, c]);
    });
  });
  const dir = path.join(WORK_DIR, 'interim');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, path.basename(file));
  const serial = oaDateOf(today()).toFixed(0);
  runExcel([
    `$wb = $x.Workbooks.Open(${psq(file)}, 0, $true)`,
    '$s = $wb.Worksheets.Item(1)',
    ...cells.map(([r, c]) => `$s.Cells.Item(${r}, ${c}).Value2 = [double]${serial}`),
    `$wb.SaveAs(${psq(out)}, 51)`,
    '$wb.Close($false)',
  ].join('\n'));
  return { file: out, cells: cells.length };
}

async function readRows(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const rows = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, (row, n) => { rows[n] = row.values; });
  return rows;
}

// ---------------------------------------------------------------- sources
/** Per bank (CITI / DBS / SCB): eligible accounts and the interim composite key fields. */
async function readCompositeId(file) {
  const rows = await readRows(file);
  const banks = {};
  [[1, 'CITI'], [3, 'DBS'], [5, 'SCB']].forEach(([c, bank]) => {
    const cfg = { eligible: new Set(), interimFields: [] };
    let section = null;
    rows.forEach((v) => {
      if (!v) return;
      if (/^interim statement$/i.test(str(v[1]))) { section = 'interim-wait'; return; }
      const a = str(v[c]); const b = str(v[c + 1]);
      if (/bank - composite id$/i.test(a)) section = section === 'interim-wait' ? 'interim' : 'statement';
      else if (/^eligible/i.test(b) && /^[\d.E+]+$/i.test(a)) cfg.eligible.add(acct(String(Number(a))));
      else if (a && section === 'interim') cfg.interimFields.push({ label: a, level: b || 'Transaction level' });
    });
    banks[bank] = cfg;
  });
  if (!Object.values(banks).some((b) => b.eligible.size)) throw new Error(`No eligible accounts in ${file}.`);
  return banks;
}

/** AR ageing: invoice -> records, BL -> records; amount = AL for USD invoices, AB otherwise. */
async function readAgeing(file) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && str(v[17]) === 'Invoice Reference');
  if (headerRow < 0) throw new Error(`No "Invoice Reference" header (column Q) in ${file}.`);
  const AB = 28; const AL = 38;
  if (!/^outstanding amount/i.test(str(rows[headerRow][AB])) || !/^outstanding amount/i.test(str(rows[headerRow][AL]))) throw new Error(`Columns AB / AL of ${file} are not the outstanding amounts.`);
  const byInvoice = new Map(); const byBl = new Map();
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || !str(v[17])) continue;
    const currency = str(v[19]);
    const rec = { invoice: str(v[17]).toUpperCase(), bl: str(v[18]).toUpperCase(), customer: str(v[3]), currency, ab: money(v[AB]), al: money(v[AL]) };
    rec.amount = currency === 'USD' ? rec.al : rec.ab;
    rec.column = currency === 'USD' ? 'AL' : 'AB';
    if (!byInvoice.has(rec.invoice)) byInvoice.set(rec.invoice, []);
    byInvoice.get(rec.invoice).push(rec);
    if (rec.bl.length >= 6) { if (!byBl.has(rec.bl)) byBl.set(rec.bl, []); byBl.get(rec.bl).push(rec); }
  }
  return { byInvoice, byBl };
}

const bankOf = (name) => (/citi/i.test(name) ? 'CITI' : /dbs/i.test(name) ? 'DBS' : /standard chartered|scb/i.test(name) ? 'SCB' : 'OTHER');

/** Interim statement lines (all blocks), with eligibility, composite key and ageing references. */
async function parseInterim(file, banks, ageing) {
  const rows = await readRows(file);
  const lines = []; let balanceRows = 0;
  let account = null; let currency = null; let bankName = ''; let headers = null;
  rows.forEach((v, n) => {
    if (!v) return;
    const a = str(v[1]);
    if (a.startsWith('Account:')) { bankName = a.replace(/^Account:\s*\S+\s*/, ''); account = str(v[5]).replace(/^Account Id:\s*/i, ''); headers = null; return; }
    if (a === 'BTC') { headers = v.map(str); currency = (headers.find((h) => /^Debit \(/.test(h)) || '').replace(/^Debit \((\w+)\)$/, '$1'); return; }
    if (!headers || a.startsWith('Report name') || a.startsWith('Company')) return;
    const get = (h) => v[headers.findIndex((x) => x === h)];
    if (/^(opening|closing) balance$/i.test(str(get('Description'))) || /^(opening|closing) balance$/i.test(str(get('Complementary info')))) { balanceRows++; return; }
    const bank = bankOf(bankName);
    const cfg = banks[bank] || { eligible: new Set(), interimFields: [] };
    const line = {
      row: n, bank, bankName, account, currency,
      transactionDate: toAppDate(get('Transaction date')),
      statementDate: toAppDate(get('Statement date')),
      description: str(get('Description')),
      complementaryInfo: str(get('Complementary info')),
      reference: str(get('Reference')),
      otherReference: str(get('Other reference')),
      direction: str(get('Direction')),
      debit: money(get(`Debit (${currency})`)),
      credit: money(get(`Credit (${currency})`)),
    };
    if (!line.debit && !line.credit && !line.complementaryInfo) return;
    const values = { accountnumber: account, accountcurrency: currency, currency, statementdate: line.statementDate, transactiondate: line.transactionDate, complementaryinfo: line.complementaryInfo, otherreference: line.otherReference, debit: fmtAmt(line.debit), credit: fmtAmt(line.credit) };
    line.key = cfg.interimFields.map((f) => values[norm(f.label)] ?? '').join('|');
    line.eligible = cfg.eligible.has(acct(account));
    const toks = tokens(`${line.description} ${line.complementaryInfo} ${line.reference} ${line.otherReference}`);
    line.tokens = toks;
    line.invoiceRefs = toks.filter((t) => ageing.byInvoice.has(t));
    line.blRefs = toks.filter((t) => ageing.byBl.has(t) && !line.invoiceRefs.includes(t));
    line.ageing = line.invoiceRefs.length ? line.invoiceRefs.flatMap((i) => ageing.byInvoice.get(i)) : line.blRefs.flatMap((b) => ageing.byBl.get(b));
    line.ageingAmount = Math.round(line.ageing.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    line.amountKey = amountKey(line.credit, currency);
    lines.push(line);
  });
  return { lines, balanceRows, file };
}

// ---------------------------------------------------------------- test cases
/** Picks the P / N cases from the eligible credits; amounts are kept distinct so every outcome is identifiable. */
function pickCases(interim) {
  const credits = interim.lines.filter((l) => l.eligible && l.credit > 0);
  const amountCount = new Map();
  interim.lines.forEach((l) => amountCount.set(l.amountKey, (amountCount.get(l.amountKey) || 0) + 1));
  const used = new Set();
  const free = (l) => !used.has(l.row) && amountCount.get(l.amountKey) === 1;
  const oneCustomer = (l) => new Set(l.ageing.map((r) => r.customer)).size === 1;
  const take = (pred) => { const l = credits.find((x) => free(x) && pred(x)); if (l) used.add(l.row); return l; };
  const agree = (l) => l.ageing.length && oneCustomer(l) && l.ageingAmount === l.credit;
  const cases = [];
  const add = (id, line, detail, amount, expectAdded, why) => { if (line) cases.push({ id, line, detail, amount, currency: line.currency, keys: [line.amountKey], expectAdded, why }); else logger.info(`INFO: no interim line suits case ${id} — skipped.`); };
  const p1 = take((l) => l.invoiceRefs.length && agree(l) && l.ageing[0].currency !== 'USD');
  add('P1', p1, p1 && p1.invoiceRefs.join(', '), p1 && p1.credit, true, 'invoice in pre-declaration and ageing; ageing AB = pre-declaration amount');
  const p2 = take((l) => !l.invoiceRefs.length && l.blRefs.length && agree(l));
  add('P2', p2, p2 && p2.blRefs.join(', '), p2 && p2.credit, true, 'BL only; BL in ageing; ageing AB = pre-declaration amount');
  const p3 = take((l) => l.invoiceRefs.length && agree(l) && l.ageing[0].currency === 'USD');
  add('P3', p3, p3 && p3.invoiceRefs.join(', '), p3 && p3.credit, true, 'USD invoice; ageing AL = pre-declaration amount');
  const n1 = take((l) => (l.invoiceRefs.length || l.blRefs.length) && agree(l));
  add('N1', n1, n1 && [...n1.invoiceRefs, ...n1.blRefs].join(', '), n1 && Math.round((n1.credit + 20) * 100) / 100, false, 'pre-declaration amount differs from the ageing amount');
  const n2 = take((l) => l.ageing.length && oneCustomer(l) && l.ageingAmount !== l.credit && l.currency === l.ageing[0].currency);
  add('N2', n2, n2 && [...n2.invoiceRefs, ...n2.blRefs].join(', '), n2 && n2.credit, false, 'pre-declaration = bank credit, but the ageing amount differs');
  const n3 = take((l) => !l.ageing.length && l.tokens.some((t) => /^[A-Z0-9]{8,}$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t)));
  add('N3', n3, n3 && n3.tokens.find((t) => /^[A-Z0-9]{8,}$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t)), n3 && n3.credit, false, 'invoice / BL not in the ageing');
  const control = credits.filter((l) => !used.has(l.row) && l.ageing.length && free(l));
  return { cases, control };
}

/**
 * IP_MODE=mismatch: the pre-declaration invoice / BL does not line up with the interim and / or the
 * ageing, so every pre-declaration must stay Open on the Pre Declaration screen and add no receipt.
 * Interim lines and amounts of the standard P / N cases are avoided, so screen rows stay identifiable.
 *   M1 ageing invoice, not in the interim        M4 interim reference, not in the ageing
 *   M2 ageing BL, not in the interim             M5 interim + ageing invoice and amount, other currency
 *   M3 invoice in neither                        M6 other ageing invoice at an interim line's amount
 */
function pickMismatchCases(interim, ageing) {
  const standard = pickCases(interim).cases;
  const usedRows = new Set(standard.map((c) => c.line.row));
  const usedAmounts = new Set(standard.map((c) => fmtAmt(c.amount)));
  const interimTokens = new Set(interim.lines.flatMap((l) => l.tokens));
  const interimAmounts = new Set(interim.lines.map((l) => fmtAmt(l.credit || l.debit)));
  const amountCount = new Map();
  interim.lines.forEach((l) => amountCount.set(l.amountKey, (amountCount.get(l.amountKey) || 0) + 1));
  const credits = interim.lines.filter((l) => l.eligible && l.credit > 0 && !usedRows.has(l.row) && !usedAmounts.has(fmtAmt(l.credit)) && amountCount.get(l.amountKey) === 1);
  const base = interim.lines.find((l) => l.eligible && l.bank === 'DBS') || credits[0];
  const pickedRows = new Set(); const pickedInvoices = new Set();
  const takeLine = (pred) => { const l = credits.find((x) => !pickedRows.has(x.row) && pred(x)); if (l) pickedRows.add(l.row); return l; };
  const agree = (l) => l.ageing.length && new Set(l.ageing.map((r) => r.customer)).size === 1 && l.ageingAmount === l.credit;
  // ageing records that appear nowhere in the interim, SGD, positive, one invoice per BL
  const outside = [...ageing.byInvoice.values()].filter((recs) => recs.length === 1).map((recs) => recs[0])
    .filter((r) => r.currency === 'SGD' && r.amount > 0 && /^SG\d{7}$/.test(r.invoice) && !interimTokens.has(r.invoice) && !interimTokens.has(r.bl)
      && !interimAmounts.has(fmtAmt(r.amount)) && !usedAmounts.has(fmtAmt(r.amount)));
  const takeAgeing = (pred) => { const r = outside.find((x) => !pickedInvoices.has(x.invoice) && pred(x)); if (r) pickedInvoices.add(r.invoice); return r; };
  const synthetic = (recs) => ({ row: '—', bank: base.bank, bankName: base.bankName, account: base.account, currency: base.currency, credit: 0, transactionDate: today(), statementDate: today(), reference: '', otherReference: '', ageing: recs, ageingAmount: Math.round(recs.reduce((s, r) => s + r.amount, 0) * 100) / 100 });
  const cases = [];
  const add = (id, line, detail, amount, currency, why) => {
    if (!line || !detail) { logger.info(`INFO: no data suits mismatch case ${id} — skipped.`); return; }
    const keys = [...new Set([amountKey(amount, currency), ...(line.credit ? [line.amountKey] : [])])];
    cases.push({ id, line, detail, amount, currency, keys, expectAdded: false, why });
  };

  const m1 = takeAgeing(() => true);
  add('M1', m1 && synthetic([m1]), m1 && m1.invoice, m1 && m1.amount, base.currency, 'invoice in the ageing (amount = ageing AB) but in no interim line');
  const m2 = takeAgeing((r) => r.bl.length >= 10 && (ageing.byBl.get(r.bl) || []).length === 1);
  add('M2', m2 && synthetic([m2]), m2 && m2.bl, m2 && m2.amount, base.currency, 'BL in the ageing (amount = ageing AB) but in no interim line');
  let fake = 9900001;
  while (ageing.byInvoice.has(`SG${fake}`) || interimTokens.has(`SG${fake}`)) fake++;
  let fakeAmount = 123.45;
  while (interimAmounts.has(fmtAmt(fakeAmount)) || usedAmounts.has(fmtAmt(fakeAmount))) fakeAmount = Math.round((fakeAmount + 0.01) * 100) / 100;
  add('M3', synthetic([]), `SG${fake}`, fakeAmount, base.currency, 'invoice in neither the interim nor the ageing');
  const ref = (l) => l.tokens.find((t) => /^[A-Z0-9]{8,}$/.test(t) && /\d/.test(t) && /[A-Z]/.test(t));
  const m4 = takeLine((l) => !l.ageing.length && ref(l));
  add('M4', m4, m4 && ref(m4), m4 && m4.credit, m4 && m4.currency, 'reference in the interim (amount = interim credit) but not in the ageing');
  const m5 = takeLine((l) => agree(l) && l.ageing[0].currency !== 'USD' && l.currency !== 'USD');
  add('M5', m5, m5 && [...m5.invoiceRefs, ...m5.blRefs][0], m5 && m5.credit, 'USD', 'invoice / BL and amount agree with interim and ageing, but the pre-declaration currency is USD (line and invoice are SGD)');
  const m6line = takeLine((l) => agree(l));
  const m6 = m6line && takeAgeing((r) => fmtAmt(r.amount) !== fmtAmt(m6line.credit));
  add('M6', m6line && m6 && { ...m6line, ageing: [m6], ageingAmount: m6.amount }, m6 && m6.invoice, m6line && m6line.credit, m6line && m6line.currency, `other ageing invoice (ageing ${m6 ? fmtAmt(m6.amount) : '-'}, not in the interim) at the amount of interim row ${m6line ? m6line.row : '-'}`);
  return { cases, control: [] };
}

/** One pre-declaration per case, made from the template through Excel (keeps its lists / formatting). */
function buildPreDeclarations(cases) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const bankLabel = { CITI: 'PIL - CITIBANK', DBS: 'PIL - DBS', SCB: 'PIL - SCB' };
  return cases.map((c) => {
    const l = c.line;
    const out = path.join(WORK_DIR, `Pre_Declaration_${c.id}_${c.detail.split(',')[0].trim()}.xlsx`);
    const oaDate = oaDateOf(today()); // pre-declarations always carry the current date
    const set = (r, value, isText = true) => (isText ? `$s.Range('B${r}').NumberFormat = '@'; $s.Range('B${r}').Value2 = ${psq(value)}` : `$s.Range('B${r}').Value2 = [double]${value}`);
    runExcel([
      `$wb = $x.Workbooks.Open(${psq(TEMPLATE_FILE)}, 0, $true)`,
      `$s = $wb.Worksheets.Item('Pre Declaration')`,
      set(8, l.reference || l.otherReference || `${c.id}-${Date.now()}`),
      set(10, oaDate.toFixed(0), false),
      set(11, 'TT'), // template list: TT / Cheque
      set(12, bankLabel[l.bank] || l.bankName),
      set(13, l.account),
      set(14, c.amount.toFixed(2), false),
      set(15, c.currency),
      set(16, c.detail),
      set(18, `Automation test ${c.id}: ${c.why}`),
      `$wb.SaveAs(${psq(out)}, 51)`,
      '$wb.Close($false)',
    ].join('\n'));
    fs.copyFileSync(out, path.join(OUT_DIR, path.basename(out)));
    return { ...c, file: out };
  });
}

// ---------------------------------------------------------------- app readers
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
    if (!o['Receipt ID']) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    const amount = amt ? money(amt[1]) : 0; const currency = (amt && amt[2]) || o.Currency;
    rows.push({ id: o['Receipt ID'], where: 'Tracker', source: o.Source, bank: o['Bank Name'], account: o['Bank Acc No'], date: o['Bank Statement Date'], amount, currency, key: amountKey(amount, currency), invoice: o.Invoice, bl: o['BL Number'], customer: o['Name of Customer'], status: o.Status, category: o.Category });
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
      if (!o.Receipt) return;
      const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      const amount = amt ? money(amt[1]) : 0; const currency = amt && amt[2];
      rows.push({ id: o.Receipt, where: 'Exceptions', source: o.Source, bank: o['Bank Name'], date: o['Bank Statement Date'], amount, currency, key: amountKey(amount, currency), invoice: o['Suggested invoice'], bl: o['BL Number'], customer: o.Customer, status: o.Exception, category: o.Category });
    });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return rows;
}

/** Rows of the Pre Declaration screen (/ar/pre-declaration) for a payment-date range, all pages. */
async function readPreDeclarations(page, from, to) {
  await page.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  const inputs = page.locator('.ant-picker input');
  await fillDateInput(inputs.nth(0), from);
  await fillDateInput(inputs.nth(1), to);
  await page.getByRole('button', { name: /^apply$/i }).click();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(3000);
  const headers = (await page.locator('table thead th').allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').trim());
  const rows = [];
  for (let p = 0; p < 50; p++) {
    const cells = await page.locator('table tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => {
      const o = {};
      headers.forEach((h, i) => { if (h) o[h] = c[i]; });
      normalizePreDeclarationRow(o);
      if (!o['Invoice/BL Number'] && !o.Amount) return;
      const amt = (o.Amount || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
      rows.push({ amount: amt ? money(amt[1]) : 0, currency: o.Currency || (amt && amt[2]), date: o['Payment Date'], bank: o['Bank Name'], refs: tokens(o['Invoice/BL Number']), refText: o['Invoice/BL Number'], status: o.IsOpen });
    });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return rows;
}

/** The Pre Declaration screen rows that belong to a test case (same invoice / BL, amount and currency). */
const preDeclRowsFor = (c, rows) => rows.filter((r) => r.refs.includes(c.detail.split(',')[0].trim().toUpperCase()) && fmtAmt(r.amount) === fmtAmt(c.amount) && r.currency === c.currency);

/** Matched cases must be closed on the Pre Declaration screen, the others still Open. */
function checkPreDeclarationStatus(cases, rows, stage) {
  for (const c of cases) {
    const mine = preDeclRowsFor(c, rows);
    c.preDeclStatus = mine.length ? mine.map((r) => r.status).join(', ') : 'not listed';
    const wantOpen = stage === 'received' || !c.expectAdded;
    check(`Pre Declaration screen (${stage}) ${c.id}: "${c.detail}" ${fmtAmt(c.amount)} ${c.currency} is ${wantOpen ? 'Open' : 'closed (matched)'}`, () => {
      assert.ok(mine.length, 'not listed on the Pre Declaration screen');
      const open = mine.filter((r) => /^open$/i.test(r.status));
      if (wantOpen) assert.ok(open.length, `status: ${c.preDeclStatus}`);
      else assert.strictEqual(open.length, 0, `still Open (${c.preDeclStatus})`);
    });
  }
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

/** Waits until `re` has `want` more Audit Trails entries than `before`, then lets processing settle. */
async function waitForSyncs(page, re, before, want, label) {
  const end = Date.now() + TIMEOUT_MS;
  let n = before;
  while (Date.now() < end) {
    n = await countSyncs(page, re).catch(() => n);
    if (n >= before + want) {
      logger.info(`${label}: Audit Trails shows ${n - before} new sync(s); waiting ${SETTLE_MS / 1000}s for processing.`);
      await page.waitForTimeout(SETTLE_MS);
      return n - before;
    }
    logger.info(`${label}: ${n - before}/${want} sync(s) so far — retrying in ${POLL_MS / 1000}s.`);
    await page.waitForTimeout(POLL_MS);
  }
  return n - before;
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ interim, cases, control, snapshots, results, startedAt, finishedAt, added }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, `interim-predeclaration-${MODE === 'mismatch' ? 'mismatch-' : ''}report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const bold = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const failed = results.filter((r) => r.status === 'FAIL');
  const el = interim.lines.filter((l) => l.eligible);

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Metric', key: 'm', width: 60 }, { header: 'Value', key: 'v', width: 100 }];
  s.addRows([
    { m: 'Interim file', v: `${INTERIM_FILE} (sent as a copy dated ${today()})` },
    { m: 'Ageing file', v: AGEING_FILE },
    { m: 'Pre-declaration template', v: TEMPLATE_FILE },
    { m: 'Rule', v: 'Interim invoice/BL = pre-declaration; invoice/BL in ageing; ageing amount (AL for USD, AB otherwise) = pre-declaration Payment Amount -> receipt in Cash Inflow Tracker' },
    { m: 'Interim lines / opening-closing balance rows ignored', v: `${interim.lines.length} / ${interim.balanceRows}` },
    { m: 'Eligible lines / eligible credits / non-eligible lines', v: `${el.length} / ${el.filter((l) => l.credit > 0).length} / ${interim.lines.length - el.length}` },
    { m: 'Eligible credits quoting an ageing invoice / BL', v: el.filter((l) => l.credit > 0 && l.ageing.length).length },
    { m: 'Mode', v: MODE === 'mismatch' ? 'mismatch scenarios M1-M6 (all must stay Open, no receipt)' : 'standard P1-P3 / N1-N3' },
    { m: 'Test cases (expected added / not added)', v: `${cases.filter((c) => c.expectAdded).length} / ${cases.filter((c) => !c.expectAdded).length}` },
    { m: 'Control lines (ageing match, no pre-declaration)', v: control.length },
    { m: 'New receipts after the interim upload', v: added ? added.length : 'not run' },
    { m: 'Emails sent this run', v: SKIP_EMAIL ? 'No (IP_SKIP_EMAIL set)' : 'Yes' },
    { m: 'Started', v: startedAt.toISOString() },
    { m: 'Finished', v: finishedAt.toISOString() },
    { m: 'Checks run / failed', v: `${results.length} / ${failed.length}` },
    { m: 'Overall result', v: failed.length ? 'FAIL' : 'PASS' },
  ]);
  bold(s);

  const k = wb.addWorksheet('Checks');
  k.columns = [{ header: '#', key: 'n', width: 5 }, { header: 'Status', key: 's', width: 10 }, { header: 'Check', key: 'l', width: 100 }, { header: 'Detail', key: 'e', width: 110 }];
  results.forEach((r, i) => k.addRow({ n: i + 1, s: r.status, l: r.label, e: r.error || '' }));
  bold(k);

  const t = wb.addWorksheet('Test cases');
  t.columns = [['Case', 'id', 6], ['Why', 'why', 55], ['Interim row', 'row', 10], ['Bank', 'bank', 7], ['Account', 'account', 13], ['Txn date', 'date', 12], ['Credit', 'credit', 12], ['Ccy', 'ccy', 5], ['Pre-decl invoice/BL', 'detail', 22], ['Pre-decl amount', 'amount', 14], ['Ageing invoice(s)', 'ainv', 22], ['Ageing customer', 'acust', 32], ['Ageing col', 'acol', 9], ['Ageing amount', 'aamt', 13], ['Expected', 'exp', 12], ['Actual', 'act', 30], ['Pre Declaration screen', 'pre', 20], ['Result', 'res', 9], ['Pre-declaration file', 'file', 40]].map(([header, key, width]) => ({ header, key, width }));
  cases.forEach((c) => {
    const l = c.line;
    const row = t.addRow({ id: c.id, why: c.why, row: l.row, bank: l.bank, account: l.account, date: l.transactionDate, credit: l.credit, ccy: l.currency, detail: c.detail, amount: c.amount, ainv: l.ageing.map((r) => r.invoice).join(', ') || '—', acust: [...new Set(l.ageing.map((r) => r.customer))].join(' / ') || '—', acol: l.ageing[0]?.column || '—', aamt: l.ageing.length ? l.ageingAmount : '—', exp: c.expectAdded ? 'Added' : 'Not added', act: c.actual || 'not run', pre: c.preDeclStatus || 'not read', res: c.result || '', file: c.file ? path.basename(c.file) : '' });
    if (c.result) row.getCell('res').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.result === 'PASS' ? 'FFC6EFCE' : 'FFF8CBAD' } };
  });
  bold(t);

  const snap = wb.addWorksheet('Snapshots');
  snap.columns = [['Step', 'step', 36], ['Tracker rows', 'tr', 14], ['Exceptions rows', 'ex', 16]].map(([header, key, width]) => ({ header, key, width }));
  snapshots.forEach((x) => snap.addRow({ step: x.step, tr: x.tracker.length, ex: x.exceptions.length }));
  bold(snap);

  if (added) {
    const a = wb.addWorksheet('New receipts');
    a.columns = [['Receipt ID', 'id', 42], ['Where', 'where', 11], ['Source', 'source', 22], ['Bank', 'bank', 8], ['Date', 'date', 12], ['Amount', 'amount', 12], ['Ccy', 'currency', 5], ['Invoice', 'invoice', 18], ['BL', 'bl', 16], ['Customer', 'customer', 32], ['Status', 'status', 16], ['Category', 'category', 12], ['Case', 'case', 6]].map(([header, key, width]) => ({ header, key, width }));
    added.forEach((r) => a.addRow(r));
    bold(a);
  }

  const w = wb.addWorksheet('Interim lines');
  w.columns = [['Row', 'row', 6], ['Bank', 'bank', 7], ['Account', 'account', 13], ['Ccy', 'currency', 5], ['Txn date', 'transactionDate', 12], ['Stmt date', 'statementDate', 12], ['D/C', 'direction', 5], ['Debit', 'debit', 12], ['Credit', 'credit', 12], ['Eligible', 'el', 8], ['Ageing invoice', 'inv', 22], ['Ageing BL', 'bl', 18], ['Ageing amount', 'aamt', 13], ['Composite key', 'key', 80], ['Complementary info', 'complementaryInfo', 80]].map(([header, key, width]) => ({ header, key, width }));
  interim.lines.forEach((l) => w.addRow({ ...l, el: l.eligible ? 'Yes' : 'No', inv: l.invoiceRefs.join(', '), bl: l.blRefs.join(', '), aamt: l.ageing.length ? l.ageingAmount : '' }));
  bold(w);

  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  let interim; let cases = []; let control = []; let added = null;
  const snapshots = [];

  try {
    logger.step('Reading the composite ID parameters, the AR ageing and the interim statement');
    const banks = await readCompositeId(COMPOSITE_ID_FILE);
    Object.entries(banks).forEach(([b, c]) => logger.info(`${b}: eligible ${[...c.eligible].join(', ')}; interim key ${c.interimFields.map((f) => f.label).join(' + ')}`));
    const ageing = await readAgeing(AGEING_FILE);
    const dated = await buildCurrentDateInterim(INTERIM_FILE);
    logger.info(`Interim copy with the current date (${today()}) on ${dated.cells} date cell(s): ${dated.file}`);
    interim = await parseInterim(dated.file, banks, ageing);
    ({ cases, control } = MODE === 'mismatch' ? pickMismatchCases(interim, ageing) : pickCases(interim));
    logger.info(`Mode: ${MODE}`);
  } catch (error) {
    logger.error(`Could not read the source files: ${error.message}`);
    process.exit(1);
  }

  const el = interim.lines.filter((l) => l.eligible);
  logger.info(`Interim: ${interim.lines.length} line(s) (${interim.balanceRows} opening/closing balance rows ignored); eligible ${el.length} (${el.filter((l) => l.credit > 0).length} credits); non-eligible ${interim.lines.length - el.length} on ${[...new Set(interim.lines.filter((l) => !l.eligible).map((l) => l.account))].join(', ')}.`);
  check('Interim: no opening / closing balance line is taken as a transaction', () => assert.ok(!interim.lines.some((l) => /balance$/i.test(l.description)), 'balance line parsed as a transaction'));
  check('Interim: the composite key is unique across eligible lines (per bank)', () => {
    const seen = new Map(); const dup = [];
    el.forEach((l) => { const k = `${l.bank}|${l.key}`; if (seen.has(k)) dup.push(`rows ${seen.get(k)} / ${l.row}`); else seen.set(k, l.row); });
    assert.strictEqual(dup.length, 0, dup.join('; '));
  });
  check('Interim: every eligible line has a Debit or a Credit and a matching Direction', () => {
    const bad = el.filter((l) => (l.direction === 'C') !== (l.credit > 0));
    assert.strictEqual(bad.length, 0, `Rows: ${bad.map((l) => l.row).join(', ')}`);
  });
  cases.forEach((c) => logger.info(`   ${c.id}: interim row ${c.line.row} ${c.line.bank} ${c.line.account} ${c.line.credit ? `${fmtAmt(c.line.credit)} ${c.line.currency}` : "(no interim line)"} — pre-declaration "${c.detail}" ${fmtAmt(c.amount)} ${c.currency}; ageing ${c.line.ageing.length ? `${fmtAmt(c.line.ageingAmount)} (${c.line.ageing[0].column})` : 'none'} -> expected ${c.expectAdded ? 'added' : 'not added'}`));
  logger.info(`Control group: ${control.length} eligible credit(s) with an ageing match but no pre-declaration (expected not added).`);

  try {
    cases = buildPreDeclarations(cases);
    logger.info(`Pre-declarations written to ${OUT_DIR}`);
  } catch (error) {
    logger.error(`Could not build the pre-declarations: ${error.message}`);
    exitCode = 1;
  }

  if (SKIP_EMAIL) {
    skip('Pre-declaration + interim upload', 'IP_SKIP_EMAIL is set — files parsed and pre-declarations built only');
  } else if (PREDECL_CHECK_ONLY) {
    const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
    try {
      const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
      const rows = await readPreDeclarations(page, today(), today());
      logger.info(`Pre Declaration screen (${today()}): ${rows.length} row(s)`);
      rows.forEach((r) => logger.info(`   ${r.refText} ${fmtAmt(r.amount)} ${r.currency} ${r.bank} — ${r.status}`));
      checkPreDeclarationStatus(cases, rows, 'after interim');
    } catch (error) {
      logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
      exitCode = 1;
    } finally {
      await browser.close();
    }
  } else if (!exitCode) {
    const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
    try {
      const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });
      // receipts may carry the statement or the transaction date, so read from the earliest of both to today
      const dayValue = (d) => { const [dd, mon, yyyy] = d.split('/'); return Date.UTC(Number(yyyy), MONTHS.indexOf(mon), Number(dd)); };
      const dates = [...new Set(interim.lines.flatMap((l) => [l.transactionDate, l.statementDate]))].filter((d) => /^\d{2}\/\w{3}\/\d{4}$/.test(d)).sort((a, b) => dayValue(a) - dayValue(b));
      // receipts can carry an older pre-declaration / statement date, so look back 14 days as well
      const back = daysAgo(14);
      const [FROM, TO] = [dayValue(back) < dayValue(dates[0]) ? back : dates[0], today()];
      const snapshot = async (step) => {
        const s = { step, tracker: await readTracker(page, FROM, TO), exceptions: await readExceptions(page, FROM, TO) };
        s.rows = mergeReceipts(s.tracker, s.exceptions); // each receipt once (the tracker lists exceptions too since 12-Nov)
        snapshots.push(s);
        logger.info(`${step}: ${s.rows.length} receipt(s) ${FROM}-${TO} (tracker ${s.tracker.length} + Exceptions ${s.exceptions.length})`);
        return s;
      };

      if (SEED_AGEING) {
        const n = await countSyncs(page, /aging report sync/i);
        sendFile(AGEING_FILE, 'Aging Report');
        const got = await waitForSyncs(page, /aging report sync/i, n, 1, 'Ageing upload');
        check('Ageing upload: Audit Trails records the Aging Report sync', () => assert.ok(got >= 1));
      }
      const before = await snapshot('Before pre-declarations + interim');

      const preRe = /pre.?declaration/i;
      const p0 = await countSyncs(page, preRe);
      cases.forEach((c) => sendFile(c.file, 'Pre-declaration'));
      const gotPre = await waitForSyncs(page, preRe, p0, cases.length, 'Pre-declarations');
      check(`Pre-declarations: Audit Trails records all ${cases.length} uploads`, () => assert.ok(gotPre >= cases.length, `${gotPre} of ${cases.length}`));
      const afterPre = await snapshot('After pre-declarations');
      check('Pre-declarations alone add no receipt (they wait for the bank / interim line)', () => {
        const ids = new Set(before.rows.map((r) => r.id));
        const extra = afterPre.rows.filter((r) => !ids.has(r.id));
        assert.strictEqual(extra.length, 0, extra.map((r) => `${r.id} ${r.key}`).join('; '));
      });
      checkPreDeclarationStatus(cases, await readPreDeclarations(page, today(), today()), 'received');

      const interimRe = /interim bank statement sync/i;
      const i0 = await countSyncs(page, interimRe);
      sendFile(interim.file, 'Interim Bank statement');
      const gotInt = await waitForSyncs(page, interimRe, i0, 1, 'Interim upload');
      check('Interim upload: Audit Trails records the interim statement sync', () => assert.ok(gotInt >= 1));
      const after = await snapshot('After interim upload');
      const ids = new Set(afterPre.rows.map((r) => r.id));
      added = after.rows.filter((r) => !ids.has(r.id));
      added.forEach((r) => { r.case = (cases.find((c) => c.keys.includes(r.key)) || {}).id || ''; logger.info(`   new receipt ${r.id} ${r.key} ${r.bank} in ${r.where} (${r.status}) ${r.case}`); });

      for (const c of cases) {
        const hits = added.filter((r) => c.keys.includes(r.key));
        c.actual = hits.length ? hits.map((r) => `${r.where} / ${r.status || '-'}${r.invoice ? ` / ${r.invoice}` : ''}`).join('; ') : 'not added';
        const label = `${c.id} (${c.why}): pre-declaration ${fmtAmt(c.amount)} ${c.currency} ${c.expectAdded ? 'is added to the Cash Inflow Tracker' : 'adds no receipt'}`;
        check(label, () => {
          if (c.expectAdded) {
            assert.strictEqual(hits.length, 1, `${hits.length} new receipt(s) with this amount`);
            assert.strictEqual(hits[0].where, 'Tracker', `receipt is in ${hits[0].where} (${hits[0].status})`);
          } else assert.strictEqual(hits.length, 0, `added: ${c.actual}`);
        });
        c.result = results[results.length - 1].status;
        if (c.expectAdded && hits.length === 1 && hits[0].where === 'Tracker') {
          const want = c.line.ageing[0];
          check(`${c.id}: the receipt carries the ageing invoice and customer (${want.invoice}, ${want.customer})`, () => {
            assert.ok(tokens(hits[0].invoice).includes(want.invoice), `invoice "${hits[0].invoice}"`);
            assert.ok(sameName(hits[0].customer, want.customer), `customer "${hits[0].customer}"`);
          });
        }
      }
      check(`Control: no receipt for the ${control.length} interim credit(s) with an ageing match but no pre-declaration`, () => {
        const keys = new Set(control.map((l) => l.amountKey));
        const hit = added.filter((r) => keys.has(r.key) && !cases.some((c) => c.keys.includes(r.key)));
        assert.strictEqual(hit.length, 0, hit.map((r) => `${r.id} ${r.key}`).join('; '));
      });
      check('No receipt for a non-eligible account line', () => {
        const keys = new Set(interim.lines.filter((l) => !l.eligible).map((l) => l.amountKey));
        const hit = added.filter((r) => keys.has(r.key));
        assert.strictEqual(hit.length, 0, hit.map((r) => `${r.id} ${r.key} ${r.bank}`).join('; '));
      });
      const expected = cases.filter((c) => c.expectAdded).length;
      check(`Exactly ${expected} new receipt(s) after the interim upload`, () => assert.strictEqual(added.length, expected, added.map((r) => `${r.key} ${r.bank}`).join('; ')));
      checkPreDeclarationStatus(cases, await readPreDeclarations(page, today(), today()), 'after interim');

      const i1 = await countSyncs(page, interimRe);
      sendFile(interim.file, 'Interim Bank statement');
      const gotRe = await waitForSyncs(page, interimRe, i1, 1, 'Interim resend');
      check('Interim resend: Audit Trails records the interim statement sync', () => assert.ok(gotRe >= 1));
      const re = await snapshot('After interim resend');
      check('Interim resend: no new receipt (no duplicates)', () => {
        const known = new Set(after.rows.map((r) => r.id));
        const extra = re.rows.filter((r) => !known.has(r.id));
        assert.strictEqual(extra.length, 0, extra.map((r) => `${r.id} ${r.key}`).join('; '));
      });
    } catch (error) {
      logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
      exitCode = 1;
    } finally {
      await browser.close();
    }
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  logger.step(`Summary: ${results.filter((r) => r.status === 'PASS').length}/${results.length} checks passed`);
  if (failed.length) {
    exitCode = 1;
    logger.error(`${failed.length} check(s) failed:`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  }
  const reportPath = await writeExcelReport({ interim, cases, control, snapshots, results, startedAt, finishedAt: new Date(), added });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

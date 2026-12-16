const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext, SessionExpiredError } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { ExceptionsPage } = require('./pages/ExceptionsPage');
const { AuditLogPage } = require('./pages/AuditLogPage');
const { today, daysAgo, fileTimestamp, fillDateInput } = require('./utils/dateUtils');
const logger = require('./utils/logger');
const { normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow } = require('./utils/appCompat');

/**
 * "Nov 12 changes" — HQ Cash UAT action points 1-14 (Observation 17/11), one test case each.
 *
 *   1  All Screens             session filters: each screen keeps its own date filter; a new session starts clean
 *   2  Pre-declaration screen  default view: no filter -> all pre-declarations (Open + Closed), with paging
 *   3  Pre-declaration screen  Clear (Reset) button and Open / Closed status filter
 *   4  Pre-declaration screen  new columns (Received Date, Source, Invoice / Bank amount) + same amounts in the tracker
 *   5  Pre-declaration screen  Export to Excel
 *   6  Composite key           interim line + the same transaction in the final statement -> one receipt; re-sent
 *                              statements add nothing
 *   7  Pre-declaration match   interim first, then bank statement; invoice matched even when the date fails
 *                              ("date failed, invoice matched" in the Audit Trails)
 *   8  Pre-declaration match   auto-confirmation only on a full match; a variance stays Open and goes to Exceptions
 *   9  Pre-declaration match   invoice amount from the ageing while Open; matched -> Closed; exception -> Status
 *                              Exception in the tracker; no duplicate inflow line
 *  10  Pre-declaration match   Force Close closes an open pre-declaration (Audit Trails, status kept)
 *  11  Pre-declaration match   invoice entered on an UnIdentified exception (Edit) finds the open pre-declaration
 *  12  Cash Inflow tracker     every credit, of any status, is in the tracker (= Dashboard credit transactions)
 *  13  Cash Inflow tracker     multi-select category filter (default All); the export follows the filter
 *  14  Cash Inflow tracker     GFS receipt export: every category except Non-AR
 *
 * Seeding (CC SEED_CC), each email waited for in the Audit Trails:
 *   a. the latest data: Customer Master Data (5).xlsx, Agent Mapping - Ramya File 1.xlsx, AR ageing_17Nov.xlsx,
 *      CITI USD 2026_17Nov.xls, DBS SGD 2026.xls, DBS USD 2026.xls, SCB USD 2026 - PIL.xlsx (13-Nov statements:
 *      already loaded, so the composite key must add nothing)
 *   b. six matching scenarios on DBS SGD (account 0010040650), built from open SGD ageing invoices that no receipt
 *      or pre-declaration uses yet; pre-declarations and the interim always carry today's date:
 *        S1 pre-declaration + interim credit = ageing amount              -> matched, Closed, confirmation sent
 *        S2 pre-declaration + interim credit = ageing amount - 25         -> stays Open, receipt in Exceptions
 *        S3 pre-declaration + DBS statement line dated yesterday          -> date fails, invoice matched
 *        S4 pre-declaration + interim credit + DBS statement line (today, same transaction) -> one receipt
 *        S5 pre-declaration only                                          -> Open, then Force Close
 *        S6 pre-declaration + DBS statement line without reference        -> UnIdentified; Edit adds the invoice
 * Real changes are made only to these test records: Force Close on S5 and Edit / Save on S6, both audited
 * afterwards (persisted state re-read). Nothing else is clicked: no Resolve, Move to, Notify or Approve match,
 * and the session is never logged out (sign-in needs MFA) — a fresh browser session stands in for a new login.
 *
 * Run with: node 32-validate-nov12-changes.js
 * Env overrides:
 *   NOV12_SKIP_LATEST   set to skip seeding step a
 *   NOV12_SKIP_MATCH    set to skip step b (scenarios are then looked up by NOV12_RUN_TAG)
 *   NOV12_RUN_TAG       tag of an earlier run to re-check (default: new tag)
 *   SEED_CC             default: "anupreethi.kb@yoda-tech.com"
 */

const AGEING_FILE = path.resolve(process.cwd(), 'AR ageing_17Nov.xlsx');
const TEMPLATE_FILE = path.resolve(process.cwd(), 'Pre_Declaration_automatch (4) (1).xlsx');
const DBS_SGD_FILE = path.resolve(process.cwd(), 'DBS SGD 2026.xls');
const LATEST = [
  { file: 'Customer Master Data (5).xlsx', subject: 'Customer master', re: /customer master sync/i, label: 'Customer Master' },
  { file: 'Agent Mapping - Ramya File 1.xlsx', subject: 'Agent file', re: /agent file sync/i, label: 'Agent file' },
  { file: 'AR ageing_17Nov.xlsx', subject: 'Aging Report', re: /ag(e)?ing report sync/i, label: 'AR ageing' },
  { file: 'CITI USD 2026_17Nov.xls', subject: 'AR Cash App', re: /^bank statement sync/i, label: 'CITI statement' },
  { file: 'DBS SGD 2026.xls', subject: 'AR Cash App', re: /^bank statement sync/i, label: 'DBS SGD statement' },
  { file: 'DBS USD 2026.xls', subject: 'AR Cash App', re: /^bank statement sync/i, label: 'DBS USD statement' },
  { file: 'SCB USD 2026 - PIL.xlsx', subject: 'AR Cash App', re: /^bank statement sync/i, label: 'SCB statement' },
];
const DBS_SGD_ACCOUNT = '0010040650';
const SEED_CC = process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com';
const flag = (name) => /^(1|true)$/i.test(process.env[name] || '');
const SKIP_LATEST = flag('NOV12_SKIP_LATEST');
const SKIP_MATCH = flag('NOV12_SKIP_MATCH');
const HEADED = flag('HEADED') || process.argv.includes('--headed');
const RUN_TAG = process.env.NOV12_RUN_TAG || `N12${fileTimestamp().replace(/\D/g, '').slice(4, 12)}`;
const TIMEOUT_MS = 20 * 60 * 1000;
const WORK_DIR = path.join(os.tmpdir(), `nov12-${fileTimestamp()}`);
const OUT_DIR = path.resolve(process.cwd(), 'execution-results', 'nov12-changes');
const TODAY = today();
const YESTERDAY = daysAgo(1);

const results = [];
const tcRows = [];
/** One action point: runs `fn` (returns {ok, actual}), records PASS / FAIL / N/R with expected / actual. */
async function tc(id, area, actionPoint, observation, expected, fn) {
  let actual = ''; let status = 'PASS';
  try {
    const out = await fn();
    actual = out.actual;
    if (out.ok === false) status = 'FAIL';
    if (out.ok === null) status = 'N/R';
  } catch (e) {
    status = 'FAIL'; actual = `Error: ${e.message.split('\n')[0]}`;
  }
  tcRows.push({ id, area, actionPoint, observation, expected, actual, status });
  results.push({ label: `${id} ${area}: ${actionPoint}`, status: status === 'N/R' ? 'SKIP' : status, error: status === 'PASS' ? '' : actual });
  logger[status === 'FAIL' ? 'error' : 'info'](`${status}: ${id} ${area} — ${actionPoint}${status === 'PASS' ? '' : ` — ${actual}`}`);
}
const verdict = (ok, actual) => ({ ok, actual });

// ---------------------------------------------------------------- helpers
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const text = (v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v && typeof v === 'object' && 'result' in v ? v.result : v);
const str = (v) => String(text(v) ?? '').trim();
const money = (v) => Math.round(Number(String(text(v) ?? 0).replace(/[^0-9.-]/g, '') || 0) * 100) / 100;
const fmtAmt = (n) => n.toFixed(2);
const tokens = (s) => [...new Set(String(s || '').toUpperCase().match(/[A-Z0-9]{6,}/g) || [])];
const countBy = (items, fn) => items.reduce((m, x) => m.set(fn(x), (m.get(fn(x)) || 0) + 1), new Map());
const fmtCounts = (m) => [...m].map(([k, n]) => `${k || '—'} ${n}`).join(', ') || '—';
const appDateParts = (d) => { const [dd, mon, yyyy] = d.split('/'); return [Number(yyyy), MONTHS.indexOf(mon), Number(dd)]; };
const utcDate = (d) => new Date(Date.UTC(...appDateParts(d)));
const oaDateOf = (d) => Date.UTC(...appDateParts(d)) / 86400000 + 25569;
const isoOf = (d) => utcDate(d).toISOString().slice(0, 10);
const psq = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sidebar = (page, name) => page.locator('aside, nav, .ant-layout-sider').getByText(name, { exact: true }).first();
const pickerValues = async (page) => page.locator('.ant-picker input').evaluateAll((els) => els.slice(0, 2).map((e) => e.value));
const headersOf = async (page) => (await page.locator('table thead th').allInnerTexts()).map((t) => t.replace(/\s*⇅\s*/g, '').replace(/\s+/g, ' ').trim());
const cleanCell = (s) => (/^[—-]?$/.test(String(s || '').trim()) ? '' : String(s).trim());

function runExcel(scriptBody) {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const ps1 = path.join(WORK_DIR, `excel-${Date.now()}.ps1`);
  fs.writeFileSync(ps1, `$x = New-Object -ComObject Excel.Application\n$x.DisplayAlerts = $false\ntry {\n${scriptBody}\n} finally { $x.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($x) }\n`);
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`Excel step failed: ${r.stderr || r.stdout}`);
}

async function readRows(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const rows = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, (row, n) => { rows[n] = row.values; });
  return rows;
}

/** AR ageing: open invoices (Q), BL (R), currency (S), customer (D), amount AB (AL for USD). */
async function readAgeing(file) {
  const rows = await readRows(file);
  const headerRow = rows.findIndex((v) => v && str(v[17]) === 'Invoice Reference');
  if (headerRow < 0) throw new Error(`No "Invoice Reference" header (column Q) in ${file}.`);
  const recs = [];
  for (let n = headerRow + 1; n < rows.length; n++) {
    const v = rows[n];
    if (!v || !str(v[17])) continue;
    const currency = str(v[19]);
    recs.push({ invoice: str(v[17]).toUpperCase(), bl: str(v[18]).toUpperCase(), currency, customer: str(v[3]), amount: money(v[currency === 'USD' ? 38 : 28]) });
  }
  return recs;
}

// ---------------------------------------------------------------- seed files
/** One pre-declaration per scenario from the template (Payment Date = today). */
function buildPreDeclaration(s) {
  const dir = path.join(WORK_DIR, 'predecl');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `Pre_Declaration_${RUN_TAG}_${s.id}.xlsx`);
  const set = (r, value, isText = true) => (isText ? `$s.Range('B${r}').NumberFormat = '@'; $s.Range('B${r}').Value2 = ${psq(value)}` : `$s.Range('B${r}').Value2 = [double]${value}`);
  runExcel([
    `$wb = $x.Workbooks.Open(${psq(TEMPLATE_FILE)}, 0, $true)`,
    `$s = $wb.Worksheets.Item('Pre Declaration')`,
    set(8, `${RUN_TAG}-${s.id}`),
    set(10, oaDateOf(TODAY).toFixed(0), false),
    set(11, 'TT'),
    set(12, 'PIL - DBS'),
    set(13, DBS_SGD_ACCOUNT),
    set(14, s.pdAmount.toFixed(2), false),
    set(15, 'SGD'),
    set(16, s.invoice),
    set(18, `Automation ${RUN_TAG} ${s.id}: ${s.why}`),
    `$wb.SaveAs(${psq(out)}, 51)`,
    '$wb.Close($false)',
  ].join('\n'));
  return out;
}

/** Interim statement (MT942 layout, DBS SGD block), every date = today. */
async function buildInterim(lines) {
  const dir = path.join(WORK_DIR, 'interim');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'Interim Bank Statement.xlsx');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet0');
  const d = utcDate(TODAY);
  const id = `${RUN_TAG}/001`;
  ws.addRow(['Report name: Transaction statement', '', '', '', 'Template: PIL and ACL daily MT']);
  ws.addRow(['Account: 102DBSSGD650 DBS BANK', '', '', '', `Account Id: ${DBS_SGD_ACCOUNT} `]);
  ws.addRow(['Company: 102 PACIFIC INTERNATIONAL LINES', '', '', '', 'Format: MT942']);
  ws.addRow(['BTC', 'Transaction date', 'Value date', 'Description', 'Complementary info', 'Reference', 'Other reference', 'Debit (SGD)', 'Credit (SGD)', 'Statement Id', 'Statement date', 'Direction']);
  ws.addRow(['', d, '', 'Opening balance', 'Opening balance', '', id, '', 0, id, d, 'C']);
  lines.forEach((l) => ws.addRow(['NTRF', d, d, `${l.otherRef}?${RUN_TAG}`, `TD?Inward PayNow?CREF?${l.invoice} ${RUN_TAG} ${l.id}`, l.invoice, l.otherRef, '', l.amount, l.otherRef, d, 'C']));
  ws.addRow(['', d, '', 'Closing balance', 'Closing balance', '', id, '', 0, id, d, 'C']);
  [2, 3, 11].forEach((c) => { ws.getColumn(c).numFmt = 'yyyy-mm-dd'; });
  await wb.xlsx.writeFile(out);
  return out;
}

/** DBS SGD statement (same layout / file name as the latest one) holding only the scenario lines. */
function buildDbsStatement(lines) {
  const dir = path.join(WORK_DIR, 'dbs');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, path.basename(DBS_SGD_FILE));
  const first = 7; const n = lines.length;
  runExcel([
    `$wb = $x.Workbooks.Open(${psq(DBS_SGD_FILE)}, 0, $true)`,
    '$s = $wb.Worksheets.Item(1)',
    '$last = $s.UsedRange.Row + $s.UsedRange.Rows.Count - 1',
    `if ($last -ge ${first + n}) { [void]$s.Range("A${first + n}:G$last").EntireRow.Delete() }`,
    `$s.Range('B2').Value2 = [double]${oaDateOf(YESTERDAY)}`,
    `$s.Range('D2').Value2 = [double]${oaDateOf(TODAY)}`,
    ...lines.flatMap((l, i) => {
      const r = first + i;
      return [
        `$s.Range('A${r}:B${r}').NumberFormat = 'dd-mmm-yy'`,
        `$s.Range('A${r}').Value2 = [double]${oaDateOf(l.date)}`,
        `$s.Range('B${r}').Value2 = [double]${oaDateOf(l.date)}`,
        `$s.Range('C${r}').Value2 = ${psq(l.description)}`,
        `$s.Range('D${r}').Value2 = ${psq(l.description)}`,
        `$s.Range('E${r}').Value2 = $null`,
        `$s.Range('F${r}').Value2 = [double]${l.amount}`,
        `$s.Range('G${r}').Value2 = [double]${1000000 + i}`,
      ];
    }),
    `$wb.SaveAs(${psq(out)}, 56)`,
    '$wb.Close($false)',
  ].join('\n'));
  return out;
}

// ---------------------------------------------------------------- app readers
async function readTracker(page, from, to) {
  const tracker = new CashInflowTrackerPage(page);
  let file;
  for (let attempt = 1; !file; attempt++) {
    try {
      await page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await tracker.expectLoaded();
      await tracker.applyDateFilter(from, to);
      await page.waitForTimeout(2500);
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
    normalizeTrackerRow(o); // old field names on the 19-Nov columns (utils/appCompat)
    if (!o['Receipt ID']) return;
    const amt = (o['Receipt Amount'] || '').match(/(-?[\d,]+(?:\.\d+)?)\s*([A-Z]{3})?/);
    rows.push({ id: o['Receipt ID'], raw: o, source: o.Source, bank: o['Bank Name'], date: o['Bank Statement Date'], accountingDate: o['Accounting Date'], amount: amt ? money(amt[1]) : 0, currency: (amt && amt[2]) || o.Currency,
      customer: cleanCell(o['Name of Customer']), invoice: cleanCell(o.Invoice), bl: cleanCell(o['BL Number']), status: o.Status, category: o.Category, hqStatus: cleanCell(o['HQ Status']) });
  });
  return { rows, headers, file };
}

async function readExceptions(page, from, to) {
  const ex = new ExceptionsPage(page);
  await page.goto(`${AR_URL}/exceptions`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  await ex.applyDateFilter(from, to);
  await page.waitForTimeout(4000);
  const headers = await headersOf(page);
  const rows = [];
  for (let p = 0; p < 60; p++) {
    const cells = await ex.gridRows.evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = c[i]; }); normalizeExceptionRow(o); if (o.Receipt) rows.push({ id: o.Receipt, exception: o.Exception, category: o.Category, hqStatus: cleanCell(o['HQ Status']), remarks: o.Remarks, raw: o }); });
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2500);
  }
  return rows;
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

/** Pre Declaration screen rows of the current view, all pages. */
async function readPreDeclGrid(page) {
  const headers = (await headersOf(page)).map((h) => (h === 'Statu' ? 'Status' : h));
  const rows = [];
  for (let p = 0; p < 40; p++) {
    const cells = await page.locator('table tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.replace(/\s+/g, ' ').trim())));
    cells.forEach((c) => { const o = {}; headers.forEach((h, i) => { if (h) o[h] = c[i]; }); normalizePreDeclarationRow(o); if (o.Entity) rows.push(o); });
    const next = page.locator('button[aria-label="Next page"]:not([disabled]), li.ant-pagination-next:not(.ant-pagination-disabled) button').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(2000);
  }
  return { headers, rows };
}

async function openPreDecl(page) {
  await page.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('table thead th').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(2500);
}

/** Selects an option of the Pre Declaration status filter ("All" / "Open" / "Closed"). */
async function pickStatus(page, option) {
  const sel = page.locator('main .ant-select').first();
  await sel.click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: new RegExp(`^${option}$`, 'i') }).first().click();
  // the status filter applies on selection; Apply stays disabled until a date range is entered
  await page.waitForTimeout(500);
  const apply = page.getByRole('button', { name: /^apply$/i }).first();
  if (await apply.isEnabled().catch(() => false)) await apply.click();
  await page.waitForTimeout(3000);
}

/** Receipt ids of a GFS receipt export ("*Receipt Number" column, RCT-...). The export is a .zip with one workbook per bank account. */
async function readGfsReceipts(file) {
  const buffers = [];
  if (/\.zip$/i.test(file)) {
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    for (const name of Object.keys(zip.files).filter((n) => /\.xlsx$/i.test(n))) buffers.push(await zip.files[name].async('nodebuffer'));
  } else buffers.push(fs.readFileSync(file));
  const ids = new Set();
  for (const buf of buffers) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    wb.worksheets.forEach((ws) => ws.eachRow((row) => row.values.forEach((v) => { const m = str(v).match(/^RCT-[0-9a-f-]{20,}$/i); if (m) ids.add(m[0]); })));
  }
  return { ids, files: buffers.length };
}

// ---------------------------------------------------------------- seeding
function sendFile(file, subject) {
  logger.step(`Sending "${path.basename(file)}" (subject "${subject}", CC ${SEED_CC})`);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'send-seed-emails.js')], {
    cwd: __dirname, encoding: 'utf8', env: { ...process.env, SEED_FILE: file, SEED_SUBJECT: subject, SEED_CC },
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  if (r.status !== 0 || !/SENT /.test(out)) throw new Error(`Sending ${path.basename(file)} failed: ${out.slice(-500)}`);
}

async function sendAndWait(page, file, subject, re, settleMs = 60000) {
  const key = (r) => JSON.stringify(r);
  const seen = new Set((await readAudit(page, TODAY, TODAY)).map(key));
  sendFile(file, subject);
  for (const end = Date.now() + TIMEOUT_MS; Date.now() < end;) {
    await page.waitForTimeout(30000);
    const hit = (await readAudit(page, TODAY, TODAY).catch(() => [])).find((r) => re.test(r.Action || '') && !seen.has(key(r)));
    if (hit) { await page.waitForTimeout(settleMs); return hit; }
  }
  throw new Error(`No "${re.source}" entry in the Audit Trails within ${TIMEOUT_MS / 60000} min for ${path.basename(file)}.`);
}

// ---------------------------------------------------------------- report
async function writeExcelReport({ scenarios, seeded, notes, startedAt, finishedAt }) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outPath = path.join(OUT_DIR, `nov12-changes-report-${fileTimestamp()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const head = (ws) => { ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const fill = (cell, s) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s === 'PASS' ? 'FFC6EFCE' : s === 'FAIL' ? 'FFF8CBAD' : 'FFFFEB9C' } }; };
  const passed = tcRows.filter((r) => r.status === 'PASS').length;
  const failed = tcRows.filter((r) => r.status === 'FAIL').length;

  const s = wb.addWorksheet('Summary');
  s.columns = [{ header: 'Item', key: 'm', width: 34 }, { header: 'Value', key: 'v', width: 120 }];
  s.addRows([
    { m: 'Scope', v: 'HQ Cash — Nov 12 changes (UAT action points 1-14, Observation 17/11)' },
    { m: 'Run tag (scenario references)', v: RUN_TAG },
    { m: 'Seeding', v: seeded.map((x) => `${x.label}: ${x.sync ? `${x.sync.Timestamp} ${x.sync.Action} "${x.sync.Details}"` : x.error || 'not sent'}`).join(' | ') || 'none' },
    { m: 'CC', v: SEED_CC },
    { m: 'Started / finished', v: `${startedAt.toISOString()} / ${finishedAt.toISOString()}` },
    { m: 'Action points run / passed / failed / not reproducible', v: `${tcRows.length} / ${passed} / ${failed} / ${tcRows.length - passed - failed}` },
    { m: 'Overall result', v: failed ? 'FAIL' : 'PASS' },
    ...notes.map((n, i) => ({ m: i ? '' : 'Notes', v: n })),
  ]);
  s.getColumn('v').alignment = { wrapText: true, vertical: 'top' };
  head(s);

  const t = wb.addWorksheet('Action points');
  t.columns = [['#', 'id', 5], ['Area', 'area', 22], ['Action point', 'actionPoint', 26], ['Observation - 17/11', 'observation', 40], ['Expected', 'expected', 60], ['Actual (automation)', 'actual', 90], ['Result', 'status', 9]]
    .map(([header, key, width]) => ({ header, key, width }));
  tcRows.forEach((r) => { const row = t.addRow(r); row.alignment = { wrapText: true, vertical: 'top' }; fill(row.getCell('status'), r.status); });
  head(t);

  const sc = wb.addWorksheet('Scenarios');
  sc.columns = [['Scenario', 'id', 9], ['Purpose', 'why', 50], ['Invoice', 'invoice', 13], ['Ageing customer', 'customer', 30], ['Ageing amount', 'ageing', 12], ['Pre-decl amount', 'pdAmount', 12], ['Interim credit', 'interim', 12], ['DBS stmt credit', 'stmt', 12], ['DBS stmt date', 'stmtDate', 12],
    ['Receipts', 'receipts', 44], ['Receipt status', 'rstatus', 36], ['Pre-decl status', 'pdStatus', 14], ['Matched Source', 'pdSource', 22], ['Invoice Amount (screen)', 'pdInv', 16], ['Bank Amount (screen)', 'pdBank', 16], ['Audit entries', 'audit', 70]]
    .map(([header, key, width]) => ({ header, key, width }));
  scenarios.forEach((x) => sc.addRow({ ...x, receipts: (x.receipts || []).map((r) => r.id).join(', '), rstatus: (x.receipts || []).map((r) => `${r.source} / ${r.category} / ${r.hqStatus || '—'} / ${r.status}${r.exception ? ` / ${r.exception}` : ''}`).join(' | '),
    pdStatus: x.pd?.Status, pdSource: x.pd?.['Matched Source'], pdInv: x.pd?.['Invoice Amount'], pdBank: x.pd?.['Bank Amount'], audit: (x.audit || []).map((a) => `${a.Timestamp} ${a.Action}: ${a.Details}`).join(' || ') }));
  sc.eachRow((row) => { row.alignment = { wrapText: true, vertical: 'top' }; });
  head(sc);

  await wb.xlsx.writeFile(outPath);
  return outPath;
}

// ---------------------------------------------------------------- main
(async () => {
  const startedAt = new Date();
  let exitCode = 0;
  const notes = [];
  const seeded = [];
  let scenarios = [];

  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null, acceptDownloads: true } });

    // ---- a. latest data (13-Nov statements already loaded: the count must not change)
    const stmtDay = '13/Nov/2026';
    const count13 = async () => (await readTracker(page, stmtDay, TODAY)).rows.filter((r) => r.date === stmtDay).length;
    const before13 = await count13();
    if (!SKIP_LATEST) {
      for (const sd of LATEST) {
        const entry = { label: sd.label };
        try { entry.sync = await sendAndWait(page, path.resolve(process.cwd(), sd.file), sd.subject, sd.re, /statement/i.test(sd.label) ? 180000 : 60000); } catch (e) { entry.error = e.message; logger.error(e.message); }
        seeded.push(entry);
      }
    }
    const after13 = await count13();
    logger.info(`Receipts with bank statement date ${stmtDay}: before ${before13}, after re-seeding ${after13}`);

    // ---- b. matching scenarios
    logger.step('Picking open SGD ageing invoices that no receipt / pre-declaration uses yet');
    const ageing = await readAgeing(AGEING_FILE);
    await openPreDecl(page);
    const pdBefore = (await readPreDeclGrid(page)).rows;
    const allReceipts = (await readTracker(page, '01/Oct/2026', TODAY)).rows;
    const usedRefs = new Set([...allReceipts.flatMap((r) => tokens(`${r.invoice} ${r.bl} ${r.raw['Reference Number'] || ''}`)), ...pdBefore.flatMap((p) => tokens(p['Invoice/BL Number']))]);
    const usedAmounts = new Set(allReceipts.map((r) => fmtAmt(r.amount)));
    const perInvoice = countBy(ageing, (r) => r.invoice);
    const perBl = countBy(ageing, (r) => r.bl);
    const pool = ageing.filter((r) => r.currency === 'SGD' && /^SG\d{7}$/.test(r.invoice) && perInvoice.get(r.invoice) === 1 && r.amount >= 100 && r.amount <= 5000
      && (!r.bl || perBl.get(r.bl) === 1) && !usedRefs.has(r.invoice) && !usedRefs.has(r.bl) && !usedAmounts.has(fmtAmt(r.amount)) && !usedAmounts.has(fmtAmt(r.amount - 25)));
    const pickedAmounts = new Set();
    const picks = [];
    for (const r of pool) { if (picks.length === 6) break; if (pickedAmounts.has(fmtAmt(r.amount))) continue; pickedAmounts.add(fmtAmt(r.amount)); picks.push(r); }
    if (picks.length < 6 && !SKIP_MATCH) throw new Error(`Only ${picks.length} unused SGD ageing invoices found — need 6.`);
    const def = [
      ['S1', 'Full match from the interim (item 7, 8, 9)', (a) => ({ interim: a })],
      ['S2', 'Interim credit 25.00 below the declared / ageing amount — variance (item 8, 9)', (a) => ({ interim: Math.round((a - 25) * 100) / 100 })],
      ['S3', 'Normal statement line dated yesterday, payment date today — date fails, invoice matches (item 7)', (a) => ({ stmt: a, stmtDate: YESTERDAY })],
      ['S4', 'Interim credit and the same transaction in the final DBS statement (today) — one receipt (item 6, 7, 9)', (a) => ({ interim: a, stmt: a, stmtDate: TODAY })],
      ['S5', 'No bank line — stays Open, then Force Close (item 9, 10)', () => ({})],
      ['S6', 'Statement line without reference — UnIdentified; Edit adds the invoice (item 11)', (a) => ({ stmt: a, stmtDate: TODAY, noRef: true })],
    ];
    // NOV12_SKIP_MATCH re-reads the scenarios saved by the run that seeded them (same NOV12_RUN_TAG)
    const scenarioFile = path.join(OUT_DIR, `scenarios-${RUN_TAG}.json`);
    if (SKIP_MATCH) {
      if (!fs.existsSync(scenarioFile)) throw new Error(`NOV12_SKIP_MATCH: ${scenarioFile} not found — set NOV12_RUN_TAG to the seeding run's tag.`);
      scenarios = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
    } else {
      scenarios = def.map(([id, why, f], i) => ({ id, why, invoice: picks[i].invoice, bl: picks[i].bl, customer: picks[i].customer, ageing: picks[i].amount, pdAmount: picks[i].amount, ...f(picks[i].amount) }));
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(scenarioFile, JSON.stringify(scenarios, null, 2));
    }
    scenarios.forEach((x) => logger.info(`${x.id}: ${x.invoice} ${x.customer} ageing ${fmtAmt(x.ageing)} | interim ${x.interim ?? '—'} | stmt ${x.stmt ?? '—'} ${x.stmtDate || ''}`));

    if (!SKIP_MATCH) {
      for (const x of scenarios) {
        const entry = { label: `Pre-declaration ${x.id} (${x.invoice})` };
        try { entry.sync = await sendAndWait(page, buildPreDeclaration(x), 'Pre-declaration', /pre.?declaration sync/i, 20000); } catch (e) { entry.error = e.message; logger.error(e.message); }
        seeded.push(entry);
      }
      const interimLines = scenarios.filter((x) => x.interim != null).map((x, i) => ({ id: x.id, invoice: x.invoice, amount: x.interim, otherRef: `${RUN_TAG}${String(i + 1).padStart(2, '0')}` }));
      const interimFile = await buildInterim(interimLines);
      const ie = { label: `Interim statement (${interimLines.map((l) => l.id).join(', ')})` };
      try { ie.sync = await sendAndWait(page, interimFile, 'Interim Bank Statement', /interim bank statement sync/i, 120000); } catch (e) { ie.error = e.message; logger.error(e.message); }
      seeded.push(ie);
      const stmtLines = scenarios.filter((x) => x.stmt != null).map((x) => ({ date: x.stmtDate, amount: x.stmt, description: x.noRef ? `Inward PayNow AUTOMATION PAYMENT ${x.id} OTHER` : `Inward PayNow ${x.invoice} ${RUN_TAG} ${x.id} INVOICE PAYMENT` }));
      const se = { label: `DBS SGD statement (${scenarios.filter((x) => x.stmt != null).map((x) => x.id).join(', ')})` };
      try { se.sync = await sendAndWait(page, buildDbsStatement(stmtLines), 'AR Cash App', /^bank statement sync/i, 180000); } catch (e) { se.error = e.message; logger.error(e.message); }
      seeded.push(se);
      // second send of the interim: composite key -> nothing new
      const ie2 = { label: 'Interim statement re-sent' };
      try { ie2.sync = await sendAndWait(page, interimFile, 'Interim Bank Statement', /interim bank statement sync/i, 120000); } catch (e) { ie2.error = e.message; logger.error(e.message); }
      seeded.push(ie2);
    }

    // ---- read the outcome
    logger.step('Reading receipts, exceptions, pre-declarations and audit for the scenarios');
    const findReceipts = async () => {
      const rows = (await readTracker(page, YESTERDAY, TODAY)).rows.filter((r) => r.currency === 'SGD');
      const exc = new Map((await readExceptions(page, YESTERDAY, TODAY)).map((e) => [e.id, e]));
      rows.forEach((r) => { const e = exc.get(r.id); r.exception = e?.exception || ''; r.inExceptions = !!e; r.excRemarks = e?.remarks || ''; });
      scenarios.forEach((x) => { const amts = [x.interim, x.stmt].filter((a) => a != null).map(fmtAmt); x.receipts = rows.filter((r) => amts.includes(fmtAmt(r.amount))); });
      return rows;
    };
    await findReceipts();
    for (const end = Date.now() + (SKIP_MATCH ? 0 : 10 * 60000); scenarios.some((x) => (x.interim != null || x.stmt != null) && !x.receipts.length) && Date.now() < end;) {
      await page.waitForTimeout(60000);
      await findReceipts();
    }
    const readPd = async () => { await openPreDecl(page); const g = await readPreDeclGrid(page); scenarios.forEach((x) => { x.pd = g.rows.find((p) => tokens(p['Invoice/BL Number']).includes(x.invoice)); }); return g; };
    let pdGrid = await readPd();
    let audit = await readAudit(page, TODAY, TODAY);
    const auditFor = (x) => audit.filter((a) => `${a.Action} ${a.Details}`.toUpperCase().includes(x.invoice) || x.receipts.some((r) => `${a.Details}`.includes(r.id)));
    scenarios.forEach((x) => { x.audit = auditFor(x); });
    const S = Object.fromEntries(scenarios.map((x) => [x.id, x]));
    const rDesc = (x) => (x.receipts.length ? x.receipts.map((r) => `${r.id} ${r.source} ${r.category}/${r.hqStatus || '—'}/${r.status}${r.exception ? `/${r.exception}` : ''}`).join('; ') : 'no receipt');
    const pdDesc = (x) => (x.pd ? `pre-declaration ${x.pd.Status}, source "${x.pd['Matched Source']}", invoice amt "${x.pd['Invoice Amount']}", bank amt "${x.pd['Bank Amount']}"` : 'pre-declaration not listed');
    const isClosed = (x) => /closed|matched/i.test(x.pd?.Status || '');
    const confirmed = (x) => x.audit.filter((a) => /confirm/i.test(`${a.Action} ${a.Details}`));

    // ---- 6 Composite key
    await tc('6', 'Composite key and templates', 'Interim statement key', 'Done',
      'S4: interim credit + the same transaction in the final DBS statement -> exactly one receipt; interim re-sent -> nothing new; latest 13-Nov statements re-sent -> receipt count unchanged',
      async () => {
        const s4 = S.S4.receipts.length;
        const dupAll = scenarios.filter((x) => x.receipts.length > 1).map((x) => `${x.id} x${x.receipts.length}`);
        const ok = s4 === 1 && !dupAll.length && (SKIP_LATEST || after13 === before13);
        return verdict(ok, `S4: ${s4} receipt(s) (${rDesc(S.S4)}); scenarios with more than one receipt: ${dupAll.join(', ') || 'none'}; 13-Nov receipts before / after re-seeding ${before13} / ${after13}`);
      });

    // ---- 7 Matching order
    await tc('7', 'Pre-declaration matching', 'Matching order', 'Payment Date is not checked with cash inflow tracker',
      'S1 / S4 matched from the interim (Matched Source Interim); S3 (statement dated yesterday, payment date today) still matched on the invoice, with "date failed, invoice matched" in the Audit Trails',
      async () => {
        const s1 = isClosed(S.S1) && /interim/i.test(S.S1.pd?.['Matched Source'] || '');
        const s4 = /interim/i.test(S.S4.pd?.['Matched Source'] || '');
        const s3 = isClosed(S.S3) && S.S3.audit.some((a) => /date.{0,10}fail/i.test(`${a.Action} ${a.Details}`));
        return verdict(s1 && s4 && s3, `S1 ${pdDesc(S.S1)}; S4 ${pdDesc(S.S4)}; S3 ${pdDesc(S.S3)}, receipt ${rDesc(S.S3)}, audit: ${S.S3.audit.map((a) => `${a.Action}: ${a.Details}`).join(' | ') || 'no entry for the invoice'}`);
      });

    // ---- 8 Auto-confirmation rules
    await tc('8', 'Pre-declaration matching', 'Auto-confirmation rules', 'Amt 3,806.17 - pre dec closed status instead of open, amount is showing Varianace',
      'S1 (full match): confirmation sent, pre-declaration Closed. S2 (variance 25.00): no confirmation to the customer, pre-declaration stays Open, receipt in the exception queue',
      async () => {
        const s1 = isClosed(S.S1) && confirmed(S.S1).length > 0;
        const s2 = S.S2.pd && /open/i.test(S.S2.pd.Status) && !confirmed(S.S2).length && S.S2.receipts.some((r) => r.inExceptions || /exception/i.test(r.status));
        return verdict(s1 && s2, `S1: ${pdDesc(S.S1)}; confirmation entries ${confirmed(S.S1).length}; receipt ${rDesc(S.S1)}. S2: ${pdDesc(S.S2)}; confirmation entries ${confirmed(S.S2).length}; receipt ${rDesc(S.S2)}`);
      });

    // ---- 9 AR ageing and trackers
    await tc('9', 'Pre-declaration matching', 'Check AR ageing and trackers', 'Done',
      'Open pre-declarations (S2, S5) show the ageing invoice amount; S1 matched in the tracker -> pre-declaration Closed; S2 exception -> Status "Exception" in the tracker; one inflow line per bank line',
      async () => {
        const invAmt = (x) => x.pd && Math.abs(money(x.pd['Invoice Amount']) - x.ageing) < 0.01;
        const s1 = isClosed(S.S1) && S.S1.receipts.some((r) => /matched/i.test(r.status));
        const s2 = S.S2.receipts.some((r) => /exception/i.test(r.status));
        const dup = scenarios.filter((x) => x.receipts.length > 1);
        return verdict(invAmt(S.S2) && invAmt(S.S5) && s1 && s2 && !dup.length,
          `Invoice Amount on screen — S2 "${S.S2.pd?.['Invoice Amount']}" (ageing ${fmtAmt(S.S2.ageing)}), S5 "${S.S5.pd?.['Invoice Amount']}" (ageing ${fmtAmt(S.S5.ageing)}); S1 ${pdDesc(S.S1)}, ${rDesc(S.S1)}; S2 tracker ${rDesc(S.S2)}; duplicate lines: ${dup.map((x) => x.id).join(', ') || 'none'}`);
      });

    // ---- 10 Force close (real change on the S5 test pre-declaration)
    await tc('10', 'Pre-declaration matching', 'Force close and Reject', 'Pre declaration should be closed but status should not reflect in cash inflow tracker',
      'S5 (Open, no bank line): Force Close -> status Closed, kept after reload, entry in the Audit Trails; Closed rows offer no Force Close',
      async () => {
        if (!S.S5.pd) return verdict(false, 'S5 pre-declaration not listed');
        const forced = S.S5.audit.filter((a) => /force close/i.test(a.Action));
        if (SKIP_MATCH && /closed/i.test(S.S5.pd.Status) && forced.length) {
          const closedWithForce = pdGrid.rows.filter((p) => /closed/i.test(p.Status) && /force close/i.test(p.Action || ''));
          return verdict(!closedWithForce.length, `Force Close done by the seeding run (not repeated): ${pdDesc(S.S5)}; audit ${forced.map((a) => `${a.Timestamp} ${a.Action}: ${a.Details}`).join(' | ')}; Closed rows still offering Force Close: ${closedWithForce.length}`);
        }
        if (!/open/i.test(S.S5.pd.Status)) return verdict(false, `S5 not Open before Force Close: ${pdDesc(S.S5)}`);
        await openPreDecl(page);
        const row = page.locator('table tbody tr', { hasText: S.S5.invoice }).first();
        await row.getByRole('button', { name: /force close/i }).click();
        await page.waitForTimeout(1500);
        const dlg = page.locator('.ant-modal:visible, .ant-popover:visible, .ant-popconfirm:visible, [role=dialog]:visible').last();
        let dialogText = '';
        if (await dlg.count()) {
          dialogText = (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 200);
          const box = dlg.locator('textarea, input[type=text]').first();
          if (await box.count()) await box.fill(`Automation ${RUN_TAG} S5 force close test`);
          await dlg.getByRole('button', { name: /^(ok|yes|confirm|force close|close|submit)$/i }).last().click();
        }
        await page.waitForTimeout(5000);
        await readPd();
        audit = await readAudit(page, TODAY, TODAY);
        S.S5.audit = auditFor(S.S5);
        const closedRows = (await readPreDeclGrid(page)).rows.filter((p) => /closed/i.test(p.Status));
        const closedWithForce = closedRows.filter((p) => /force close/i.test(p.Action || ''));
        const ok = /closed/i.test(S.S5.pd?.Status || '') && S.S5.audit.length > 0 && !closedWithForce.length;
        return verdict(ok, `${dialogText ? `Dialog "${dialogText}". ` : ''}After reload: ${pdDesc(S.S5)}; audit ${S.S5.audit.map((a) => `${a.Action}: ${a.Details}`).join(' | ') || 'no entry'}; Closed rows still offering Force Close: ${closedWithForce.length}`);
      });

    // ---- 11 Search pre-declarations on edit (real change on the S6 test receipt)
    await tc('11', 'Pre-declaration matching', 'Search pre-declarations on edit', 'Testing In progress',
      'S6 (UnIdentified, no reference): Edit -> Invoice = S6 invoice -> Save -> the open S6 pre-declaration is found and set to Matched / Closed; the receipt is matched',
      async () => {
        const r = S.S6.receipts[0];
        if (!r) return verdict(false, 'S6 receipt not found');
        const edited = S.S6.audit.filter((a) => /^edit$/i.test(a.Action));
        if (SKIP_MATCH && !r.inExceptions && edited.length) {
          return verdict(isClosed(S.S6), `Edit done by the seeding run (not repeated): ${pdDesc(S.S6)}; receipt ${rDesc(S.S6)}; audit ${S.S6.audit.map((a) => `${a.Timestamp} ${a.Action}: ${a.Details}`).join(' | ')}`);
        }
        if (!r.inExceptions) return verdict(false, `S6 receipt not in Exceptions before the edit: ${rDesc(S.S6)}`);
        const ex = new ExceptionsPage(page);
        await page.goto(`${AR_URL}/exceptions`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(4000);
        await ex.applyDateFilter(TODAY, TODAY);
        await page.waitForTimeout(4000);
        const search = page.getByPlaceholder(/search receipt/i).first();
        if (await search.count()) { await search.fill(r.id); await page.waitForTimeout(2500); }
        const row = page.locator('table tbody tr', { hasText: r.id }).first();
        await row.getByRole('button', { name: /^edit$/i }).click();
        await page.waitForTimeout(1500);
        await row.locator('input[aria-label="Invoice"]').fill(S.S6.invoice);
        await row.getByRole('button', { name: /^save$/i }).click();
        await page.waitForTimeout(8000);
        await findReceipts();
        await readPd();
        audit = await readAudit(page, TODAY, TODAY);
        S.S6.audit = auditFor(S.S6);
        const after = S.S6.receipts[0];
        const ok = isClosed(S.S6) && after && !after.inExceptions;
        return verdict(ok, `After Save: ${pdDesc(S.S6)}; receipt ${rDesc(S.S6)}; audit ${S.S6.audit.map((a) => `${a.Action}: ${a.Details}`).join(' | ') || 'no entry'}`);
      });

    // ---- 1 Session filters
    await tc('1', 'All Screens', 'Session filters', 'Date filter is working fine except after logging out , we are able to see the previously applied filter',
      'Dashboard / Tracker / Exceptions each keep their own range while navigating; a new session (fresh sign-in) opens with the default range, not the previously applied one',
      async () => {
        const set = async (url, from, to) => { await page.goto(`${AR_URL}${url}`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(4000); await fillDateInput(page.locator('.ant-picker input').nth(0), from); await fillDateInput(page.locator('.ant-picker input').nth(1), to); await page.getByRole('button', { name: /^apply$/i }).first().click(); await page.waitForTimeout(3000); };
        await set('', '10/Nov/2026', '11/Nov/2026');
        await sidebar(page, 'Cash Inflow Tracker').click(); await page.waitForTimeout(3000);
        await fillDateInput(page.locator('.ant-picker input').nth(0), '12/Nov/2026'); await fillDateInput(page.locator('.ant-picker input').nth(1), '13/Nov/2026'); await page.getByRole('button', { name: /^apply$/i }).first().click(); await page.waitForTimeout(3000);
        await sidebar(page, 'Exceptions').click(); await page.waitForTimeout(3000);
        await fillDateInput(page.locator('.ant-picker input').nth(0), '14/Nov/2026'); await fillDateInput(page.locator('.ant-picker input').nth(1), '15/Nov/2026'); await page.getByRole('button', { name: /^apply$/i }).first().click(); await page.waitForTimeout(3000);
        const seen = {};
        for (const [name, key] of [['Dashboard', 'dash'], ['Cash Inflow Tracker', 'tracker'], ['Exceptions', 'exc']]) { await sidebar(page, name).click(); await page.waitForTimeout(3500); seen[key] = (await pickerValues(page)).join(' - '); }
        const kept = seen.dash === '10/Nov/2026 - 11/Nov/2026' && seen.tracker === '12/Nov/2026 - 13/Nov/2026' && seen.exc === '14/Nov/2026 - 15/Nov/2026';
        const fresh = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
        const fp = fresh.page;
        const fs2 = {};
        for (const [url, key] of [['', 'dash'], ['/tracker', 'tracker'], ['/exceptions', 'exc']]) { await fp.goto(`${AR_URL}${url}`, { waitUntil: 'domcontentloaded' }); await fp.waitForTimeout(5000); fs2[key] = (await pickerValues(fp)).join(' - '); }
        await fresh.context.close();
        const leaked = Object.entries(fs2).filter(([k, v]) => v === seen[k]).map(([k, v]) => `${k} ${v}`);
        return verdict(kept && !leaked.length, `Navigating back: Dashboard ${seen.dash}, Tracker ${seen.tracker}, Exceptions ${seen.exc} (${kept ? 'each kept its own' : 'NOT kept'}). New session: Dashboard ${fs2.dash || 'empty'}, Tracker ${fs2.tracker || 'empty'}, Exceptions ${fs2.exc || 'empty'}${leaked.length ? ` — previous filter still applied: ${leaked.join('; ')}` : ' — defaults'}`);
      });

    // ---- 2 Default view
    await openPreDecl(page);
    const pickers0 = await pickerValues(page);
    const status0 = (await page.locator('main .ant-select').first().innerText().catch(() => '')).trim();
    const pager0 = await page.locator('.ant-pagination, button[aria-label="Page 1"]').count();
    pdGrid = await readPreDeclGrid(page);
    await tc('2', 'Pre-declaration screen', 'Default view', 'Done',
      'No date / status filter on opening -> every pre-declaration (Open and Closed) listed, with paging',
      async () => {
        const st = countBy(pdGrid.rows, (p) => p.Status);
        const ok = pickers0.every((v) => !v) && /all/i.test(status0) && st.has('Open') && st.has('Closed') && pager0 > 0;
        return verdict(ok, `Date filter "${pickers0.join(' - ') || 'empty'}", status "${status0}"; ${pdGrid.rows.length} row(s): ${fmtCounts(st)}; paging control ${pager0 ? 'present' : 'absent'}`);
      });

    // ---- 3 Clear button and status filter
    await tc('3', 'Pre-declaration screen', 'Clear button and status filter', 'Reset Button is in place',
      'Status filter Open -> only Open rows, Closed -> only Closed rows; Reset clears the date range and status and lists everything again',
      async () => {
        const all = pdGrid.rows.length;
        await pickStatus(page, 'Open');
        const open = (await readPreDeclGrid(page)).rows;
        await pickStatus(page, 'Closed');
        const closed = (await readPreDeclGrid(page)).rows;
        await fillDateInput(page.locator('.ant-picker input').nth(0), TODAY); await fillDateInput(page.locator('.ant-picker input').nth(1), TODAY);
        await page.getByRole('button', { name: /^apply$/i }).first().click(); await page.waitForTimeout(3000);
        await page.getByRole('button', { name: 'Reset', exact: true }).first().click(); await page.waitForTimeout(3500);
        const afterReset = (await readPreDeclGrid(page)).rows.length;
        const pk = await pickerValues(page);
        const st = (await page.locator('main .ant-select').first().innerText().catch(() => '')).trim();
        const ok = open.length > 0 && open.every((p) => /open/i.test(p.Status)) && closed.length > 0 && closed.every((p) => /closed/i.test(p.Status)) && open.length + closed.length === all && afterReset === all && pk.every((v) => !v);
        return verdict(ok, `All ${all}; Open filter ${open.length} (${fmtCounts(countBy(open, (p) => p.Status))}); Closed filter ${closed.length} (${fmtCounts(countBy(closed, (p) => p.Status))}); after Reset ${afterReset} row(s), dates "${pk.join(' - ') || 'empty'}", status "${st}"`);
      });

    // ---- 4 New columns
    const trackerHeaders = (await readTracker(page, TODAY, TODAY)).headers.filter(Boolean);
    // 18-Nov #10 fixed the Pre Declaration columns (in this order); 19-Nov #15 replaced the three tracker
    // amounts with a "Pre Declaration" (Yes / No) column.
    await tc('4', 'Pre-declaration screen', 'New columns', 'Please refer to the Cash App screen Labelling folder in sharepoint for the column headers',
      'Pre Declaration columns in order: ID, Received Date, Response Date, From, Entity, Bank, Payment Date, Pre-declaration amount, Bank amount, Ageing (Invoice) amount, Currency, Status, Action, plus Matched Source; the tracker has a Pre Declaration column',
      async () => {
        const h = pdGrid.headers;
        const ordered = [/^pre[- ]?declaration id$/i, /^received date$/i, /^response (sent )?date$/i, /^from$/i, /^entity$/i, /^bank( name)?$/i, /^payment date$/i,
          /^pre[- ]?declaration amount$/i, /^bank( statement)? amount$/i, /^(invoice|ageing) amount$/i, /^currency$/i, /^status$/i, /^action$/i];
        const idx = ordered.map((re) => h.findIndex((x) => re.test(x)));
        const missing = ordered.filter((re, i) => idx[i] < 0).map((re) => String(re).replace(/^\/\^|\$\/i$/g, ''));
        const outOfOrder = idx.slice(1).map((v, i) => (v >= 0 && idx[i] >= 0 && v < idx[i] ? `${h[v]} before ${h[idx[i]]}` : null)).filter(Boolean);
        const source = h.some((x) => /matched source/i.test(x));
        const trackerPd = trackerHeaders.some((x) => /^pre[- ]?declaration$/i.test(x));
        return verdict(!missing.length && !outOfOrder.length && source && trackerPd, `Pre Declaration columns: ${h.join(' | ')}${missing.length ? `; missing ${missing.join(', ')}` : ''}${outOfOrder.length ? `; not in the agreed order: ${outOfOrder.join('; ')}` : ''}${source ? '' : '; no Matched Source'}. Tracker Pre Declaration column: ${trackerPd ? 'yes' : 'no'}`);
      });

    // ---- 5 Export to Excel
    await tc('5', 'Pre-declaration screen', 'Export to Excel', 'Done',
      'Export Excel on the Pre Declaration screen downloads every listed row with the screen columns',
      async () => {
        await openPreDecl(page);
        const listed = (await readPreDeclGrid(page)).rows.length;
        await openPreDecl(page);
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: /export excel/i }).first().click()]);
        const file = path.join(WORK_DIR, `pre-declaration-export-${Date.now()}.xlsx`);
        fs.mkdirSync(WORK_DIR, { recursive: true });
        await dl.saveAs(file);
        const rows = await readRows(file);
        const hdr = (rows[1] || []).map(str).filter(Boolean);
        const n = rows.filter(Boolean).length - 1;
        return verdict(n === listed, `File "${dl.suggestedFilename()}": ${n} data row(s) vs ${listed} listed; columns ${hdr.join(' | ')}`);
      });

    // ---- 12 Tracker statuses
    // A wide window (the 17-Nov data was cleared): the same window on the tracker and the Dashboard.
    const day = '01/Oct/2026';
    const t17 = (await readTracker(page, day, TODAY)).rows;
    const d17 = await readDashboard(page, day, TODAY);
    await tc('12', 'Cash Inflow tracker', 'Inflow tracker statuses', 'Cash Inflow Tracker headers are not as per our labelling requirements',
      `Tracker (${day} - ${TODAY}) lists every credit of every status — Matched, UnIdentified, UnApplied, Non-AR, exceptions — as many as the Dashboard "Credit transactions"`,
      async () => {
        const ok = t17.length === (d17['Credit transactions'] || 0) && t17.some((r) => /exception/i.test(r.status)) && t17.some((r) => /matched/i.test(r.status));
        return verdict(ok, `Tracker ${t17.length} row(s) vs Dashboard credit transactions ${d17['Credit transactions'] ?? '—'}; Status ${fmtCounts(countBy(t17, (r) => r.status))}; Category ${fmtCounts(countBy(t17, (r) => r.category))}; HQ Status ${fmtCounts(countBy(t17, (r) => r.hqStatus))}`);
      });

    // ---- 13 Category filter
    // 18-Nov #8: the Category filter is the four category tiles (AR, Non-AR, Unidentified with / without
    // reference) on "Receipt Status"; 12-Nov #13 asks for a multi-select whose export follows the filter.
    await tc('13', 'Cash Inflow tracker', 'Category filter', 'Cash Inflow Tracker category are not as per our labelling requirements',
      'Category tiles filter the tracker, two tiles together list both categories (multi-select), and the export follows the filter',
      async () => {
        const tracker = new CashInflowTrackerPage(page);
        await page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded' }); await tracker.expectLoaded();
        await tracker.applyDateFilter(day, TODAY); await page.waitForTimeout(3000);
        const tiles = tracker.categoryTiles;
        const shown = [];
        for (const t of tiles) if (await tracker.categoryTile(t).count()) shown.push(t);
        if (shown.length < tiles.length) return verdict(false, `Category tiles shown: ${shown.join(', ') || 'none'}`);
        const picks = ['AR', 'Unidentified with reference'];
        for (const t of picks) { await tracker.applyQuickFilter(tracker.categoryTile(t)); await page.waitForTimeout(1500); }
        const file = await tracker.exportCashInflowTrackerExcel();
        const rows = await readRows(file);
        const hdr = rows[1].map(str); const ci = hdr.indexOf('Receipt Status');
        const data = rows.slice(2).filter(Boolean);
        const cats = countBy(data, (v) => str(v[ci]));
        const want = t17.filter((r) => picks.some((x) => x.toLowerCase() === String(r.raw['Receipt Status'] || '').toLowerCase())).length;
        const both = picks.every((x) => [...cats.keys()].some((k) => k.toLowerCase() === x.toLowerCase()));
        const follows = data.length === want && [...cats.keys()].every((k) => picks.some((x) => x.toLowerCase() === k.toLowerCase()));
        return verdict(both && follows, `Tiles ${shown.join(', ')}. Selected ${picks.join(' + ')} -> export ${data.length} row(s) (${fmtCounts(cats)}) vs ${want} such rows in the tracker (${both ? 'both categories listed' : 'only one category listed — the tiles are not multi-select'}; ${follows ? 'export follows the filter' : 'export does not follow the filter'})`);
      });

    // ---- 14 GFS receipt export
    await tc('14', 'Cash Inflow tracker', 'GFS receipt export', 'Cash Inflow Tracker category are not as per our labelling requirements',
      `GFS receipt export (${day} - ${TODAY}) holds every receipt except Non-AR`,
      async () => {
        const tracker = new CashInflowTrackerPage(page);
        await page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(5000);
        await tracker.applyDateFilter(day, TODAY); await page.waitForTimeout(2500);
        const file = await tracker.exportGfsReceiptFileExcel();
        const { ids, files } = await readGfsReceipts(file);
        const expected = t17.filter((r) => !/^(nar|non-?ar)$/i.test(r.category));
        const nar = t17.filter((r) => /^(nar|non-?ar)$/i.test(r.category) && ids.has(r.id));
        const missing = expected.filter((r) => !ids.has(r.id));
        return verdict(!nar.length && !missing.length, `GFS export "${path.basename(file)}" (${files} workbook(s), one per bank account): ${ids.size} receipt(s); tracker ${t17.length} (Non-AR ${t17.length - expected.length}); missing non-NAR: ${missing.length} (${fmtCounts(countBy(missing, (r) => `${r.category}/${r.status}`))}); Non-AR included: ${nar.length}`);
      });

    // ---- persisted-state audit of the two real changes (S5 Force Close, S6 Edit)
    await readPd();
    await findReceipts();
    notes.push(`Persisted state after the run — S5: ${pdDesc(S.S5)}; S6: ${pdDesc(S.S6)}, receipt ${rDesc(S.S6)}.`);
    notes.push('The session is never logged out (Microsoft sign-in needs MFA); item 1 uses a fresh browser session from the saved sign-in as the new login.');
    notes.push('Item 6 is checked on DBS SGD only (interim + final statement of the same transaction); CITI and SCB interim keys are not covered by this run.');
    notes.push(`Scenario pre-declarations carry reference ${RUN_TAG}-S1..S6 and today's payment date; the interim lines carry today's dates.`);
  } catch (error) {
    logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
    notes.push(`Run stopped early: ${error.message.split('\n')[0]}`);
    exitCode = 1;
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  logger.step(`Summary: ${results.filter((r) => r.status === 'PASS').length}/${results.length} action points passed, ${failed.length} failed, ${results.filter((r) => r.status === 'SKIP').length} not reproducible`);
  if (failed.length) {
    exitCode = 1;
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  }
  tcRows.sort((a, b) => Number(a.id) - Number(b.id));
  const reportPath = await writeExcelReport({ scenarios, seeded, notes, startedAt, finishedAt: new Date() });
  logger.info(`Excel report written to ${reportPath}`);
  process.exit(exitCode);
})();

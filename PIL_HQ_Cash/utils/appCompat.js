const { AR_URL } = require('./config');
const { today, fillDateInput } = require('./dateUtils');

/**
 * Helpers that keep the standalone scripts (22-32) working with the
 * 18/19-Nov-2026 build, re-confirmed live 2026-11-30:
 *
 *  - The date filter of the Cash Inflow Tracker / Exceptions / Dashboard has
 *    moved between the upload day (Accounting Date, 24-Nov) and the bank
 *    statement date (30-Nov), and a range without statements falls back to
 *    other data (30-Nov: "today" listed everything). Reads therefore run from
 *    the statement's first date up to today — that window holds the
 *    statement's lines either way — and checks key rows by their "Bank
 *    Statement Date" column.
 *  - Tracker columns: "Category" now holds the match status (Auto Matched /
 *    Manual Matched / Exceptions), "Receipt Status" the category (AR /
 *    Non-AR / Unidentified with / without reference); "Name of Customer" is
 *    "Customer Name", "Entered Amount" is "Applied Amount".
 *  - Exceptions columns: "Receipt ID", "Customer Name", "Sub-Category",
 *    "Invoice", "Applied Amount" (was Receipt, Customer, Exception,
 *    Suggested invoice, Entered Amount).
 *  - Pre Declaration columns: "Pre Declaration Amount", "Invoice/BLNumber",
 *    "Status" (was Amount / Pre-declaration Amount, Invoice/BL Number, IsOpen).
 *  - Dashboard: per-bank tiles ("CITI Bank") became a Bank multi-select
 *    filter; "UnIdentified receipts" split into with / without reference.
 *  - Audit Trails gets many entries a day, so a sync entry can sit beyond
 *    the first page — sync counts search and read every page.
 */

const CATEGORY_FROM_RECEIPT_STATUS = { AR: 'HQ', 'NON-AR': 'NAR' };
const STATUS_FROM_CATEGORY = { EXCEPTIONS: 'Exception', 'MANUAL MATCHED': 'Matched' };

/** End of a read window: today, so receipts uploaded since the statement dates are included. */
function windowEnd() {
  return today();
}

/** Adds the pre-19-Nov field names to a tracker export / grid row (in place) and returns it. */
function normalizeTrackerRow(o) {
  if (o.Status === undefined && o['Receipt Status'] !== undefined) {
    const rs = String(o['Receipt Status'] || '').trim();
    const cat = String(o.Category || '').trim();
    o.Status = STATUS_FROM_CATEGORY[cat.toUpperCase()] || cat;
    o.Category = CATEGORY_FROM_RECEIPT_STATUS[rs.toUpperCase()] || rs.replace(/^Unidentified/i, 'UnIdentified');
  }
  if (o['Name of Customer'] === undefined && o['Customer Name'] !== undefined) o['Name of Customer'] = o['Customer Name'];
  if (o['Entered Amount'] === undefined && o['Applied Amount'] !== undefined) o['Entered Amount'] = o['Applied Amount'];
  // "HQ Status" (Applied / UnApplied / Short Paid ...) left the tracker on 19-Nov: a matched receipt is Applied;
  // for an exception the Exceptions "Sub-Category" holds it (see normalizeExceptionRow).
  if (o['HQ Status'] === undefined && o.Status !== undefined) o['HQ Status'] = /matched/i.test(o.Status) ? 'Applied' : '';
  return o;
}

/** Adds the pre-19-Nov field names to an Exceptions grid row (in place) and returns it. */
function normalizeExceptionRow(o) {
  if (o.Receipt === undefined && o['Receipt ID'] !== undefined) o.Receipt = o['Receipt ID'];
  if (o.Customer === undefined && o['Customer Name'] !== undefined) o.Customer = o['Customer Name'];
  if (o['Suggested invoice'] === undefined && o.Invoice !== undefined) o['Suggested invoice'] = o.Invoice;
  if (o['Entered Amount'] === undefined && o['Applied Amount'] !== undefined) o['Entered Amount'] = o['Applied Amount'];
  // "HQ Status" -> Sub-Category (Unapplied / Short paid / Over paid / Bank charges / WHT)
  if (o['HQ Status'] === undefined && o['Sub-Category'] !== undefined) o['HQ Status'] = /^[-—]?$/.test(o['Sub-Category']) ? '' : o['Sub-Category'];
  if (o.Exception === undefined && o['Sub-Category'] !== undefined) {
    const rs = String(o['Receipt Status'] || '').trim();
    o.Exception = /^unidentified/i.test(rs) ? 'UnIdentified' : o['Sub-Category'];
  }
  // the Exceptions grid shows "270.00" with the currency in its own column; the scripts read "270.00 SGD"
  if (o['Receipt Amount'] && !/[A-Z]{3}/.test(o['Receipt Amount']) && /^[A-Z]{3}$/.test(o.Currency || '')) o['Receipt Amount'] = `${o['Receipt Amount']} ${o.Currency}`;
  if (o['Receipt Status'] !== undefined && (o.Category === undefined || o.Category === o['Receipt Status'])) {
    const rs = String(o['Receipt Status'] || '').trim();
    o.Category = CATEGORY_FROM_RECEIPT_STATUS[rs.toUpperCase()] || rs.replace(/^Unidentified/i, 'UnIdentified');
  }
  return o;
}

/** Adds the old Pre Declaration field names to a grid row (in place) and returns it. */
function normalizePreDeclarationRow(o) {
  if (o['Invoice/BL Number'] === undefined && o['Invoice/BLNumber'] !== undefined) o['Invoice/BL Number'] = o['Invoice/BLNumber'];
  const amount = o['Pre Declaration Amount'] ?? o['Pre-declaration Amount'];
  if (o.Amount === undefined && amount !== undefined) o.Amount = amount;
  if (o['Pre-declaration Amount'] === undefined && amount !== undefined) o['Pre-declaration Amount'] = amount;
  if (o.IsOpen === undefined && o.Status !== undefined) o.IsOpen = o.Status;
  return o;
}

/** "DD/Mon/YYYY" -> sortable number (NaN when not a date). */
function appDayValue(text) {
  const m = String(text || '').match(/(\d{2})\/([A-Za-z]{3})\/(\d{4})/);
  if (!m) return NaN;
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
  return Number(m[3]) * 10000 + (mon + 1) * 100 + Number(m[1]);
}

/** True when a row's Bank Statement Date lies in [from, to] (app date strings). */
function inStatementRange(row, from, to, field = 'Bank Statement Date') {
  const v = appDayValue(row[field] ?? row.date);
  return v >= appDayValue(from) && v <= appDayValue(to);
}

/**
 * Number of Audit Trails entries for today whose "Action Details" matches `re`.
 * Searches for `term` first (the log has many entries a day) and reads every page.
 */
async function countAuditEntries(page, re, term = 'sync') {
  await page.goto(`${AR_URL}/audit`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const pickers = page.locator('.ant-picker input');
  await pickers.first().waitFor({ state: 'visible', timeout: 30000 });
  const { fillDateInput } = require('./dateUtils');
  await fillDateInput(pickers.nth(0), today());
  await fillDateInput(pickers.nth(1), today());
  await page.getByRole('button', { name: /^apply$/i }).first().click();
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const search = page.getByPlaceholder(/search/i).first();
  if (term && (await search.count())) {
    await search.fill(term);
    await search.press('Enter');
    await page.waitForTimeout(2000);
  }
  let n = 0;
  for (let p = 0; p < 60; p++) {
    const rows = await page.locator('.ant-table-tbody tr.ant-table-row').evaluateAll((trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, ' ')));
    n += rows.filter((t) => re.test(t)).length;
    const next = page.locator('button[aria-label="Next page"]:not([disabled])').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(1500);
  }
  return n;
}

/**
 * Leaves exactly `value` selected in a Dashboard multi-select filter (Entity / Bank /
 * Currency). With "All" selected one click selects every option, so each option is
 * toggled by its own selected state until only `value` is on.
 */
async function selectOnly(page, label, value) {
  const select = page.locator('main .ant-select-multiple').filter({ has: page.locator(`input[aria-label="${label}"]`) }).first();
  if (!(await select.count())) return false;
  await select.click();
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  for (let pass = 0; pass < 6; pass++) {
    const state = await options.evaluateAll((els) => els.map((e) => ({ text: e.innerText.trim(), on: e.classList.contains('ant-select-item-option-selected') })));
    const wrong = state.filter((o) => !/^all$/i.test(o.text) && (o.text.toUpperCase() === value.toUpperCase()) !== o.on)
      .sort((a, b) => (b.text.toUpperCase() === value.toUpperCase()) - (a.text.toUpperCase() === value.toUpperCase()));
    if (!wrong.length) break;
    await options.filter({ hasText: new RegExp(`^${wrong[0].text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first().click();
    await page.waitForTimeout(700);
  }
  await page.keyboard.press('Escape');
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  return true;
}

/** Dashboard tile values ("<title> <n>") on the current page, as { title: n }. */
async function readTiles(page) {
  const stats = await page.locator('.ant-statistic').evaluateAll((e) => e.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  const tiles = {};
  stats.forEach((s) => { const m = s.match(/^(.*?)\s+(\d[\d,]*)$/); if (m) tiles[m[1].trim()] = Number(m[2].replace(/,/g, '')); });
  return tiles;
}

/**
 * Credit transactions for one bank: narrows the Bank filter to `bank` on the
 * already-open Dashboard, reads the tile and reloads the Dashboard (filters are
 * kept in memory per screen).
 */
async function bankCredit(page, bank) {
  if (!(await selectOnly(page, 'Bank', bank))) return null;
  const tiles = await readTiles(page);
  const key = Object.keys(tiles).find((t) => /^credit transactions$/i.test(t));
  const v = key ? tiles[key] : null;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.ant-statistic').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  return v;
}

/** All Dashboard tiles with the Bank filter narrowed to `bank` (then reloads), or null without a Bank filter. */
async function bankTiles(page, bank) {
  if (!(await selectOnly(page, 'Bank', bank))) return null;
  const tiles = await readTiles(page);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.ant-statistic').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  return tiles;
}

/** A tile value by its title, case-insensitive (null when not shown). */
function tile(tiles, title) {
  const key = tiles && Object.keys(tiles).find((t) => t.toLowerCase() === title.toLowerCase());
  return key ? tiles[key] : null;
}

/**
 * Tracker and Exceptions rows as one list of receipts. Since 12-Nov (#12) the tracker lists every
 * credit, exceptions included, so adding the two lists counts each exception twice: a receipt in
 * both is kept once, as its Exceptions row (which carries the exception sub-category).
 */
function mergeReceipts(trackerRows, exceptionRows, idOf = (r) => r.id || r['Receipt ID'] || r.Receipt) {
  const inExceptions = new Set(exceptionRows.map(idOf));
  return [...exceptionRows, ...trackerRows.filter((r) => !inExceptions.has(idOf(r)))];
}

/**
 * Receipt detail page (/ar/matching/<id>), read only. Re-confirmed live 2026-11-30: header
 * "<- Back to Cash Inflow Tracker", the receipt ID (h4), Category / Sub-Category / Receipt Status,
 * then the cards "Raw bank statement" (Bank Name, Transaction Date, Receipt Amount, Description,
 * Invoice / BL number detected, Customer detected, Customer found), "AR aging matches" (Total
 * Invoice Amount, Receipt Amount, Variance), "Declarations" (Pre / Post Declaration Yes/No, Date,
 * Status) and "Audit Trail". The "Matching workspace" heading and the "Suggested action" card are
 * gone; label and value now share one line, tab-separated.
 */
function detailPairs(text) {
  const o = {};
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  lines.forEach((l, i) => {
    if (l.includes('\t')) {
      const [k, ...v] = l.split('\t');
      if (!(k.trim() in o)) o[k.trim()] = v.join(' ').trim();
    } else if (i + 1 < lines.length && !lines[i + 1].includes('\t') && !(l in o)) o[l] = lines[i + 1];
  });
  return o;
}

async function readReceiptDetail(page, idOrUrl) {
  const url = /^https?:/.test(idOrUrl) ? idOrUrl : `${AR_URL}/matching/${String(idOrUrl).replace(/^RCT-/, '')}`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.getByText('Raw bank statement', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(1500);
  const cards = await page.locator('.ant-card').evaluateAll((els) => els.map((c) => ({
    title: (c.querySelector('.ant-card-head-title')?.innerText || '').split('\n')[0].trim(),
    text: c.innerText,
  })));
  const main = await page.locator('main, .ant-layout-content').first().innerText().catch(() => '');
  const card = (title) => cards.find((c) => c.title.toLowerCase() === title.toLowerCase());
  const bank = detailPairs(card('Raw bank statement')?.text);
  const ageing = detailPairs(card('AR aging matches')?.text);
  const decl = card('Declarations')?.text || '';
  const head = detailPairs(main.split(/\nRaw bank statement\n/)[0]);
  const blank = (v) => (/^(not detected|-|—)?$/i.test(String(v || '').trim()) ? '' : String(v).trim());
  const declOf = (name) => {
    const m = decl.match(new RegExp(`${name}\\t([^\\n]*)\\nDate\\t([^\\n]*)(?:\\nStatus\\t([^\\n]*))?`, 'i'));
    return m ? { declared: m[1].trim(), date: blank(m[2]), status: blank(m[3]) } : null;
  };
  const detail = {
    receiptId: (main.match(/RCT-[0-9a-f-]+/i) || [])[0] || '',
    category: blank(head.Category), subCategory: blank(head['Sub-Category']), receiptStatus: blank(head['Receipt Status']),
    bankName: bank['Bank Name'] || '', transactionDate: bank['Transaction Date'] || '', receiptAmount: bank['Receipt Amount'] || '',
    description: bank.Description || '',
    invoice: blank(bank['Invoice number detected']), bl: blank(bank['BL number detected']),
    customer: blank(bank['Customer detected']), customerFound: blank(bank['Customer found']),
    ageingText: card('AR aging matches')?.text || '', ageingCustomer: blank(ageing.Customer || ageing['Customer Name']),
    totalInvoiceAmount: ageing['Total Invoice Amount'] || '', variance: ageing.Variance || '',
    preDeclaration: declOf('Pre Declaration'), postDeclaration: declOf('Post Declaration'),
    hasAuditTrail: !!card('Audit Trail'), matchSource: (main.match(/match(?:ed)? source[ \t]*([^\n]+)/i) || [])[1] || '',
    cardTitles: cards.map((c) => c.title), text: main,
  };
  // What the old "Suggested action" card summed up: the status of the receipt.
  detail.action = [detail.category, detail.subCategory || detail.receiptStatus].filter(Boolean).join(' / ');
  detail.actionTitle = detail.subCategory || detail.receiptStatus;
  return detail;
}

/**
 * Every grid row of an AR screen ('/tracker', '/exceptions') for [from, to], as
 * { <Header>: <cell text> }, with the "N records" footer total (null when the
 * screen has none). Seen live 2026-11-30: the grid keeps the old rows for ~3s
 * after Apply, so it waits for the grid to change before reading.
 */
async function readScreenRows(page, screenPath, from, to) {
  await page.goto(`${AR_URL}${screenPath}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const pickers = page.locator('.ant-picker input');
  await pickers.first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  const signature = () => page.evaluate(() => {
    const m = (document.querySelector('main')?.innerText || '').match(/[\d,]+\s+records?/i);
    const rows = document.querySelectorAll('.ant-table-tbody tr.ant-table-row');
    return `${m ? m[0] : ''}|${rows.length}|${rows[0]?.innerText || ''}`;
  }).catch(() => '');
  await fillDateInput(pickers.nth(0), from);
  await fillDateInput(pickers.nth(1), to);
  const before = await signature();
  await page.getByRole('button', { name: /^apply$/i }).first().click();
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  for (let i = 0; i < 12 && (await signature()) === before; i++) await page.waitForTimeout(500);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1000);
  const readGrid = () => page.locator('.ant-table').first().evaluate((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((h) => h.innerText.replace(/[\s⇅↑↓]+$/, '').replace(/\s+/g, ' ').trim());
    return [...t.querySelectorAll('tbody tr.ant-table-row')].map((tr) =>
      Object.fromEntries([...tr.querySelectorAll('td')].map((td, i) => [heads[i] || `col${i}`, td.innerText.replace(/\s+/g, ' ').trim()])));
  }).catch(() => []);
  const footer = ((await page.locator('main').innerText().catch(() => '')).match(/([\d,]+)\s+records?/i) || [])[1];
  const total = footer ? Number(footer.replace(/,/g, '')) : null;
  const rows = await readGrid();
  for (let i = 0; i < 60; i++) {
    const next = page.locator('button[aria-label="Next page"]:not([disabled]), li.ant-pagination-next:not(.ant-pagination-disabled) button').first();
    if (!(await next.count()) || (total !== null && rows.length >= total)) break;
    await next.click();
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1200); // stays under the 300 requests / minute limit
    rows.push(...(await readGrid()));
  }
  return { rows, total };
}

module.exports = {
  windowEnd, normalizeTrackerRow, normalizeExceptionRow, normalizePreDeclarationRow,
  appDayValue, inStatementRange, countAuditEntries, selectOnly, readTiles, bankCredit, bankTiles, tile, mergeReceipts,
  detailPairs, readReceiptDetail, readScreenRows,
};

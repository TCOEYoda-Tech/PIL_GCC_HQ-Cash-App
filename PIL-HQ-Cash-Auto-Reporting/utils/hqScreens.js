const { AR_URL } = require('./config');
const { fillDateInput, daysAgo, today, MONTHS } = require('./dateUtils');

/**
 * Small, screen-agnostic helpers shared by the screen-wise specs (26-35).
 * Every AR screen (re-confirmed live 2026-10-19) has the same header layout:
 * two AntD date pickers + "Apply", and one .ant-table grid whose sortable
 * headers carry a trailing "⇅" glyph.
 */

const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Navigates to /ar<path>, applies a <days>-day window and waits for rows or an empty state. */
async function openScreen(page, path, { days = 365, from, to } = {}) {
  await page.goto(`${AR_URL}${path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitOutRateLimit(page, `${AR_URL}${path}`);
  const pickers = page.locator('.ant-picker input');
  await pickers.first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await applyRange(page, from || daysAgo(days), to || today());
}

/**
 * The app rate-limits each user (300 requests / minute, seen live 2026-11-23)
 * and then serves a bare "Too many requests this minute (limit 300). Retry in
 * <n>s." page. Waits the given time and reloads (up to 4 times).
 */
async function waitOutRateLimit(page, url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const body = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
    const m = body.match(/too many requests.*?retry in (\d+)\s*s/i);
    if (!m) return;
    await page.waitForTimeout((Number(m[1]) + 3) * 1000);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
}

async function applyRange(page, from, to) {
  const pickers = page.locator('.ant-picker input');
  await fillDateInput(pickers.nth(0), from);
  await fillDateInput(pickers.nth(1), to);
  // Seen live 2026-11-30: the grid keeps the default (today's) rows for ~3s after Apply and then
  // re-renders with the range, so wait for the rows / footer to change before anyone reads them.
  const signature = () => page.evaluate(() => {
    const m = (document.querySelector('main')?.innerText || '').match(/·\s*[\d,]+\s+records?/i);
    const rows = document.querySelectorAll('.ant-table-tbody tr.ant-table-row');
    return `${m ? m[0] : ''}|${rows.length}|${rows[0]?.innerText || ''}`;
  }).catch(() => '');
  const before = await signature();
  await page.getByRole('button', { name: /^apply$/i }).click();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  for (let i = 0; i < 12 && (await signature()) === before; i++) await page.waitForTimeout(500);
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  const rows = page.locator('.ant-table-tbody tr.ant-table-row');
  const gotRows = await rows.first().waitFor({ state: 'visible', timeout: 15000 }).then(() => true, () => false);
  if (!gotRows) await page.waitForTimeout(1500);
}

function normalizeHeader(h) {
  return String(h || '').replace(/[\s⇅↑↓]+$/, '').replace(/\s+/g, ' ').trim();
}

/** Reads the screen's main grid into [{ <Header>: <cell text> }]. */
async function readTable(page) {
  const table = page.locator('.ant-table').first();
  if (!(await table.count())) return [];
  return table.evaluate((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((h) => h.innerText.replace(/[\s⇅↑↓]+$/, '').replace(/\s+/g, ' ').trim());
    return [...t.querySelectorAll('tbody tr.ant-table-row')].map((tr) =>
      Object.fromEntries([...tr.querySelectorAll('td')].map((td, i) => [heads[i] || `col${i}`, td.innerText.replace(/\s+/g, ' ').trim()]))
    );
  });
}

/** readTable over every page of the grid ("Next page" until disabled), back on page 1 afterwards. */
async function readAllPages(page, maxPages = 50) {
  const rows = [];
  for (let p = 0; p < maxPages; p++) {
    rows.push(...await readTable(page));
    const next = page.locator('button[aria-label="Next page"]:not([disabled]), li.ant-pagination-next:not(.ant-pagination-disabled) button').first();
    if (!(await next.count())) break;
    await next.click();
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1500); // stays well under the 300 requests / minute limit
  }
  const first = page.locator('button[aria-label="Page 1"]').first();
  if (await first.count()) await first.click().catch(() => {});
  return rows;
}

/** "Page 1 of 5 · 83 records" footer -> 83 (0 when the grid shows no data). */
async function recordCount(page) {
  const m = (await page.locator('main').innerText()).match(/·\s*([\d,]+)\s+records?/i);
  return m ? Number(m[1].replace(/,/g, '')) : (await page.locator('.ant-table-tbody tr.ant-table-row').count());
}

/** Left navigation item by its exact label (SPA navigation keeps each screen's in-memory filters). */
function sidebar(page, name) {
  return page.locator('aside, nav, .ant-layout-sider').getByText(name, { exact: true }).first();
}

/** Current values of the screen's From / To pickers. */
async function pickerValues(page) {
  return page.locator('.ant-picker input').evaluateAll((els) => els.slice(0, 2).map((e) => e.value));
}

async function readHeaders(page) {
  const table = page.locator('.ant-table').first();
  return (await table.locator('thead th').allInnerTexts()).map(normalizeHeader).filter(Boolean);
}

/** "1,000.88USD" / "-1,075.19 USD" -> number, or null for "—" / "-" / blank. */
function amount(text) {
  const t = String(text || '').trim();
  if (!t || /^[-—–]$/.test(t)) return null;
  const n = Number(t.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** "16/Oct/2026" or "16/Oct/2026 20:30" (SGT, as displayed) -> Date (absolute). */
function appDate(text) {
  const m = String(text || '').match(/(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (!m) return null;
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0)) - SGT_OFFSET_MS);
}

/** Calendar day (SGT) of a displayed date as "YYYY-MM-DD", for range comparisons. */
function sgtDay(text) {
  const d = appDate(text);
  return d ? new Date(d.getTime() + SGT_OFFSET_MS).toISOString().slice(0, 10) : null;
}

/** "DD/Mon/YYYY" picker value -> "YYYY-MM-DD". */
function pickerDay(value) {
  const m = String(value || '').match(/(\d{2})\/([A-Za-z]{3})\/(\d{4})/);
  if (!m) return null;
  const month = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()) + 1;
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1]}`;
}

function blank(v) {
  return !String(v || '').trim();
}

/** True when a displayed date ("30/Nov/2026") falls in the picker range [from, to] ("DD/Mon/YYYY"). */
function inDayRange(text, from, to) {
  const d = sgtDay(text);
  return !!d && d >= pickerDay(from) && d <= pickerDay(to);
}

module.exports = { openScreen, waitOutRateLimit, applyRange, readTable, readAllPages, recordCount, sidebar, pickerValues, readHeaders, normalizeHeader, amount, appDate, sgtDay, pickerDay, inDayRange, blank, SGT_OFFSET_MS };

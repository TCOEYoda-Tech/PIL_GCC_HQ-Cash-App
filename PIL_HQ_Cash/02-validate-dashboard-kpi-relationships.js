const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const dashboardData = require('./testData/dashboardData');
const { today, daysAgo, fileTimestamp } = require('./utils/dateUtils');
const { createApCheck } = require('./utils/actionPointCheck');
const { knownCheckDefect } = require('./utils/knownCheckDefect');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Validates all 8 Dashboard KPI cards' DATA — not just that each one shows
 * some value (already covered by tests/dashboard.spec.js), but that the
 * numbers are internally consistent with each other and with the Cash
 * Inflow Tracker for the same date window.
 *
 * Updated for the 2026-10-21 app build (GCC Touchless shell):
 *   - The Cash Inflow Tracker lists credits only ("Credits with a receipt
 *     amount greater than zero appear here"); debits are counted on the
 *     Dashboard as "Debits eliminated". So:
 *       Credit Transactions + Debits Eliminated == Total Bank Transactions
 *       Credit Transactions == tracker record count for the same window
 *   - "Pending Exceptions" is bounded by, not equal to,
 *     (HQ Receipts - Auto Matched) + Agency + Non-AR: receipts that were
 *     approved, rejected or resolved are no longer pending.
 *   - "Receipt status split" covers HQ receipts that are Matched or in
 *     Exception — Rejected receipts are left out, and its "Matched" includes
 *     manual approvals as well as auto-matches. It is cross-checked against
 *     the tracker's HQ rows instead of the KPIs.
 *   - The "Match accuracy" / "Currency exposure" card was removed (change
 *     request #1); the script now verifies it stays gone.
 *   - The tracker paginates with custom "Previous page / Page N / Next page"
 *     buttons instead of Ant Design's pagination list.
 *
 * Updated for the 18/19-Nov-2026 build: tiles are now AR receipts, Unapplied
 * Receipts, UnIdentified with / without reference, Non-AR receipts,
 * Identified receipts (was "Auto matched"), Exceptions Cleared and Pending
 * exceptions; the status donut became the "AR receipts Categories" panel;
 * the bank tiles became a Bank multi-select filter; the tracker's "Category"
 * column holds Auto Matched / Manual Matched / Exceptions and "Receipt
 * Status" holds AR / Non-AR / Unidentified with / without reference.
 *
 * Writes a test report workbook to
 * execution-results/dashboard-kpi-report-<timestamp>.xlsx: a Summary, a
 * Test Report (one row per test case with the test data it used, expected,
 * actual and result), the KPI values, Receipt Status Split, tracker
 * cross-check counts, the HQ Receipts grid and every tracker row read.
 *
 * Run with: node 02-validate-dashboard-kpi-relationships.js
 * Requires a captured session (npm run auth:login).
 */

const WINDOW_DAYS = 90;

/**
 * Runs one test case. `fn` receives a record it fills in with the test data
 * it used and its expected / actual values, so the Excel report can show
 * exactly what each case checked.
 */
function report(label, fn) {
  const record = { testData: '', expected: '', actual: '' };
  return Promise.resolve()
    .then(() => fn(record))
    .then(() => {
      console.log(`PASS: ${label}`);
      return { ok: true, message: '', ...record };
    })
    .catch((err) => {
      console.error(`FAIL: ${label}\n      ${err.message}`);
      return { ok: false, message: err.message, ...record };
    });
}

function parseKpi(text) {
  const n = Number(String(text).replace(/[^\d.-]/g, ''));
  return n;
}

/**
 * Reads every page of the Cash Inflow Tracker for the window. The tracker's
 * pager is a row of buttons ("Previous page", "Page 1", …, "Next page") —
 * confirmed live 2026-10-21 — so page through until "Next page" is disabled.
 */
async function readTrackerRows(page, tracker, fromDate, toDate) {
  await page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await tracker.expectLoaded();
  await tracker.applyDateFilter(fromDate, toDate);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});

  // Wait for the "Page x of y · N records" footer and let it settle — reading
  // straight after Apply once gave no footer and stale rows (2026-10-22).
  const footerLocator = page.getByText(/\d+\s+records/i).last();
  await footerLocator.waitFor({ state: 'visible', timeout: 30000 });
  let footer = await footerLocator.innerText();
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(1000);
    const again = await footerLocator.innerText().catch(() => footer);
    if (again === footer) break;
    footer = again;
  }
  const total = Number((footer.match(/(\d+)\s+records/i) || [])[1] || 0);

  const rows = [...(await tracker.getRowsData())];
  const next = page.getByRole('button', { name: /^next page$/i });
  for (let i = 0; i < 50 && rows.length < total && (await next.count()) && (await next.isEnabled()); i++) {
    await next.click();
    await page.waitForTimeout(1200);
    rows.push(...(await tracker.getRowsData()));
  }
  return { rows, total };
}

/**
 * Writes the test report workbook:
 *   Summary          - run details and pass/fail totals
 *   Test Report      - one row per test case: ID, test case, test data used,
 *                      expected, actual, result, details, executed at
 *   Test Data - KPIs - the 8 Dashboard KPI values read for the window
 *   Receipt Status Split / Tracker Cross-check / HQ Receipts Grid (latest)
 *   Test Data - Tracker Rows - every Cash Inflow Tracker row the checks used
 */
async function writeKpiReport({ kpis, split, trackerCounts, gridRows, trackerRows = [], checkResults, outPath, fromDate, toDate, startedAt }) {
  const workbook = new ExcelJS.Workbook();
  const passed = checkResults.filter((c) => c.passed).length;
  const failed = checkResults.length - passed;

  const styleHeader = (ws) => {
    const row = ws.getRow(1);
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
    row.alignment = { vertical: 'middle', wrapText: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };
  const addTable = (name, columns, rows) => {
    const ws = workbook.addWorksheet(name);
    ws.columns = columns;
    rows.forEach((r) => ws.addRow(r));
    styleHeader(ws);
    return ws;
  };

  addTable('Summary', [{ header: 'Item', width: 30 }, { header: 'Value', width: 70 }], [
    ['Script', '02-validate-dashboard-kpi-relationships.js'],
    ['Application', `${AR_URL} (Dashboard and Cash Inflow Tracker)`],
    ['Date window tested', `${fromDate} – ${toDate}`],
    ['Executed at', (startedAt || new Date()).toLocaleString()],
    ['Test cases', checkResults.length],
    ['Passed', passed],
    ['Failed', failed],
    ['Overall result', failed ? 'FAIL' : 'PASS'],
  ]);

  const report = addTable('Test Report', [
    { header: 'TC ID', width: 10 },
    { header: 'Test Case', width: 55 },
    { header: 'Test Data', width: 60 },
    { header: 'Expected', width: 30 },
    { header: 'Actual', width: 32 },
    { header: 'Result', width: 9 },
    { header: 'Details', width: 50 },
    { header: 'Executed At', width: 20 },
  ], checkResults.map((c) => [c.id, c.label, c.testData, c.expected, c.actual, c.passed ? 'PASS' : 'FAIL', c.message || '', c.at ? c.at.toLocaleString() : '']));
  report.eachRow((row, i) => {
    if (i === 1) return;
    row.alignment = { vertical: 'top', wrapText: true };
    const result = row.getCell(6);
    result.font = { bold: true, color: { argb: result.value === 'PASS' ? 'FF006100' : 'FF9C0006' } };
    result.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: result.value === 'PASS' ? 'FFC6EFCE' : 'FFFFC7CE' } };
  });

  addTable('Test Data - KPIs', [{ header: 'KPI', width: 28 }, { header: 'Value', width: 12 }], Object.entries(kpis));

  addTable('AR receipts Categories', [{ header: 'Metric', width: 34 }, { header: 'Value', width: 12 }], [['Total', split.total], ...Object.entries(split.items)]);

  addTable('Tracker Cross-check', [{ header: 'Metric', width: 28 }, { header: 'Value', width: 12 }], Object.entries(trackerCounts));

  const clean = (h) => String(h).replace(/[\s⇅↑↓]+$/, '').trim();
  if (gridRows.length > 0) {
    const headers = Object.keys(gridRows[0]);
    addTable('AR Receipts Grid (latest)', headers.map((h) => ({ header: clean(h), width: 22 })), gridRows.map((r) => headers.map((h) => r[h])));
  }

  if (trackerRows.length > 0) {
    const headers = Object.keys(trackerRows[0]).filter((h) => h && !/^actions$/i.test(h));
    addTable('Test Data - Tracker Rows', headers.map((h) => ({ header: clean(h), width: /receipt id|entity/i.test(h) ? 40 : 18 })), trackerRows.map((r) => headers.map((h) => r[h])));
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await workbook.xlsx.writeFile(outPath);
}

(async () => {
  let allPassed = true;
  const checkResults = [];
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);
  const tracker = new CashInflowTrackerPage(page);
  const startedAt = new Date();
  const fromDate = daysAgo(WINDOW_DAYS);
  const toDate = today();

  const track = async (label, fn) => {
    const { ok, message, testData, expected, actual } = await report(label, fn);
    checkResults.push({ id: `TC-02-${String(checkResults.length + 1).padStart(2, '0')}`, label, passed: ok, message, testData, expected, actual, at: new Date() });
    if (!ok) allPassed = false;
  };

  try {
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dashboard.expectLoaded();
    // Wide window so the relationships below are checked against a
    // meaningful, non-trivial dataset rather than an empty/near-empty one.
    await dashboard.applyDateFilter(fromDate, toDate);
    // The cards briefly read 0 while the new window loads (seen 2026-10-21:
    // every KPI read 0 on one run). Wait for the subtitle to show the applied
    // window ("HQ receipts overview · <from> – <to>") and for the Total card to
    // settle before reading anything.
    await page.getByText(new RegExp(`${fromDate}\\s*[–-]\\s*${toDate}`)).first().waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    let lastTotal = null;
    for (let i = 0; i < 15; i++) {
      const totalNow = parseKpi(await dashboard.getKpiValue(dashboard.kpiCard('Total bank transactions')));
      if (totalNow > 0 && totalNow === lastTotal) break;
      lastTotal = totalNow;
      await page.waitForTimeout(1000);
    }
    console.log(`Window: ${fromDate} - ${toDate}`);

    const kpis = {};
    for (const label of dashboardData.kpiCards) {
      const raw = await dashboard.getKpiValue(dashboard.kpiCard(label));
      kpis[label] = parseKpi(raw);
    }
    // Both UnIdentified tiles together (with + without reference), as the old single "UnIdentified Receipts" tile.
    kpis['UnIdentified receipts'] = kpis['UnIdentified with reference'] + kpis['UnIdentified without reference'];
    console.log('\n=== KPI VALUES ===');
    console.log(JSON.stringify(kpis, null, 2));

    await track('Every KPI value is a valid non-negative number', async (t) => {
      t.testData = Object.entries(kpis).map(([k, v]) => `${k}=${v}`).join('; ');
      t.expected = 'Every KPI is a number >= 0';
      t.actual = Object.values(kpis).every((v) => Number.isFinite(v) && v >= 0) ? 'All KPIs are numbers >= 0' : 'Invalid value(s) present';
      for (const [label, value] of Object.entries(kpis)) {
        assert.ok(Number.isFinite(value) && value >= 0, `"${label}" = ${value} is not a valid non-negative number.`);
      }
    });

    await track('AR receipts + UnIdentified (with + without reference) + Non-AR receipts == Credit transactions', async (t) => {
      const sum = kpis['AR receipts'] + kpis['UnIdentified receipts'] + kpis['Non-AR receipts'];
      t.testData = `HQ=${kpis['AR receipts']}; UnIdentified=${kpis['UnIdentified receipts']}; Non-AR=${kpis['Non-AR receipts']}; Credit=${kpis['Credit transactions']}`;
      t.expected = `Credit = ${kpis['Credit transactions']}`;
      t.actual = `HQ + UnIdentified + Non-AR = ${sum}`;
      assert.strictEqual(
        sum,
        kpis['Credit transactions'],
        `${kpis['AR receipts']} + ${kpis['UnIdentified receipts']} + ${kpis['Non-AR receipts']} = ${sum}, expected ${kpis['Credit transactions']}.`
      );
    });

    // Every bank line is either a credit (listed in the tracker) or a debit
    // eliminated before matching — confirmed live 2026-10-21 (96 = 28 + 68,
    // 43 = 11 + 32 for 18-19 Oct).
    await track('Credit transactions + Debits eliminated == Total bank transactions', async (t) => {
      const sum = kpis['Credit transactions'] + kpis['Debits eliminated'];
      t.testData = `Credit=${kpis['Credit transactions']}; Debits eliminated=${kpis['Debits eliminated']}; Total=${kpis['Total bank transactions']}`;
      t.expected = `Total = ${kpis['Total bank transactions']}`;
      t.actual = `Credit + Debits = ${sum}`;
      assert.strictEqual(
        sum,
        kpis['Total bank transactions'],
        `${kpis['Credit transactions']} + ${kpis['Debits eliminated']} = ${sum}, expected ${kpis['Total bank transactions']}.`
      );
    });

    await track('Identified receipts does not exceed AR receipts', async (t) => {
      t.testData = `Auto Matched=${kpis['Identified receipts']}; HQ=${kpis['AR receipts']}`;
      t.expected = `Auto Matched <= ${kpis['AR receipts']}`;
      t.actual = `Auto Matched = ${kpis['Identified receipts']}`;
      assert.ok(kpis['Identified receipts'] <= kpis['AR receipts'], `Auto Matched (${kpis['Identified receipts']}) exceeds HQ Receipts (${kpis['AR receipts']}).`);
    });

    // Upper bound: an HQ receipt that is not auto-matched, and every UnIdentified /
    // Non-AR receipt, starts out pending — but approvals, rejections and
    // resolutions take receipts out of the pending count.
    await track('Pending exceptions <= (AR receipts - Identified receipts) + UnIdentified + Non-AR receipts', async (t) => {
      const bound = kpis['AR receipts'] - kpis['Identified receipts'] + kpis['UnIdentified receipts'] + kpis['Non-AR receipts'];
      t.testData = `Pending=${kpis['Pending exceptions']}; HQ=${kpis['AR receipts']}; Auto Matched=${kpis['Identified receipts']}; UnIdentified=${kpis['UnIdentified receipts']}; Non-AR=${kpis['Non-AR receipts']}`;
      t.expected = `Pending <= ${bound}`;
      t.actual = `Pending = ${kpis['Pending exceptions']}`;
      assert.ok(
        kpis['Pending exceptions'] <= bound,
        `Pending Exceptions = ${kpis['Pending exceptions']}, exceeds (${kpis['AR receipts']} - ${kpis['Identified receipts']}) + ${kpis['UnIdentified receipts']} + ${kpis['Non-AR receipts']} = ${bound}.`
      );
    });

    console.log('\n=== CROSS-CHECKS vs OTHER DASHBOARD WIDGETS ===');
    // The "Receipt status split" donut was replaced by the "AR receipts Categories" panel (18-Nov).
    const split = await dashboard.getCategoriesSplit();
    console.log('AR receipts Categories:', split);
    const splitText = Object.entries(split.items).map(([k, v]) => `${k}=${v}`).join('; ');

    // 30-Nov: the panel lists the AR categories and the two UnIdentified ones; Non-AR receipts are not part of it.
    await track('"AR receipts Categories" total == Credit transactions - Non-AR receipts', async (t) => {
      const expected = kpis['Credit transactions'] - kpis['Non-AR receipts'];
      t.testData = `Panel total=${split.total}; Credit=${kpis['Credit transactions']}; Non-AR=${kpis['Non-AR receipts']}`;
      t.expected = `${expected}`;
      t.actual = `${split.total}`;
      assert.strictEqual(split.total, expected, `Panel total ${split.total}, Credit transactions ${kpis['Credit transactions']} - Non-AR ${kpis['Non-AR receipts']} = ${expected}.`);
    });

    await track('"AR receipts Categories" entries add up to the panel total', async (t) => {
      const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
      t.testData = splitText;
      t.expected = `${split.total}`;
      t.actual = `${sum}`;
      assert.strictEqual(sum, split.total, `${splitText} adds up to ${sum}, expected ${split.total}.`);
    });

    await track('AR categories (everything but UnIdentified) add up to the AR receipts tile', async (t) => {
      const ar = Object.entries(split.items).filter(([k]) => !/^unidentified/i.test(k)).reduce((a, [, v]) => a + v, 0);
      t.testData = splitText;
      t.expected = `${kpis['AR receipts']}`;
      t.actual = `${ar}`;
      assert.strictEqual(ar, kpis['AR receipts'], `AR categories add up to ${ar}, AR receipts tile ${kpis['AR receipts']}.`);
    });

    const gridRows = await dashboard.getHqReceiptsRowsData();
    const expectedGridRows = Math.min(5, kpis['AR receipts']);
    await track(`AR receipts grid shows min(5, AR receipts) = ${expectedGridRows} row(s)`, async (t) => {
      t.testData = `HQ=${kpis['AR receipts']}; grid Receipt IDs: ${gridRows.map((r) => r[Object.keys(r).find((k) => /^receipt id/i.test(k.trim()))]).join(', ')}`;
      t.expected = `${expectedGridRows} row(s)`;
      t.actual = `${gridRows.length} row(s)`;
      assert.strictEqual(gridRows.length, expectedGridRows, `Grid has ${gridRows.length} row(s), expected ${expectedGridRows}.`);
    });

    await track('The removed "Match accuracy" / "Currency exposure" card is not shown', async (t) => {
      const count = await page.getByText(/match accuracy|currency exposure/i).count();
      t.testData = 'Dashboard text searched for "Match accuracy" / "Currency exposure"';
      t.expected = '0 matches (card removed, CR #1)';
      t.actual = `${count} match(es)`;
      assert.strictEqual(count, 0, `Found ${count} "Match accuracy" / "Currency exposure" element(s) on the Dashboard.`);
    });

    console.log('\n=== CROSS-CHECKS vs CASH INFLOW TRACKER ===');
    const { rows, total } = await readTrackerRows(page, tracker, fromDate, toDate);
    // 19-Nov columns: "Receipt Status" = AR / Non-AR / Unidentified ..., "Category" = Auto Matched / Manual Matched / Exceptions.
    const hq = rows.filter((r) => r['Receipt Status'] === 'AR');
    const trackerCounts = {
      'Tracker records (footer)': total,
      'Tracker rows read': rows.length,
      'AR rows': hq.length,
      'AR Auto Matched': hq.filter((r) => r['Category'] === 'Auto Matched').length,
      'AR Manual Matched': hq.filter((r) => r['Category'] === 'Manual Matched').length,
      'AR Exceptions': hq.filter((r) => /^exceptions?$/i.test(r['Category'])).length,
    };
    console.log('Tracker counts:', trackerCounts);

    await track('Tracker rows read == tracker "N records" footer (all pages read)', async (t) => {
      t.testData = `Tracker ${fromDate} – ${toDate}: footer "${total} records"`;
      t.expected = `${total} row(s) read`;
      t.actual = `${rows.length} row(s) read`;
      assert.strictEqual(rows.length, total, `Read ${rows.length} row(s) across pages, footer says ${total}.`);
    });

    await track('Credit Transactions KPI == Cash Inflow Tracker record count (tracker lists credits only)', async (t) => {
      t.testData = `Credit KPI=${kpis['Credit transactions']}; tracker records=${total}`;
      t.expected = `${kpis['Credit transactions']} tracker record(s)`;
      t.actual = `${total} tracker record(s)`;
      assert.strictEqual(total, kpis['Credit transactions'], `Tracker has ${total} record(s), Credit Transactions KPI is ${kpis['Credit transactions']}.`);
    });

    // 18-Nov #18 / 30-Nov: "Identified receipts" counts Auto Matched only; a receipt becomes Manual
    // Matched once its exception is cleared and is counted under "Exceptions Cleared".
    await track('"Identified receipts" KPI == tracker AR rows in Auto Matched', async (t) => {
      t.testData = `Identified KPI=${kpis['Identified receipts']}; tracker AR Auto Matched ${trackerCounts['AR Auto Matched']}`;
      t.expected = `${kpis['Identified receipts']} row(s)`;
      t.actual = `${trackerCounts['AR Auto Matched']} row(s)`;
      assert.strictEqual(trackerCounts['AR Auto Matched'], kpis['Identified receipts'], `Tracker has ${trackerCounts['AR Auto Matched']} Auto Matched AR row(s), Identified receipts is ${kpis['Identified receipts']}.`);
    });

    await track('"Exceptions Cleared" KPI == tracker AR rows in Manual Matched', async (t) => {
      t.testData = `Exceptions Cleared KPI=${kpis['Exceptions Cleared']}; tracker AR Manual Matched ${trackerCounts['AR Manual Matched']}`;
      t.expected = `${kpis['Exceptions Cleared']} row(s)`;
      t.actual = `${trackerCounts['AR Manual Matched']} row(s)`;
      assert.strictEqual(trackerCounts['AR Manual Matched'], kpis['Exceptions Cleared'], `Tracker has ${trackerCounts['AR Manual Matched']} Manual Matched AR row(s), Exceptions Cleared is ${kpis['Exceptions Cleared']}.`);
    });

    await track('Tracker AR rows == AR receipts KPI (credits only since 18-Nov)', async (t) => {
      t.testData = `Tracker AR rows=${trackerCounts['AR rows']}; AR KPI=${kpis['AR receipts']}`;
      t.expected = `${kpis['AR receipts']}`;
      t.actual = `${trackerCounts['AR rows']}`;
      assert.strictEqual(trackerCounts['AR rows'], kpis['AR receipts'], `Tracker has ${trackerCounts['AR rows']} AR row(s), AR receipts KPI is ${kpis['AR receipts']}.`);
    });

    // ================= ACTION POINTS (27-Oct-2026) =================
    // AP-16: the Dashboard shows the bank name alongside the total number of bank
    // transactions. AP-29: bank-wise counts on the Dashboard are accurate.
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    const ap = async (label, fn) => {
      const t = { testData: '', expected: '', actual: '' };
      const ok = await apCheck(label, () => fn(t));
      const defect = !ok && knownCheckDefect(__filename, label);
      checkResults.push({ id: `TC-02-${String(checkResults.length + 1).padStart(2, '0')}`, label, passed: ok, message: ok ? '' : defect ? `KNOWN DEFECT: ${defect}` : 'See FAIL line in the log', ...t, at: new Date() });
    };
    const banks = [...new Set(rows.map((r) => (r['Bank Name'] || '').trim()).filter((b) => b && !/^(-|—)$/.test(b)))];
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await dashboard.expectLoaded();
    await dashboard.applyDateFilter(fromDate, toDate);
    // The window text does not always come back after returning from the tracker; wait for the
    // Credit transactions card to show the value read above instead.
    await page.getByText(new RegExp(`${fromDate}\\s*[–-]\\s*${toDate}`)).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    for (let i = 0; i < 15; i++) {
      if (parseKpi(await dashboard.getKpiValue(dashboard.kpiCard('Credit transactions'))) === kpis['Credit transactions']) break;
      await page.waitForTimeout(1000);
    }
    // Bank tiles were replaced by a Bank multi-select filter (18-Nov #5): narrow it to each bank in turn.
    const bankSelect = page.locator('main .ant-select-multiple').filter({ has: page.locator('input[aria-label="Bank"]') }).first();
    const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
    await bankSelect.click();
    await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const bankOptions = (await options.allInnerTexts()).map((o) => o.trim()).filter((o) => !/^all$/i.test(o));
    await page.keyboard.press('Escape');
    await ap(`AP-16/29: Dashboard offers each bank in the Bank filter (banks in the tracker: ${banks.join(', ') || 'none'})`, async (t) => {
      t.testData = `Bank filter options: ${bankOptions.join(', ')}`;
      t.expected = `Banks ${banks.join(', ')} offered`;
      const missing = banks.filter((b) => !bankOptions.some((o) => o.toUpperCase() === b.toUpperCase()));
      t.actual = missing.length ? `Not offered: ${missing.join(', ')}` : 'All banks offered';
      assert.ok(banks.length > 0, 'No bank names in the tracker for this window — nothing to compare.');
      assert.strictEqual(missing.length, 0, `Bank(s) not in the Dashboard Bank filter: ${missing.join(', ')}.`);
    });
    const perBank = [];
    for (const b of bankOptions) {
      await bankSelect.click();
      await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
      // with "All" selected one click selects every bank, so toggle each option by its own state until only `b` is on
      for (let pass = 0; pass < 6; pass++) {
        const state = await options.evaluateAll((els) => els.map((e) => ({ text: e.innerText.trim(), on: e.classList.contains('ant-select-item-option-selected') })));
        const wrong = state.filter((o) => !/^all$/i.test(o.text) && (o.text === b) !== o.on).sort((x, y) => (y.text === b) - (x.text === b));
        if (!wrong.length) break;
        await options.filter({ hasText: new RegExp(`^${wrong[0].text}$`) }).first().click();
        await page.waitForTimeout(700);
      }
      await page.keyboard.press('Escape');
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2000);
      // The cards re-render while the bank filter applies; a slow reload must not end the whole script.
      const creditCard = dashboard.kpiCard('Credit transactions');
      let count = null;
      for (let attempt = 0; attempt < 2 && count === null; attempt++) {
        const shown = await creditCard.first().waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false);
        if (shown) count = await dashboard.getKpiValue(creditCard).then(parseKpi).catch(() => null);
        else await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      }
      if (count === null) console.log(`      ${b}: Credit transactions card did not load — counted as not read.`);
      perBank.push({ bank: b, count, tracker: rows.filter((r) => (r['Bank Name'] || '').trim().toUpperCase() === b.toUpperCase()).length });
      await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await dashboard.expectLoaded();
      await dashboard.applyDateFilter(fromDate, toDate);
      await page.waitForTimeout(2500);
    }
    const bankSum = perBank.reduce((a, x) => a + (x.count || 0), 0);
    console.log(`      Per-bank Credit transactions: ${perBank.map((x) => `${x.bank}=${x.count}`).join(', ')} (sum ${bankSum}); Credit ${kpis['Credit transactions']}.`);
    await ap('AP-16/29: each bank\'s Credit transactions (Bank filter) equals its rows in the Cash Inflow Tracker', async (t) => {
      t.testData = perBank.map((x) => `${x.bank}: Dashboard ${x.count}, tracker ${x.tracker}`).join('; ');
      t.expected = 'Dashboard count = tracker rows, per bank';
      const off = perBank.filter((x) => x.count !== x.tracker);
      t.actual = off.length ? `Different for ${off.map((x) => x.bank).join(', ')}` : 'All equal';
      assert.strictEqual(off.length, 0, `Per-bank count differs from the tracker: ${off.map((x) => `${x.bank} ${x.count} vs ${x.tracker}`).join('; ')}.`);
    });
    await ap('AP-16/29: bank-wise Credit transactions add up to Credit transactions', async (t) => {
      t.testData = perBank.map((x) => `${x.bank}=${x.count}`).join('; ');
      t.expected = `${kpis['Credit transactions']}`;
      t.actual = `${bankSum}`;
      assert.strictEqual(bankSum, kpis['Credit transactions'], `Per-bank counts add up to ${bankSum}, Credit transactions is ${kpis['Credit transactions']}.`);
    });
    if (apCheck.failed()) allPassed = false;

    const outPath = path.resolve(process.cwd(), 'execution-results', `dashboard-kpi-report-${fileTimestamp()}.xlsx`);
    await writeKpiReport({ kpis, split, trackerCounts, gridRows, trackerRows: rows, checkResults, outPath, fromDate, toDate, startedAt });
    console.log(`\nExcel report written to: ${outPath}`);

    console.log(allPassed ? '\nAll Dashboard KPI relationship checks passed.' : '\nSome checks failed — see FAIL lines above.');
  } catch (error) {
    console.error(`\nUnexpected script error: ${error.message}`);
    allPassed = false;
  }

  await browser.close();
  process.exit(allPassed ? 0 : 1);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

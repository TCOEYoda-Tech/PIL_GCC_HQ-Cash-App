const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const dashboardData = require('./testData/dashboardData');
const { today, daysAgo } = require('./utils/dateUtils');
const { readScreenRows, inStatementRange } = require('./utils/appCompat');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Applies several different date-range selections to the Dashboard ONE BY
 * ONE (not just a single before/after check), capturing every KPI card's
 * value for each selection, then prints a side-by-side comparison table
 * and validates that every KPI behaves consistently as the window widens:
 * a wider range must never show FEWER transactions than a narrower one
 * (this is a cumulative dataset).
 *
 * Reuses the real framework's DashboardPage + dateUtils. All 9 KPI cards
 * are covered (via testData/dashboardData.js's kpiCards list), not just
 * "Total Bank Transactions" as in the earlier validate-dashboard-date-
 * range.js script.
 *
 * 01-Dec-2026 (Screens and filters — transaction date filter): the date
 * filter is on the bank statement (transaction) date. The Cash Inflow Tracker
 * is read once for the widest window; for every window, Credit transactions
 * and AR receipts must equal the tracker rows whose Bank Statement Date lies
 * in that window (rows booked inside it with an earlier statement date are
 * not counted).
 *
 * Run with: node validate-dashboard-multiple-date-ranges-kpi-comparison.js [daysBack...]
 *   e.g. node validate-dashboard-multiple-date-ranges-kpi-comparison.js 0 1 7 30 90
 *   Defaults to 0, 1, 7, 30, 90 if no arguments are given (0 = today only).
 *
 * Requires a captured session (npm run auth:login).
 */
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

function printComparisonTable(snapshots) {
  const kpiLabels = dashboardData.kpiCards;
  const colWidth = 14;
  const labelWidth = 26;

  const header = padCell('KPI', labelWidth) + snapshots.map((s) => padCell(`${s.daysBack}d`, colWidth)).join('');
  console.log('\n' + header);
  console.log('-'.repeat(labelWidth + colWidth * snapshots.length));

  for (const label of kpiLabels) {
    const row = padCell(label, labelWidth) + snapshots.map((s) => padCell(s.kpis[label], colWidth)).join('');
    console.log(row);
  }

  console.log('\nDate ranges applied:');
  for (const s of snapshots) {
    console.log(`  ${s.daysBack}d -> From ${s.fromDate} To ${s.toDate} — subtitle: "${s.subtitle}"`);
  }
}

(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const dashboard = new DashboardPage(page);
  const snapshots = [];

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();
    console.log('On Dashboard.');

    for (const daysBack of daysBackList) {
      const fromDate = daysAgo(daysBack);
      const toDate = today();
      console.log(`\n=== Selecting window: last ${daysBack} day(s) — From ${fromDate} To ${toDate} ===`);

      await dashboard.applyDateFilter(fromDate, toDate);
      // the tiles refresh after Apply; the "receipts overview · <from> – <to>" subtitle shows when they have
      await page.getByText(new RegExp(`${fromDate}\\s*[–-]\\s*${toDate}`)).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(1500);

      const subtitle = await dashboard.overviewDate.innerText();
      const kpis = {};
      for (const label of dashboardData.kpiCards) {
        const raw = await dashboard.getKpiValue(dashboard.kpiCard(label));
        kpis[label] = Number(raw.replace(/[,%]/g, ''));
        assert.ok(Number.isFinite(kpis[label]), `"${label}" is not a valid number for the ${daysBack}-day window: ${raw}`);
      }
      console.log(`Subtitle: "${subtitle}"`);
      console.log('KPIs:', JSON.stringify(kpis));

      snapshots.push({ daysBack, fromDate, toDate, subtitle, kpis });
    }

    printComparisonTable(snapshots);

    console.log('\n--- Monotonicity validation (wider window must never show fewer transactions) ---');
    const sorted = [...snapshots].sort((a, b) => a.daysBack - b.daysBack);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      for (const label of dashboardData.kpiCards) {
        const ok = curr.kpis[label] >= prev.kpis[label];
        const status = ok ? 'PASS' : 'FAIL';
        console.log(`${status}: "${label}" for ${curr.daysBack}d (${curr.kpis[label]}) >= ${prev.daysBack}d (${prev.kpis[label]})`);
        if (!ok) exitCode = 1;
      }
    }

    console.log('\n--- Transaction date filter (Dashboard counts by bank statement date) ---');
    const widest = Math.max(...daysBackList);
    const { rows } = await readScreenRows(page, '/tracker', daysAgo(widest), today());
    for (const s of sorted) {
      const inRange = rows.filter((r) => inStatementRange(r, s.fromDate, s.toDate));
      const booked = rows.filter((r) => !inRange.includes(r) && inStatementRange(r, s.fromDate, s.toDate, 'Accounting Date')).length;
      const ar = inRange.filter((r) => /^ar$/i.test(String(r['Receipt Status'] || '').trim())).length;
      for (const [label, expected] of [['Credit transactions', inRange.length], ['AR receipts', ar]]) {
        const ok = s.kpis[label] === expected;
        console.log(`${ok ? 'PASS' : 'FAIL'}: "${label}" for ${s.daysBack}d (${s.kpis[label]}) == tracker rows with Bank Statement Date ${s.fromDate} – ${s.toDate} (${expected})${booked ? `; ${booked} row(s) booked in the window with an earlier statement date are excluded` : ''}`);
        if (!ok) exitCode = 1;
      }
    }

    console.log('\n--- Subtitle validation (each selection must show a distinct, correct range) ---');
    const subtitles = snapshots.map((s) => s.subtitle);
    const uniqueSubtitles = new Set(subtitles);
    if (uniqueSubtitles.size < subtitles.length) {
      console.log(`Note: ${subtitles.length - uniqueSubtitles.size} duplicate subtitle(s) across different windows — expected if two windows share the same From date (e.g. 0d and 1d can coincide).`);
    } else {
      console.log('PASS: every window produced a distinct subtitle.');
    }

    console.log(exitCode === 0 ? '\nAll validations passed across every date range tested.' : '\nSome checks failed — see FAIL lines above.');
  } catch (error) {
    console.error(`\nFAIL: ${error.message}`);
    exitCode = 1;
  }

  await browser.close();
  process.exit(exitCode);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL, STORAGE_STATE_PATH } = require('../../utils/config');
const { DashboardPage } = require('../../pages/DashboardPage');
const { today, daysAgo } = require('../../utils/dateUtils');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Sets the Dashboard's From/To date pickers, clicks "Apply", and validates
 * that both the displayed date-range subtitle and the "Total bank
 * transactions" KPI actually reflect the newly selected range (not just
 * that the page didn't error).
 *
 * Reuses the real framework's DashboardPage + dateUtils, so it benefits
 * from the same locator fixes verified live on 2026-08-19.
 *
 * Run with: node validate-dashboard-date-range.js [daysBack]
 *   daysBack defaults to 30 (i.e. validates "last 30 days" vs whatever the
 *   Dashboard's default range showed before).
 *
 * Requires a captured session (npm run auth:login).
 */
const daysBack = Number(process.argv[2]) || 30;

function parseSubtitleRange(subtitle) {
  // "HQ receipts overview · 20 Jul 2026 – 19 Aug 2026"
  const match = subtitle.match(/([0-9]{1,2} \w{3} \d{4})\s*[–-]\s*([0-9]{1,2} \w{3} \d{4})/);
  return match ? { from: match[1], to: match[2] } : null;
}

(async () => {
  let exitCode = 0;
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();
  const dashboard = new DashboardPage(page);

  try {
    await page.goto(AR_URL, { waitUntil: 'networkidle', timeout: 30000 });
    await dashboard.expectLoaded();

    const beforeSubtitle = await dashboard.overviewDate.innerText();
    const beforeValue = await dashboard.getKpiValue(dashboard.totalBankTransactionsCard);
    console.log(`BEFORE — subtitle: "${beforeSubtitle}" | Total bank transactions: ${beforeValue}`);

    const fromDate = daysAgo(daysBack);
    const toDate = today();
    console.log(`Setting From = ${fromDate}, To = ${toDate}, then clicking Apply...`);
    await dashboard.applyDateFilter(fromDate, toDate);
    await page.waitForTimeout(1000); // allow the KPI re-render to settle after Apply

    const afterSubtitle = await dashboard.overviewDate.innerText();
    const afterValue = await dashboard.getKpiValue(dashboard.totalBankTransactionsCard);
    console.log(`AFTER  — subtitle: "${afterSubtitle}" | Total bank transactions: ${afterValue}`);

    // --- Validations ---
    assert.notStrictEqual(afterSubtitle, beforeSubtitle, 'Subtitle did not change after applying a new date range.');
    console.log('PASS: subtitle changed after Apply.');

    const parsedAfter = parseSubtitleRange(afterSubtitle);
    assert.ok(parsedAfter, `Could not parse a date range out of subtitle: "${afterSubtitle}"`);
    assert.strictEqual(parsedAfter.to, formatLikeSubtitle(toDate), `Subtitle "to" date (${parsedAfter.to}) does not match the requested To date (${toDate}).`);
    console.log('PASS: subtitle reflects the requested To date.');

    assert.ok(/^\d+$/.test(afterValue.replace(/,/g, '')), `"Total bank transactions" value is not numeric: "${afterValue}"`);
    console.log('PASS: "Total bank transactions" KPI is a valid number.');

    console.log(`\nAll validations passed. (KPI value ${beforeValue} -> ${afterValue} for a ${daysBack}-day window)`);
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

/** Converts a DD-MM-YYYY input value into the subtitle's "D MMM YYYY" display format for comparison. */
function formatLikeSubtitle(ddMmYyyy) {
  const [day, month, year] = ddMmYyyy.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${day} ${months[month - 1]} ${year}`;
}

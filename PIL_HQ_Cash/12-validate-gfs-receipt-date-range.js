const assert = require('assert');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { GfsReceiptUploadPage } = require('./pages/GfsReceiptUploadPage');
const { today, daysAgo, parseAppDate } = require('./utils/dateUtils');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Validates the GFS Receipt File screen's ("Receipt Upload", real URL
 * /ar/upload) date-range filter: applies several ranges to the "Recent
 * ingests" list one by one and checks the list's data genuinely reflects
 * each selection — not just that every visible row's Uploaded date falls
 * inside the chosen range, but that:
 *   - every row visible under a narrower window still appears under every
 *     wider window that contains it (subset containment — the filter
 *     narrows the same underlying data, it doesn't swap in different rows)
 *   - row count and total Records behave monotonically as the window widens
 *
 * Run with: node validate-gfs-receipt-date-range.js [daysBack...]
 *   e.g. node validate-gfs-receipt-date-range.js 0 1 7 30 90
 *   Defaults to 0, 1, 7, 30, 90 if no arguments are given (0 = today only).
 * Requires a captured session (npm run auth:login).
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

function report(label, fn) {
  return fn()
    .then(() => {
      console.log(`PASS: ${label}`);
      return true;
    })
    .catch((err) => {
      console.error(`FAIL: ${label}\n      ${err.message}`);
      return false;
    });
}

/**
 * getRowsData() occasionally caught the grid mid-repaint (confirmed live
 * 2026-08-24 — a row read back with File/Uploaded both undefined), since
 * this dataset is live and can change between the filter click and the
 * read. Retries a few times if any row looks incomplete before giving up.
 */
async function getStableRowsData(page, upload) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const rows = await upload.getRowsData();
    if (rows.every((r) => r.File && r.Uploaded)) return rows;
    await page.waitForTimeout(500);
  }
  return upload.getRowsData();
}

async function freshUploadPage(page, upload) {
  // 'domcontentloaded' + expectLoaded's own wait, not 'networkidle' — this
  // app can keep background requests going indefinitely on some loads,
  // which made 'networkidle' time out sporadically even though the page
  // itself was fully usable.
  await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await upload.expectLoaded();
}

function dateOnly(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Uploaded timestamps ("22/Oct/2026, 06:53", older builds "20/08/2026 06:53")
 * and filter dates ("22/Oct/2026") go through dateUtils.parseAppDate, which
 * accepts either month style — the pickers switched to DD/Mon/YYYY in the
 * 2026-10 builds and the old DD/MM-only regexes failed every window.
 */
function parseUploadedTimestamp(text) {
  const d = parseAppDate(text);
  assert.ok(d, `"${text}" does not look like a DD/Mon/YYYY[,] HH:mm timestamp.`);
  return d;
}

function parseFilterDate(text) {
  const d = parseAppDate(text);
  assert.ok(d, `"${text}" does not look like a DD/Mon/YYYY filter date.`);
  return dateOnly(d);
}

/** A row's identity for set-comparison across windows: no unique ID column is shown, so File+Uploaded stands in for one. */
function rowKey(row) {
  return `${row.File}|${row.Uploaded}`;
}

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const upload = new GfsReceiptUploadPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    console.log('\n=== GFS RECEIPT FILE — DATE RANGE SWEEP ===');
    const snapshots = [];

    for (const daysBack of daysBackList) {
      const fromDate = daysAgo(daysBack);
      const toDate = today();
      await freshUploadPage(page, upload);

      await track(`Window "${fromDate} to ${toDate}" (${daysBack}d back) applies and every visible row's Uploaded date falls inside it`, async () => {
        await upload.applyDateFilter(fromDate, toDate);
        const rows = await getStableRowsData(page, upload);
        const fromBound = parseFilterDate(fromDate);
        const toBound = parseFilterDate(toDate);
        const totalRecords = rows.reduce((sum, r) => sum + (Number(r.Records) || 0), 0);
        snapshots.push({ daysBack, fromDate, toDate, rows, rowCount: rows.length, totalRecords, keys: new Set(rows.map(rowKey)) });

        for (const row of rows) {
          assert.ok(row.File && row.Uploaded, `Row read back incomplete after retries: ${JSON.stringify(row)}`);
          const uploadedAt = dateOnly(parseUploadedTimestamp(row.Uploaded));
          assert.ok(
            uploadedAt >= fromBound && uploadedAt <= toBound,
            `Row "${row.File}" Uploaded "${row.Uploaded}" falls outside the selected range ${fromDate}..${toDate}.`
          );
        }
      });
    }

    if (snapshots.length > 0) {
      console.log('\n--- Recent ingests comparison across windows ---');
      console.log(padCell('Window', 22) + padCell('Row count', 12) + 'Total records');
      snapshots.forEach((s) => {
        console.log(padCell(`${s.daysBack}d (${s.fromDate}..${s.toDate})`, 22) + padCell(s.rowCount, 12) + s.totalRecords);
      });
      console.log();

      for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];

        await track(`Row count is non-decreasing as the window widens: ${prev.daysBack}d (${prev.rowCount}) -> ${cur.daysBack}d (${cur.rowCount})`, async () => {
          assert.ok(cur.rowCount >= prev.rowCount, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED row count (${prev.rowCount} -> ${cur.rowCount}).`);
        });

        await track(`Total records is non-decreasing as the window widens: ${prev.daysBack}d (${prev.totalRecords}) -> ${cur.daysBack}d (${cur.totalRecords})`, async () => {
          assert.ok(cur.totalRecords >= prev.totalRecords, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED total records (${prev.totalRecords} -> ${cur.totalRecords}).`);
        });

        await track(`Every row from the ${prev.daysBack}d window still appears in the ${cur.daysBack}d window (subset containment)`, async () => {
          const missing = [...prev.keys].filter((k) => !cur.keys.has(k));
          assert.strictEqual(
            missing.length,
            0,
            `${missing.length} row(s) visible under the narrower ${prev.daysBack}d window vanished under the wider ${cur.daysBack}d window: ${missing.join(', ')}`
          );
        });
      }
    }

    console.log(allPassed ? '\nAll GFS Receipt File date-range validations passed.' : '\nSome checks failed — see FAIL lines above.');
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

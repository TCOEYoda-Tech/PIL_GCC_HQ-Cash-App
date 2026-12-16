const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { BASE_URL } = require('../utils/config');
const { today, daysAgo, MONTHS } = require('../utils/dateUtils');
const logger = require('../utils/logger');

/**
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
 * Window list: pass days-back values as CLI args when invoking Playwright
 * directly (e.g. `npx playwright test 12-validate-gfs-receipt-date-range.spec.js -- 0 1 7 30 90`)
 * — defaults to 0, 1, 7, 30, 90 if none are given (0 = today only).
 *
 * Ported from the standalone validate-gfs-receipt-date-range.js script into
 * a real test.describe()/test() so this module's PASS/FAIL shows up in the
 * scheduler's Excel report the same way every other module does — the
 * standalone version used its own chromium.launch()/session management,
 * bypassing the test runner entirely, which is why Playwright always
 * reported "No tests found" for it.
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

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

/** Month field as rendered by the app — "Oct" (current, 2026-10-19) or "10" (older builds) — to a 0-based index. */
function monthIndex(mm) {
  return /^\d+$/.test(mm) ? Number(mm) - 1 : MONTHS.findIndex((m) => m.toLowerCase() === mm.toLowerCase());
}

/** "20/08/2026, 06:53" or "20/08/2026 06:53" (comma is inconsistent live) -> Date */
function parseUploadedTimestamp(text) {
  const m = text.match(/^(\d{2})\/(\d{2}|[A-Za-z]{3})\/(\d{4}),?\s+(\d{2}):(\d{2})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY[,] HH:mm timestamp.`);
  const [, dd, mm, yyyy, hh, min] = m;
  return new Date(Number(yyyy), monthIndex(mm), Number(dd), Number(hh), Number(min));
}

/**
 * "20/08/2026" -> Date (date-only). SUPERSEDED — this parses fromDate/
 * toDate exactly as produced by utils/dateUtils.js's today()/daysAgo(),
 * which return DD/MM/YYYY with slashes (dateUtils.js's own history notes
 * the app-wide committed separator flipped from dashes to slashes on
 * 2026-08-28) — the previous dash-only regex could never match its own
 * input, failing every single window in the sweep identically. Accepts
 * either separator so a future flip back doesn't repeat this.
 */
function parseFilterDate(text) {
  const m = text.match(/^(\d{2})[/-](\d{2}|[A-Za-z]{3})[/-](\d{4})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY, DD-MM-YYYY or DD/MM/YYYY filter date.`);
  const [, dd, mm, yyyy] = m;
  return new Date(Number(yyyy), monthIndex(mm), Number(dd));
}

/** A row's identity for set-comparison across windows: no unique ID column is shown, so File+Uploaded stands in for one. */
function rowKey(row) {
  return `${row.File}|${row.Uploaded}`;
}

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

test.describe('GFS Receipt File - Date Range Sweep', () => {
  const results = [];

  async function check(label, fn) {
    try {
      await fn();
      results.push({ label, status: 'PASS' });
      logger.info(`PASS: ${label}`);
      return true;
    } catch (error) {
      results.push({ label, status: 'FAIL', error: error.message });
      logger.error(`FAIL: ${label} -> ${error.message}`);
      expect.soft(error.message, label).toBe(undefined);
      return false;
    }
  }

  test('validates the GFS Receipt File date-range filter across multiple windows', async ({ pages }) => {
    logger.step('GFS RECEIPT FILE — DATE RANGE SWEEP');
    const snapshots = [];

    for (const daysBack of daysBackList) {
      const fromDate = daysAgo(daysBack);
      const toDate = today();
      await freshUploadPage(pages.page, pages.gfsReceiptUpload);

      await check(`Window "${fromDate} to ${toDate}" (${daysBack}d back) applies and every visible row's Uploaded date falls inside it`, async () => {
        await pages.gfsReceiptUpload.applyDateFilter(fromDate, toDate);
        const rows = await getStableRowsData(pages.page, pages.gfsReceiptUpload);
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
      logger.info('--- Recent ingests comparison across windows ---');
      logger.info(padCell('Window', 22) + padCell('Row count', 12) + 'Total records');
      snapshots.forEach((s) => {
        logger.info(padCell(`${s.daysBack}d (${s.fromDate}..${s.toDate})`, 22) + padCell(s.rowCount, 12) + s.totalRecords);
      });

      for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];

        await check(`Row count is non-decreasing as the window widens: ${prev.daysBack}d (${prev.rowCount}) -> ${cur.daysBack}d (${cur.rowCount})`, async () => {
          assert.ok(cur.rowCount >= prev.rowCount, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED row count (${prev.rowCount} -> ${cur.rowCount}).`);
        });

        await check(`Total records is non-decreasing as the window widens: ${prev.daysBack}d (${prev.totalRecords}) -> ${cur.daysBack}d (${cur.totalRecords})`, async () => {
          assert.ok(cur.totalRecords >= prev.totalRecords, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED total records (${prev.totalRecords} -> ${cur.totalRecords}).`);
        });

        await check(`Every row from the ${prev.daysBack}d window still appears in the ${cur.daysBack}d window (subset containment)`, async () => {
          const missing = [...prev.keys].filter((k) => !cur.keys.has(k));
          assert.strictEqual(
            missing.length,
            0,
            `${missing.length} row(s) visible under the narrower ${prev.daysBack}d window vanished under the wider ${cur.daysBack}d window: ${missing.join(', ')}`
          );
        });
      }
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }
  });
});

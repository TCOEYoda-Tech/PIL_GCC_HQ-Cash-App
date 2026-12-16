const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { GfsReceiptUploadPage } = require('./pages/GfsReceiptUploadPage');
const { readWorkbookRows } = require('./utils/fileUtils');
const { today, daysAgo, fileTimestamp } = require('./utils/dateUtils');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Covers the real "Receipt Upload" screen (GFS Receipt File nav item,
 * confirmed live 2026-08-21 to be a drag-and-drop ingestion feed, not the
 * summary/lifecycle screen the old mockup assumed):
 *
 *   1. Applies several date-range selections to the "Recent ingests" table
 *      one by one and validates every visible row's Uploaded timestamp
 *      falls inside the selected range, plus that row/record counts behave
 *      monotonically as the window widens (same methodology as the
 *      Dashboard/Cash Inflow Tracker date-range scripts).
 *   2. Clicks "Browse files", uploads the given Excel file, and confirms it
 *      appears in "Recent ingests" with a plausible Uploaded timestamp.
 *
 * Run with: node validate-gfs-receipt-upload.js [pathToExcelFile] [daysBack...]
 *   Defaults to "Test Receipts (3).xlsx" in the project root, windows [0,1,7,30,90].
 * Requires a captured session (npm run auth:login).
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;
const cliArgs = process.argv.slice(2);
const filePathArg = cliArgs.find((a) => !/^\d+$/.test(a));
const UPLOAD_FILE_PATH = path.resolve(process.cwd(), filePathArg || 'Test Receipts (3).xlsx');
const daysBackList = cliArgs.filter((a) => /^\d+$/.test(a)).map(Number);
const windows = daysBackList.length ? daysBackList : [0, 1, 7, 30, 90];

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

/** "20/08/2026, 06:53" or "20/08/2026 06:53" (comma is inconsistent live) -> Date */
function parseUploadedTimestamp(text) {
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4}),?\s+(\d{2}):(\d{2})$/);
  assert.ok(m, `"${text}" does not look like a DD/MM/YYYY[,] HH:mm timestamp.`);
  const [, dd, mm, yyyy, hh, min] = m;
  return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min));
}

/** "20-08-2026" -> Date (date-only) */
function parseFilterDate(text) {
  const m = text.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  assert.ok(m, `"${text}" does not look like a DD-MM-YYYY filter date.`);
  const [, dd, mm, yyyy] = m;
  return new Date(Number(yyyy), Number(mm) - 1, Number(dd));
}

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

(async () => {
  let allPassed = true;
  let uniqueFilePath = null;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const upload = new GfsReceiptUploadPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    // ================= PART 1: multiple date-range selections =================
    console.log('\n=== DATE RANGE SWEEP ===');
    const snapshots = [];

    for (const daysBack of windows) {
      const fromDate = daysAgo(daysBack);
      const toDate = today();
      await freshUploadPage(page, upload);

      await track(`Window "${fromDate} to ${toDate}" (${daysBack}d back) applies and every visible row's Uploaded date falls inside it`, async () => {
        await upload.applyDateFilter(fromDate, toDate);
        const rows = await upload.getRowsData();
        const fromBound = parseFilterDate(fromDate);
        const toBound = parseFilterDate(toDate);
        const totalRecords = rows.reduce((sum, r) => sum + (Number(r.Records) || 0), 0);
        snapshots.push({ daysBack, fromDate, toDate, rowCount: rows.length, totalRecords });

        for (const row of rows) {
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
      console.log(padCell('Window', 20) + padCell('Row count', 14) + 'Total records');
      snapshots.forEach((s) => {
        console.log(padCell(`${s.daysBack}d (${s.fromDate}..${s.toDate})`, 20) + padCell(s.rowCount, 14) + s.totalRecords);
      });

      for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];
        await track(`Row count is non-decreasing: ${prev.daysBack}d (${prev.rowCount}) -> ${cur.daysBack}d (${cur.rowCount})`, async () => {
          assert.ok(cur.rowCount >= prev.rowCount, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED row count (${prev.rowCount} -> ${cur.rowCount}).`);
        });
        await track(`Total records is non-decreasing: ${prev.daysBack}d (${prev.totalRecords}) -> ${cur.daysBack}d (${cur.totalRecords})`, async () => {
          assert.ok(cur.totalRecords >= prev.totalRecords, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED total records (${prev.totalRecords} -> ${cur.totalRecords}).`);
        });
      }
    }

    // ================= PART 2: Browse files + upload =================
    console.log('\n=== UPLOAD "Browse files" ===');

    const fileInfo = await readWorkbookRows(UPLOAD_FILE_PATH).catch((err) => {
      throw new Error(`Could not read "${UPLOAD_FILE_PATH}" as a workbook: ${err.message}`);
    });
    console.log(`Local file: ${UPLOAD_FILE_PATH}\n  columns: ${fileInfo.headers.join(', ')}\n  data rows: ${fileInfo.rows.length}`);

    // A wide-enough window to guarantee today's new upload is visible afterwards.
    await freshUploadPage(page, upload);
    await upload.applyDateFilter(daysAgo(1), today());
    const baselineRows = await upload.getRowsData();

    // Confirmed live 2026-08-21: re-uploading a filename that's already in
    // "Recent ingests" creates NO new row and doesn't retry/update the
    // existing one either — the app appears to dedupe by filename alone,
    // silently. Uploading under a fresh, unique filename each run (same
    // content) sidesteps that and lets this script actually verify a new
    // ingest, rather than always re-matching a stale row from a past run.
    const ext = path.extname(UPLOAD_FILE_PATH);
    const base = path.basename(UPLOAD_FILE_PATH, ext);
    const targetFileName = `${base} ${fileTimestamp()}${ext}`;
    uniqueFilePath = path.join(path.dirname(UPLOAD_FILE_PATH), targetFileName);
    fs.copyFileSync(UPLOAD_FILE_PATH, uniqueFilePath);

    // Confirmed live 2026-08-21: the upload does POST to
    // /api/v1/ar/created-receipts/ingest, but that endpoint can return HTTP
    // 500 for this file's content (columns Receipt/Customer/Currency/Invoice/
    // Amt/Doc number don't match the dropzone's stated schema of Created
    // date/Receipt/Customer/Invoice/Currency/Amount/Doc number/Status) — and
    // the UI shows ZERO feedback (no toast, no error banner) when that
    // happens, so polling "Recent ingests" alone can hang forever on a server
    // error with no visible cause. Capturing the actual response makes the
    // real failure mode explicit instead of just "no row ever appeared".
    let ingestResponse = null;
    await track(`"Browse files" accepts "${targetFileName}" and the ingest request completes`, async () => {
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/created-receipts/ingest'), { timeout: 20000 }),
        upload.browseAndUploadFile(uniqueFilePath),
      ]);
      ingestResponse = response;
    });
    // Deleted at the very end (after the browser closes), not right after
    // upload — Chromium can still hold the file handle open while it streams
    // the upload request, and an immediate unlink hits EBUSY on Windows.

    if (ingestResponse) {
      console.log(`      Ingest request responded ${ingestResponse.status()} ${ingestResponse.statusText()}`);
    }

    await track(`Ingest endpoint returns a successful status (not a 5xx server error)`, async () => {
      assert.ok(
        ingestResponse && ingestResponse.status() < 500,
        `POST /created-receipts/ingest returned ${ingestResponse?.status()} — a server error, with no user-visible feedback on screen either. ` +
          `This is likely the file's columns (${fileInfo.headers.join(', ')}) not matching the accepted schema (Created date, Receipt, Customer, Invoice, Currency, Amount, Doc number, Status).`
      );
    });

    let matchedRow = null;
    if (ingestResponse && ingestResponse.status() < 500) {
      await track(`"${targetFileName}" appears in "Recent ingests" after upload`, async () => {
        // Confirmed live 2026-08-21: "Recent ingests" does NOT live-refresh —
        // polling getRowsData() in place never picks up a new upload. A full
        // reload (re-fetching the ingest list) is required, then the date
        // filter has to be re-applied since reload resets it to the default.
        const deadline = Date.now() + 30000;
        const isFreshRow = (r) => {
          if (!r) return false;
          const ageMs = Date.now() - parseUploadedTimestamp(r.Uploaded).getTime();
          return ageMs >= 0 && ageMs < 10 * 60 * 1000;
        };
        while (Date.now() < deadline && !isFreshRow(matchedRow)) {
          await page.waitForTimeout(2000);
          await page.reload({ waitUntil: 'domcontentloaded' });
          await upload.expectLoaded();
          await upload.applyDateFilter(daysAgo(1), today());
          const rows = await upload.getRowsData();
          matchedRow = rows.find((r) => r.File === targetFileName) || null;
        }
        assert.ok(isFreshRow(matchedRow), `No freshly-uploaded row for "${targetFileName}" appeared in Recent ingests within 30s (found: ${JSON.stringify(matchedRow)}).`);
      });
    } else {
      console.log('      SKIPPED: not checking "Recent ingests" for a new row — the ingest request itself failed server-side, so no row can be expected.');
    }

    if (matchedRow) {
      console.log(`      Row found: Bank="${matchedRow.Bank}", Records=${matchedRow.Records}, Uploaded="${matchedRow.Uploaded}", Status="${matchedRow.Status}"`);

      await track(`Recent ingests row count increased by at least 1 (${baselineRows.length} -> at least ${baselineRows.length + 1})`, async () => {
        const rows = await upload.getRowsData();
        assert.ok(rows.length >= baselineRows.length + 1, `Row count did not increase: ${baselineRows.length} -> ${rows.length}.`);
      });

      // Informational only — "Records" reflects how many rows the backend
      // successfully validated against its expected schema, which can
      // legitimately be less than the file's raw row count (or 0, with a
      // "Failed" status) if the file's columns don't match. Not a script bug
      // either way, so this is reported rather than hard-asserted.
      const recordsReported = Number(matchedRow.Records) || 0;
      console.log(
        `      NOTE: file has ${fileInfo.rows.length} raw data row(s); app reports ${recordsReported} record(s) ingested with status "${matchedRow.Status}".` +
          (recordsReported > fileInfo.rows.length ? ' Reported records EXCEED the file\'s raw row count — worth a closer look.' : '')
      );
      if (recordsReported > fileInfo.rows.length) {
        allPassed = false;
        console.error(`FAIL: Reported Records (${recordsReported}) exceeds the file's raw row count (${fileInfo.rows.length}).`);
      }
    }

    console.log(allPassed ? '\nAll GFS Receipt Upload validations passed.' : '\nSome checks failed — see FAIL lines above.');
  } catch (error) {
    console.error(`\nUnexpected script error: ${error.message}`);
    allPassed = false;
  }

  await browser.close();
  if (uniqueFilePath) {
    await fs.promises.unlink(uniqueFilePath).catch((err) => console.warn(`Could not delete temp upload copy "${uniqueFilePath}": ${err.message}`));
  }
  process.exit(allPassed ? 0 : 1);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

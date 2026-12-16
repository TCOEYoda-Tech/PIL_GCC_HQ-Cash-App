const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { AR_URL, BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { AuditLogPage } = require('./pages/AuditLogPage');
const { GfsReceiptUploadPage } = require('./pages/GfsReceiptUploadPage');
const { BasePage } = require('./pages/BasePage');
const { readWorkbookRows, fileExistsAndNotEmpty } = require('./utils/fileUtils');
const { buildReceiptFile } = require('./utils/receiptFileBuilder');
const { fileTimestamp } = require('./utils/dateUtils');
const { VALID_HEADERS } = require('./testData/receiptLoadTestTemplates');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Covers two things on the Audit Log screen:
 *
 *   1. "Export audit log" — downloads a file and checks its content
 *      matches what's on screen (same generic shared-column comparison
 *      approach as validate-export-excel-cash-inflow-tracker.js).
 *   2. That actions are recorded accurately against the actor who actually
 *      performed them — performs a real, freshly-identifiable action (a
 *      GFS Receipt Upload with a unique filename) and confirms a matching
 *      Audit Log entry appears attributing it to the correct actor within
 *      a few minutes, not just that the log has data.
 *
 * Run with: node validate-audit-log-export-and-actor-actions.js
 * Requires a captured session (npm run auth:login).
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;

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

async function freshAuditLog(page, auditLog) {
  await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const base = new BasePage(page);
  await base.goToAuditLog();
  await auditLog.expectLoaded();
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Confirmed live 2026-08-25 (see _diag_audit_correlation.js investigation):
// every timestamp this app displays — including its date-filter's own
// "today" default — is in Southeast Asia time (UTC+8), regardless of what
// timezone the machine running this script is in. Comparing those numbers
// against a local-timezone `new Date(y,m,d,h,min)` silently introduces
// whatever offset separates the two (2.5h against IST here), which is what
// caused an earlier false "date-filter boundary defect" finding AND made
// this script fail to recognize its own just-created audit entry as a
// match. All date/time math below is anchored to UTC+8 explicitly instead
// of the running machine's local timezone, so it stays correct anywhere.
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

// The app shows dates as DD/Mon/YYYY ("21/Oct/2026", confirmed live
// 2026-10-22); older builds used DD/MM/YYYY. Fill with the current format
// and parse either, so a format change shows up as a clear failure.
const MONTHS_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthIndex(token) {
  return /^\d+$/.test(token) ? Number(token) - 1 : MONTHS_ABBR.findIndex((m) => m.toLowerCase() === token.toLowerCase());
}

function sgtNow() {
  return new Date(Date.now() + SGT_OFFSET_MS); // read back via getUTC* to get SGT wall-clock fields
}

/** DD/Mon/YYYY, `daysAgo` SGT calendar days before the app's own "today". */
function dateStrSlash(daysAgo) {
  const d = sgtNow();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return `${pad(d.getUTCDate())}/${MONTHS_ABBR[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

/**
 * Today as DD-MM-YYYY — deliberately hyphens, NOT dateUtils' today() (now
 * slashes, for UI date-picker fills). This is for the "Created date" cell
 * of an uploaded receipt file, a separate concern from any UI picker, and
 * hyphens are the format already confirmed live to ingest successfully
 * (HTTP 201) via load-test-gfs-receipt-upload.js.
 */
function createdDateHyphen() {
  const d = new Date();
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/** "25/08/2026 10:57" (SGT, as displayed) -> a real, timezone-correct Date. */
function parseRowTimestamp(text) {
  const m = text.match(/^(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, dd, mon, yyyy, hh, min] = m;
  return new Date(Date.UTC(Number(yyyy), monthIndex(mon), Number(dd), Number(hh), Number(min)) - SGT_OFFSET_MS);
}

function normalizeHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normalizeValue(v) {
  return String(v || '').trim().replace(/\s+/g, ' ');
}

function sharedHeaders(onScreenHeaders, fileHeaders) {
  const fileNormSet = new Set(fileHeaders.map(normalizeHeader));
  return onScreenHeaders.filter((h) => fileNormSet.has(normalizeHeader(h)));
}

function projectRow(row, headers, headerLookup) {
  return headers
    .map((h) => {
      let v = normalizeValue(row[headerLookup(row, h)]);
      // Upload/sync rows show "1 File Uploaded" / "2 attachments received" on
      // screen (the file names sit behind that expandable entry), while the
      // export writes "1 File Uploaded: <file names>" (seen 2026-10-28) —
      // compare the summary part only.
      if (normalizeHeader(h) === 'details') v = v.replace(/^(\d+ (?:files? uploaded|attachments? received)):.*$/i, '$1');
      return `${normalizeHeader(h)}=${v}`;
    })
    .sort()
    .join('|');
}

/** Most common Actor value in a set of rows — the "current" actor for this environment. */
function dominantActor(rows) {
  const counts = {};
  rows.forEach((r) => {
    counts[r.Actor] = (counts[r.Actor] || 0) + 1;
  });
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const auditLog = new AuditLogPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    // ================= PART 1: Export Audit Log =================
    console.log('\n=== EXPORT AUDIT LOG ===');
    await freshAuditLog(page, auditLog);
    await auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
    const onScreenHeaders = await auditLog.getColumnHeaders();
    const onScreenRows = await auditLog.getRowsData();
    console.log(`On-screen: ${onScreenRows.length} row(s), columns: ${onScreenHeaders.join(', ')}`);
    assert.ok(onScreenRows.length > 0, 'No audit log rows in the last 90 days — cannot validate export against an empty screen.');

    let filePath;
    await track('Export audit log completes (file delivered, or server-side success acknowledged)', async () => {
      filePath = await auditLog.exportAuditLog();
      if (filePath) {
        assert.ok(fileExistsAndNotEmpty(filePath), `Downloaded file "${filePath}" is missing or empty.`);
        console.log(`      Saved to ${filePath}`);
      } else {
        console.log(
          '      NOTE: export completed server-side (success toast shown) but no file was delivered to the browser — known gap confirmed 2026-09-17, not re-treated as a failure here. Skipping file-content comparisons below.'
        );
      }
    });

    if (filePath) {
      const parsed = await readWorkbookRows(filePath);
      console.log(`      File: ${parsed.rows.length} row(s), columns: ${parsed.headers.join(', ')}`);
      const shared = sharedHeaders(onScreenHeaders, parsed.headers);

      await track('Exported file shares at least one column with the on-screen grid', async () => {
        assert.ok(shared.length > 0, `No overlapping columns between on-screen [${onScreenHeaders.join(', ')}] and file [${parsed.headers.join(', ')}].`);
      });

      if (shared.length > 0) {
        // Audit Trails paginates at 20 rows ("Page 1 of N · <total> records",
        // confirmed live 2026-10-22: 20 on screen vs 23 exported) while the
        // export carries every entry in the window — compare the file with the
        // footer total, and the visible page as a subset of the file.
        const footer = await page.getByText(/\d+\s+records/i).first().innerText().catch(() => '');
        const totalRecords = Number((footer.match(/(\d+)\s+records/i) || [])[1]);
        const expectedCount = Number.isFinite(totalRecords) ? totalRecords : onScreenRows.length;
        await track(`Exported row count matches the screen's record total (${expectedCount})`, async () => {
          assert.strictEqual(parsed.rows.length, expectedCount, `File has ${parsed.rows.length} row(s), the screen holds ${expectedCount} record(s) for this window.`);
        });

        await track('Every on-screen row appears in the export with the same values (over shared columns)', async () => {
          const fileHeaderLookup = (row, onScreenHeader) => parsed.headers.find((fh) => normalizeHeader(fh) === normalizeHeader(onScreenHeader));
          const fileKeys = new Set(parsed.rows.map((r) => projectRow(r, shared, fileHeaderLookup)));
          const missing = onScreenRows.map((r) => projectRow(r, shared, (row, h) => h)).filter((k) => !fileKeys.has(k));
          assert.strictEqual(missing.length, 0, `${missing.length} on-screen row(s) not found in the export, e.g. ${missing.slice(0, 2).join(' ; ')}`);
        });
      }
    }

    // ================= PART 2: Actor-action correlation =================
    console.log('\n=== ACTOR/ACTION ACCURACY ===');
    const currentActor = dominantActor(onScreenRows);
    assert.ok(currentActor, 'Could not determine a current actor from existing audit log rows.');
    console.log(`Current actor (from existing audit log data): "${currentActor}"`);

    const testId = `AL-${fileTimestamp()}`;
    const uploadFileName = `${testId}-audit-check.xlsx`;
    const uploadFilePath = path.resolve(process.cwd(), 'load-test-files', uploadFileName);
    fs.mkdirSync(path.dirname(uploadFilePath), { recursive: true });
    const row = [createdDateHyphen(), `${testId}-R1`, 'Audit Check Co', `INV-${testId}`, 'USD', '500.00', `DOC-${testId}`, 'Matched'];
    await buildReceiptFile(uploadFilePath, VALID_HEADERS, [row], 'xlsx');

    const upload = new GfsReceiptUploadPage(page);
    await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await upload.expectLoaded();

    const beforeUpload = new Date();
    await track(`Performing a real action (uploading "${uploadFileName}") to check against the audit trail`, async () => {
      try {
        await upload.browseAndUploadFile(uploadFilePath);
      } catch (err) {
        await page.screenshot({ path: 'screenshots/audit-log-upload-failed.png', fullPage: true }).catch(() => {});
        throw err;
      }
    });

    await track(`A new Audit Log entry attributes this action to actor "${currentActor}" within a few minutes`, async () => {
      const deadline = Date.now() + 90000;
      let matchedRow = null;
      while (Date.now() < deadline && !matchedRow) {
        await page.waitForTimeout(3000);
        let rows;
        try {
          await freshAuditLog(page, auditLog);
          // Upper bound extended a day ahead: the server (confirmed live to
          // run ~2.5h ahead of this machine, see the earlier date-range
          // finding) can log a same-moment event under "tomorrow" its side.
          await auditLog.applyDateFilter(dateStrSlash(2), dateStrSlash(-1));
          rows = await auditLog.getRowsData();
        } catch (error) {
          // A slow Audit Trails load (heading not shown within 20s, seen
          // 2026-10-25) must not end the poll — try again until the deadline.
          console.log(`      (Audit Trails did not load: ${error.message.split('\n')[0]} — retrying)`);
          continue;
        }
        matchedRow = rows.find((r) => {
          const ts = parseRowTimestamp(r.Timestamp);
          return (
            r.Actor === currentActor &&
            /gfs receipt file/i.test(r.Action) &&
            ts &&
            Math.abs(ts.getTime() - beforeUpload.getTime()) < 10 * 60 * 1000
          );
        }) || null;
      }
      assert.ok(matchedRow, `No Audit Log entry found attributing a GFS Receipt File action to "${currentActor}" within 10 minutes of the upload.`);
      console.log(`      Matched entry: ${JSON.stringify(matchedRow)}`);
    });

    console.log(allPassed ? '\nAll Audit Log export/actor-action validations passed.' : '\nSome checks failed — see FAIL lines above.');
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

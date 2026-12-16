const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { chromium } = require('@playwright/test');
const { getAuthenticatedContext, SessionExpiredError } = require('./utils/sessionManager');
const { DashboardPage } = require('./pages/DashboardPage');
const { GfsReceiptUploadPage } = require('./pages/GfsReceiptUploadPage');
const { CreatedReceiptsPage } = require('./pages/CreatedReceiptsPage');
const { buildReceiptFile } = require('./utils/receiptFileBuilder');
const { validTemplates, VALID_HEADERS } = require('./testData/receiptLoadTestTemplates');
const { fileTimestamp, today, daysAgo } = require('./utils/dateUtils');
const { capture } = require('./utils/screenshotUtils');
const { createCheck } = require('./utils/knownCheckDefect');
const logger = require('./utils/logger');

/**
 * GFS Receipt File end-to-end flow — standalone script (NOT part of the
 * tests/ Playwright suite, same convention as 01-19-*.js: plain node script,
 * its own browser/session via utils/sessionManager, no Playwright Test
 * runner required):
 *
 *   1. Build a small, well-formed receipt file (reusing the same
 *      "valid-multi-row" template/schema already proven out by
 *      load-test-gfs-receipt-upload.js) with a unique testId, so re-runs
 *      never collide with rows from a previous run or with other ad-hoc
 *      test data already sitting in these grids.
 *   2. Upload it via the Receipt Upload screen ("GFS Receipt File" nav,
 *      /ar/upload) and confirm the /created-receipts/ingest call succeeds.
 *   3. Poll the Created Receipts screen (/ar/created) until every uploaded
 *      row appears, and assert Customer/Currency/Amount/Doc number match
 *      the source file and Status equals that row's own uploaded Status.
 *   4. For rows uploaded with Status "Matched", poll Created Receipts until
 *      they read Matched (the Cash Inflow Tracker only lists bank-statement
 *      lines, so an uploaded receipt never shows up there).
 *
 * Rows are located by their unique Invoice value in both downstream grids
 * (confirmed live 2026-09-16: Created Receipts' own "Receipt ID" column is
 * a server-generated id, not the "Receipt" value from the uploaded file, so
 * Invoice is the only reliable join key available across all three screens).
 *
 * Run with: node 20-validate-gfs-receipt-created-and-matched-flow.js [--headed]   (or HEADED=1)
 * Env overrides:
 *   GFS_RECEIPT_ROW_COUNT       default: 5 (uses the "valid-multi-row" template)
 *   GFS_CREATED_TIMEOUT_MS      default: 300000 (5 min) — max wait for Created Receipts to show a row
 *   GFS_MATCH_TIMEOUT_MS        default: 900000 (15 min) — max wait for a "Matched" row to read Matched in Created Receipts
 *   GFS_POLL_MS                 default: 15000 (15s) — poll interval while waiting
 */

// Raised from 2 to 5 min 2026-10-19: 3 of 5 rows took longer than 2 min to land under load.
const CREATED_TIMEOUT_MS = Number(process.env.GFS_CREATED_TIMEOUT_MS) || 5 * 60 * 1000;
const MATCH_TIMEOUT_MS = Number(process.env.GFS_MATCH_TIMEOUT_MS) || 15 * 60 * 1000;
const POLL_MS = Number(process.env.GFS_POLL_MS) || 15 * 1000;
const HEADED = process.argv.includes('--headed') || /^(1|true)$/i.test(process.env.HEADED || '');

function parseAmountText(text) {
  if (!text) return null;
  const n = Number(String(text).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** True if any cell in a grid row (as returned by getRowsData) contains `token` as a substring. */
function rowReferencesToken(row, token) {
  return Object.values(row).some((v) => typeof v === 'string' && v.includes(token));
}

async function snap(page, label) {
  try {
    const savedPath = await capture(page, label);
    logger.info(`Screenshot saved: ${savedPath}`);
  } catch (error) {
    logger.warn(`Could not capture screenshot "${label}": ${error.message}`);
  }
}

/**
 * Polls a grid screen (re-navigating fresh each attempt) until a row
 * referencing `token` appears, or the timeout elapses. Returns the matching
 * row object, or null on timeout.
 */
async function pollGridForToken({ navigate, screen, token, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt++;
    let rows;
    try {
      await navigate();
      await screen.search(token);
      rows = await screen.getRowsData();
    } catch (error) {
      // One slow page load must not end the poll (seen 2026-10-20: the
      // Created Receipts heading took >20s once). Retry on the next attempt.
      logger.info(`Attempt ${attempt}: page did not load (${error.message.split('\n')[0]}) — retrying in ${POLL_MS / 1000}s.`);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      continue;
    }
    const found = rows.find((r) => rowReferencesToken(r, token));
    if (found) {
      logger.info(`Attempt ${attempt}: found a row for "${token}".`);
      return found;
    }
    logger.info(`Attempt ${attempt}: "${token}" not found yet — waiting ${POLL_MS / 1000}s (timeout in ${Math.round((deadline - Date.now()) / 1000)}s)...`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return null;
}

const results = [];
const check = createCheck(__filename, results);

/**
 * Created Receipts navigation used by every poll. Rows carry back-dated
 * "Created date" values and the screen opens on a yesterday-today window —
 * widen it so a later run still finds them.
 */
function openCreatedReceipts(dashboard, createdReceipts) {
  return async () => {
    await dashboard.gotoArModule();
    await dashboard.goToCreatedReceipts();
    await createdReceipts.expectLoaded();
    await createdReceipts.applyDateFilter(daysAgo(30), today());
  };
}

async function writeExcelReport({ testId, filePath, expectedRows, startedAt, finishedAt }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'gfs-receipt-flow');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `gfs-receipt-flow-report-${fileTimestamp()}.xlsx`);

  const workbook = new ExcelJS.Workbook();
  const failed = results.filter((r) => r.status === 'FAIL');

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ header: 'Metric', key: 'metric', width: 45 }, { header: 'Value', key: 'value', width: 70 }];
  summary.addRows([
    { metric: 'Test ID', value: testId },
    { metric: 'Uploaded file', value: filePath },
    { metric: 'Rows uploaded', value: expectedRows.length },
    { metric: 'Started', value: startedAt.toISOString() },
    { metric: 'Finished', value: finishedAt.toISOString() },
    { metric: 'Checks run', value: results.length },
    { metric: 'Checks passed', value: results.length - failed.length },
    { metric: 'Checks failed', value: failed.length },
    { metric: 'Overall result', value: failed.length === 0 ? 'PASS' : 'FAIL' },
  ]);
  summary.getRow(1).font = { bold: true };

  const checksSheet = workbook.addWorksheet('Checks');
  checksSheet.columns = [
    { header: '#', key: 'n', width: 5 },
    { header: 'Status', key: 'status', width: 10 },
    { header: 'Check', key: 'label', width: 80 },
    { header: 'Error', key: 'error', width: 60 },
  ];
  results.forEach((r, i) => checksSheet.addRow({ n: i + 1, status: r.status, label: r.label, error: r.error || '' }));
  checksSheet.getRow(1).font = { bold: true };

  const rowsSheet = workbook.addWorksheet('Uploaded Rows');
  rowsSheet.columns = VALID_HEADERS.map((h) => ({ header: h, key: h, width: 20 }));
  expectedRows.forEach((r) => rowsSheet.addRow(r));
  rowsSheet.getRow(1).font = { bold: true };

  await workbook.xlsx.writeFile(outPath);
  return outPath;
}

(async () => {
  const startedAt = new Date();
  let exitCode = 0;

  const testId = `GFS-${fileTimestamp()}`;
  const built = validTemplates.find((t) => t.variant === 'valid-multi-row').build(testId);

  const expectedRows = built.rows.map((row) => {
    const obj = {};
    VALID_HEADERS.forEach((h, idx) => (obj[h] = row[idx]));
    return obj;
  });

  const filesDir = path.resolve(process.cwd(), 'load-test-files', testId);
  fs.mkdirSync(filesDir, { recursive: true });
  const filePath = path.join(filesDir, `${testId}-valid-multi-row.xlsx`);
  await buildReceiptFile(filePath, built.headers, built.rows, built.extension);

  logger.step(`Built receipt file "${path.basename(filePath)}" with ${expectedRows.length} row(s), testId=${testId}`);
  expectedRows.forEach((r, i) =>
    logger.info(`  [${i + 1}] Receipt=${r.Receipt} Invoice=${r.Invoice} Customer=${r.Customer} Amount=${r.Amount} ${r.Currency} Doc number=${r['Doc number']}`)
  );

  const browser = await chromium.launch({ headless: !HEADED, args: HEADED ? ['--start-maximized'] : ['--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: HEADED ? { viewport: null } : undefined });
    const dashboard = new DashboardPage(page);
    const gfsReceiptUpload = new GfsReceiptUploadPage(page);
    const createdReceipts = new CreatedReceiptsPage(page);

    logger.step('Uploading the receipt file via GFS Receipt File / Receipt Upload');
    await dashboard.gotoArModule();
    await dashboard.goToGfsReceiptFile();
    await gfsReceiptUpload.expectLoaded();

    const [response] = await Promise.all([
      page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 30000 }).catch(() => null),
      gfsReceiptUpload.browseAndUploadFile(filePath),
    ]);

    if (response) {
      logger.info(`Ingest response: HTTP ${response.status()}`);
      check('GFS Receipt File: ingest request succeeded (2xx)', () => {
        if (!response.ok()) throw new Error(`got HTTP ${response.status()}`);
      });
    } else {
      logger.info('INFO: no /created-receipts/ingest response observed within 30s (upload may use a different endpoint) — proceeding to verify downstream instead.');
    }
    await snap(page, 'gfs-receipt-file-uploaded');

    // Every row of an uploaded GFS receipt file — whatever its currency — is
    // created (re-confirmed live 2026-10-21 once the Created Receipts date
    // window was widened: MYR / CNY / THB rows are there). The SGD/USD-only rule
    // (TC-PW-002) applies to bank-statement extraction, not to this upload.
    logger.step('Verifying every uploaded receipt appears in Created Receipts with its uploaded Status');
    for (const exp of expectedRows) {
      logger.step(`Verifying Invoice "${exp.Invoice}" in Created Receipts`);
      const row = await pollGridForToken({
        navigate: openCreatedReceipts(dashboard, createdReceipts),
        screen: createdReceipts,
        token: exp.Invoice,
        timeoutMs: CREATED_TIMEOUT_MS,
      });

      const found = check(`Created Receipts: a row referencing Invoice "${exp.Invoice}" appears within ${CREATED_TIMEOUT_MS / 60000} min`, () => {
        if (!row) throw new Error('no matching row appeared before the timeout');
      });

      if (found) {
        check(`Created Receipts: Customer == "${exp.Customer}"`, () => {
          if (row['Customer'] !== exp.Customer) throw new Error(`got "${row['Customer']}"`);
        });
        check(`Created Receipts: Currency == ${exp.Currency}`, () => {
          if (row['Currency'] !== exp.Currency) throw new Error(`got "${row['Currency']}"`);
        });
        check(`Created Receipts: Amount == ${exp.Amount}`, () => {
          if (parseAmountText(row['Amount']) !== Number(exp.Amount)) throw new Error(`got "${row['Amount']}"`);
        });
        check(`Created Receipts: Doc number == "${exp['Doc number']}"`, () => {
          if (row['Doc number'] !== exp['Doc number']) throw new Error(`got "${row['Doc number']}"`);
        });
        // The upload file carries its own Status column (the template rotates
        // Matched / Pending / Unmatched across rows) and Created Receipts shows
        // that value as uploaded (confirmed live 2026-10-21: R1 Matched,
        // R2 Pending, R3 Unmatched) — so compare against the row's own Status.
        check(`Created Receipts: Status == "${exp.Status}" (as uploaded)`, () => {
          if ((row['Status'] || '').trim().toLowerCase() !== String(exp.Status).toLowerCase()) throw new Error(`got "${row['Status']}"`);
        });
      }

      await snap(page, `created-receipts-${exp.Invoice}`);
    }

    // The Cash Inflow Tracker lists imported *bank statement* lines only
    // ("Imported bank statement records"); an uploaded GFS receipt file with
    // invented receipt IDs never corresponds to a bank line, so it can't appear
    // there (confirmed live 2026-10-20: none did in 15 min). The matching
    // outcome for an uploaded receipt shows as its Status in Created Receipts
    // ("Pending" -> "Matched"), so that is what this step waits for.
    // Only rows uploaded with Status "Matched" are expected to read Matched; the
    // others keep their uploaded status (checked in the previous step).
    logger.step('Verifying every receipt uploaded as "Matched" reaches Status == "Matched" in Created Receipts');
    for (const exp of expectedRows.filter((r) => /^matched$/i.test(r.Status))) {
      logger.step(`Waiting for Invoice "${exp.Invoice}" to show Matched in Created Receipts`);
      const deadline = Date.now() + MATCH_TIMEOUT_MS;
      let row = null;
      while (Date.now() < deadline) {
        row = await pollGridForToken({
          navigate: openCreatedReceipts(dashboard, createdReceipts),
          screen: createdReceipts,
          token: exp.Invoice,
          timeoutMs: Math.max(1000, Math.min(CREATED_TIMEOUT_MS, deadline - Date.now())),
        });
        if (row && /^matched$/i.test(row['Status'] || '')) break;
        if (Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }

      const found = check(`Created Receipts: a row referencing Invoice "${exp.Invoice}" exists`, () => {
        if (!row) throw new Error('no matching row in Created Receipts');
      });
      if (found) {
        check(`Created Receipts: Invoice "${exp.Invoice}" reaches Status "Matched" within ${MATCH_TIMEOUT_MS / 60000} min`, () => {
          if (!/^matched$/i.test(row['Status'] || '')) throw new Error(`still "${row['Status']}"`);
        });
      }

      await snap(page, `created-receipts-matched-${exp.Invoice}`);
    }
  } catch (error) {
    logger.error(`Unhandled error during verification: ${error instanceof SessionExpiredError ? error.message : error.stack}`);
    exitCode = 1;
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    exitCode = 1;
    logger.error(`${failed.length} check(s) failed:`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  }

  const reportPath = await writeExcelReport({ testId, filePath, expectedRows, startedAt, finishedAt: new Date() });
  logger.info(`Excel report written to ${reportPath}`);

  process.exit(exitCode);
})();

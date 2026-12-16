const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { chromium } = require('@playwright/test');
const { OWA_URL, OWA_STORAGE_STATE_PATH } = require('./utils/config');
const { getAuthenticatedContext, SessionExpiredError } = require('./utils/sessionManager');
const { OwaPage } = require('./pages/OwaPage');
const { DashboardPage } = require('./pages/DashboardPage');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { today, daysAgo, fileTimestamp } = require('./utils/dateUtils');
const { parseArAgeing, parseDbsStatement, deriveExpectedHqReceipts } = require('./testData/positiveFlowSource');
const { createCheck } = require('./utils/knownCheckDefect');
const { AuditLogPage } = require('./pages/AuditLogPage');
const { getAuthenticatedContext: getAppContext } = require('./utils/sessionManager');
const logger = require('./utils/logger');
const { normalizeTrackerRow } = require('./utils/appCompat');

/**
 * Positive-flow E2E validation:
 *
 *   1. Read "DBS_USD_2026_Sep15 (4).xlsx" (bank statement) and
 *      "7. AR ageing (4).xlsx" (AR ageing report) and derive, from the
 *      bank statement's own "Transaction Description 2" column, which
 *      DEPOSIT rows carry a BL Number or Invoice Reference that also
 *      exists in the AR ageing report — i.e. the receipts that SHOULD end
 *      up classified as matched HQ receipts once ingested.
 *   2. Email the bank statement to gcc-touchless-ar-test@yoda-tech.com
 *      (the app's real bank-feed ingestion inbox) via Outlook Web App,
 *      exactly like send-cash-inflow-load-test-email.js does.
 *   3. Poll the Cash Inflow Tracker until each expected receipt appears,
 *      and assert its Credit amount / Currency / BL/Invoice reference /
 *      Customer Name match what the source files say they should be.
 *   4. Poll the Dashboard's HQ Receipts grid and assert the same receipt
 *      shows up there too — confirming the "BL Number OR Invoice
 *      Reference matches the AR ageing report" condition that puts a
 *      receipt into HQ Receipts.
 *
 * This is a standalone script (not part of the tests/ Playwright suite,
 * same convention as 01-18-*.js) because it drives two separate
 * authenticated sessions — the main AR app and Outlook Web App — which
 * don't share a single browser context or fixture.
 *
 * Run with: node 19-validate-positive-flow-dbs-email-to-hq-receipts.js
 * Env overrides:
 *   POSITIVE_FLOW_DBS_FILE        default: "DBS_USD_2026_Sep15 (4).xlsx" in cwd
 *   POSITIVE_FLOW_AR_AGEING_FILE  default: "7. AR ageing (4).xlsx" in cwd
 *   POSITIVE_FLOW_TIMEOUT_MS      default: 900000 (15 min) — max wait for ingestion
 *   POSITIVE_FLOW_POLL_MS         default: 30000 (30s) — poll interval while waiting
 *   POSITIVE_FLOW_SKIP_EMAIL      set to skip resending and verify already-ingested data
 *
 * Checks listed for this module in testData/knownCheckDefects.js (shared
 * with the PIL-HQ-Cash-Auto-Reporting suite) are reported as "KNOWN DEFECT"
 * instead of FAIL and do not affect the exit code.
 */

const DBS_FILE = path.resolve(process.cwd(), process.env.POSITIVE_FLOW_DBS_FILE || 'DBS_USD_2026_Sep15 (4).xlsx');
const AR_AGEING_FILE = path.resolve(process.cwd(), process.env.POSITIVE_FLOW_AR_AGEING_FILE || '7. AR ageing (4).xlsx');
const OWA_TO = 'gcc-touchless-ar-test@yoda-tech.com';
const OWA_SUBJECT = 'AR Cash App';
const OWA_BODY = 'Hi,';
const INGEST_TIMEOUT_MS = Number(process.env.POSITIVE_FLOW_TIMEOUT_MS) || 15 * 60 * 1000;
const INGEST_POLL_MS = Number(process.env.POSITIVE_FLOW_POLL_MS) || 30 * 1000;
const WIDE_FROM_DATE = daysAgo(90);
const WIDE_TO_DATE = today();

const SKIP_EMAIL = /^(1|true)$/i.test(process.env.POSITIVE_FLOW_SKIP_EMAIL || '');

const results = [];
const check = createCheck(__filename, results);

function parseAmountText(text) {
  if (!text) return null;
  const n = Number(String(text).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * True when one of the row's cells contains `token` as a whole reference
 * (cells can hold comma/space-separated lists, e.g. "DJ2233445,TF7777778").
 * A plain substring check gave a false match on 2026-10-19: "SG1234567"
 * hit an unrelated row whose BL Number is "SG1234567890".
 */
function rowReferencesToken(row, token) {
  return Object.values(row).some((v) => typeof v === 'string' && v.split(/[\s,;|]+/).includes(token));
}

function normalizeName(name) {
  return String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\b(PTE|LTD|LIMITED|INC|CO|CORP)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function namesLooselyMatch(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  return na.includes(nb) || nb.includes(na);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Statement date (Date / ISO text) -> the tracker's "DD/Mon/YYYY". */
function toAppDate(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value || '');
  return `${String(d.getUTCDate()).padStart(2, '0')}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

/** Every tracker row for the 90-day window, across all pages. */
async function readAllTrackerRows(page, dashboard, tracker) {
  await dashboard.gotoArModule();
  await dashboard.goToCashInflowTracker();
  await tracker.expectLoaded();
  await tracker.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
  const rows = [];
  for (let i = 0; i < 50; i++) {
    // old field names (Category = HQ, Status, Name of Customer) on the 19-Nov columns — see utils/appCompat
    rows.push(...(await tracker.getRowsData()).map(normalizeTrackerRow));
    const next = page.getByRole('button', { name: /next page|›/i }).last();
    if (!(await next.isVisible().catch(() => false)) || (await next.isDisabled().catch(() => true))) break;
    await next.click();
    await page.waitForTimeout(1500);
  }
  return rows;
}

/** Number of "Bank Statement sync" entries in today's Audit Trails (the bot logs one per ingested email). */
async function countStatementSyncs(page) {
  const audit = new AuditLogPage(page);
  await page.goto(`${require('./utils/config').AR_URL}/audit`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await audit.applyDateFilter(today(), today());
  await audit.search('Bank Statement sync').catch(() => {});
  return (await audit.getRowsData()).filter((r) => /statement sync/i.test(r.Action || '')).length;
}

async function sendStatementByEmail(filePath) {
  logger.step(`Sending "${path.basename(filePath)}" to ${OWA_TO} via Outlook Web App`);
  if (!require('fs').existsSync(OWA_STORAGE_STATE_PATH)) {
    throw new Error(`No captured OWA session found at ${OWA_STORAGE_STATE_PATH}. Run "npm run owa:login" first.`);
  }

  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const context = await browser.newContext({ storageState: OWA_STORAGE_STATE_PATH, viewport: null });
    const page = await context.newPage();
    const owa = new OwaPage(page);

    await page.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await owa.newMailButton.waitFor({ state: 'visible', timeout: 20000 });
    await owa.openNewMail();
    await owa.fillRecipient(OWA_TO);
    await owa.fillSubject(OWA_SUBJECT);
    await owa.fillBody(OWA_BODY);

    logger.info('Attaching file...');
    await owa.attachFile(filePath);
    await page.getByText(path.basename(filePath), { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 });
    logger.info('Attachment confirmed in compose pane.');

    await owa.send();
    logger.info(`Email sent to ${OWA_TO}.`);
  } finally {
    await browser.close();
  }
}

async function writeExcelReport({ arIndex, dbs, expected, unmatchedDeposits, results, startedAt, finishedAt, skipEmail }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'positive-flow');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `positive-flow-report-${fileTimestamp()}.xlsx`);

  const workbook = new ExcelJS.Workbook();
  const failed = results.filter((r) => r.status === 'FAIL');

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ header: 'Metric', key: 'metric', width: 45 }, { header: 'Value', key: 'value', width: 70 }];
  summary.addRows([
    { metric: 'Bank statement file', value: DBS_FILE },
    { metric: 'AR ageing report file', value: AR_AGEING_FILE },
    { metric: 'Email sent this run', value: skipEmail ? 'No (POSITIVE_FLOW_SKIP_EMAIL set — verified against already-ingested data)' : `Yes, to ${OWA_TO}` },
    { metric: 'Started', value: startedAt.toISOString() },
    { metric: 'Finished', value: finishedAt.toISOString() },
    { metric: 'AR ageing lines parsed', value: arIndex.records.length },
    { metric: 'AR ageing distinct Invoice References', value: arIndex.invoiceRefIndex.size },
    { metric: 'AR ageing distinct BL Numbers', value: arIndex.blNumberIndex.size },
    { metric: 'DBS transaction rows parsed', value: dbs.rows.length },
    { metric: 'Expected HQ-matching receipts (positive flow)', value: expected.length },
    { metric: 'Deposits with no AR match (not asserted)', value: unmatchedDeposits.length },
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

  const expectedSheet = workbook.addWorksheet('Expected Matches');
  expectedSheet.columns = [
    { header: 'Matched Field', key: 'matchedField', width: 18 },
    { header: 'Matched Token', key: 'matchedToken', width: 18 },
    { header: 'Customer (AR ageing)', key: 'customer', width: 40 },
    { header: 'Credit Amount', key: 'amount', width: 15 },
    { header: 'Currency', key: 'currency', width: 10 },
    { header: 'Invoice Reference', key: 'invoiceRef', width: 18 },
    { header: 'BL Number', key: 'blNumber', width: 18 },
    { header: 'DBS Row', key: 'dbsRow', width: 10 },
    { header: 'Transaction Description 2', key: 'desc2', width: 90 },
  ];
  expected.forEach((e) =>
    expectedSheet.addRow({
      matchedField: e.matchedField,
      matchedToken: e.matchedToken,
      customer: e.expectedCustomerName,
      amount: e.expectedCreditAmount,
      currency: e.expectedCurrency,
      invoiceRef: e.expectedInvoiceReference,
      blNumber: e.expectedBlNumber,
      dbsRow: e.source.rowIndex,
      desc2: e.source.description2,
    })
  );
  expectedSheet.getRow(1).font = { bold: true };

  const unmatchedSheet = workbook.addWorksheet('Unmatched Deposits');
  unmatchedSheet.columns = [
    { header: 'DBS Row', key: 'dbsRow', width: 10 },
    { header: 'Credit Amount', key: 'amount', width: 15 },
    { header: 'Transaction Description 2', key: 'desc2', width: 90 },
  ];
  unmatchedDeposits.forEach((r) => unmatchedSheet.addRow({ dbsRow: r.rowIndex, amount: r.credit, desc2: r.description2 }));
  unmatchedSheet.getRow(1).font = { bold: true };

  await workbook.xlsx.writeFile(outPath);
  return outPath;
}

/**
 * Polls the Cash Inflow Tracker (re-navigating fresh each attempt) until a
 * row referencing `token` appears, or the timeout elapses. Returns the
 * matching row object, or null on timeout.
 */
async function pollCashInflowTrackerForToken({ dashboard, tracker, token, amount, currency }) {
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  let attempt = 0;
  let fallback = null;
  while (Date.now() < deadline) {
    attempt++;
    let rows;
    try {
      await dashboard.gotoArModule();
      await dashboard.goToCashInflowTracker();
      await tracker.expectLoaded();
      await tracker.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
      await tracker.search(token);
      rows = (await tracker.getRowsData()).map(normalizeTrackerRow);
    } catch (error) {
      // One slow tracker load must not end the poll (seen 2026-10-20: the
      // heading took >20s once). Retry on the next attempt.
      logger.info(`Attempt ${attempt}: tracker did not load (${error.message.split('\n')[0]}) — retrying in ${INGEST_POLL_MS / 1000}s.`);
      await new Promise((resolve) => setTimeout(resolve, INGEST_POLL_MS));
      continue;
    }
    // A reference can sit on more than one receipt (seen 2026-10-20: "SG1234567"
    // is on this DBS USD credit and on a Pre-Declaration SGD receipt). Prefer
    // the row with this statement's amount and currency.
    const matching = rows.filter((r) => rowReferencesToken(r, token));
    const amountOf = (r) => parseAmountText(r['Receipt Amount']);
    const exact =
      matching.find((r) => (amount === undefined || amountOf(r) === amount) && (!currency || r['Currency'] === currency)) ||
      matching.find((r) => amount === undefined || amountOf(r) === amount);
    if (exact) {
      logger.info(`Attempt ${attempt}: found a Cash Inflow Tracker row for "${token}".`);
      return exact;
    }
    // Another receipt can carry the same reference (2-Nov-2026: BL "SIN776655443" on a
    // 100.00 SGD receipt from another seed) — keep waiting for this statement's row and
    // fall back to that one only when the wait runs out.
    if (matching.length) fallback = matching[0];
    if (fallback && Date.now() + INGEST_POLL_MS >= deadline) {
      logger.info(`Attempt ${attempt}: only a row with a different amount/currency references "${token}" — using it.`);
      return fallback;
    }
    logger.info(`Attempt ${attempt}: "${token}" not in Cash Inflow Tracker yet — waiting ${INGEST_POLL_MS / 1000}s before retrying (timeout in ${Math.round((deadline - Date.now()) / 1000)}s)...`);
    await new Promise((resolve) => setTimeout(resolve, INGEST_POLL_MS));
  }
  return null;
}

async function findHqReceiptRow({ dashboard, token, customerName, amount, currency }) {
  // Best-effort lookup in the Dashboard's latest-5 widget: one retry on a slow
  // load, then treat as "not in the latest 5" rather than failing the run.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await dashboard.gotoArModule();
      await dashboard.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
      const rows = await dashboard.getHqReceiptsRowsData();
      // The widget has no Invoice/BL column, so after a token match prefer the
      // row with the same amount and currency. A loose name match is a last
      // resort and needs a real name: Customer Name "0" (seen 2026-10-22)
      // "matched" any AR name containing a zero, e.g. a date in it.
      const amountOf = (r) => parseAmountText(r[Object.keys(r).find((k) => /^amount\b/i.test(k.trim()))]);
      const realName = (n) => normalizeName(n).replace(/\s+/g, '').length >= 4;
      return (
        rows.find((r) => rowReferencesToken(r, token)) ||
        rows.find((r) => amountOf(r) === amount && (!currency || r['Currency'] === currency)) ||
        rows.find((r) => realName(r['Customer Name']) && namesLooselyMatch(r['Customer Name'], customerName)) ||
        null
      );
    } catch (error) {
      logger.info(`Dashboard lookup attempt ${attempt} failed (${error.message.split('\n')[0]}).`);
    }
  }
  return null;
}

(async () => {
  let exitCode = 0;
  const startedAt = new Date();

  logger.step('Parsing source files to derive expected positive-flow data');
  const arIndex = await parseArAgeing(AR_AGEING_FILE);
  const dbs = await parseDbsStatement(DBS_FILE);
  const { expected, unmatchedDeposits } = deriveExpectedHqReceipts({ dbsRows: dbs.rows, arIndex });

  logger.info(`AR ageing report: ${arIndex.records.length} line(s), ${arIndex.invoiceRefIndex.size} distinct Invoice Reference(s), ${arIndex.blNumberIndex.size} distinct BL Number(s).`);
  logger.info(`DBS statement: ${dbs.rows.length} transaction row(s).`);
  logger.info(`Derived ${expected.length} expected HQ-matching receipt(s) (BL Number/Invoice Reference found in AR ageing) and ${unmatchedDeposits.length} deposit(s) with no AR match (expected to land as exceptions, not asserted on here).`);

  if (expected.length === 0) {
    logger.error('No DBS deposit row matched an AR ageing Invoice Reference/BL Number via "Transaction Description 2" — nothing to validate. Check the source files.');
    process.exit(1);
  }

  expected.forEach((e, i) => {
    logger.info(
      `  [${i + 1}] matched via ${e.matchedField}="${e.matchedToken}" | customer="${e.expectedCustomerName}" | amount=${e.expectedCreditAmount} ${e.expectedCurrency}` +
        (e.candidateArRecords.length > 1 ? ` | note: "${e.matchedToken}" also appears on ${e.candidateArRecords.length - 1} other AR ageing line(s); picked the best-matching one by customer name/amount.` : '')
    );
  });

  const skipEmail = SKIP_EMAIL;
  let syncsBeforeSend = null;
  if (skipEmail) {
    logger.info('SKIP: POSITIVE_FLOW_SKIP_EMAIL is set — not resending the statement, verifying against whatever is already in the app.');
  } else {
    try {
      const b0 = await chromium.launch();
      try {
        const { page: p0 } = await getAppContext(b0, { contextOptions: { viewport: { width: 1600, height: 1000 } } });
        syncsBeforeSend = await countStatementSyncs(p0);
        logger.info(`Audit Trails: ${syncsBeforeSend} "Bank Statement sync" entr(ies) today before re-sending the statement.`);
      } catch (error) {
        logger.info(`Could not read the Audit Trails baseline (${error.message.split('\n')[0]}).`);
      } finally {
        await b0.close();
      }
      await sendStatementByEmail(DBS_FILE);
    } catch (error) {
      logger.error(`Could not send the statement email: ${error.message}`);
      process.exit(1);
    }
  }

  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
    const dashboard = new DashboardPage(page);
    const tracker = new CashInflowTrackerPage(page);

    for (const exp of expected) {
      logger.step(`Verifying "${exp.matchedToken}" (${exp.expectedCustomerName}, ${exp.expectedCreditAmount} ${exp.expectedCurrency}) in Cash Inflow Tracker`);
      const trackerRow = await pollCashInflowTrackerForToken({
        dashboard,
        tracker,
        token: exp.matchedToken,
        amount: exp.expectedCreditAmount,
        currency: exp.expectedCurrency,
      });

      const found = check(`Cash Inflow Tracker: a row referencing "${exp.matchedToken}" appears within ${INGEST_TIMEOUT_MS / 60000} min`, () =>
        assert(trackerRow, 'no matching row appeared before the timeout — email ingestion may still be pending')
      );

      if (found) {
        // Live grid columns (confirmed 2026-09-15; differ from this page
        // object's older documented headers — "Receipt Amount" combines
        // amount+currency as one string, e.g. "360.70USD", and the customer/
        // BL columns are named "Name of Customer"/"BLNumber", not "Customer
        // Name"/"BL number").
        check(`Cash Inflow Tracker: Receipt Amount == ${exp.expectedCreditAmount}`, () =>
          assert.strictEqual(parseAmountText(trackerRow['Receipt Amount']), exp.expectedCreditAmount)
        );
        check(`Cash Inflow Tracker: Currency == ${exp.expectedCurrency}`, () =>
          assert.strictEqual(trackerRow['Currency'], exp.expectedCurrency)
        );
        check(`Cash Inflow Tracker: row references ${exp.matchedField} "${exp.matchedToken}"`, () =>
          assert(rowReferencesToken(trackerRow, exp.matchedToken))
        );
        // This is the condition the user actually asked to verify: BL
        // Number/Invoice Reference matching the AR ageing report is what
        // puts a receipt into the HQ category. Authoritative here because
        // Cash Inflow Tracker lists every receipt, unlike the Dashboard's
        // HQ Receipts widget (see below).
        check(`Cash Inflow Tracker: Category == HQ (BL Number/Invoice Reference matched AR ageing)`, () =>
          assert.match(trackerRow['Category'] || '', /^HQ$/i)
        );
        // Customer Name is only populated once the receipt is actually
        // matched/resolved — an unresolved "Exception" row legitimately
        // shows a blank customer, so only hold this to account when the
        // receipt isn't sitting in Exception status.
        if (trackerRow['Status'] && /^exception$/i.test(trackerRow['Status'])) {
          logger.info(
            `INFO: Cash Inflow Tracker row is in "Exception" status (Name of Customer = "${trackerRow['Name of Customer']}") — customer-name match not asserted, this is expected for an unresolved exception.`
          );
        } else {
          // Business rule (confirmed 2026-10-25): Name of Customer is the
          // remitter named in the bank statement's remittance text (e.g.
          // "GOLD STAR LINE LTD" for COM202610169), not the AR ageing customer.
          const shownName = String(trackerRow['Name of Customer'] || '').trim();
          const filled = check(`Cash Inflow Tracker: Name of Customer is filled in for "${exp.matchedToken}" (not blank, "-" or "0")`, () =>
            assert(!/^(|-|—|0)$/.test(shownName), `shows "${shownName}"`)
          );
          if (filled) {
            check(`Cash Inflow Tracker: Name of Customer "${shownName}" is the remitter in the bank statement text for "${exp.matchedToken}"`, () =>
              assert(
                normalizeName(exp.source.description2).includes(normalizeName(shownName)),
                `"${shownName}" does not appear in the remittance text "${exp.source.description2}"`
              )
            );
          }
        }
      }

      // The Dashboard's HQ Receipts grid is a "latest 5" widget, not the
      // full list (confirmed elsewhere in this codebase) — a genuine HQ
      // match can legitimately be absent from it if newer receipts have
      // since pushed it out of that window. Best-effort/informational only:
      // it does not fail the run when Cash Inflow Tracker already proved
      // the Category == HQ condition above.
      logger.step(`Best-effort check: "${exp.matchedToken}" (${exp.expectedCustomerName}) in Dashboard's latest-5 HQ Receipts widget`);
      const hqRow = await findHqReceiptRow({ dashboard, token: exp.matchedToken, customerName: exp.expectedCustomerName, amount: exp.expectedCreditAmount, currency: exp.expectedCurrency });
      if (hqRow) {
        // The grid's sortable header reads "Amount ⇅" (2026-10-22), so find the key by prefix.
        const amountKey = Object.keys(hqRow).find((k) => /^amount\b/i.test(k.trim()));
        check(`Dashboard HQ Receipts (latest 5): Amount == ${exp.expectedCreditAmount}`, () =>
          assert.strictEqual(parseAmountText(hqRow[amountKey]), exp.expectedCreditAmount)
        );
        check(`Dashboard HQ Receipts (latest 5): Currency == ${exp.expectedCurrency}`, () =>
          assert.strictEqual(hqRow['Currency'], exp.expectedCurrency)
        );
        check(`Dashboard HQ Receipts (latest 5): Category == HQ`, () => assert.match(hqRow['Category'] || '', /^HQ$/i));
      } else {
        logger.info(
          `INFO: "${exp.matchedToken}" is not among the Dashboard's latest 5 HQ receipts right now — not a failure, since Cash Inflow Tracker already confirmed Category == HQ and newer receipts may have pushed it out of this capped widget.`
        );
      }
    }

    // ================= ACTION POINTS (27-Oct-2026) =================
    logger.step('Action points: date processing (AP-02/22), duplicates (AP-07/26), matching scenarios (AP-23)');
    if (!skipEmail && syncsBeforeSend !== null) {
      // Re-sending the same statement is the AP-26 re-upload; wait for the bot to log
      // the new ingestion before counting, so a late duplicate is not missed.
      const deadline = Date.now() + INGEST_TIMEOUT_MS;
      let syncs = syncsBeforeSend;
      while (Date.now() < deadline && syncs <= syncsBeforeSend) {
        await page.waitForTimeout(INGEST_POLL_MS);
        syncs = await countStatementSyncs(page).catch(() => syncs);
      }
      logger.info(`Audit Trails: ${syncs} "Bank Statement sync" entr(ies) today after the re-send (was ${syncsBeforeSend}).`);
      await page.waitForTimeout(90000);
    }
    const allRows = await readAllTrackerRows(page, dashboard, tracker);
    const amountOf = (r) => parseAmountText(r['Receipt Amount']);
    const credits = dbs.rows.filter((r) => r.credit > 0);

    // AP-02 / AP-22: every transaction date in the statement is processed, not only the latest day.
    const byDate = {};
    credits.forEach((r) => { (byDate[toAppDate(r.date)] = byDate[toAppDate(r.date)] || []).push(r); });
    for (const [date, lines] of Object.entries(byDate)) {
      check(`AP-02/22: all ${lines.length} credit line(s) dated ${date} in the statement appear in the Cash Inflow Tracker`, () => {
        const missing = lines.filter((l) => !allRows.some((r) => r['Bank Statement Date'] === date && amountOf(r) === l.credit));
        assert.strictEqual(missing.length, 0, `Not ingested: ${missing.map((l) => `${l.credit} (${String(l.description2 || l.description1).slice(0, 40)})`).join('; ')}`);
      });
    }

    // AP-07 / AP-26: the same transaction is listed once, also after the statement is re-sent.
    const reupload = skipEmail ? '' : ' after re-sending the same statement';
    for (const exp of expected) {
      check(`AP-07/26: "${exp.matchedToken}" (${exp.expectedCreditAmount} ${exp.expectedCurrency}) is listed exactly once${reupload}`, () => {
        const hits = allRows.filter((r) => rowReferencesToken(r, exp.matchedToken) && amountOf(r) === exp.expectedCreditAmount && r['Bank Statement Date'] === toAppDate(exp.source.date));
        assert.strictEqual(hits.length, 1, `Listed ${hits.length} time(s): ${hits.map((r) => r['Receipt ID']).join(', ')}`);
      });
    }

    // AP-23: invoice-number, BL-number and customer-name matching. A receipt counts as
    // matched when it carries the AR ageing reference and customer: its Status can
    // still be Exception for an amount variance (Short / Over Payment), which is a
    // separate check from identifying the invoice.
    const isMatched = (r) => /match/i.test(r.Status || '') && !/not/i.test(r.Status || '');
    const rowsFor = (exp) => allRows.filter((r) => rowReferencesToken(r, exp.matchedToken) && amountOf(r) === exp.expectedCreditAmount && r['Bank Statement Date'] === toAppDate(exp.source.date));
    const identified = (exp, r) => isMatched(r) || namesLooselyMatch(r['Name of Customer'], exp.expectedCustomerName);
    const rowFor = (exp) => rowsFor(exp).find((r) => identified(exp, r)) || rowsFor(exp)[0];
    for (const [field, label] of [['Invoice Reference', 'invoice number'], ['BL Number', 'BL number']]) {
      const cases = expected.filter((e) => e.matchedField === field);
      if (!cases.length) { logger.info(`SKIP: AP-23: ${label} matching — the statement has no ${label} that is in the AR ageing report.`); continue; }
      check(`AP-23: receipts quoting an AR ageing ${label} are matched (${cases.map((e) => e.matchedToken).join(', ')})`, () => {
        const bad = cases.map((e) => ({ e, r: rowFor(e) })).filter(({ e, r }) => !r || !identified(e, r));
        assert.strictEqual(bad.length, 0, `Not matched to the AR ageing record: ${bad.map(({ e, r }) => `${e.matchedToken} (${r ? `Status "${r.Status}", customer "${r['Name of Customer']}", expected "${e.expectedCustomerName}"` : 'not listed'})`).join('; ')}`);
      });
    }
    // Customer-name matching: deposits with no invoice/BL in the ageing report whose remittance
    // text names an AR ageing customer.
    const arCustomers = [...new Set(arIndex.records.map((r) => normalizeName(r.customerName)).filter((n) => n.replace(/\s/g, '').length >= 6))];
    const byName = unmatchedDeposits
      .map((d) => d.source || d)
      .filter((d) => d.credit > 0)
      .map((d) => ({ d, name: arCustomers.find((n) => normalizeName(d.description2).includes(n)) }))
      .filter((x) => x.name);
    if (byName.length) {
      check(`AP-23: receipts identified only by an AR ageing customer name are matched by customer name (${byName.map((x) => x.name).join(', ')})`, () => {
        const bad = byName.filter(({ d, name }) => {
          const r = allRows.find((row) => row['Bank Statement Date'] === toAppDate(d.date) && amountOf(row) === d.credit);
          return !r || !(isMatched(r) || namesLooselyMatch(r['Name of Customer'], name));
        });
        assert.strictEqual(bad.length, 0, `Not matched by customer name: ${bad.map(({ d, name }) => `${d.credit} "${name}"`).join('; ')}`);
      });
    } else {
      logger.info('SKIP: AP-23: customer-name matching — no deposit in this statement names an AR ageing customer without an invoice/BL.');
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

  const reportPath = await writeExcelReport({
    arIndex,
    dbs,
    expected,
    unmatchedDeposits,
    results,
    startedAt,
    finishedAt: new Date(),
    skipEmail,
  });
  logger.info(`Excel report written to ${reportPath}`);

  process.exit(exitCode);
})();

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { test, expect } = require('../testContexts/baseTest');
const { recordKnownDefectFailure, noteKnownDefectPassed } = require('../utils/knownCheckDefect');
const { OWA_URL, OWA_STORAGE_STATE_PATH } = require('../utils/config');
const { OwaPage } = require('../pages/OwaPage');
const { sendMail } = require('../utils/outlookInbox');
const { today, daysAgo, fileTimestamp } = require('../utils/dateUtils');
const { parseArAgeing, parseDbsStatement, deriveExpectedHqReceipts } = require('../testData/positiveFlowSource');
const logger = require('../utils/logger');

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
 *      (the app's real bank-feed ingestion inbox) via Outlook Web App, or,
 *      when the captured OWA session has expired (sign-in / MFA page), from
 *      the same mailbox through the Outlook desktop app.
 *   3. Poll the Cash Inflow Tracker until each expected receipt appears,
 *      and assert its Credit amount / Currency / BL/Invoice reference /
 *      Customer Name match what the source files say they should be.
 *   4. Poll the Dashboard's HQ Receipts grid and assert the same receipt
 *      shows up there too — confirming the "BL Number OR Invoice
 *      Reference matches the AR ageing report" condition that puts a
 *      receipt into HQ Receipts.
 *
 * Ported from the standalone script of the same name (PIL_HQ_Cash root) into
 * a real test.describe()/test() so this module's PASS/FAIL and screenshots
 * show up in the scheduler's Excel report the same way every other module
 * does — the standalone version used two unrelated `chromium.launch()`
 * calls (bypassing the test runner entirely), which is why Playwright always
 * reported "No tests found" for it. Both authenticated sessions here instead
 * come from the fixture-provided `browser`, so config's screenshot/video/
 * trace capture applies to both automatically.
 *
 * Env overrides:
 *   POSITIVE_FLOW_DBS_FILE        default: "DBS_USD_2026_Sep15 (4).xlsx" in cwd
 *   POSITIVE_FLOW_AR_AGEING_FILE  default: "7. AR ageing (4).xlsx" in cwd
 *   POSITIVE_FLOW_TIMEOUT_MS      default: 900000 (15 min) — max wait for ingestion
 *   POSITIVE_FLOW_POLL_MS         default: 30000 (30s) — poll interval while waiting
 *   POSITIVE_FLOW_SKIP_EMAIL      set to skip resending and verify already-ingested data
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

function parseAmountText(text) {
  if (!text) return null;
  const n = Number(String(text).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** True if any cell in a grid row (as returned by getRowsData/getHqReceiptsRowsData) contains `token` as a substring. */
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

/**
 * Polls the Cash Inflow Tracker (re-navigating fresh each attempt) until a
 * row referencing `token` appears, or the timeout elapses. Returns the
 * matching row object, or null on timeout.
 */
async function pollCashInflowTrackerForToken({ pages, token, amount, currency }) {
  const deadline = Date.now() + INGEST_TIMEOUT_MS;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt++;
    let rows;
    try {
      await pages.dashboard.gotoArModule();
      await pages.dashboard.goToCashInflowTracker();
      await pages.cashInflowTracker.expectLoaded();
      await pages.cashInflowTracker.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
      await pages.cashInflowTracker.search(token);
      rows = await pages.cashInflowTracker.getRowsData();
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
    const found =
      matching.find((r) => (amount === undefined || amountOf(r) === amount) && (!currency || r['Currency'] === currency)) ||
      matching.find((r) => amount === undefined || amountOf(r) === amount) ||
      matching[0];
    if (found) {
      logger.info(`Attempt ${attempt}: found a Cash Inflow Tracker row for "${token}".`);
      return found;
    }
    logger.info(
      `Attempt ${attempt}: "${token}" not in Cash Inflow Tracker yet — waiting ${INGEST_POLL_MS / 1000}s before retrying (timeout in ${Math.round((deadline - Date.now()) / 1000)}s)...`
    );
    await new Promise((resolve) => setTimeout(resolve, INGEST_POLL_MS));
  }
  return null;
}

async function findHqReceiptRow({ pages, token, customerName, amount, currency }) {
  // Best-effort lookup in the Dashboard's latest-5 widget: one retry on a slow
  // load, then treat as "not in the latest 5" rather than failing the spec.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await pages.dashboard.gotoArModule();
      await pages.dashboard.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
      const rows = await pages.dashboard.getHqReceiptsRowsData();
      // The widget has no Invoice/BL column, so after a token match prefer the
      // row with the same amount and currency. A loose name match is a last
      // resort and needs a real name: Customer Name "0" (seen 2026-10-22)
      // "matched" any AR name containing a zero, e.g. a date in it.
      const amountOf = (r) => parseAmountText(r[Object.keys(r).find((k) => /^amount/i.test(k.trim()))]);
      const realName = (n) => normalizeName(n).replace(/s+/g, '').length >= 4;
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

async function snap(page, testInfo, label) {
  try {
    // Written to a real file via testInfo.outputPath() (inside test-results/)
    // rather than attached as an in-memory body -- a body-only attachment is
    // only embedded in the JSON/HTML report, not left as a standalone file,
    // so the scheduler's evidence xcopy (which walks test-results/ on disk)
    // would silently miss it.
    const filePath = testInfo.outputPath(`${label.replace(/[^a-z0-9-_]+/gi, '_')}.png`);
    await page.screenshot({ path: filePath, fullPage: true });
    await testInfo.attach(label, { path: filePath, contentType: 'image/png' });
  } catch (error) {
    logger.warn(`Could not capture screenshot "${label}": ${error.message}`);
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

test.describe.configure({ mode: 'serial' });

test.describe('Positive Flow - DBS Email to HQ Receipts', () => {
  let arIndex;
  let dbs;
  let expected;
  let unmatchedDeposits;
  const results = [];
  const startedAt = new Date();

  function check(label, fn) {
    try {
      fn();
      results.push({ label, status: 'PASS' });
      noteKnownDefectPassed(test.info(), label);
      logger.info(`PASS: ${label}`);
      return true;
    } catch (error) {
      if (recordKnownDefectFailure(test.info(), label)) {
        results.push({ label, status: 'KNOWN DEFECT', error: error.message });
        logger.warn(`KNOWN DEFECT: ${label} -> ${error.message}`);
        return false;
      }
      results.push({ label, status: 'FAIL', error: error.message });
      logger.error(`FAIL: ${label} -> ${error.message}`);
      expect.soft(error.message, label).toBe(undefined);
      return false;
    }
  }

  test.beforeAll(async () => {
    logger.step('Parsing source files to derive expected positive-flow data');
    arIndex = await parseArAgeing(AR_AGEING_FILE);
    dbs = await parseDbsStatement(DBS_FILE);
    ({ expected, unmatchedDeposits } = deriveExpectedHqReceipts({ dbsRows: dbs.rows, arIndex }));

    logger.info(`AR ageing report: ${arIndex.records.length} line(s), ${arIndex.invoiceRefIndex.size} distinct Invoice Reference(s), ${arIndex.blNumberIndex.size} distinct BL Number(s).`);
    logger.info(`DBS statement: ${dbs.rows.length} transaction row(s).`);
    logger.info(`Derived ${expected.length} expected HQ-matching receipt(s) (BL Number/Invoice Reference found in AR ageing) and ${unmatchedDeposits.length} deposit(s) with no AR match (expected to land as exceptions, not asserted on here).`);

    expected.forEach((e, i) => {
      logger.info(
        `  [${i + 1}] matched via ${e.matchedField}="${e.matchedToken}" | customer="${e.expectedCustomerName}" | amount=${e.expectedCreditAmount} ${e.expectedCurrency}` +
          (e.candidateArRecords.length > 1 ? ` | note: "${e.matchedToken}" also appears on ${e.candidateArRecords.length - 1} other AR ageing line(s); picked the best-matching one by customer name/amount.` : '')
      );
    });
  });

  test('sends the DBS bank statement to the AR ingestion inbox via OWA', async ({ browser }, testInfo) => {
    expect(expected.length, 'No DBS deposit row matched an AR ageing Invoice Reference/BL Number via "Transaction Description 2" — nothing to validate. Check the source files.').toBeGreaterThan(0);

    if (SKIP_EMAIL) {
      test.skip(true, 'POSITIVE_FLOW_SKIP_EMAIL is set — not resending the statement, verifying against whatever is already in the app.');
      return;
    }

    // Seen 2026-12-03: the captured OWA session expires and OWA redirects to the
    // Microsoft sign-in (MFA). Send from the same mailbox via Outlook desktop then.
    const sendViaOutlookDesktop = (why) => {
      logger.info(`${why} — sending from the same mailbox through the Outlook desktop app instead.`);
      sendMail({ to: OWA_TO, subject: OWA_SUBJECT, body: OWA_BODY, attachments: [DBS_FILE] });
      logger.info(`Email sent to ${OWA_TO} (Outlook desktop).`);
      testInfo.annotations.push({ type: 'note', description: `${why}; the statement was sent through the Outlook desktop app.` });
    };

    if (!fs.existsSync(OWA_STORAGE_STATE_PATH)) {
      sendViaOutlookDesktop(`No captured OWA session at ${OWA_STORAGE_STATE_PATH}`);
      return;
    }

    logger.step(`Sending "${path.basename(DBS_FILE)}" to ${OWA_TO} via Outlook Web App`);
    const context = await browser.newContext({ storageState: OWA_STORAGE_STATE_PATH });
    try {
      const page = await context.newPage();
      const owa = new OwaPage(page);

      await page.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const signedIn = await owa.newMailButton.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
      if (!signedIn) {
        if (!/login\.microsoftonline\.com|login\.live\.com/i.test(page.url())) {
          await snap(page, testInfo, 'owa-not-loaded');
          throw new Error(`OWA did not show "New mail" and is not on a sign-in page (${new URL(page.url()).host}).`);
        }
        sendViaOutlookDesktop('The captured OWA session has expired (Microsoft sign-in page)');
        return;
      }
      await owa.openNewMail();
      await owa.fillRecipient(OWA_TO);
      await owa.fillSubject(OWA_SUBJECT);
      await owa.fillBody(OWA_BODY);

      logger.info('Attaching file...');
      await owa.attachFile(DBS_FILE);
      await page.getByText(path.basename(DBS_FILE), { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 });
      logger.info('Attachment confirmed in compose pane.');

      await owa.send();
      logger.info(`Email sent to ${OWA_TO}.`);
      await snap(page, testInfo, 'owa-email-sent');
    } finally {
      await context.close();
    }
  });

  test('verifies expected HQ receipts land correctly in Cash Inflow Tracker and Dashboard', async ({ pages }, testInfo) => {
    for (const exp of expected) {
      logger.step(`Verifying "${exp.matchedToken}" (${exp.expectedCustomerName}, ${exp.expectedCreditAmount} ${exp.expectedCurrency}) in Cash Inflow Tracker`);
      const trackerRow = await pollCashInflowTrackerForToken({ pages, token: exp.matchedToken, amount: exp.expectedCreditAmount, currency: exp.expectedCurrency });

      const found = check(`Cash Inflow Tracker: a row referencing "${exp.matchedToken}" appears within ${INGEST_TIMEOUT_MS / 60000} min`, () => {
        if (!trackerRow) throw new Error('no matching row appeared before the timeout — email ingestion may still be pending');
      });

      if (found) {
        // Live grid columns (confirmed 2026-09-15): "Receipt Amount" combines
        // amount+currency as one string, e.g. "360.70USD", and the customer/
        // BL columns are named "Name of Customer"/"BLNumber".
        check(`Cash Inflow Tracker: Receipt Amount == ${exp.expectedCreditAmount}`, () => {
          if (parseAmountText(trackerRow['Receipt Amount']) !== exp.expectedCreditAmount) throw new Error(`got ${trackerRow['Receipt Amount']}`);
        });
        check(`Cash Inflow Tracker: Currency == ${exp.expectedCurrency}`, () => {
          if (trackerRow['Currency'] !== exp.expectedCurrency) throw new Error(`got ${trackerRow['Currency']}`);
        });
        check(`Cash Inflow Tracker: row references ${exp.matchedField} "${exp.matchedToken}"`, () => {
          if (!rowReferencesToken(trackerRow, exp.matchedToken)) throw new Error('token not found in any cell');
        });
        // This is the condition the user actually asked to verify: BL
        // Number/Invoice Reference matching the AR ageing report is what
        // puts a receipt into the HQ category. Authoritative here because
        // Cash Inflow Tracker lists every receipt, unlike the Dashboard's
        // HQ Receipts widget (see below). Since the 18/19-Nov build the tracker
        // shows this as Receipt Status "AR"; its Category is the match state
        // (Auto Matched / Manual Matched / Exceptions).
        check(`Cash Inflow Tracker: Receipt Status == AR (BL Number/Invoice Reference matched AR ageing)`, () => {
          if (!/^AR$/i.test(String(trackerRow['Receipt Status'] || '').trim())) throw new Error(`got "${trackerRow['Receipt Status']}"`);
        });
        // Customer Name is only populated once the receipt is actually
        // matched/resolved — an unresolved "Exception" row legitimately
        // shows a blank customer, so only hold this to account when the
        // receipt isn't sitting in Exception status.
        if (/^exceptions?$/i.test(String(trackerRow['Category'] || '').trim())) {
          logger.info(
            `INFO: Cash Inflow Tracker row is in "Exceptions" (Name of Customer = "${(trackerRow['Customer Name'] ?? trackerRow['Name of Customer'])}") — customer-name match not asserted, this is expected for an unresolved exception.`
          );
        } else {
          // Business rule (confirmed 2026-10-25): Name of Customer is the
          // remitter named in the bank statement's remittance text (e.g.
          // "GOLD STAR LINE LTD" for COM202610169), not the AR ageing customer.
          const shownName = String((trackerRow['Customer Name'] ?? trackerRow['Name of Customer']) || '').trim();
          const filled = check(`Cash Inflow Tracker: Name of Customer is filled in for "${exp.matchedToken}" (not blank, "-" or "0")`, () => {
            if (/^(|-|—|0)$/.test(shownName)) throw new Error(`shows "${shownName}"`);
          });
          if (filled) {
            check(`Cash Inflow Tracker: Name of Customer "${shownName}" is the remitter in the bank statement text for "${exp.matchedToken}"`, () => {
              if (!normalizeName(exp.source.description2).includes(normalizeName(shownName))) {
                throw new Error(`"${shownName}" does not appear in the remittance text "${exp.source.description2}"`);
              }
            });
          }
        }
      }

      await snap(pages.page, testInfo, `cash-inflow-tracker-${exp.matchedToken}`);

      // The Dashboard's HQ Receipts grid is a "latest 5" widget, not the
      // full list — a genuine HQ match can legitimately be absent from it
      // if newer receipts have since pushed it out of that window.
      // Best-effort/informational only: it does not fail the run when Cash
      // Inflow Tracker already proved the Receipt Status == AR condition above.
      logger.step(`Best-effort check: "${exp.matchedToken}" (${exp.expectedCustomerName}) in Dashboard's latest-5 HQ Receipts widget`);
      const hqRow = await findHqReceiptRow({ pages, token: exp.matchedToken, customerName: exp.expectedCustomerName, amount: exp.expectedCreditAmount, currency: exp.expectedCurrency });
      if (hqRow) {
        // The grid's sortable header reads "Amount ⇅" (2026-10-22), so find the key by prefix.
        const amountKey = Object.keys(hqRow).find((k) => /^amount/i.test(k.trim()));
        check(`Dashboard HQ Receipts (latest 5): Amount == ${exp.expectedCreditAmount}`, () => {
          if (parseAmountText(hqRow[amountKey]) !== exp.expectedCreditAmount) throw new Error(`got ${hqRow[amountKey]}`);
        });
        check(`Dashboard HQ Receipts (latest 5): Currency == ${exp.expectedCurrency}`, () => {
          if (hqRow['Currency'] !== exp.expectedCurrency) throw new Error(`got ${hqRow['Currency']}`);
        });
        check(`Dashboard HQ Receipts (latest 5): Category == HQ`, () => {
          if (!/^HQ$/i.test(hqRow['Category'] || '')) throw new Error(`got "${hqRow['Category']}"`);
        });
      } else {
        logger.info(
          `INFO: "${exp.matchedToken}" is not among the Dashboard's latest 5 HQ receipts right now — not a failure, since Cash Inflow Tracker already confirmed Receipt Status == AR and newer receipts may have pushed it out of this capped widget.`
        );
      }

      await snap(pages.page, testInfo, `dashboard-hq-receipts-${exp.matchedToken}`);
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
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
      skipEmail: SKIP_EMAIL,
    });
    logger.info(`Excel report written to ${reportPath}`);
    await testInfo.attach('positive-flow-excel-report', { path: reportPath });
  });
});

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
const { daysAgo, today, fileTimestamp } = require('./utils/dateUtils');
const { parsePreDeclarationForm, parseInterimBankStatement, parseArAgeingDynamic, deriveExpectedAutoMatch } = require('./testData/preDeclarationInterimSource');
const { createCheck } = require('./utils/knownCheckDefect');
const logger = require('./utils/logger');

/**
 * Pre-Declaration + Interim Bank Statement -> Cash Inflow Tracker "Auto
 * Matched" reconciliation flow — standalone script (same convention as
 * 01-20-*.js: plain node script, own browser/session via
 * utils/sessionManager, no Playwright Test runner required).
 *
 * Validates the 3-way reconciliation gate described for this process:
 *
 *   1. A Pre-Declaration Form is emailed in. It states Transaction date,
 *      invoice no/BL (may be blank — common for a bank remittance advice),
 *      credit invoice amount, currency and Customer name/entity.
 *   2. That data must match an Interim Bank Statement row on Transaction
 *      date + credit amount (+ the invoice No, when the Pre-Declaration
 *      states one).
 *   3. The invoice/BL resolved from step 2 must also exist in the AR Ageing
 *      Master.
 *
 * Only when all three legs agree should the resulting Cash Inflow Tracker
 * receipt show Status == "Auto Matched". This script computes that expected
 * outcome from the three source files and verifies it against the live app
 * — including the negative case (no interim-statement correlate, or no AR
 * ageing record), which is asserted as "this receipt must NOT show Auto
 * Matched", not skipped.
 *
 * NOTE: the source files are parsed by "./testData/preDeclarationInterimSource".
 * Against the default fixtures the gate derives "Not Auto Matched" (the
 * Interim Bank Statement has no 1449.58 credit on 2026-10-01), so the
 * default run exercises the negative path. The seeded positive correlate is
 * the 2026-10-01 USD 1174.45 credit referencing CM8889990 (in AR Ageing).
 * The derivation also gates on currency, so "Pre_Declaration_automatch (11).xlsx"
 * (a USD form whose only same-date/amount interim credit is SGD) derives
 * "Not Auto Matched" — its receipt is expected to sit in Exception, and the
 * check is that it is NOT "Auto Matched".
 *
 * Run with: node 21-validate-predeclaration-interim-statement-auto-match-flow.js [--headed]   (or HEADED=1)
 * Env overrides:
 *   PREDECL_FORM_FILE      default: "Pre_Declaration_automatch (4) (1).xlsx" in cwd
 *   PREDECL_INTERIM_FILE   default: "Interim Bank Statement (1) (3).xlsx" in cwd
 *   PREDECL_AR_AGEING_FILE default: "7. AR ageing (12).xlsx" in cwd
 *   PREDECL_SKIP_EMAIL     set to 1/true to verify against already-ingested data instead of resending the form
 *   PREDECL_TIMEOUT_MS     default: 900000 (15 min) — max wait for ingestion when a match is expected
 *   PREDECL_POLL_MS        default: 30000 (30s) — poll interval while waiting
 */

const FORM_FILE = path.resolve(process.cwd(), process.env.PREDECL_FORM_FILE || 'Pre_Declaration_automatch (4) (1).xlsx');
const INTERIM_FILE = path.resolve(process.cwd(), process.env.PREDECL_INTERIM_FILE || 'Interim Bank Statement (1) (3).xlsx');
const AR_AGEING_FILE = path.resolve(process.cwd(), process.env.PREDECL_AR_AGEING_FILE || '7. AR ageing (12).xlsx');
const OWA_TO = 'gcc-touchless-ar-test@yoda-tech.com';
// The bot keys Pre-Declaration emails off this exact subject (per the team's mailbox, 2026-10-20).
const OWA_SUBJECT = 'Pre-declaration';
const OWA_BODY = 'Hi,';
const INGEST_TIMEOUT_MS = Number(process.env.PREDECL_TIMEOUT_MS) || 15 * 60 * 1000;
const INGEST_POLL_MS = Number(process.env.PREDECL_POLL_MS) || 30 * 1000;
const WIDE_FROM_DATE = daysAgo(365);
const WIDE_TO_DATE = today();
const SKIP_EMAIL = /^(1|true)$/i.test(process.env.PREDECL_SKIP_EMAIL || '');
const HEADED = process.argv.includes('--headed') || /^(1|true)$/i.test(process.env.HEADED || '');

const results = [];
const check = createCheck(__filename, results);

function parseAmountText(text) {
  if (!text) return null;
  const n = Number(String(text).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * The live Cash Inflow Tracker grid's sortable columns render their header
 * text with a trailing "\n⇅" glyph baked in (e.g. "Receipt ID\n⇅"),
 * confirmed live 2026-10-05 — getRowsData() keys rows by the real (raw)
 * header text, so a plain row['Receipt ID'] lookup silently returns
 * undefined on those columns. This normalizes every key once so callers can
 * use the plain column name regardless.
 */
function normalizeRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key.replace(/[\s⇅↑↓]+$/, '').trim()] = value;
  }
  return out;
}

/** Whole-reference match (see script 19: "SG1234567" must not match "SG1234567890"). */
function cellHasToken(v, token) {
  return typeof v === 'string' && v.split(/[\s,;|]+/).includes(token);
}

function rowHasToken(row, token) {
  return Object.values(row).some((v) => cellHasToken(v, token));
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

async function sendFormByEmail(filePath) {
  logger.step(`Sending "${path.basename(filePath)}" to ${OWA_TO} via Outlook Web App`);
  if (!fs.existsSync(OWA_STORAGE_STATE_PATH)) {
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

/**
 * Polls the Cash Inflow Tracker (re-navigating fresh each attempt) for a row
 * that references `token` AND sits on one of `bankAccounts` (Bank Acc No
 * contains any of them) — the latter disambiguates against a coincidental
 * same-invoice/same-amount row ingested from a different bank feed (seen
 * live: the AR Ageing fixture's BL Number PFY000000131/1449.58 already had
 * an unrelated DBS-sourced receipt in the grid). Returns the matching row
 * (normalized), or null on timeout.
 */
async function pollCashInflowTrackerForReceipt({ dashboard, tracker, token, bankAccounts, timeoutMs }) {
  const bankAccountLabel = bankAccounts.join(' / ');
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  let lastRows = [];
  while (Date.now() < deadline) {
    attempt++;
    let rows;
    try {
      await dashboard.gotoArModule();
      await dashboard.goToCashInflowTracker();
      await tracker.expectLoaded();
      await tracker.applyDateFilter(WIDE_FROM_DATE, WIDE_TO_DATE);
      await tracker.search(token);
      rows = (await tracker.getRowsData()).map(normalizeRow);
    } catch (error) {
      // One bad load must not end a 15-min poll — seen live 2026-10-19: the
      // tracker rendered a blank content area for >20s on one attempt.
      logger.info(`Attempt ${attempt}: tracker did not load (${error.message.split('\n')[0]}) — retrying in ${INGEST_POLL_MS / 1000}s.`);
      await new Promise((resolve) => setTimeout(resolve, INGEST_POLL_MS));
      continue;
    }
    lastRows = rows;
    const found = rows.find((r) => rowHasToken(r, token) && bankAccounts.some((acct) => String(r['Bank Acc No'] || '').includes(acct)));
    if (found) {
      logger.info(`Attempt ${attempt}: found a Cash Inflow Tracker row for "${token}" on bank account "${bankAccountLabel}".`);
      return { found, allMatchingToken: rows.filter((r) => rowHasToken(r, token)) };
    }
    logger.info(`Attempt ${attempt}: no row for "${token}" on bank account "${bankAccountLabel}" yet — waiting ${INGEST_POLL_MS / 1000}s (timeout in ${Math.round((deadline - Date.now()) / 1000)}s)...`);
    await new Promise((resolve) => setTimeout(resolve, INGEST_POLL_MS));
  }
  return { found: null, allMatchingToken: lastRows.filter((r) => rowHasToken(r, token)) };
}

async function writeExcelReport({ preDecl, interim, arIndex, expectation, results, startedAt, finishedAt, skipEmail, actualRow }) {
  const outDir = path.resolve(process.cwd(), 'execution-results', 'predeclaration-interim-flow');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `predeclaration-interim-flow-report-${fileTimestamp()}.xlsx`);

  const workbook = new ExcelJS.Workbook();
  const failed = results.filter((r) => r.status === 'FAIL');

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ header: 'Metric', key: 'metric', width: 50 }, { header: 'Value', key: 'value', width: 70 }];
  summary.addRows([
    { metric: 'Pre-Declaration form file', value: FORM_FILE },
    { metric: 'Interim Bank Statement file', value: INTERIM_FILE },
    { metric: 'AR Ageing Master file', value: AR_AGEING_FILE },
    { metric: 'Form sent this run', value: skipEmail ? 'No (PREDECL_SKIP_EMAIL set — verified against already-ingested data)' : `Yes, to ${OWA_TO}` },
    { metric: 'Started', value: startedAt.toISOString() },
    { metric: 'Finished', value: finishedAt.toISOString() },
    { metric: 'Transaction Reference Number', value: preDecl.transactionReferenceNumber },
    { metric: 'Entity', value: preDecl.entity },
    { metric: 'Payment Date', value: preDecl.paymentDate ? preDecl.paymentDate.toISOString().slice(0, 10) : '' },
    { metric: 'Payment Amount', value: preDecl.paymentAmount },
    { metric: 'Payment Currency', value: preDecl.paymentCurrency },
    { metric: 'Invoice/BL stated on form', value: preDecl.invoiceOrBl || '(blank)' },
    { metric: 'Remitted Bank', value: `${preDecl.remittedBankName} / ${preDecl.remittedBankAccountNumber}` },
    { metric: 'Interim Bank Statement rows parsed', value: interim.rows.length },
    { metric: 'AR Ageing lines parsed', value: arIndex.records.length },
    { metric: 'Expected status', value: expectation.status },
    { metric: 'Expected status reason', value: expectation.reason },
    { metric: 'Actual Cash Inflow Tracker Status found', value: actualRow ? actualRow.Status : '(no row found)' },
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
    { header: 'Check', key: 'label', width: 90 },
    { header: 'Error', key: 'error', width: 60 },
  ];
  results.forEach((r, i) => checksSheet.addRow({ n: i + 1, status: r.status, label: r.label, error: r.error || '' }));
  checksSheet.getRow(1).font = { bold: true };

  const interimSheet = workbook.addWorksheet('Interim Statement (parsed)');
  interimSheet.columns = [
    { header: 'Row', key: 'rowIndex', width: 8 },
    { header: 'Transaction date', key: 'transactionDate', width: 18 },
    { header: 'Description', key: 'description', width: 90 },
    { header: 'Credit', key: 'credit', width: 14 },
    { header: 'Debit', key: 'debit', width: 14 },
  ];
  interim.rows.forEach((r) =>
    interimSheet.addRow({
      rowIndex: r.rowIndex,
      transactionDate: r.transactionDate instanceof Date ? r.transactionDate.toISOString().slice(0, 10) : '',
      description: r.description,
      credit: r.credit,
      debit: r.debit,
    })
  );
  interimSheet.getRow(1).font = { bold: true };

  await workbook.xlsx.writeFile(outPath);
  return outPath;
}

(async () => {
  let exitCode = 0;
  const startedAt = new Date();

  logger.step('Parsing source files to derive the expected auto-match outcome');
  const preDecl = await parsePreDeclarationForm(FORM_FILE);
  const interim = await parseInterimBankStatement(INTERIM_FILE);
  const arIndex = await parseArAgeingDynamic(AR_AGEING_FILE);

  logger.info(
    `Pre-Declaration: ref="${preDecl.transactionReferenceNumber}" entity="${preDecl.entity}" amount=${preDecl.paymentAmount} ${preDecl.paymentCurrency} date=${preDecl.paymentDate ? preDecl.paymentDate.toISOString().slice(0, 10) : '?'} invoice/BL="${preDecl.invoiceOrBl || '(blank)'}" bank="${preDecl.remittedBankName}"/"${preDecl.remittedBankAccountNumber}"`
  );
  logger.info(`Interim Bank Statement: ${interim.rows.length} transaction row(s) parsed.`);
  logger.info(`AR Ageing Master: ${arIndex.records.length} line(s), ${arIndex.invoiceRefIndex.size} distinct Invoice Reference(s), ${arIndex.blNumberIndex.size} distinct BL Number(s).`);

  const expectation = deriveExpectedAutoMatch({ preDecl, interimRows: interim.rows, arIndex });
  logger.step(`Expected outcome: ${expectation.status}`);
  logger.info(`Reason: ${expectation.reason}`);

  const skipEmail = SKIP_EMAIL;
  if (skipEmail) {
    logger.info('SKIP: PREDECL_SKIP_EMAIL is set — not resending the form, verifying against whatever is already in the app.');
  } else {
    try {
      await sendFormByEmail(FORM_FILE);
    } catch (error) {
      logger.error(`Could not send the Pre-Declaration form email: ${error.message}`);
      process.exit(1);
    }
  }

  let actualRow = null;
  const browser = await chromium.launch({ headless: !HEADED, args: ['--start-maximized', '--window-size=1920,1080'] });
  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
    const dashboard = new DashboardPage(page);
    const tracker = new CashInflowTrackerPage(page);

    // The search token is whatever the live receipt would actually surface:
    // the resolved invoice/BL on a positive expectation, or the
    // Transaction Reference Number (which only the Pre-Declaration/Interim
    // side knows about) when no match is expected, so there is still
    // something concrete to look up and assert against.
    // Negative case: look the receipt up by the form's own invoice/BL (what a
    // receipt actually shows); the transaction reference is only a fallback.
    const searchToken = expectation.status === 'Auto Matched' ? expectation.resolvedToken : preDecl.invoiceOrBl || preDecl.transactionReferenceNumber;
    // Only a positive expectation waits the full ingestion window; the
    // negative path is a short look-up so a receipt that is already in the
    // app (or correctly never created) doesn't burn the whole timeout.
    const timeoutMs = expectation.status === 'Auto Matched' ? INGEST_TIMEOUT_MS : Math.min(INGEST_TIMEOUT_MS, 2 * 60 * 1000);

    // A Pre-Declaration match creates its receipt on the *interim statement's*
    // account, not the form's remitting account — confirmed live 2026-10-19:
    // the receipt for interim row "TF7776665" (block 102DBSUSD022) shows Bank
    // Acc No "102DBSUSD022" while its form named an SCB account. The tracker
    // renders either the account code or the raw number, so accept both.
    const candidateAccounts = (expectation.interimCandidates || []).flatMap((row) => [row.accountCode, row.accountNumber]);
    const bankAccounts = expectation.interimRow
      ? [expectation.interimRow.accountCode, expectation.interimRow.accountNumber].filter(Boolean)
      : [...new Set([preDecl.remittedBankAccountNumber, ...candidateAccounts].filter(Boolean))];
    const bankAccountLabel = bankAccounts.join(' / ');
    logger.step(`Looking for a Cash Inflow Tracker receipt matching "${searchToken}" on bank account "${bankAccountLabel}"`);
    const { found, allMatchingToken } = await pollCashInflowTrackerForReceipt({
      dashboard,
      tracker,
      token: searchToken,
      bankAccounts,
      timeoutMs,
    });
    actualRow = found;

    if (expectation.status === 'Auto Matched') {
      const appeared = check(`Cash Inflow Tracker: a receipt for "${searchToken}" on bank account "${bankAccountLabel}" appears within ${Math.round(timeoutMs / 60000)} min`, () =>
        assert(found, 'no matching row appeared before the timeout — email ingestion may still be pending')
      );
      if (appeared) {
        check(`Cash Inflow Tracker: Status == "Auto Matched"`, () => assert.strictEqual(found.Status, 'Auto Matched'));
        check(`Cash Inflow Tracker: Receipt Amount == ${expectation.expectedCreditAmount} ${expectation.expectedCurrency}`, () =>
          assert.strictEqual(parseAmountText(found['Receipt Amount']), expectation.expectedCreditAmount)
        );
        check(`Cash Inflow Tracker: Currency == ${expectation.expectedCurrency}`, () => assert.strictEqual(found['Currency'], expectation.expectedCurrency));
        check(`Cash Inflow Tracker: row references ${expectation.resolvedField} "${expectation.resolvedToken}"`, () =>
          assert(rowHasToken(found, expectation.resolvedToken), 'token not found in any cell')
        );
        if (found['Name of Customer'] && found['Name of Customer'] !== '-' && found['Name of Customer'] !== '—') {
          check(`Cash Inflow Tracker: Name of Customer matches AR Ageing's "${expectation.expectedCustomerName}"`, () =>
            assert(namesLooselyMatch(found['Name of Customer'], expectation.expectedCustomerName))
          );
        } else {
          logger.info(`INFO: Name of Customer is unresolved ("${found['Name of Customer']}") on this receipt even though Status is Auto Matched — not asserted, customer resolution can lag match resolution.`);
        }
      }
    } else {
      // Negative case: assert the opposite of a false positive. Either no
      // receipt for this exact bank account/amount/date combo exists at all
      // (expected — nothing should have been created from an unmatchable
      // Pre-Declaration), or if one does exist, it must NOT show "Auto
      // Matched" (an incorrect auto-match would be a real defect).
      if (!found) {
        check(`Cash Inflow Tracker: no Auto Matched receipt was created for an input expected NOT to match (${expectation.reason})`, () => assert(true));
        logger.info(`INFO: no row at all for "${searchToken}" on bank account "${bankAccountLabel}" — consistent with the expected negative outcome.`);
      } else {
        check(`Cash Inflow Tracker: receipt for "${searchToken}" on bank account "${bankAccountLabel}" is NOT "Auto Matched" (${expectation.reason})`, () =>
          assert.notStrictEqual(found.Status, 'Auto Matched', 'Status is "Auto Matched", expected it NOT to be.')
        );
        logger.info(`INFO: receipt for "${searchToken}" shows Status "${found.Status}" (expected a non-auto-matched status such as Exception).`);
      }
      if (allMatchingToken.length > 0) {
        logger.info(`INFO: ${allMatchingToken.length} row(s) elsewhere reference "${searchToken}" on a different bank account — not asserted on, logged for visibility.`);
      }
    }

    // ================= ACTION POINTS (27-Oct-2026) =================
    logger.step('Action points: later identification (AP-06), Interim Statement tracker (AP-09/28)');
    // AP-06: once pre-declaration details arrive, the receipt is matched and moved to the HQ/AR category.
    if (expectation.status === 'Auto Matched' && found) {
      check(`AP-06: the receipt identified through the pre-declaration ("${searchToken}") is in the HQ category, not Unidentified`, () =>
        assert.match(found.Category || '', /^HQ$/i, `Category is "${found.Category}".`)
      );
    } else {
      logger.info('SKIP: AP-06: later identification via pre-declaration — no auto-matched pre-declaration receipt in this run.');
    }
    // AP-09 / AP-28: a dedicated Interim Statement tracker where interim transactions can be traced.
    await dashboard.gotoArModule();
    const interimNav = page.getByRole('link', { name: /interim/i }).or(page.getByRole('tab', { name: /interim/i })).or(page.getByRole('button', { name: /interim/i })).first();
    const hasInterim = await interimNav.isVisible().catch(() => false);
    check('AP-09/28: an Interim Statement tracker (screen, tab or report) is available in HQ Cash Application', () =>
      assert(hasInterim, 'No "Interim" screen, tab or report in the HQ Cash Application menu.')
    );
    if (hasInterim && expectation.interimRow) {
      await interimNav.click();
      await page.waitForTimeout(3000);
      const text = await page.locator('main').innerText().catch(() => '');
      const ref = expectation.interimRow.transactionReferenceNumber || expectation.resolvedToken || searchToken;
      check(`AP-09/28: the interim transaction "${ref}" is traceable in the Interim Statement tracker`, () =>
        assert(text.includes(ref), `"${ref}" is not listed on the Interim Statement tracker.`)
      );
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

  const reportPath = await writeExcelReport({ preDecl, interim, arIndex, expectation, results, startedAt, finishedAt: new Date(), skipEmail, actualRow });
  logger.info(`Excel report written to ${reportPath}`);

  process.exit(exitCode);
})();

const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL, OWA_URL, OWA_STORAGE_STATE_PATH } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { ExceptionsPage } = require('./pages/ExceptionsPage');
const { DashboardPage } = require('./pages/DashboardPage');
const { BasePage } = require('./pages/BasePage');
const { today, daysAgo } = require('./utils/dateUtils');
const { createApCheck } = require('./utils/actionPointCheck');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { AuditLogPage } = require('./pages/AuditLogPage');

/**
 * Finds the newest "AR query — <receiptId>" email in the OWA mailbox (the query
 * is sent To anupreethi.kb@yoda-tech.com, the mailbox behind owaStorageState)
 * and returns its body text. Read-only; polls up to `timeoutMs` for delivery.
 */
async function readQueryEmail(browser, receiptId, timeoutMs = 240000) {
  const context = await browser.newContext({ storageState: OWA_STORAGE_STATE_PATH, viewport: { width: 1600, height: 1000 } });
  const owa = await context.newPage();
  try {
    await owa.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const search = owa.locator('#topSearchInput, input[aria-label*="Search" i]').first();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await search.waitFor({ state: 'visible', timeout: 60000 });
      await search.click();
      await search.fill(receiptId);
      await search.press('Enter');
      await owa.waitForTimeout(6000);
      const hit = owa.locator('[role=listbox] [role=option], div[role=option]').filter({ hasText: `AR query — ${receiptId}` }).first();
      if (await hit.isVisible().catch(() => false)) {
        await hit.click();
        await owa.waitForTimeout(4000);
        return (await owa.locator('[aria-label="Message body"], [role=document]').first().innerText()).trim();
      }
      await owa.waitForTimeout(20000);
      await owa.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    return null;
  } finally {
    await context.close();
  }
}

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Exercises the 4 row-level action buttons on the "Exceptions &
 * Collaboration" screen, one by one, each against its own exception row:
 *
 *   1. "Send reminder"  — opens a dialog (To/CC/Description), sends it
 *   2. "Raise query"    — same dialog shape; tests Cancel (no-op close)
 *                          AND a real Send
 *   3. "Open workspace" — navigates to the Matching Workspace for that
 *                          receipt (/ar/matching/<receipt-id>)
 *   4. "Resolve"        — resolves the exception immediately (no confirm
 *                          dialog); a success toast names the receipt and
 *                          the category count drops by 1
 *
 * Per the requester: the "To" field is filled with
 * anupreethi.kb@yoda-tech.com and "CC" with Pratham.mehra@yoda-tech.com —
 * this really does send a reminder/query and really does resolve one real
 * exception in the dev environment (deliberately scoped to exactly one row
 * for Resolve, since it's not reversible from the UI).
 *
 * Run with: node validate-exceptions-row-action-buttons.js
 * Requires a captured session (npm run auth:login).
 */

const TO_EMAIL = 'anupreethi.kb@yoda-tech.com';
const CC_EMAIL = 'Pratham.mehra@yoda-tech.com';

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
 * Receipt id (e.g. "RCT-01a03dbd-...") from a row.
 * SUPERSEDED — re-confirmed live 2026-09-17: rows are now real .ant-table
 * <tr>s, not cards, so innerText().split('\n')[0] no longer isolates the
 * Receipt ID (a <tr>'s innerText is one tab-separated line per row, not one
 * line per cell). The Receipt ID is a plain <a> link in the row instead —
 * read its text directly.
 */
async function receiptIdOf(row) {
  const text = await row.locator('a').first().innerText();
  return text.trim();
}

/**
 * Gets the Exceptions page into a state with real, rendered rows.
 * Confirmed live 2026-09-01: re-applying a date filter within one
 * continuously-loaded page session can read a stale 0 for every category
 * even when real data exists; navigating away (via the Dashboard) and back
 * before each attempt, escalating the range, reliably finds real data.
 */
// Range the rows were found in, reused to re-read counts after Resolve.
let chosenDaysBack = null;

async function loadExceptionsWithRows(page, base, exceptions, dashboard) {
  const daysBackOptions = [1, 7, 30, 90, 180];
  for (const daysBack of daysBackOptions) {
    await base.goToDashboard();
    await dashboard.expectLoaded();
    await base.goToExceptions();
    await exceptions.expectLoaded();
    await exceptions.applyDateFilter(daysAgo(daysBack), today());
    const rowCount = await exceptions.exceptionCards.count();
    console.log(`  (${daysBack}d range: ${rowCount} row(s))`);
    chosenDaysBack = daysBack;
    if (rowCount >= 4) return rowCount;
  }
  return exceptions.exceptionCards.count();
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  // This page can render a large unpaginated list — interactions against it
  // are slower than the 30s Playwright default, unrelated to the checks' own logic.
  page.setDefaultTimeout(45000);
  const exceptions = new ExceptionsPage(page);
  const dashboard = new DashboardPage(page);
  const base = new BasePage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    console.log('Locating a date range with at least 4 exception rows to test against...');
    const rowCount = await loadExceptionsWithRows(page, base, exceptions, dashboard);
    // Rows needed: Raise query, Open workspace and Resolve each take their own
    // row (3); a 4th was for "Send reminder", which rows no longer carry (2026-10-19).
    assert.ok(rowCount >= 3, `Need at least 3 exception rows to test the row actions on separate rows — found ${rowCount}.`);
    console.log(`Using ${rowCount} row(s).`);

    const targetIds = [];
    for (let i = 0; i < Math.min(4, rowCount); i++) {
      targetIds.push(await receiptIdOf(exceptions.exceptionCards.nth(i)));
    }
    console.log('Target rows:', targetIds);

    // ================= 1. Send reminder (row 0) =================
    console.log('\n=== SEND REMINDER ===');
    // Re-confirmed live 2026-10-19: exception rows no longer carry a "Send
    // reminder" button (only "Raise query" and "Resolve") — reminders became
    // automatic (change requests #7/#8). Verify that instead of timing out.
    const hasSendReminder = (await exceptions.rowSendReminderButton(0).count()) > 0;
    if (!hasSendReminder) {
      await track('Exception rows no longer offer a manual "Send reminder" (reminders are automatic)', async () => {
        assert.strictEqual(await exceptions.rowSendReminderButton(0).count(), 0);
      });
    }
    if (hasSendReminder) await track(`"Send reminder" opens a dialog titled "Send reminder" for ${targetIds[0]}`, async () => {
      await exceptions.rowSendReminderButton(0).click();
      await exceptions.queryDialog.waitFor({ state: 'visible' });
      const title = await exceptions.queryDialogTitle.innerText();
      assert.match(title, /send reminder/i, `Dialog title is "${title}", expected "Send reminder".`);
    });

    if (hasSendReminder) await track('"Send reminder" dialog\'s "To" field defaults to a value (not blank)', async () => {
      // The "To" field can populate asynchronously just after the dialog
      // opens (a stakeholder lookup, similar to the category counts settling
      // asynchronously elsewhere) — poll briefly rather than reading once
      // immediately on open, to avoid a false negative on a genuine race.
      let toValue = '';
      for (let attempt = 0; attempt < 10; attempt++) {
        toValue = await exceptions.queryToField.inputValue();
        if (toValue.trim().length > 0) break;
        await page.waitForTimeout(500);
      }
      assert.ok(toValue.trim().length > 0, 'Expected the "To" field to have a default value (e.g. "Unassigned"), got blank even after a 5s wait.');
      console.log(`      Default "To": "${toValue}"`);
    });

    if (hasSendReminder) await track('Filling and sending the "Send reminder" dialog closes it', async () => {
      await exceptions.fillQueryDialog({ to: TO_EMAIL, cc: CC_EMAIL, description: 'Automated validation — Send reminder check, please disregard.' });
      await exceptions.querySendButton.click();
      await exceptions.waitForDialogClosed();
      assert.ok(!(await exceptions.queryDialog.isVisible().catch(() => false)), 'Dialog is still visible after clicking Send.');
    });

    // ================= 2. Raise query (row 1) — Cancel, then real Send =================
    console.log('\n=== RAISE QUERY ===');
    await track(`"Raise query" opens a dialog titled "Raise query" for ${targetIds[1]}`, async () => {
      await exceptions.rowRaiseQueryButton(1).click();
      await exceptions.queryDialog.waitFor({ state: 'visible' });
      const title = await exceptions.queryDialogTitle.innerText();
      assert.match(title, /raise query/i, `Dialog title is "${title}", expected "Raise query".`);
    });

    await track('Clicking "Cancel" on "Raise query" closes the dialog without sending', async () => {
      await exceptions.fillQueryDialog({ description: 'This should be discarded by Cancel.' });
      await exceptions.queryCancelButton.click();
      await exceptions.waitForDialogClosed();
      assert.ok(!(await exceptions.queryDialog.isVisible().catch(() => false)), 'Dialog is still visible after clicking Cancel.');
    });

    await track('Re-opening "Raise query", filling To/CC, and sending closes the dialog', async () => {
      await exceptions.rowRaiseQueryButton(1).click();
      await exceptions.queryDialog.waitFor({ state: 'visible' });
      await exceptions.fillQueryDialog({ to: TO_EMAIL, cc: CC_EMAIL, description: 'Automated validation — Raise query check, please disregard.' });
      const toValue = await exceptions.queryToField.inputValue();
      const ccValue = await exceptions.queryCcField.inputValue();
      assert.strictEqual(toValue, TO_EMAIL, `"To" field shows "${toValue}", expected "${TO_EMAIL}".`);
      assert.strictEqual(ccValue, CC_EMAIL, `"CC" field shows "${ccValue}", expected "${CC_EMAIL}".`);
      await exceptions.querySendButton.click();
      await exceptions.waitForDialogClosed();
      assert.ok(!(await exceptions.queryDialog.isVisible().catch(() => false)), 'Dialog is still visible after clicking Send.');
    });

    // ================= 3. Open workspace (row 2) =================
    console.log('\n=== OPEN WORKSPACE ===');
    const exceptionsUrl = page.url();
    await track(`"Open workspace" navigates to the Matching Workspace for ${targetIds[2]}`, async () => {
      await exceptions.rowOpenWorkspaceButton(2).click();
      await page.waitForTimeout(1500);
      const url = page.url();
      assert.match(url, /\/ar\/matching\/[a-f0-9-]+/i, `URL after "Open workspace" is "${url}", expected an /ar/matching/<id> path.`);
      const idInUrl = url.match(/matching\/([a-f0-9-]+)/i)?.[1];
      assert.ok(targetIds[2].includes(idInUrl), `Workspace URL id "${idInUrl}" does not match the clicked row "${targetIds[2]}".`);
    });

    // Return to the Exceptions list for the Resolve check.
    await page.goBack({ waitUntil: 'domcontentloaded' }).catch(async () => {
      await page.goto(exceptionsUrl, { waitUntil: 'domcontentloaded' });
    });
    await exceptions.expectLoaded();
    let rowCountAfterBack = await exceptions.exceptionCards.count();
    if (rowCountAfterBack === 0) {
      console.log('  (List empty after returning from the workspace — reloading with the escalating-range fallback.)');
      rowCountAfterBack = await loadExceptionsWithRows(page, base, exceptions, dashboard);
    }

    let resolvedReceiptId = null;
    // ================= 4. Resolve removed (16-Nov-2026 action point 4) =================
    // Resolve was taken out of the row actions and the bulk actions; exceptions clear through Edit,
    // matching or Approve match. Read-only: the menus are opened and read, no item is clicked.
    console.log('\n=== RESOLVE REMOVED ===');
    if (rowCountAfterBack === 0) {
      console.log('SKIP: "Resolve" is not offered — no rows available after returning from the workspace.');
    } else {
      await track('No exception row offers "Resolve" (removed on 16-Nov)', async () => {
        const n = await exceptions.exceptionCards.getByRole('button', { name: /^resolve$/i }).count();
        assert.strictEqual(n, 0, `${n} row(s) still offer Resolve.`);
      });
      await track('No toolbar / bulk action offers "Resolve"', async () => {
        await exceptions.rowCheckbox(0).check();
        const found = [];
        try {
          for (const name of [/move to/i, /declaration notification/i]) {
            await page.getByRole('button', { name }).first().click();
            const items = (await page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item').allInnerTexts()).map((t) => t.trim());
            await page.keyboard.press('Escape');
            items.filter((t) => /resolve/i.test(t)).forEach((t) => found.push(`${name}: ${t}`));
          }
        } finally {
          await exceptions.rowCheckbox(0).uncheck().catch(() => {});
        }
        assert.strictEqual(found.length, 0, `Resolve still offered: ${found.join('; ')}`);
      });
    }

    // ================= ACTION POINTS (27-Oct-2026) =================
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    const queriedId = targetIds[1];

    // AP-17 / AP-18: wording and content of the query email the "Raise query" above sent.
    let customerShown = '';
    try {
      const rowsNow = await exceptions.getRowsData();
      customerShown = (rowsNow.find((r) => Object.values(r).join(' ').includes(queriedId)) || {}).Customer || '';
    } catch { /* customer is only used to word the AP-17 check */ }
    const body = queriedId ? await readQueryEmail(browser, queriedId) : null;
    console.log(`      Query email for ${queriedId}: ${body === null ? 'not found' : JSON.stringify(body.slice(0, 300))}`);
    await apCheck(`AP-17: the query email for ${queriedId} asks for remittance details`, async () => {
      assert.ok(body !== null, `No "AR query — ${queriedId}" email arrived in the mailbox.`);
      assert.match(body, /remittance/i, 'The email does not ask for remittance details.');
    });
    await apCheck(`AP-17: the query email does not present the unconfirmed customer name ("${customerShown}") as definite`, async () => {
      assert.ok(body !== null, `No "AR query — ${queriedId}" email arrived in the mailbox.`);
      if (!customerShown || /^(-|—|0|unknown)$/i.test(customerShown) || !body.toUpperCase().includes(customerShown.toUpperCase())) return;
      assert.match(body, /may|might|possibly|appears|unconfirmed|not confirmed|if this payment|believe/i, `The email names "${customerShown}" without saying it is unconfirmed.`);
    });
    await apCheck(`AP-18: the query email includes the bank transaction description and transaction reference number`, async () => {
      assert.ok(body !== null, `No "AR query — ${queriedId}" email arrived in the mailbox.`);
      const missing = [];
      if (!/description/i.test(body)) missing.push('bank transaction description');
      if (!/reference|ref\.?\s*(no|number|#)/i.test(body)) missing.push('transaction reference number');
      assert.strictEqual(missing.length, 0, `Missing: ${missing.join(', ')}. Body: "${body.slice(0, 200)}"`);
    });

    // AP-10: the manual Resolve above updates the receipt status and is recorded in the audit trail.
    if (resolvedReceiptId) {
      const audit = new AuditLogPage(page);
      await page.goto(`${AR_URL}/audit`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await audit.applyDateFilter(daysAgo(1), today());
      await audit.search(resolvedReceiptId);
      const auditRows = await audit.getRowsData();
      await apCheck(`AP-10: Audit Trails record the manual Resolve of ${resolvedReceiptId}`, async () => {
        const hit = auditRows.filter((r) => /resolv/i.test(`${r.Action} ${r.Details}`));
        assert.ok(hit.length > 0, `No "resolve" entry for ${resolvedReceiptId} (rows found: ${auditRows.map((r) => r.Action).join(', ') || 'none'}).`);
      });
      const tracker = new CashInflowTrackerPage(page);
      await page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await tracker.applyDateFilter(daysAgo(90), today());
      await tracker.search(resolvedReceiptId);
      const row = (await tracker.getRowsData()).find((r) => r['Receipt ID'] === resolvedReceiptId);
      await apCheck(`AP-10: after the manual Resolve, ${resolvedReceiptId} is no longer "Exception" in the Cash Inflow Tracker`, async () => {
        assert.ok(row, `${resolvedReceiptId} is not listed in the tracker.`);
        assert.ok(!/^exception$/i.test(row.Status), `Status is still "${row.Status}" (Category "${row.Category}").`);
        console.log(`      Now: Status "${row.Status}", Category "${row.Category}", HQ Status "${row['HQ Status']}"`);
      });
    } else {
      apCheck.skip('AP-10: manual Resolve recorded in audit trail', 'Resolve was removed from Exceptions on 16-Nov — exceptions clear through Edit / matching (covered by 32-validate-nov12-changes.js item 11)');
    }
    if (apCheck.failed()) allPassed = false;

    console.log(allPassed ? '\nAll row-action button validations passed.' : '\nSome checks failed — see FAIL lines above.');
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

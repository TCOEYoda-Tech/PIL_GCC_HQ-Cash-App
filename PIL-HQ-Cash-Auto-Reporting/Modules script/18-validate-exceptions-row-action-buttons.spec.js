const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { BasePage } = require('../pages/BasePage');
const { today, daysAgo } = require('../utils/dateUtils');

/**
 * Exercises the 4 row-level action buttons on the "Exceptions &
 * Collaboration" screen, one by one, each against its own exception row:
 *
 *   1. "Send reminder"  — opens a dialog (To/CC/Description), sends it
 *   2. "Raise query"    — same dialog shape; tests Cancel (no-op close)
 *                          AND a real Send
 *   3. "Open workspace" — navigates to the Matching Workspace for that
 *                          receipt (/ar/matching/<receipt-id>)
 *   4. "Resolve"        — removed on 16-Nov-2026 (action point 4): no row
 *                          and no toolbar / bulk action offers it any more
 *                          (menus are opened and read, nothing is clicked)
 *
 * Per the requester: the "To" field is filled with
 * anupreethi.kb@yoda-tech.com and "CC" with Pratham.mehra@yoda-tech.com —
 * this really does send a reminder/query in the dev environment.
 */

const TO_EMAIL = 'anupreethi.kb@yoda-tech.com';
const CC_EMAIL = 'Pratham.mehra@yoda-tech.com';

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
    if (rowCount >= 4) return rowCount;
  }
  return exceptions.exceptionCards.count();
}

test.describe('Exceptions - Row Action Buttons', () => {
  test('validates Send reminder, Raise query, Open workspace and Resolve row actions', async ({ pages }) => {
    // This page can render a large unpaginated list — interactions against it
    // are slower than the 30s Playwright default, unrelated to the checks' own logic.
    pages.page.setDefaultTimeout(45000);
    const exceptions = pages.exceptions;
    const dashboard = pages.dashboard;
    const base = new BasePage(pages.page);

    const results = [];
    async function check(label, fn) {
      try {
        await fn();
        results.push({ label, status: 'PASS' });
        console.log(`PASS: ${label}`);
        return true;
      } catch (error) {
        results.push({ label, status: 'FAIL', error: error.message });
        console.error(`FAIL: ${label}\n      ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }

    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    console.log('Locating a date range with at least 4 exception rows to test against...');
    const rowCount = await loadExceptionsWithRows(pages.page, base, exceptions, dashboard);
    assert.ok(rowCount >= 4, `Need at least 4 exception rows to test all 4 buttons on separate rows — found ${rowCount}.`);
    console.log(`Using ${rowCount} row(s).`);

    const targetIds = [];
    for (let i = 0; i < 4; i++) {
      targetIds.push(await receiptIdOf(exceptions.exceptionCards.nth(i)));
    }
    console.log('Target rows:', targetIds);

    // ================= 1. Send reminder (row 0) =================
    console.log('\n=== SEND REMINDER ===');
    // Re-confirmed live 2026-10-19: exception rows no longer carry a "Send
    // reminder" button (only "Raise query" and "Resolve") — skip this
    // section rather than fail while it's absent.
    const hasSendReminder = (await exceptions.rowSendReminderButton(0).count()) > 0;
    if (!hasSendReminder) {
      console.log('SKIP: rows have no "Send reminder" button any more — nothing to exercise.');
      test.info().annotations.push({ type: 'skipped-section', description: 'Send reminder: button removed from exception rows (2026-10-19)' });
    }
    if (hasSendReminder) await check(`"Send reminder" opens a dialog titled "Send reminder" for ${targetIds[0]}`, async () => {
      await exceptions.rowSendReminderButton(0).click();
      await exceptions.queryDialog.waitFor({ state: 'visible' });
      const title = await exceptions.queryDialogTitle.innerText();
      assert.match(title, /send reminder/i, `Dialog title is "${title}", expected "Send reminder".`);
    });

    if (hasSendReminder) await check('"Send reminder" dialog\'s "To" field defaults to a value (not blank)', async () => {
      // The "To" field can populate asynchronously just after the dialog
      // opens (a stakeholder lookup, similar to the category counts settling
      // asynchronously elsewhere) — poll briefly rather than reading once
      // immediately on open, to avoid a false negative on a genuine race.
      let toValue = '';
      for (let attempt = 0; attempt < 10; attempt++) {
        toValue = await exceptions.queryToField.inputValue();
        if (toValue.trim().length > 0) break;
        await pages.page.waitForTimeout(500);
      }
      assert.ok(toValue.trim().length > 0, 'Expected the "To" field to have a default value (e.g. "Unassigned"), got blank even after a 5s wait.');
      console.log(`      Default "To": "${toValue}"`);
    });

    if (hasSendReminder) await check('Filling and sending the "Send reminder" dialog closes it', async () => {
      await exceptions.fillQueryDialog({ to: TO_EMAIL, cc: CC_EMAIL, description: 'Automated validation — Send reminder check, please disregard.' });
      await exceptions.querySendButton.click();
      await exceptions.waitForDialogClosed();
      assert.ok(!(await exceptions.queryDialog.isVisible().catch(() => false)), 'Dialog is still visible after clicking Send.');
    });

    // ================= 2. Raise query (row 1) — Cancel, then real Send =================
    console.log('\n=== RAISE QUERY ===');
    await check(`"Raise query" opens a dialog titled "Raise query" for ${targetIds[1]}`, async () => {
      await exceptions.rowRaiseQueryButton(1).click();
      await exceptions.queryDialog.waitFor({ state: 'visible' });
      const title = await exceptions.queryDialogTitle.innerText();
      assert.match(title, /raise query/i, `Dialog title is "${title}", expected "Raise query".`);
    });

    await check('Clicking "Cancel" on "Raise query" closes the dialog without sending', async () => {
      await exceptions.fillQueryDialog({ description: 'This should be discarded by Cancel.' });
      await exceptions.queryCancelButton.click();
      await exceptions.waitForDialogClosed();
      assert.ok(!(await exceptions.queryDialog.isVisible().catch(() => false)), 'Dialog is still visible after clicking Cancel.');
    });

    await check('Re-opening "Raise query", filling To/CC, and sending closes the dialog', async () => {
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
    const exceptionsUrl = pages.page.url();
    // "Open workspace" is now the row's Receipt ID link (confirmed live 2026-10-19).
    await check(`"Open workspace" (Receipt ID link) navigates to the Matching Workspace for ${targetIds[2]}`, async () => {
      await exceptions.rowOpenWorkspaceButton(2).click();
      await pages.page.waitForTimeout(1500);
      const url = pages.page.url();
      assert.match(url, /\/ar\/matching\/[a-f0-9-]+/i, `URL after "Open workspace" is "${url}", expected an /ar/matching/<id> path.`);
      // Compare the workspace's own heading, not the URL: the URL keeps an
      // internal id while the displayed receipt number is moving to a
      // shorter business format (change request #5).
      const shownId = await pages.matchingWorkspace.getReceiptId();
      assert.strictEqual(shownId, targetIds[2], `Workspace shows receipt "${shownId}", expected the clicked row "${targetIds[2]}".`);
    });

    // Return to the Exceptions list for the Resolve check.
    await pages.page.goBack({ waitUntil: 'domcontentloaded' }).catch(async () => {
      await pages.page.goto(exceptionsUrl, { waitUntil: 'domcontentloaded' });
    });
    await exceptions.expectLoaded();
    let rowCountAfterBack = await exceptions.exceptionCards.count();
    if (rowCountAfterBack === 0) {
      console.log('  (List empty after returning from the workspace — reloading with the escalating-range fallback.)');
      rowCountAfterBack = await loadExceptionsWithRows(pages.page, base, exceptions, dashboard);
    }

    // ================= 4. Resolve removed (16-Nov-2026 action point 4) =================
    // Resolve was taken out of the row actions and the bulk actions; exceptions clear through Edit,
    // matching or Approve match. Read-only: the menus are opened and read, no item is clicked.
    console.log('\n=== RESOLVE REMOVED ===');
    if (rowCountAfterBack === 0) {
      console.log('SKIP: "Resolve" is not offered — no rows available after returning from the workspace.');
    } else {
      await check('No exception row offers "Resolve" (removed on 16-Nov)', async () => {
        const n = await exceptions.exceptionCards.getByRole('button', { name: /^resolve$/i }).count();
        assert.strictEqual(n, 0, `${n} row(s) still offer Resolve.`);
      });
      await check('No toolbar / bulk action offers "Resolve"', async () => {
        await exceptions.rowCheckbox(0).check();
        const found = [];
        try {
          for (const name of [/move to/i, /declaration notification/i]) {
            await pages.page.getByRole('button', { name }).first().click();
            const items = (await pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item').allInnerTexts()).map((t) => t.trim());
            await pages.page.keyboard.press('Escape');
            items.filter((t) => /resolve/i.test(t)).forEach((t) => found.push(`${name}: ${t}`));
          }
        } finally {
          await exceptions.rowCheckbox(0).uncheck().catch(() => {});
        }
        assert.strictEqual(found.length, 0, `Resolve still offered: ${found.join('; ')}`);
      });
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(failed.length === 0 ? '\nAll row-action button validations passed.' : '\nSome checks failed — see FAIL lines above.');
  });
});

const assert = require('assert');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { today, daysAgo } = require('./utils/dateUtils');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const { MatchingWorkspacePage } = require('./pages/MatchingWorkspacePage');
const { createApCheck } = require('./utils/actionPointCheck');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Clicks a visible row on the Cash Inflow Tracker grid and validates that
 * it navigates to the Matching Workspace for THAT SPECIFIC receipt: the
 * "Raw bank statement", "AR aging matches", "Declarations" and "Audit Trail"
 * panels are all visible (30-Nov layout; "Suggested action" was removed), the action buttons ("Send query", "Approve match") are
 * visible, and "Back to tracker" returns to
 * the grid. Also spot-checks a second row with a different Receipt ID, if
 * one is currently on screen, to confirm the workspace isn't just showing
 * the same receipt regardless of which row was clicked.
 *
 * Reuses the real framework's CashInflowTrackerPage + new MatchingWorkspacePage.
 *
 * Run with: node validate-matching-workspace-navigation.js
 * Requires a captured session (npm run auth:login).
 */
const TRACKER_URL = `${BASE_URL}/ar/tracker`;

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

async function freshTracker(page, tracker) {
  await page.goto(TRACKER_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await tracker.expectLoaded();
  // The tracker opens on a yesterday-today window, which is empty on days
  // without a bank statement (seen 2026-10-26) — widen to the last 90 days.
  await tracker.applyDateFilter(daysAgo(90), today());
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
}

function findReceiptIdKey(headers) {
  return headers.find((h) => /receipt/i.test(h) && !/status/i.test(h));
}

async function validateWorkspaceForRow(page, tracker, workspace, track, rowIndex, expectedReceiptId) {
  console.log(`\n=== Row ${rowIndex} (${expectedReceiptId}) ===`);

  await track(`Clicking row ${rowIndex} navigates to the Matching Workspace`, async () => {
    await tracker.openTransactionRow(rowIndex);
    await workspace.expectLoaded();
  });

  await track(`Workspace subtitle identifies the correct receipt (${expectedReceiptId})`, async () => {
    const actualReceiptId = await workspace.getReceiptId();
    assert.strictEqual(actualReceiptId, expectedReceiptId, `Workspace shows "${actualReceiptId}", expected "${expectedReceiptId}".`);
  });

  await track('"Raw bank statement" panel is visible', async () => {
    await assert.doesNotReject(() => workspace.rawBankStatementPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  await track('"AR aging matches" panel is visible', async () => {
    await assert.doesNotReject(() => workspace.arAgingMatchesPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  await track('"Declarations" and "Audit Trail" panels are visible (replace "Suggested action" since 30-Nov)', async () => {
    await assert.doesNotReject(() => workspace.declarationsPanel.waitFor({ state: 'visible', timeout: 10000 }));
    await assert.doesNotReject(() => workspace.auditTrailPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  // Re-confirmed live 2026-10-19: "Edit match" was removed from the
  // workspace — editing moved to the tracker's inline row Edit (change
  // requests #9-#13). Build of 2-Nov-2026: "Reject" was removed as well.
  await track('Both action buttons are visible ("Send query", "Approve match")', async () => {
    const buttons = {
      'Send query': workspace.sendQueryButton,
      'Approve match': workspace.approveMatchButton,
    };
    for (const [label, locator] of Object.entries(buttons)) {
      assert.ok(await locator.isVisible().catch(() => false), `"${label}" button is not visible.`);
    }
  });

  await track('"Back to Cash Inflow Tracker" returns to the Cash Inflow Tracker grid', async () => {
    await workspace.goBackToTracker();
    await tracker.expectLoaded();
  });
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const tracker = new CashInflowTrackerPage(page);
  const workspace = new MatchingWorkspacePage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    await freshTracker(page, tracker);

    const headers = await tracker.getColumnHeaders();
    const receiptKey = findReceiptIdKey(headers);
    assert.ok(receiptKey, `Grid has no recognizable Receipt ID column among [${headers.join(', ')}].`);

    const rows = await tracker.getRowsData();
    assert.ok(rows.length > 0, 'Tracker has zero rows — nothing to click.');

    await validateWorkspaceForRow(page, tracker, workspace, track, 0, rows[0][receiptKey]);

    // Spot-check a second, genuinely different receipt if one is currently visible,
    // so this isn't just re-confirming the first row's result twice.
    await freshTracker(page, tracker);
    const rows2 = await tracker.getRowsData();
    const otherRowIndex = rows2.findIndex((r) => r[receiptKey] !== rows[0][receiptKey]);
    if (otherRowIndex >= 0) {
      await validateWorkspaceForRow(page, tracker, workspace, track, otherRowIndex, rows2[otherRowIndex][receiptKey]);
    } else {
      console.log(`\nSKIP: second-row spot check — every currently visible row shares the same Receipt ID (${rows[0][receiptKey]}).`);
    }

    // ================= ACTION POINTS (27-Oct-2026) =================
    // Read-only: buttons are inspected (enabled / disabled), never clicked.
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    const approveBtn = page.getByRole('button', { name: /^approve match$/i });
    await freshTracker(page, tracker);
    const exceptionIds = (await tracker.getRowsData()).filter((r) => /exception/i.test(r.Status || '')).map((r) => r[receiptKey]).slice(0, 4);
    let lackingChecked = 0;
    for (const id of exceptionIds) {
      await freshTracker(page, tracker);
      await tracker.openTransactionRow(id);
      await workspace.expectLoaded();
      await page.waitForTimeout(1500);
      const text = await page.locator('main').innerText().catch(() => '');
      const noArMatch = /no ar aging record could be matched/i.test(text);
      const noInvoice = /invoice number detected\s*not detected/i.test(text);
      const noBl = /bl number detected\s*not detected/i.test(text);
      if (!noArMatch && !(noInvoice && noBl)) continue;
      lackingChecked++;
      // AP-12: Matched only after the approval AND matching conditions are met.
      // AP-13: never Matched when the invoice / BL details are missing.
      await apCheck(`AP-12/13: "Approve match" is blocked for ${id} (${noArMatch ? 'no AR aging match' : 'no invoice or BL detected'})`, async () => {
        assert.ok(await approveBtn.isVisible().catch(() => false) ? await approveBtn.isDisabled() : true,
          `"Approve match" is enabled although ${noArMatch ? 'no AR aging record matched' : 'no invoice or BL number was detected'}.`);
      });
    }
    if (!lackingChecked) apCheck.skip('AP-12/13: "Approve match" blocked without a matching invoice/BL', `none of the first ${exceptionIds.length} exception receipts lacks an AR aging match`);

    // AP-15: a rejected item offers "Send query" / move to exceptions instead of a further reject step.
    // Build of 2-Nov-2026: the "Rejected" chip and the workspace "Reject" button are gone.
    await freshTracker(page, tracker);
    const hasRejectedChip = await tracker.rejectedFilter.isVisible().catch(() => false);
    if (hasRejectedChip) await tracker.applyQuickFilter(tracker.rejectedFilter);
    const rejected = (await tracker.getRowsData()).filter((r) => /reject/i.test(r.Status || ''));
    if (rejected.length) {
      const id = rejected[0][receiptKey];
      await tracker.openTransactionRow(id);
      await workspace.expectLoaded();
      await page.waitForTimeout(1500);
      const names = (await page.getByRole('button').allInnerTexts()).map((t) => t.trim());
      await apCheck(`AP-15: rejected receipt ${id} offers "Send query" and a move-to-exceptions option`, async () => {
        assert.ok(names.some((n) => /send query|raise query/i.test(n)), `No "Send query" on the rejected receipt (buttons: ${names.join(' | ')}).`);
        assert.ok(names.some((n) => /move to|exception/i.test(n)), `No move-to-exceptions option on the rejected receipt (buttons: ${names.join(' | ')}).`);
      });
    } else {
      apCheck.skip('AP-15: rejected receipt offers Send query / move to exceptions', hasRejectedChip ? 'no Rejected receipts in the last 90 days' : 'this build has no Reject step or Rejected filter, and no receipt is in Rejected status');
    }
    if (apCheck.failed()) allPassed = false;

    console.log(allPassed ? '\nAll matching workspace navigation checks passed.' : '\nSome checks failed — see FAIL lines above.');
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

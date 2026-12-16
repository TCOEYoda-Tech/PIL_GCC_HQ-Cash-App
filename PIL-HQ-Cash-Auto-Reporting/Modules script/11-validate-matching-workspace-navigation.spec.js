const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { today, daysAgo } = require('../utils/dateUtils');
const { BASE_URL } = require('../utils/config');
const logger = require('../utils/logger');
const { nonArCategories } = require('../testData/cashInflowTrackerData');

/**
 * Clicks a visible row on the Cash Inflow Tracker grid and validates that
 * it navigates to the Matching Workspace for THAT SPECIFIC receipt: the
 * "Raw bank statement", "AR aging matches", "Declarations" and "Audit Trail"
 * panels are all visible (30-Nov layout; "Suggested action" was removed),
 * the action buttons ("Send query", "Approve match") are shown on an
 * Exceptions receipt and on no matched one (seen live 2026-12-01: Auto /
 * Manual Matched receipts have no action buttons; seen 2026-12-03: a Non-AR
 * receipt whose post declaration was submitted - Category GL / Tax / ... -
 * still offers both, as it awaits the GCC desk), and "Back to tracker"
 * returns to the grid. Checks the first row and a second row with a
 * different Receipt ID — an Exceptions one when the page has one — to
 * confirm the workspace isn't showing the same receipt whichever row was
 * clicked.
 *
 * Ported from the standalone validate-matching-workspace-navigation.js
 * script into a real test.describe()/test() so this module's PASS/FAIL
 * shows up in the scheduler's Excel report the same way every other module
 * does — the standalone version used its own chromium.launch()/session
 * management, bypassing the test runner entirely, which is why Playwright
 * always reported "No tests found" for it.
 */
const TRACKER_URL = `${BASE_URL}/ar/tracker`;

/**
 * Re-confirmed live 2026-10-19: the tracker now opens on a yesterday-today
 * window, which is usually empty (an empty-state panel, no grid at all), and
 * 'networkidle' can time out on this page. Load on domcontentloaded and widen
 * to the last 365 days so there are real rows to work with.
 */
async function freshTracker(page, tracker) {
  await page.goto(TRACKER_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await tracker.expectLoaded();
  await tracker.applyDateFilter(daysAgo(365), today());
}

function findReceiptIdKey(headers) {
  return headers.find((h) => /receipt/i.test(h) && !/status/i.test(h));
}

async function validateWorkspaceForRow(pages, check, rowIndex, expectedReceiptId, category) {
  logger.step(`Row ${rowIndex} (${expectedReceiptId}, ${category})`);

  await check(`Clicking row ${rowIndex} navigates to the Matching Workspace`, async () => {
    await pages.cashInflowTracker.openTransactionRow(rowIndex);
    await pages.matchingWorkspace.expectLoaded();
  });

  await check(`Workspace subtitle identifies the correct receipt (${expectedReceiptId})`, async () => {
    const actualReceiptId = await pages.matchingWorkspace.getReceiptId();
    assert.strictEqual(actualReceiptId, expectedReceiptId, `Workspace shows "${actualReceiptId}", expected "${expectedReceiptId}".`);
  });

  await check('"Raw bank statement" panel is visible', async () => {
    await assert.doesNotReject(() => pages.matchingWorkspace.rawBankStatementPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  await check('"AR aging matches" panel is visible', async () => {
    await assert.doesNotReject(() => pages.matchingWorkspace.arAgingMatchesPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  await check('"Declarations" and "Audit Trail" panels are visible (replace "Suggested action" since 30-Nov)', async () => {
    await assert.doesNotReject(() => pages.matchingWorkspace.declarationsPanel.waitFor({ state: 'visible', timeout: 10000 }));
    await assert.doesNotReject(() => pages.matchingWorkspace.auditTrailPanel.waitFor({ state: 'visible', timeout: 10000 }));
  });

  // Re-confirmed live 2026-10-19: "Edit match" was removed from the
  // workspace — editing moved to the tracker's inline row Edit (change
  // requests #9-#13, covered by spec 23). Build of 2-Nov-2026: "Reject" was removed as well.
  const buttons = {
    'Send query': pages.matchingWorkspace.sendQueryButton,
    'Approve match': pages.matchingWorkspace.approveMatchButton,
  };
  const awaitingDesk = /^exceptions?$/i.test(category) || nonArCategories.some((n) => n.toLowerCase() === String(category).trim().toLowerCase());
  if (awaitingDesk) {
    await check(`Both action buttons are visible on a ${category} receipt ("Send query", "Approve match")`, async () => {
      for (const [label, locator] of Object.entries(buttons)) {
        assert.ok(await locator.isVisible().catch(() => false), `"${label}" button is not visible.`);
      }
    });
  } else {
    await check(`A ${category} receipt offers no "Send query" / "Approve match"`, async () => {
      const shown = [];
      for (const [label, locator] of Object.entries(buttons)) if (await locator.isVisible().catch(() => false)) shown.push(label);
      assert.deepStrictEqual(shown, [], `${category} receipt still offers ${shown.join(', ')}.`);
    });
  }

  await check('"Back to Cash Inflow Tracker" returns to the Cash Inflow Tracker grid', async () => {
    await pages.matchingWorkspace.goBackToTracker();
    await pages.cashInflowTracker.expectLoaded();
  });
}

test.describe('Matching Workspace Navigation', () => {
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

  test('clicking a Cash Inflow Tracker row navigates to the correct Matching Workspace receipt', async ({ pages }) => {
    await freshTracker(pages.page, pages.cashInflowTracker);

    const headers = await pages.cashInflowTracker.getColumnHeaders();
    const receiptKey = findReceiptIdKey(headers);
    assert.ok(receiptKey, `Grid has no recognizable Receipt ID column among [${headers.join(', ')}].`);

    const rows = await pages.cashInflowTracker.getRowsData();
    assert.ok(rows.length > 0, 'Tracker has zero rows — nothing to click.');

    await validateWorkspaceForRow(pages, check, 0, rows[0][receiptKey], rows[0].Category);

    // Spot-check a second, genuinely different receipt (an Exceptions one when the page has one),
    // so this isn't just re-confirming the first row's result twice.
    await freshTracker(pages.page, pages.cashInflowTracker);
    const rows2 = await pages.cashInflowTracker.getRowsData();
    const different = (r) => r[receiptKey] !== rows[0][receiptKey];
    let otherRowIndex = rows2.findIndex((r) => different(r) && /^exceptions?$/i.test(r.Category));
    if (otherRowIndex < 0) otherRowIndex = rows2.findIndex(different);
    if (otherRowIndex >= 0) {
      await validateWorkspaceForRow(pages, check, otherRowIndex, rows2[otherRowIndex][receiptKey], rows2[otherRowIndex].Category);
    } else {
      logger.info(`SKIP: second-row spot check — every currently visible row shares the same Receipt ID (${rows[0][receiptKey]}).`);
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }
  });
});

const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { MONTHS } = require('../utils/dateUtils');
const { openScreen, readTable, amount } = require('../utils/hqScreens');
const logger = require('../utils/logger');

/**
 * Change requests #9-#14 (2026-10-19 release) — editing exception receipts:
 *
 *   #9  Edit invoice number for exception receipts
 *   #10 Add / remove invoice numbers
 *   #11 Edit invoice / receipt amount
 *   #13 Editing restricted to exception cases
 *   #14 Audit trail records the movement
 *
 * Since the 4-Nov call (#19) the Cash Inflow Tracker is read-only and row
 * editing lives in the Exceptions grid (re-confirmed live 2026-12-01): an
 * "Edit" row action turns the row inline-editable with "Applied Amount",
 * "Invoice" and "BL Number" inputs and Save / Cancel. The tracker's old
 * "Status" select is gone (#12 — the Category column now holds Auto Matched /
 * Manual Matched / Exceptions and is not edited by hand).
 *
 * This REALLY edits one exception in the shared dev environment: it saves a
 * test BL Number and restores the original, verifying each saved value after
 * a reload and the final row against the original snapshot (a finally block
 * restores anything still different). Invoice and amount edits re-run the
 * ageing lookup and matching — the receipt can leave Exceptions for good — so
 * they only run with HQ_ALLOW_IRREVERSIBLE=1.
 *
 * Env: RECEIPT_EDIT_TARGET = Receipt ID to edit (default: the first exception
 * in Unapplied with a BL Number, else the first exception).
 */

const TARGET_ID = process.env.RECEIPT_EDIT_TARGET || '';
const ALLOW_IRREVERSIBLE = /^(1|true)$/i.test(process.env.HQ_ALLOW_IRREVERSIBLE || '');
const TAG = `QA${Date.now().toString().slice(-6)}`;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
const BLANK_MARKERS = /^([-—–]|not found)$/i;
const viewText = (v) => (BLANK_MARKERS.test(String(v || '').trim()) ? '' : String(v || '').trim());

/** "19/Oct/2026 14:32" (SGT, as displayed) -> Date */
function parseAuditTimestamp(text) {
  const m = String(text || '').match(/^(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5])) - SGT_OFFSET_MS);
}

async function openExceptions(pages) {
  await openScreen(pages.page, '/exceptions', { days: 365 });
  await pages.exceptions.expectLoaded();
}

/** Exceptions grid row of one receipt (searched by its ID), or null. */
async function exceptionRow(pages, id) {
  await openExceptions(pages);
  const search = pages.page.getByPlaceholder(/search receipt/i);
  await search.fill(id);
  await search.press('Enter');
  await pages.page.waitForTimeout(1500);
  return (await readTable(pages.page)).find((r) => r['Receipt ID'] === id) || null;
}

function snapshot(r) {
  return { applied: amount(r['Applied Amount']), invoice: viewText(r.Invoice), bl: viewText(r['BL Number']), sub: r['Sub-Category'] };
}

test.describe('Cash Inflow Tracker - Exception Receipt Inline Editing', () => {
  test('validates exception-only editing of invoice, amount and status, with audit trail', async ({ pages }) => {
    pages.page.setDefaultTimeout(45000);
    const t = pages.cashInflowTracker; // row edit helpers (same Edit / Save / Cancel row in Exceptions)
    const startedAt = new Date();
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

    // ================= #13 EDIT AVAILABILITY =================
    logger.step('#13 Edit only on exceptions');
    await check('#13 The Cash Inflow Tracker has no row Edit (editing is done in Exceptions)', async () => {
      await openScreen(pages.page, '/tracker', { days: 365 });
      const n = await pages.page.locator('.ant-table-tbody tr.ant-table-row').getByRole('button', { name: /^edit$/i }).count();
      assert.strictEqual(n, 0, `${n} tracker row(s) offer Edit.`);
    });
    await openExceptions(pages);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'No exception receipts in the last 365 days — nothing to edit.');
    await check('#13 Every exception row has an Edit button', async () => {
      const total = await pages.page.locator('.ant-table-tbody tr.ant-table-row').count();
      const editable = await pages.page.locator('.ant-table-tbody tr.ant-table-row').filter({ has: pages.page.getByRole('button', { name: /^edit$/i }) }).count();
      assert.strictEqual(editable, total, `${total - editable} of ${total} exception row(s) have no Edit.`);
    });
    // "No Auto Matched receipt is editable in Exceptions" reads every page of both grids — that is
    // spec 28's TC-EXC-012; repeating it here took 30+ min under the 300 requests / minute limit.

    // ================= PICK TARGET =================
    const pick = (TARGET_ID && rows.find((r) => r['Receipt ID'] === TARGET_ID))
      || rows.find((r) => viewText(r['BL Number']) && amount(r['Applied Amount']) !== null)
      // seen 2026-12-01: saving an Unapplied row (Applied Amount "—") spins with no message and saves nothing
      || rows.find((r) => viewText(r['BL Number']) && /unapplied/i.test(r['Sub-Category']))
      || rows[0];
    assert.ok(pick, TARGET_ID ? `RECEIPT_EDIT_TARGET "${TARGET_ID}" is not in Exceptions.` : 'No exception receipt to edit.');
    const receiptId = pick['Receipt ID'];
    const original = snapshot(pick);
    logger.step(`Target receipt ${receiptId} — original ${JSON.stringify(original)}`);

    async function saveFields(fields) {
      await exceptionRow(pages, receiptId);
      const row = t.rowByReceiptId(receiptId);
      await t.startRowEdit(row);
      if (fields.invoice !== undefined) await t.rowEditInput(row, 'Invoice').fill(fields.invoice);
      if (fields.bl !== undefined) await t.rowEditInput(row, 'BL Number').fill(fields.bl);
      if (fields.applied !== undefined) await t.rowEditInput(row, 'Applied Amount').fill(fields.applied === null ? '' : String(fields.applied));
      await t.saveRowEdit(row);
    }

    // ================= EDIT MODE UI + CANCEL =================
    logger.step('#9-#11 Edit mode controls');
    await check('Edit mode shows Applied Amount, Invoice and BL Number inputs pre-filled with the current values', async () => {
      await exceptionRow(pages, receiptId);
      const row = t.rowByReceiptId(receiptId);
      await t.startRowEdit(row);
      try {
        const applied = (await t.rowEditInput(row, 'Applied Amount').inputValue()).trim();
        assert.strictEqual(applied ? amount(applied) : null, original.applied, `Applied Amount input "${applied}" differs from the view.`);
        assert.strictEqual(viewText(await t.rowEditInput(row, 'Invoice').inputValue()), original.invoice, 'Invoice input differs from the view.');
        assert.strictEqual(viewText(await t.rowEditInput(row, 'BL Number').inputValue()), original.bl, 'BL Number input differs from the view.');
      } finally {
        await t.cancelRowEdit(row).catch(() => {});
      }
    });
    await check('Cancel leaves the row unchanged', async () => {
      await exceptionRow(pages, receiptId);
      const row = t.rowByReceiptId(receiptId);
      await t.startRowEdit(row);
      await t.rowEditInput(row, 'BL Number').fill(`${TAG}CANCEL`);
      await t.cancelRowEdit(row);
      const now = snapshot(await exceptionRow(pages, receiptId));
      assert.deepStrictEqual(now, original, `Row changed after Cancel: ${JSON.stringify(now)}.`);
    });

    // ================= REAL EDITS =================
    try {
      const bl = `${TAG}BL`;
      await check(`BL Number edit to "${bl}" saves and persists after reload`, async () => {
        await saveFields({ bl });
        const now = await exceptionRow(pages, receiptId);
        assert.ok(now, `${receiptId} left Exceptions after editing its BL Number.`);
        assert.strictEqual(viewText(now['BL Number']), bl, `BL Number reads "${now['BL Number']}".`);
      });
      await check(`BL Number restored to "${original.bl}"`, async () => {
        await saveFields({ bl: original.bl });
        const now = await exceptionRow(pages, receiptId);
        assert.strictEqual(viewText(now && now['BL Number']), original.bl, `BL Number reads "${now && now['BL Number']}".`);
      });

      if (ALLOW_IRREVERSIBLE) {
        const addedInvoice = original.invoice ? `${original.invoice},${TAG}` : TAG;
        await check(`#9/#10 Adding invoice "${TAG}" saves and persists after reload`, async () => {
          await saveFields({ invoice: addedInvoice });
          const now = await exceptionRow(pages, receiptId);
          assert.ok(now, `${receiptId} left Exceptions after saving the invoice.`);
          assert.ok(viewText(now.Invoice).split(',').map((s) => s.trim()).includes(TAG), `Invoice reads "${now.Invoice}".`);
        });
        await check(`#10 Removing invoice "${TAG}" saves and persists after reload`, async () => {
          await saveFields({ invoice: original.invoice });
          const now = await exceptionRow(pages, receiptId);
          assert.strictEqual(viewText(now && now.Invoice), original.invoice, `Invoice reads "${now && now.Invoice}".`);
        });
        const next = Number(((original.applied || 0) + 0.01).toFixed(2));
        await check(`#11 Applied Amount edit to ${next} saves and persists after reload`, async () => {
          await saveFields({ applied: next });
          const now = await exceptionRow(pages, receiptId);
          assert.strictEqual(now && amount(now['Applied Amount']), next, `Applied Amount reads "${now && now['Applied Amount']}".`);
        });
      } else {
        logger.info('INFO: invoice / amount saves not exercised — they re-run matching (set HQ_ALLOW_IRREVERSIBLE=1).');
      }
    } finally {
      // ================= RESTORE + FINAL STATE =================
      const now = await exceptionRow(pages, receiptId).catch(() => null);
      const current = now ? snapshot(now) : null;
      if (current && JSON.stringify(current) !== JSON.stringify(original)) {
        logger.step(`Restoring ${receiptId}: ${JSON.stringify(current)} -> ${JSON.stringify(original)}`);
        const fields = {};
        if (current.invoice !== original.invoice) fields.invoice = original.invoice;
        if (current.bl !== original.bl) fields.bl = original.bl;
        if (current.applied !== original.applied) fields.applied = original.applied;
        if (Object.keys(fields).length) await saveFields(fields).catch((e) => logger.error(`Restore failed: ${e.message}`));
      }
      await check(`Receipt ${receiptId} ends exactly as it started (applied amount, invoice, BL, sub-category)`, async () => {
        const fin = await exceptionRow(pages, receiptId);
        assert.ok(fin, `${receiptId} is no longer in Exceptions — check it by hand.`);
        logger.info(`Final row: ${JSON.stringify(snapshot(fin))}`);
        assert.deepStrictEqual(snapshot(fin), original, 'Row differs from the original snapshot.');
      });
    }

    // ================= #14 AUDIT TRAIL =================
    logger.step(`#14 Audit trail entries for ${receiptId}`);
    await check('#14 Audit trail records the edits made in this run against the receipt', async () => {
      await openScreen(pages.page, '/audit', { days: 1 });
      await pages.auditLog.search(receiptId);
      const auditRows = await pages.auditLog.getRowsData();
      const mine = auditRows.filter((r) => Object.values(r).some((v) => String(v).includes(receiptId)));
      const fresh = mine.filter((r) => {
        const ts = parseAuditTimestamp(r.Timestamp);
        return ts && ts.getTime() >= startedAt.getTime() - 60000;
      });
      mine.slice(0, 10).forEach((r) => logger.info(`  ${r.Timestamp} | ${r.Actor} | ${r.Action} | ${r.Details}`));
      assert.ok(fresh.length > 0, `No audit entry for ${receiptId} since ${startedAt.toISOString()} (found ${mine.length} older).`);
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  });
});

const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { MONTHS } = require('../utils/dateUtils');
const { openScreen, readAllPages } = require('../utils/hqScreens');
const logger = require('../utils/logger');

/**
 * Change request #14 (2026-10-19 release): the audit trail shows a
 * receipt's complete movement / history.
 *
 * Confirmed live 2026-10-19: "Audit Trails" (renamed from "Audit Log") logs
 * receipt-level actions — e.g. "Pre Declaration match", "Post declaration",
 * "Payment confirmed", "Exception resolved" — with the Receipt ID in Details,
 * and its "Search actor, action, receipt…" box filters by Receipt ID.
 *
 * Read-only. Takes the receipts currently in the Cash Inflow Tracker (last
 * 365 days), looks each one up in Audit Trails, and on the receipt with the
 * richest history asserts:
 *   - searching by Receipt ID returns only entries for that receipt
 *   - there is more than one entry and more than one distinct action (a
 *     movement history, not a single creation event)
 *   - every entry has a timestamp, actor and action
 *   - entries are newest-first
 *
 * Env: AUDIT_HISTORY_RECEIPT to pin the receipt instead of auto-picking.
 * AUDIT_HISTORY_SAMPLE (default 10) caps how many receipts are looked up.
 */

const PINNED = process.env.AUDIT_HISTORY_RECEIPT || '';
const SAMPLE = Number(process.env.AUDIT_HISTORY_SAMPLE) || 10;
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

function parseAuditTimestamp(text) {
  const m = String(text || '').match(/^(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  if (!m) return null;
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5])) - SGT_OFFSET_MS);
}

test.describe('Audit Trails - Receipt Movement History', () => {
  test('validates a receipt\'s complete movement history is searchable in Audit Trails', async ({ pages }) => {
    pages.page.setDefaultTimeout(45000);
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

    // ---- candidate receipts ----
    let candidates = [];
    if (PINNED) {
      candidates = [PINNED];
    } else {
      // Seen live 2026-12-04: the newest tracker receipts only carry "Edit" entries, so first take the
      // receipts that Audit Trails itself shows with the most distinct actions.
      await openScreen(pages.page, '/audit', { days: 365 });
      const entries = await readAllPages(pages.page, 10).catch(() => []);
      const actionsById = new Map();
      for (const e of entries) {
        for (const id of new Set(Object.values(e).join(' ').match(/RCT-[0-9a-f-]{36}/gi) || [])) {
          if (!actionsById.has(id)) actionsById.set(id, new Set());
          actionsById.get(id).add(e.Action);
        }
      }
      candidates = [...actionsById].filter(([, a]) => a.size > 1).sort((a, b) => b[1].size - a[1].size).map(([id]) => id).slice(0, 3);
    }
    if (!PINNED && !candidates.length) {
      await openScreen(pages.page, '/tracker', { days: 365 });
      const rows = await readAllPages(pages.page, 10); // the newest 200 receipts — more trips the 300 requests / minute limit
      // Seen live 2026-12-01: an Auto Matched receipt's only entry is "Payment confirmed"; a Manual
      // Matched one went through an exception and an approval, so look those up first.
      const rank = (r) => (/^manual matched$/i.test(r.Category) ? 0 : /^exceptions?$/i.test(r.Category) ? 1 : 2);
      candidates = rows.filter((r) => r['Receipt ID']).sort((a, b) => rank(a) - rank(b)).map((r) => r['Receipt ID']).slice(0, SAMPLE);
    }
    assert.ok(candidates.length > 0, 'No receipts to look up.');
    logger.info(`Looking up ${candidates.length} receipt(s) in Audit Trails.`);

    // ---- look each up ----
    // openScreen waits out the "Too many requests" page the tracker read above can trigger.
    await openScreen(pages.page, '/audit', { days: 365 });
    await pages.auditLog.expectLoaded();
    const histories = [];
    for (const id of candidates) {
      await pages.auditLog.search(id);
      let rows = await pages.auditLog.getRowsData();
      // Seen live 2026-12-04: once the 300 requests / minute limit is hit the search comes back
      // empty within a second; pause and look the receipt up once more before counting it as empty.
      if (!rows.length) {
        await pages.page.waitForTimeout(15000);
        await pages.auditLog.search(id);
        rows = await pages.auditLog.getRowsData();
      }
      histories.push({ id, rows });
      logger.info(`  ${id}: ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`);
    }
    // Richest = most distinct actions first (seen 2026-12-04: the longest history was four
    // "Sent query" reminders), then most entries.
    const distinct = (h) => new Set(h.rows.map((r) => r.Action)).size;
    histories.sort((a, b) => distinct(b) - distinct(a) || b.rows.length - a.rows.length);
    const best = histories[0];
    logger.step(`Receipt with the richest history: ${best.id} (${best.rows.length} entries)`);
    best.rows.forEach((r) => logger.info(`  ${r.Timestamp} | ${r.Actor} | ${r.Action} | ${r.Details}`));

    await check(`Searching "${best.id}" returns only entries that reference that receipt`, () => {
      const stray = best.rows.filter((r) => !Object.values(r).some((v) => String(v).includes(best.id)));
      assert.strictEqual(stray.length, 0, `${stray.length} entr(ies) don't mention ${best.id}: ${stray.map((r) => `${r.Action} | ${r.Details}`).join('; ')}`);
    });

    await check(`${best.id} has a movement history (more than one entry and more than one distinct action)`, () => {
      const actions = [...new Set(best.rows.map((r) => r.Action))];
      assert.ok(best.rows.length > 1 && actions.length > 1, `${best.rows.length} entr(ies), action(s): ${JSON.stringify(actions)}.`);
    });

    await check('Every history entry has a parseable timestamp, an actor and an action', () => {
      const bad = best.rows.filter((r) => !parseAuditTimestamp(r.Timestamp) || !String(r.Actor || '').trim() || !String(r.Action || '').trim());
      assert.strictEqual(bad.length, 0, `Incomplete entries: ${JSON.stringify(bad)}`);
    });

    await check('History entries are newest-first', () => {
      const times = best.rows.map((r) => parseAuditTimestamp(r.Timestamp)).filter(Boolean).map((d) => d.getTime());
      for (let i = 1; i < times.length; i++) assert.ok(times[i - 1] >= times[i], `Entry ${i} (${best.rows[i].Timestamp}) is newer than entry ${i - 1} (${best.rows[i - 1].Timestamp}).`);
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  });
});

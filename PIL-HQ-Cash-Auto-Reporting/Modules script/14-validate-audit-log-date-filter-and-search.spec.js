const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const logger = require('../utils/logger');
const { MONTHS } = require('../utils/dateUtils');

/**
 * Validates the Audit Log screen's date-range filter (multiple windows,
 * one by one), its Apply button, and its combined "Search actor, action…"
 * box.
 *
 * Re-confirmed live 2026-10-19: every page's date inputs, this one included,
 * now commit DD/Mon/YYYY ("19/Oct/2026") and row timestamps render as
 * "16/Oct/2026 20:30". This spec keeps its own SGT-anchored helpers (see
 * below); their parsers accept either a month name or a numeric month.
 *
 * Window list: pass days-back values as CLI args when invoking Playwright
 * directly (e.g. `npx playwright test 14-validate-audit-log-date-filter-and-search.spec.js -- 0 1 7 30 90`)
 * — defaults to 0, 1, 7, 30, 90 if none are given (0 = today only).
 *
 * Ported from the standalone validate-audit-log-date-filter-and-search.js
 * script into a real test.describe()/test() so this module's PASS/FAIL
 * shows up in the scheduler's Excel report the same way every other module
 * does — the standalone version used its own chromium.launch()/session
 * management, bypassing the test runner entirely, which is why Playwright
 * always reported "No tests found" for it.
 */
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

async function freshAuditLog(pages) {
  await pages.dashboard.gotoArModule();
  await pages.dashboard.goToAuditLog();
  await pages.auditLog.expectLoaded();
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Confirmed live 2026-08-25: every timestamp this app displays — including
// its date-filter's own "today" default — is Southeast Asia time (UTC+8),
// regardless of what timezone the machine running this spec is in.
// Comparing those numbers against a local-timezone `new Date(y,m,d,h,min)`
// silently introduces whatever offset separates the two (2.5h against IST
// here). All date/time math below is anchored to UTC+8 explicitly instead
// of the running machine's local timezone, so "today" always means the
// same calendar day the app itself means by it.
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Month field as rendered by the app — "Oct" (current, 2026-10-19) or "10" (older builds) — to a 0-based index. */
function monthIndex(mm) {
  return /^\d+$/.test(mm) ? Number(mm) - 1 : MONTHS.findIndex((m) => m.toLowerCase() === mm.toLowerCase());
}

function sgtNow() {
  return new Date(Date.now() + SGT_OFFSET_MS); // read back via getUTC* to get SGT wall-clock fields
}

/** DD/Mon/YYYY (the app's picker format, re-confirmed 2026-10-19), `daysAgo` SGT calendar days before the app's own "today". */
function dateStrSlash(daysAgo) {
  const d = sgtNow();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return `${pad(d.getUTCDate())}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

/** "24/08/2026" -> Date (date-only, SGT calendar day, comparable to parseRowTimestamp's output) */
function parseFilterDateSlash(text) {
  const m = text.match(/^(\d{2})\/(\d{2}|[A-Za-z]{3})\/(\d{4})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY (or DD/MM/YYYY) filter date.`);
  const [, dd, mm, yyyy] = m;
  return new Date(Date.UTC(Number(yyyy), monthIndex(mm), Number(dd)));
}

/** "25/08/2026 00:02" (SGT, as displayed) -> a real, timezone-correct Date. */
function parseRowTimestamp(text) {
  const m = text.match(/^(\d{2})\/(\d{2}|[A-Za-z]{3})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY HH:mm row timestamp.`);
  const [, dd, mm, yyyy, hh, min] = m;
  return new Date(Date.UTC(Number(yyyy), monthIndex(mm), Number(dd), Number(hh), Number(min)) - SGT_OFFSET_MS);
}

/** Truncates an absolute Date down to the SGT calendar day it falls on (as a UTC-midnight marker, comparable to parseFilterDateSlash's output). */
function sgtDateOnly(d) {
  const shifted = new Date(d.getTime() + SGT_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

function rowKey(row) {
  return `${row.Timestamp}|${row.Actor}|${row.Action}|${row.Details}`;
}

function padCell(text, width) {
  const s = String(text);
  return s + ' '.repeat(Math.max(0, width - s.length));
}

test.describe('Audit Log - Date Filter and Search', () => {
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

  test('validates the Audit Log date-range filter and actor/action search', async ({ pages }) => {
    // ================= DATE RANGE SWEEP =================
    logger.step('AUDIT LOG — DATE RANGE SWEEP');
    const snapshots = [];

    for (const daysBack of daysBackList) {
      const fromDate = dateStrSlash(daysBack);
      const toDate = dateStrSlash(0);
      await freshAuditLog(pages);

      await check(`Window "${fromDate} to ${toDate}" (${daysBack}d back) applies and every visible row's Timestamp falls inside it`, async () => {
        await pages.auditLog.applyDateFilter(fromDate, toDate);
        const rows = await pages.auditLog.getRowsData();
        const fromBound = parseFilterDateSlash(fromDate);
        const toBound = parseFilterDateSlash(toDate);
        snapshots.push({ daysBack, fromDate, toDate, rowCount: rows.length, keys: new Set(rows.map(rowKey)) });

        for (const row of rows) {
          const ts = sgtDateOnly(parseRowTimestamp(row.Timestamp));
          assert.ok(ts >= fromBound && ts <= toBound, `Row "${row.Action}" Timestamp "${row.Timestamp}" falls outside the selected range ${fromDate}..${toDate}.`);
        }
      });
    }

    if (snapshots.length > 0) {
      logger.info('--- Row count across windows ---');
      logger.info(padCell('Window', 24) + 'Row count');
      snapshots.forEach((s) => logger.info(padCell(`${s.daysBack}d (${s.fromDate}..${s.toDate})`, 24) + s.rowCount));

      for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];
        await check(`Row count is non-decreasing: ${prev.daysBack}d (${prev.rowCount}) -> ${cur.daysBack}d (${cur.rowCount})`, async () => {
          assert.ok(cur.rowCount >= prev.rowCount, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED row count (${prev.rowCount} -> ${cur.rowCount}).`);
        });
        await check(`Every row from the ${prev.daysBack}d window still appears in the ${cur.daysBack}d window (subset containment)`, async () => {
          const missing = [...prev.keys].filter((k) => !cur.keys.has(k));
          assert.strictEqual(missing.length, 0, `${missing.length} row(s) visible under ${prev.daysBack}d vanished under ${cur.daysBack}d: ${missing.join(', ')}`);
        });
      }
    }

    // ================= SEARCH =================
    logger.step('SEARCH "actor, action"');
    await freshAuditLog(pages);
    await pages.auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
    const baselineRows = await pages.auditLog.getRowsData();
    assert.ok(baselineRows.length > 0, 'No audit log rows in the last 90 days — cannot pick real search terms from it.');

    const actorTerm = baselineRows[0].Actor;
    await check(`Search by Actor ("${actorTerm}") returns only matching rows`, async () => {
      await pages.auditLog.search(actorTerm);
      const rows = await pages.auditLog.getRowsData();
      assert.ok(rows.length > 0, `Search for Actor "${actorTerm}" (read directly from the grid) returned zero rows.`);
      for (const row of rows) {
        const haystack = `${row.Actor} ${row.Action}`.toLowerCase();
        assert.ok(haystack.includes(actorTerm.toLowerCase()), `Row (Actor="${row.Actor}", Action="${row.Action}") does not contain "${actorTerm}".`);
      }
    });

    const actionTerm = baselineRows.find((r) => r.Action && r.Action !== actorTerm)?.Action || baselineRows[0].Action;
    await check(`Search by Action ("${actionTerm}") returns only matching rows`, async () => {
      await freshAuditLog(pages);
      await pages.auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
      await pages.auditLog.search(actionTerm);
      const rows = await pages.auditLog.getRowsData();
      assert.ok(rows.length > 0, `Search for Action "${actionTerm}" returned zero rows.`);
      for (const row of rows) {
        const haystack = `${row.Actor} ${row.Action}`.toLowerCase();
        assert.ok(haystack.includes(actionTerm.toLowerCase()), `Row (Actor="${row.Actor}", Action="${row.Action}") does not contain "${actionTerm}".`);
      }
    });

    await check('NEGATIVE — search with a non-existent term returns zero rows, no crash', async () => {
      await freshAuditLog(pages);
      await pages.auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
      await pages.auditLog.search('ZZZ_NO_SUCH_ACTION_999');
      const rows = await pages.auditLog.getRowsData();
      assert.strictEqual(rows.length, 0, `Expected zero rows for a nonsense search term, got ${rows.length}.`);
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }
  });
});

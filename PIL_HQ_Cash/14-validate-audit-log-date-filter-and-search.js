const assert = require('assert');
const { chromium } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { AuditLogPage } = require('./pages/AuditLogPage');
const { BasePage } = require('./pages/BasePage');
const { createApCheck } = require('./utils/actionPointCheck');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Validates the Audit Log screen's date-range filter (multiple windows,
 * one by one), its Apply button, and its combined "Search actor, action…"
 * box.
 *
 * Confirmed live 2026-08-25: this page's date inputs commit DD/MM/YYYY
 * (slashes), unlike Dashboard/Cash Inflow Tracker/GFS Receipt Upload's
 * DD-MM-YYYY (hyphens) — so this script owns its own slash-format date
 * helpers rather than reusing utils/dateUtils.js, which would silently fail
 * to commit here (the same class of bug dateUtils.js itself warns about,
 * just the opposite format).
 *
 * Run with: node validate-audit-log-date-filter-and-search.js [daysBack...]
 *   Defaults to 0, 1, 7, 30, 90 if no arguments are given (0 = today only).
 * Requires a captured session (npm run auth:login).
 */
const argWindows = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
const daysBackList = argWindows.length ? argWindows : [0, 1, 7, 30, 90];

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

async function freshAuditLog(page, auditLog) {
  // One slow Audit Trails load (heading not shown within 20s, seen 2026-10-26)
  // is retried once before failing.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const base = new BasePage(page);
      await base.goToAuditLog();
      await auditLog.expectLoaded();
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      console.log(`      (Audit Trails did not load: ${error.message.split('\n')[0]} — retrying)`);
    }
  }
}

function pad(n) {
  return String(n).padStart(2, '0');
}

// Confirmed live 2026-08-25: every timestamp this app displays — including
// its date-filter's own "today" default — is Southeast Asia time (UTC+8),
// regardless of what timezone the machine running this script is in.
// Comparing those numbers against a local-timezone `new Date(y,m,d,h,min)`
// silently introduces whatever offset separates the two (2.5h against IST
// here). All date/time math below is anchored to UTC+8 explicitly instead
// of the running machine's local timezone, so "today" always means the
// same calendar day the app itself means by it.
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

// The app shows dates as DD/Mon/YYYY ("21/Oct/2026", confirmed live
// 2026-10-22); older builds used DD/MM/YYYY. Fill with the current format
// and parse either, so a format change shows up as a clear failure.
const MONTHS_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function monthIndex(token) {
  return /^\d+$/.test(token) ? Number(token) - 1 : MONTHS_ABBR.findIndex((m) => m.toLowerCase() === token.toLowerCase());
}

function sgtNow() {
  return new Date(Date.now() + SGT_OFFSET_MS); // read back via getUTC* to get SGT wall-clock fields
}

/** DD/Mon/YYYY, `daysAgo` SGT calendar days before the app's own "today". */
function dateStrSlash(daysAgo) {
  const d = sgtNow();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return `${pad(d.getUTCDate())}/${MONTHS_ABBR[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

/** "24/08/2026" -> Date (date-only, SGT calendar day, comparable to parseRowTimestamp's output) */
function parseFilterDateSlash(text) {
  const m = text.match(/^(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY filter date.`);
  const [, dd, mon, yyyy] = m;
  return new Date(Date.UTC(Number(yyyy), monthIndex(mon), Number(dd)));
}

/** "25/08/2026 00:02" (SGT, as displayed) -> a real, timezone-correct Date. */
function parseRowTimestamp(text) {
  const m = text.match(/^(\d{2})\/([A-Za-z]{3}|\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  assert.ok(m, `"${text}" does not look like a DD/Mon/YYYY HH:mm row timestamp.`);
  const [, dd, mon, yyyy, hh, min] = m;
  return new Date(Date.UTC(Number(yyyy), monthIndex(mon), Number(dd), Number(hh), Number(min)) - SGT_OFFSET_MS);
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

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const auditLog = new AuditLogPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    // ================= DATE RANGE SWEEP =================
    console.log('\n=== AUDIT LOG — DATE RANGE SWEEP ===');
    const snapshots = [];

    for (const daysBack of daysBackList) {
      const fromDate = dateStrSlash(daysBack);
      const toDate = dateStrSlash(0);
      await freshAuditLog(page, auditLog);

      await track(`Window "${fromDate} to ${toDate}" (${daysBack}d back) applies and every visible row's Timestamp falls inside it`, async () => {
        await auditLog.applyDateFilter(fromDate, toDate);
        const rows = await auditLog.getRowsData();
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
      console.log('\n--- Row count across windows ---');
      console.log(padCell('Window', 24) + 'Row count');
      snapshots.forEach((s) => console.log(padCell(`${s.daysBack}d (${s.fromDate}..${s.toDate})`, 24) + s.rowCount));
      console.log();

      for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];
        await track(`Row count is non-decreasing: ${prev.daysBack}d (${prev.rowCount}) -> ${cur.daysBack}d (${cur.rowCount})`, async () => {
          assert.ok(cur.rowCount >= prev.rowCount, `Widening the window from ${prev.daysBack}d to ${cur.daysBack}d back DECREASED row count (${prev.rowCount} -> ${cur.rowCount}).`);
        });
        await track(`Every row from the ${prev.daysBack}d window still appears in the ${cur.daysBack}d window (subset containment)`, async () => {
          const missing = [...prev.keys].filter((k) => !cur.keys.has(k));
          assert.strictEqual(missing.length, 0, `${missing.length} row(s) visible under ${prev.daysBack}d vanished under ${cur.daysBack}d: ${missing.join(', ')}`);
        });
      }
    }

    // ================= SEARCH =================
    console.log('\n=== SEARCH "actor, action" ===');
    await freshAuditLog(page, auditLog);
    await auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
    const baselineRows = await auditLog.getRowsData();
    assert.ok(baselineRows.length > 0, 'No audit log rows in the last 90 days — cannot pick real search terms from it.');

    const actorTerm = baselineRows[0].Actor;
    await track(`Search by Actor ("${actorTerm}") returns only matching rows`, async () => {
      await auditLog.search(actorTerm);
      const rows = await auditLog.getRowsData();
      assert.ok(rows.length > 0, `Search for Actor "${actorTerm}" (read directly from the grid) returned zero rows.`);
      for (const row of rows) {
        const haystack = `${row.Actor} ${row.Action}`.toLowerCase();
        assert.ok(haystack.includes(actorTerm.toLowerCase()), `Row (Actor="${row.Actor}", Action="${row.Action}") does not contain "${actorTerm}".`);
      }
    });

    const actionTerm = baselineRows.find((r) => r.Action && r.Action !== actorTerm)?.Action || baselineRows[0].Action;
    await track(`Search by Action ("${actionTerm}") returns only matching rows`, async () => {
      await freshAuditLog(page, auditLog);
      await auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
      await auditLog.search(actionTerm);
      const rows = await auditLog.getRowsData();
      assert.ok(rows.length > 0, `Search for Action "${actionTerm}" returned zero rows.`);
      for (const row of rows) {
        const haystack = `${row.Actor} ${row.Action}`.toLowerCase();
        assert.ok(haystack.includes(actionTerm.toLowerCase()), `Row (Actor="${row.Actor}", Action="${row.Action}") does not contain "${actionTerm}".`);
      }
    });

    await track('NEGATIVE — search with a non-existent term returns zero rows, no crash', async () => {
      await freshAuditLog(page, auditLog);
      await auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
      await auditLog.search('ZZZ_NO_SUCH_ACTION_999');
      const rows = await auditLog.getRowsData();
      assert.strictEqual(rows.length, 0, `Expected zero rows for a nonsense search term, got ${rows.length}.`);
    });

    // ================= ACTION POINTS (27-Oct-2026) =================
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    await freshAuditLog(page, auditLog);
    await auditLog.applyDateFilter(dateStrSlash(90), dateStrSlash(0));
    // Every row in the window (20 per page) plus the file names behind each
    // "N attachments received" entry (the entry expands to list the files).
    const auditRows = [];
    const attachmentEntries = [];
    for (let p = 0; p < 30; p++) {
      const rows = await auditLog.getRowsData();
      auditRows.push(...rows);
      const btns = page.getByRole('button', { name: /attachments? received/i });
      const n = await btns.count();
      for (let i = 0; i < n && attachmentEntries.length < 10; i++) {
        const btn = btns.nth(i);
        const label = (await btn.innerText()).trim();
        await btn.click();
        await page.waitForTimeout(1000);
        const pop = page.locator('.ant-popover:not(.ant-popover-hidden), .ant-modal, [role=dialog], .ant-collapse-content-active').last();
        const popText = (await pop.isVisible().catch(() => false)) ? await pop.innerText() : await btn.locator('xpath=ancestor::td[1]').innerText();
        const files = [...new Set(popText.split(/\n+/).map((t) => t.trim()).filter((t) => /\.(xlsx?|csv|pdf|txt|xml)$/i.test(t)))];
        attachmentEntries.push({ label, stated: Number((label.match(/(\d+)/) || [])[1]), files });
        await page.keyboard.press('Escape');
        if (/^(true)$/.test(String(await btn.getAttribute('aria-expanded')))) await btn.click();
      }
      const next = page.getByRole('button', { name: /next page|›/i }).last();
      if (!(await next.isVisible().catch(() => false)) || (await next.isDisabled().catch(() => true))) break;
      await next.click();
      await page.waitForTimeout(1500);
    }
    console.log(`      Audit rows in the last 90 days: ${auditRows.length}; attachment entries: ${attachmentEntries.map((e) => `"${e.label}" -> [${e.files.join(', ')}]`).join('; ') || 'none'}`);

    // AP-01: the attachment count shown is the number of files actually received.
    if (attachmentEntries.length) {
      for (const e of attachmentEntries) {
        await apCheck(`AP-01: "${e.label}" lists exactly ${e.stated} file(s)`, async () => {
          assert.strictEqual(e.files.length, e.stated, `Count says ${e.stated}, files listed: ${e.files.length} [${e.files.join(', ')}].`);
        });
      }
    } else {
      apCheck.skip('AP-01: attachment count matches the files received', 'no "attachments received" entries in the last 90 days');
    }

    const haystack = [...auditRows.map((r) => `${r.Action} ${r.Details}`), ...attachmentEntries.flatMap((e) => e.files)].join('\n');
    // AP-08: Audit Trails show whether statements and attachments were received AND processed.
    await apCheck('AP-08: bank statement entries show whether processing succeeded (processed / failed status)', async () => {
      const stmt = auditRows.filter((r) => /bank statement|statement sync/i.test(`${r.Action} ${r.Details}`));
      assert.ok(stmt.length > 0, 'No bank statement entries in the last 90 days.');
      const withStatus = stmt.filter((r) => /process|success|fail|error|ingest|complete/i.test(`${r.Action} ${r.Details}`));
      assert.strictEqual(withStatus.length, stmt.length, `${stmt.length - withStatus.length} of ${stmt.length} bank statement entr(ies) only say "${stmt[0].Details}" — no processed/failed status.`);
    });
    await apCheck('AP-08/28: receipt of interim bank statements is recorded in Audit Trails', async () => {
      assert.match(haystack, /interim/i, 'No Audit Trails entry mentions an interim statement in the last 90 days.');
    });

    // AP-21: every expected template is received, processed and counted. The suite seeds
    // five of the seven templates (send-seed-emails.js), so those five are checked.
    const templates = [
      ['Bank statement', /bank statement|statement sync|dbs|scb/i],
      ['Interim bank statement', /interim/i],
      ['Pre-declaration', /pre[- ]?declaration/i],
      ['AR ageing report', /age?ing/i],
      ['Agent / Agency master file', /agent|agency/i],
    ];
    for (const [name, re] of templates) {
      await apCheck(`AP-21: Audit Trails record the "${name}" template as received`, async () => {
        assert.match(haystack, re, `No Audit Trails entry or received file for "${name}" in the last 90 days.`);
      });
    }
    if (apCheck.failed()) allPassed = false;

    console.log(allPassed ? '\nAll Audit Log validations passed.' : '\nSome checks failed — see FAIL lines above.');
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

const assert = require('assert');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { today, daysAgo } = require('./utils/dateUtils');
const { CashInflowTrackerPage } = require('./pages/CashInflowTrackerPage');
const path = require('path');
const fs = require('fs');
const ExcelJS = require('exceljs');
const { createApCheck } = require('./utils/actionPointCheck');
const { parseArAgeing } = require('./testData/positiveFlowSource');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Validates Cash Inflow Tracker's Search (by Customer/Entity, Invoice, and
 * BL Number, plus a negative no-match case) and its six quick-filter chips.
 *
 * The underlying dataset is live and grows between calls (confirmed
 * 2026-08-19 — row counts drifted across sequential checks within the same
 * investigation), so this script deliberately validates ROW-LEVEL
 * PROPERTIES ("does every visible row satisfy the filter's criterion?")
 * rather than hardcoded row counts, which would be flaky by construction.
 * Each filter/search case reloads the tracker fresh to avoid state bleed
 * between independent checks.
 *
 * Reuses the real framework's CashInflowTrackerPage.
 *
 * Run with: node validate-cash-inflow-tracker-search-and-filters.js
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

// Agency Master (agent file) and AR ageing used by the action-point checks.
const AGENT_MASTER_FILE = path.resolve(process.cwd(), process.env.AGENT_MASTER_FILE || 'Agent Mapping - Ramya File 1.xlsx');
const AR_AGEING_FILE = path.resolve(process.cwd(), process.env.POSITIVE_FLOW_AR_AGEING_FILE || '7. AR ageing (4).xlsx');
const isBlankCell = (v) => /^(|-|—|0)$/.test(String(v || '').trim());
const normName = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Remitter names from the Agency Master's "From Bank Statement – Remitter Information" column. */
async function readAgencyRemitters(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const names = new Set();
  for (const sheet of wb.worksheets) {
    let col = 0;
    sheet.getRow(1).eachCell((c, i) => { if (/remitter/i.test(String(c.text))) col = i; });
    if (!col) continue;
    for (let r = 2; r <= sheet.rowCount; r++) {
      const n = normName(sheet.getRow(r).getCell(col).text);
      if (n) names.add(n);
    }
  }
  return names;
}

/** Every tracker row in the current filter, across all pages ("›" pager). */
async function readAllTrackerRows(page, tracker) {
  const rows = [];
  for (let i = 0; i < 50; i++) {
    rows.push(...(await tracker.getRowsData()));
    const next = page.getByRole('button', { name: /next page|›/i }).last();
    if (!(await next.isVisible().catch(() => false)) || (await next.isDisabled().catch(() => true))) break;
    await next.click();
    await page.waitForTimeout(1500);
  }
  return rows;
}

async function freshTracker(page, tracker) {
  await page.goto(TRACKER_URL, { waitUntil: 'networkidle', timeout: 30000 });
  await tracker.expectLoaded();
  // The tracker opens on a yesterday-today window, which is empty on days
  // without a bank statement (seen 2026-10-26) — widen to the last 90 days.
  await tracker.applyDateFilter(daysAgo(90), today());
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { context, page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const tracker = new CashInflowTrackerPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    // ================= SEARCH =================
    console.log('\n=== SEARCH ===');
    await freshTracker(page, tracker);
    const baselineRows = await tracker.getRowsData();
    assert.ok(baselineRows.length > 0, 'Tracker has zero rows — cannot pick real search terms from it.');

    // Pick real, currently-live values to search for rather than hardcoding
    // stale ones — the dataset grows/changes between runs.
    // SUPERSEDED — re-confirmed live 2026-09-17: the "blank" placeholder in
    // the Invoice/BLNumber columns is a plain hyphen "-", not the em-dash
    // "—" used elsewhere (e.g. Variance) — checking only "—" let a blank
    // "-" row through as if it had a real value.
    const isBlank = (v) => !v || v === '—' || v === '-';
    const customerRow = baselineRows.find((r) => r.Entity && r.Entity !== 'UNKNOWN');
    const invoiceRow = baselineRows.find((r) => !isBlank(r['Invoice']));
    const blRow = baselineRows.find((r) => !isBlank(r['BL Number']));

    if (customerRow) {
      const term = customerRow.Entity;
      await track(`Search by Customer/Entity ("${term}") returns only matching rows`, async () => {
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        assert.ok(rows.length > 0, `Search for "${term}" (a value read directly from the grid) returned zero rows.`);
        for (const row of rows) {
          const haystack = Object.values(row).join(' ').toLowerCase();
          assert.ok(haystack.includes(term.toLowerCase()), `Row "${row['Receipt ID']}" does not contain "${term}": ${JSON.stringify(row)}`);
        }
      });
    } else {
      console.log('SKIP: Search by Customer/Entity — no row with a non-UNKNOWN Entity currently exists.');
    }

    if (invoiceRow) {
      const term = invoiceRow['Invoice'];
      await track(`Search by Invoice ("${term}") returns only matching rows`, async () => {
        await freshTracker(page, tracker);
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        assert.ok(rows.length > 0, `Search for invoice "${term}" returned zero rows.`);
        for (const row of rows) {
          // The search matches Invoice OR BL Number (same reference can sit in either column).
          assert.ok(`${row['Invoice']} ${row['BL Number']}`.includes(term), `Row "${row['Receipt ID']}" (Invoice "${row['Invoice']}", BL "${row['BL Number']}") does not contain "${term}".`);
        }
      });
    } else {
      console.log('SKIP: Search by Invoice — no row with a non-blank Invoice currently exists.');
    }

    if (blRow) {
      const term = blRow['BL Number'];
      await track(`Search by BL Number ("${term}") returns only matching rows`, async () => {
        await freshTracker(page, tracker);
        await tracker.search(term);
        const rows = await tracker.getRowsData();
        assert.ok(rows.length > 0, `Search for BL number "${term}" returned zero rows.`);
        for (const row of rows) {
          // The search matches Invoice OR BL Number (same reference can sit in either column).
          assert.ok(`${row['Invoice']} ${row['BL Number']}`.includes(term), `Row "${row['Receipt ID']}" (Invoice "${row['Invoice']}", BL "${row['BL Number']}") does not contain "${term}".`);
        }
      });
    } else {
      console.log('SKIP: Search by BL Number — no row with a non-blank BL number currently exists.');
    }

    // Negative: nonsense search term should yield an empty, non-crashing result.
    await track('NEGATIVE — search with a non-existent term returns zero rows, no crash', async () => {
      await freshTracker(page, tracker);
      await tracker.search('ZZZ_NO_SUCH_RECEIPT_999');
      const rows = await tracker.getRowsData();
      assert.strictEqual(rows.length, 0, `Expected zero rows for a nonsense search term, got ${rows.length}.`);
    });

    // ================= FILTERS =================
    console.log('\n=== FILTERS ===');

    // 18-Nov-2026: the chips (HQ only / Matched / Exception / Multi invoice / NAR / UnIdentified) were
    // replaced by four category tiles that filter on "Receipt Status"; the match status is the
    // "Category" column (Auto Matched / Manual Matched / Exceptions).
    await track('The old quick-filter chips are gone (replaced by the category tiles)', async () => {
      await freshTracker(page, tracker);
      const old = [];
      for (const name of [/^hq only$/i, /^matched$/i, /^exception$/i, /^multi invoice$/i, /^nar$/i, /^unidentified$/i]) {
        if (await page.getByRole('button', { name }).count()) old.push(String(name));
      }
      assert.strictEqual(old.length, 0, `Old chip(s) still shown: ${old.join(', ')}`);
    });

    for (const tile of tracker.categoryTiles) {
      await track(`"${tile}" tile — every visible row's Receipt Status is ${tile}`, async () => {
        await freshTracker(page, tracker);
        assert.strictEqual(await tracker.categoryTile(tile).count(), 1, `No "${tile}" tile.`);
        await tracker.applyQuickFilter(tracker.categoryTile(tile));
        const rows = await tracker.getRowsData();
        if (rows.length === 0) {
          console.log(`      (0 rows currently in "${tile}" — nothing to verify positively, not treated as a failure.)`);
          return;
        }
        for (const row of rows) {
          assert.strictEqual(String(row['Receipt Status']).toLowerCase(), tile.toLowerCase(), `Row "${row['Receipt ID']}" has Receipt Status "${row['Receipt Status']}" under "${tile}".`);
        }
      });
    }

    await track('"Category" column holds the match status (Auto Matched / Manual Matched / Exceptions)', async () => {
      await freshTracker(page, tracker);
      const rows = await tracker.getRowsData();
      assert.ok(rows.length > 0, 'No tracker rows to check.');
      for (const row of rows) {
        assert.match(row.Category || '', /^(auto matched|manual matched|exceptions?|completed)$/i, `Row "${row['Receipt ID']}" has Category "${row.Category}".`);
      }
    });

    // "Credit Only" was removed from the chips (2026-09-17) because the
    // tracker itself now lists credit lines only ("Credits with a receipt
    // amount greater than zero appear here", 2026-10-21) — verify that
    // instead of skipping.
    await track('"Credit only" filter is gone because the tracker lists credit lines only (every Receipt Amount > 0)', async () => {
      await freshTracker(page, tracker);
      assert.strictEqual(await page.getByRole('button', { name: /^credit only$/i }).count(), 0, 'A "Credit only" chip is shown again.');
      const rows = await tracker.getRowsData();
      const nonCredit = rows.filter((r) => !(Number(String(r['Receipt Amount'] || '').replace(/[^\d.-]/g, '')) > 0));
      assert.strictEqual(nonCredit.length, 0, `Rows without a positive Receipt Amount: ${nonCredit.map((r) => `${r['Receipt ID']} "${r['Receipt Amount']}"`).join(', ')}`);
    });

    // ================= ACTION POINTS (27-Oct-2026) =================
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    await freshTracker(page, tracker);
    const allRows = await readAllTrackerRows(page, tracker);
    console.log(`      Tracker rows in the last 90 days: ${allRows.length}`);

    // AP-03 / AP-24: Non-AR only when the remitter matches the Agency Master.
    if (fs.existsSync(AGENT_MASTER_FILE)) {
      const agency = await readAgencyRemitters(AGENT_MASTER_FILE);
      const inAgency = (r) => { const n = normName(r['Name of Customer']); return !!n && [...agency].some((a) => a === n || a.includes(n) || n.includes(a)); };
      const nonAr = allRows.filter((r) => /^(non[- ]?ar|nar)$/i.test((r.Category || '').trim()));
      await apCheck(`AP-03/24: every Non-AR receipt's remitter matches the Agency Master (${nonAr.length} Non-AR row(s), ${agency.size} agency remitters)`, async () => {
        const bad = nonAr.filter((r) => !inAgency(r));
        assert.strictEqual(bad.length, 0, `Non-AR without an Agency Master match: ${bad.map((r) => `${r['Receipt ID']} "${r['Name of Customer']}"`).join(', ')}`);
      });
    } else {
      apCheck.skip('AP-03/24: Non-AR receipts match the Agency Master', `Agency Master file not found: ${AGENT_MASTER_FILE}`);
    }

    // AP-05 / AP-25: no invoice, BL, customer or agency match -> "Unidentified", routed to exceptions.
    const unmatched = allRows.filter((r) => isBlankCell(r.Invoice) && isBlankCell(r['BL Number']) && isBlankCell(r['Name of Customer']) && !/match/i.test(r.Status || ''));
    await apCheck(`AP-05/25: receipts with no invoice, BL or customer/agency match are classified "Unidentified" (${unmatched.length} such row(s))`, async () => {
      if (!unmatched.length) return;
      const bad = unmatched.filter((r) => !/unidentified/i.test(r.Category || ''));
      assert.strictEqual(bad.length, 0, `Category is not "Unidentified" for: ${bad.map((r) => `${r['Receipt ID']} (Category "${r.Category}", customer "${r['Name of Customer']}")`).join(', ')}`);
    });
    await apCheck('AP-05/25: "Unidentified" receipts are routed to exceptions (Status = Exception)', async () => {
      const bad = allRows.filter((r) => /unidentified/i.test(r.Category || '') && !/exception/i.test(r.Status || ''));
      assert.strictEqual(bad.length, 0, `Unidentified but not in exceptions: ${bad.map((r) => `${r['Receipt ID']} (${r.Status})`).join(', ')}`);
    });

    // AP-07 / AP-26: the same bank transaction never appears twice.
    await apCheck('AP-07/26: no duplicate transactions in the tracker (same account, statement date, amount, customer, invoice and BL)', async () => {
      const seen = {};
      for (const r of allRows) {
        const k = [r['Bank Acc No'], r['Bank Statement Date'], r['Receipt Amount'], r['Name of Customer'], r.Invoice, r['BL Number']].join(' | ');
        (seen[k] = seen[k] || []).push(r['Receipt ID']);
      }
      const dups = Object.entries(seen).filter(([, ids]) => ids.length > 1);
      assert.strictEqual(dups.length, 0, `Duplicates: ${dups.map(([k, ids]) => `${ids.join(' + ')} [${k}]`).join('; ')}`);
    });

    // AP-11 / AP-27: an invoice entered in the inline edit is validated against the ageing
    // report immediately. Values are typed and then CANCELLED — Save is never clicked.
    await freshTracker(page, tracker);
    const firstEditable = tracker.gridRows.filter({ has: page.getByRole('button', { name: /^edit$/i }) }).first();
    if (await firstEditable.count()) {
      const editId = (await firstEditable.locator('td').first().innerText()).trim();
      // Anchor on the receipt ID: once Edit is clicked the row has no Edit button any more.
      const editRow = tracker.rowByReceiptId(editId);
      const originalInvoice = (await tracker.getRowsData()).find((r) => r['Receipt ID'] === editId)?.Invoice;
      const errorText = async () => {
        const msgs = page.locator('.ant-form-item-explain-error, .ant-message-error, .ant-notification-notice, [role=alert]').filter({ hasText: /\S/ });
        const texts = (await msgs.allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean);
        const inline = await editRow.getByText(/invalid|not found|does not exist|not in (the )?age?ing|unknown invoice/i).allInnerTexts().catch(() => []);
        return [...texts, ...inline].join(' | ');
      };
      const tryInvoice = async (value) => {
        await tracker.startRowEdit(editRow);
        const input = tracker.rowEditInput(editRow, 'Invoice');
        await input.fill(value);
        await input.press('Tab');
        await page.waitForTimeout(2000);
        const err = await errorText();
        const saveDisabled = await tracker.rowSaveButton(editRow).isDisabled().catch(() => false);
        await tracker.cancelRowEdit(editRow);
        return { err, saveDisabled };
      };
      await apCheck(`AP-11/27: an invalid invoice typed into Edit shows an error immediately (${editId}, edit cancelled)`, async () => {
        const { err, saveDisabled } = await tryInvoice('INVALID-AP11-000');
        assert.ok(err || saveDisabled, 'No validation error was shown and Save stayed enabled for invoice "INVALID-AP11-000".');
        console.log(`      Shown: "${err}"${saveDisabled ? ' (Save disabled)' : ''}`);
      });
      if (fs.existsSync(AR_AGEING_FILE)) {
        const ageing = await parseArAgeing(AR_AGEING_FILE);
        const valid = ageing.records.map((r) => r.invoiceReference).find((v) => /^[A-Z]{2}\d{5,}$/.test(v || ''));
        await apCheck(`AP-11/27: a valid ageing-report invoice ("${valid}") typed into Edit is accepted without an error (edit cancelled)`, async () => {
          const { err } = await tryInvoice(valid);
          assert.ok(!/invalid|not found|does not exist|unknown invoice/i.test(err), `Error shown for a valid invoice: "${err}"`);
        });
      }
      await apCheck(`AP-11/27: cancelling the edit leaves ${editId} unchanged`, async () => {
        await freshTracker(page, tracker);
        const after = (await readAllTrackerRows(page, tracker)).find((r) => r['Receipt ID'] === editId);
        assert.ok(after, `${editId} is no longer listed.`);
        assert.strictEqual(after.Invoice, originalInvoice, `Invoice changed from "${originalInvoice}" to "${after.Invoice}".`);
      });
    } else {
      apCheck.skip('AP-11/27: invoice validation in Edit', 'no editable (Exception) row in the last 90 days');
    }
    if (apCheck.failed()) allPassed = false;

    console.log(allPassed ? '\nAll checks passed.' : '\nSome checks failed — see FAIL lines above.');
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

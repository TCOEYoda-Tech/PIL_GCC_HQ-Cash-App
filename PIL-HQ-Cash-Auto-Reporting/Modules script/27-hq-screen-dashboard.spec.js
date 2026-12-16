const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { daysAgo, today } = require('../utils/dateUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, applyRange, readTable, readAllPages, recordCount, pickerDay, inDayRange } = require('../utils/hqScreens');
const { equalOrKnownGap } = require('../utils/knownDataGap');

/**
 * Screen-wise suite — Dashboard (workbook sheet "Dashboard", TC-DASH-001..019).
 *
 * KPI definitions come from the workbook notes. What the UI can prove
 * without the source email files is checked against the app's own other
 * screens for the same date window: Credit transactions == Cash Inflow
 * Tracker rows (it lists credits only), Identified == tracker rows in
 * Auto Matched / Manual Matched, Pending exceptions == the Exceptions page's
 * "All exceptions" count, and AR + Non-AR + UnIdentified (with / without
 * reference) == Credit transactions.
 *
 * 18-Nov release (re-confirmed live 2026-11-23): tiles Total bank
 * transactions, Credit transactions, Debits eliminated, AR receipts, Unapplied
 * Receipts, UnIdentified with reference, UnIdentified without reference,
 * Non-AR receipts, Identified receipts (was "Auto matched"), Exceptions
 * Cleared, Pending exceptions; the Agency tile and the status donut are gone
 * (donut replaced by the "AR receipts Categories" panel); Entity / Bank /
 * Currency multi-select filters at the top. CR-DASH-* cases cover the UAT
 * change requests (testcases/changeRequests.testcases.js).
 *
 * Re-confirmed live 2026-11-30: the "AR receipts Categories" panel lists
 * Identified receipts, Exceptions Cleared, Unapplied Receipts, OverPayment
 * Receipts, Short Payment Receipts, WHT Payment Receipts, Bank Charge Payment
 * Receipts, UnIdentified with reference, UnIdentified without reference.
 *
 * Read-only.
 */

const KPI = {
  total: 'Total bank transactions',
  credit: 'Credit transactions',
  debit: 'Debits eliminated',
  ar: 'AR receipts',
  unapplied: 'Unapplied Receipts',
  withRef: 'UnIdentified with reference',
  withoutRef: 'UnIdentified without reference',
  nonAr: 'Non-AR receipts',
  identified: 'Identified receipts',
  cleared: 'Exceptions Cleared',
  pending: 'Pending exceptions',
};
// Debit tiles the 18-Nov release asks to remove; read only while still rendered.
const OPTIONAL = new Set(['total', 'debit']);

async function readKpis(pages) {
  const out = {};
  for (const [key, label] of Object.entries(KPI)) {
    const card = pages.dashboard.kpiCard(label);
    if (OPTIONAL.has(key) && !(await card.count())) continue;
    const raw = await pages.dashboard.getKpiValue(card);
    out[key] = Number(String(raw).replace(/[^\d.-]/g, ''));
  }
  return out;
}

/** Tracker rows (all pages) in the window whose Category (Auto Matched / Manual Matched / Exceptions) matches `re`. */
async function trackerCount(pages, re, days = 365) {
  await openScreen(pages.page, '/tracker', { days });
  return (await readAllPages(pages.page)).filter((r) => re.test(r.Category)).length;
}

function multiSelect(page, label) {
  return page.locator('main .ant-select-multiple').filter({ has: page.locator(`input[aria-label="${label}"]`) }).first();
}

/**
 * Leaves exactly `value` selected in a multi-select. With "All" selected,
 * clicking one option selects every option (seen live 2026-11-23), so each
 * option is toggled by its own selected state until only `value` is on.
 */
async function selectOnly(page, label, value) {
  await multiSelect(page, label).click();
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  for (let pass = 0; pass < 6; pass++) {
    const state = await options.evaluateAll((els) => els.map((e) => ({ text: e.innerText.trim(), on: e.classList.contains('ant-select-item-option-selected') })));
    // Turn the wanted option on first, then switch the other options off; "All" is never clicked (it re-selects everything).
    const wrong = state.filter((o) => !/^all$/i.test(o.text) && (o.text === value) !== o.on).sort((a, b) => (b.text === value) - (a.text === value));
    if (!wrong.length) break;
    await options.filter({ hasText: new RegExp(`^${wrong[0].text}$`) }).first().click();
    await page.waitForTimeout(700);
  }
  await page.keyboard.press('Escape');
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
  // the select collapses tags as "DBS + 0 ..." — drop that overflow marker
  return (await multiSelect(page, label).innerText()).replace(/\s+/g, ' ').replace(/\s*\+\s*0\s*\.\.\.$/, '').trim();
}

async function selectOptions(page, label) {
  await multiSelect(page, label).click();
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const opts = await options.allInnerTexts();
  await page.keyboard.press('Escape');
  return opts.map((o) => o.trim());
}

async function openDashboard(pages, days = 365) {
  await openScreen(pages.page, '', { days });
  // One slow render (heading missing for 20s) was seen on 2026-10-20 — reload once before failing.
  if (!(await pages.dashboard.pageHeading.isVisible().catch(() => false))) {
    await openScreen(pages.page, '', { days });
  }
  await pages.dashboard.expectLoaded();
  await waitForRange(pages, daysAgo(days), today());
}

/** The tiles refresh after Apply; the "receipts overview · <from> – <to>" subtitle shows when they have. */
async function waitForRange(pages, from, to) {
  await pages.page.waitForFunction(([f, t]) => {
    const el = [...document.querySelectorAll('div, span')].find((e) => /receipts overview/i.test(e.textContent) && e.children.length === 0);
    return el && el.textContent.includes(f) && el.textContent.includes(t);
  }, [from, to], { timeout: 20000 }).catch(() => {});
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await pages.page.waitForTimeout(1000);
}


test.describe('HQ Cash - Dashboard', () => {
  caseTest('Dashboard|TC-DASH-001', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    for (const [key, v] of Object.entries(k)) assert.ok(Number.isInteger(v) && v >= 0, `KPI "${KPI[key]}" is not a non-negative number: ${v}`);
  });

  caseTest('Dashboard|TC-DASH-002', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    assert.strictEqual(k.credit + k.debit, k.total, `Credit ${k.credit} + Debits eliminated ${k.debit} != Total ${k.total}.`);
  });

  caseTest('Dashboard|TC-DASH-003', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    await openScreen(pages.page, '/tracker');
    const rows = await recordCount(pages.page);
    assert.strictEqual(k.credit, rows, `Credit transactions KPI ${k.credit} != ${rows} credit rows in Cash Inflow Tracker for the same window.`);
  });

  caseTest('Dashboard|TC-DASH-004', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    assert.strictEqual(k.debit, k.total - k.credit, `Debits eliminated ${k.debit} != Total ${k.total} - Credit ${k.credit}.`);
  });

  // HQ receipts are "AR receipts" since 18-Nov; every credit falls in exactly one of AR / Non-AR / UnIdentified with / without reference.
  for (const [key, which] of [['Dashboard|TC-DASH-005', 'ar'], ['Dashboard|TC-DASH-007', 'nonAr']]) {
    caseTest(key, async ({ pages }) => {
      await openDashboard(pages);
      const k = await readKpis(pages);
      assert.ok(Number.isInteger(k[which]) && k[which] >= 0 && k[which] <= k.credit, `${KPI[which]} = ${k[which]} (Credit ${k.credit}).`);
      assert.strictEqual(k.ar + k.nonAr + k.withRef + k.withoutRef, k.credit, `AR ${k.ar} + Non-AR ${k.nonAr} + UnIdentified with reference ${k.withRef} + without reference ${k.withoutRef} != Credit ${k.credit}.`);
    });
  }

  // The Agency Receipts KPI was removed (requirement list SN 8) — verify it stays gone.
  caseTest('Dashboard|TC-DASH-006', async ({ pages }) => {
    await openDashboard(pages);
    assert.strictEqual(await pages.dashboard.kpiCard('Agency receipts').count(), 0, 'The removed "Agency receipts" tile is shown again.');
  });

  caseTest('Dashboard|TC-DASH-008', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    // 30-Nov: Identified = Auto Matched; Manual Matched receipts are counted under "Exceptions Cleared".
    const matched = await trackerCount(pages, /^auto matched$/i);
    assert.strictEqual(k.identified, matched, `Identified receipts KPI ${k.identified} != ${matched} Auto Matched rows in Cash Inflow Tracker.`);
  });

  caseTest('Dashboard|TC-DASH-009', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    await openScreen(pages.page, '/exceptions');
    await pages.exceptions.waitForCategoryCountsToSettle();
    const all = await pages.exceptions.getCategoryCount(pages.exceptions.allExceptionsCategory);
    assert.strictEqual(k.pending, all, `Pending exceptions KPI ${k.pending} != Exceptions page "All exceptions" ${all}.`);
  });

  caseTest('Dashboard|TC-DASH-010', async ({ pages }) => {
    await openDashboard(pages, 7);
    const subtitle = await pages.dashboard.overviewDate.innerText();
    assert.ok(subtitle.includes(daysAgo(7)) && subtitle.includes(today()), `Subtitle "${subtitle}" does not show the applied range ${daysAgo(7)} – ${today()}.`);
    const narrow = await readKpis(pages);
    await applyRange(pages.page, daysAgo(365), today());
    await waitForRange(pages, daysAgo(365), today());
    const wide = await readKpis(pages);
    assert.ok(wide.total >= narrow.total, `Widening the window lowered Total (${narrow.total} -> ${wide.total}).`);
  });

  caseTest('Dashboard|TC-DASH-011', async ({ pages }) => {
    await openDashboard(pages);
    await pages.dashboard.goToFullTracker();
    await pages.page.waitForURL(/\/ar\/tracker/, { timeout: 20000 });
    await pages.cashInflowTracker.expectLoaded();
  });

  caseTest('Dashboard|TC-DASH-012', async ({ pages }) => {
    await openDashboard(pages);
    await pages.dashboard.goToReviewExceptions();
    await pages.page.waitForURL(/\/ar\/exceptions/, { timeout: 20000 });
    await pages.exceptions.expectLoaded();
  });

  caseTest('Dashboard|TC-DASH-013', async ({ pages }) => {
    await openDashboard(pages);
    const rows = await pages.dashboard.getHqReceiptsRowsData();
    assert.ok(rows.length > 0, 'HQ receipts table is empty — nothing to open.');
    const id = Object.entries(rows[0]).find(([h]) => /receipt id/i.test(h))[1];
    await pages.dashboard.openReceiptRow(0);
    await pages.page.waitForURL(/\/ar\/matching\//, { timeout: 20000 });
    await pages.matchingWorkspace.expectLoaded();
    assert.strictEqual(await pages.matchingWorkspace.getReceiptId(), id, 'Workspace opened a different receipt.');
  });

  caseTest('Dashboard|TC-DASH-014', async ({ pages }) => {
    let previous = null;
    for (const days of [1, 7, 30, 365]) {
      await openDashboard(pages, days);
      const k = await readKpis(pages);
      if (previous) {
        // Exceptions Cleared is monthly, so it does not follow the window.
        for (const key of Object.keys(k).filter((x) => x !== 'cleared')) {
          assert.ok(k[key] >= previous.k[key], `${KPI[key]} dropped from ${previous.k[key]} (${previous.days}d) to ${k[key]} (${days}d).`);
        }
      }
      previous = { days, k };
    }
  });

  caseTest('Dashboard|TC-DASH-015', async ({ pages }) => {
    await openDashboard(pages);
    // The status donut was replaced by the "AR receipts Categories" panel (18-Nov).
    const k = await readKpis(pages);
    const split = await pages.dashboard.getCategoriesSplit();
    const sum = Object.values(split.items).reduce((a, b) => a + b, 0);
    assert.strictEqual(sum, split.total, `Categories ${JSON.stringify(split.items)} add up to ${sum}, panel total ${split.total}.`);
    // 30-Nov: the panel lists the AR categories and the two UnIdentified ones; Non-AR receipts are not part of it.
    equalOrKnownGap(split.total, k.credit - k.nonAr, { from: daysAgo(365), to: today(), direction: -1, message: `Categories panel total ${split.total} != Credit transactions ${k.credit} - Non-AR receipts ${k.nonAr}.` });
  });

  caseTest('Dashboard|TC-DASH-016', async ({ pages }) => {
    await openDashboard(pages);
    const tags = await pages.page.locator('.ant-table-tbody .ant-tag').evaluateAll((els) => els.map((e) => ({ text: e.innerText.trim(), color: getComputedStyle(e).color })));
    const green = /rgb\(56, 158, 13\)/;
    const red = /rgb\(207, 19, 34\)/;
    const matched = tags.filter((t) => /^(auto )?matched$/i.test(t.text));
    const exception = tags.filter((t) => /^exception$/i.test(t.text));
    assert.ok(matched.length + exception.length > 0, 'No Matched/Exception badges in the HQ receipts table.');
    matched.forEach((t) => assert.match(t.color, green, `"${t.text}" badge is ${t.color}, expected green.`));
    exception.forEach((t) => assert.match(t.color, red, `"${t.text}" badge is ${t.color}, expected red.`));
  });

  // The "Currency exposure" / match-accuracy section was removed (change
  // request #1, confirmed by the business 2026-10-21) — verify it stays gone.
  caseTest('Dashboard|TC-DASH-017', async ({ pages }) => {
    await openDashboard(pages);
    assert.strictEqual(await pages.page.getByText(/currency exposure|match accuracy/i).count(), 0, 'The removed "Currency exposure" / "Match accuracy" section is shown again.');
  });

  caseTest('Dashboard|TC-DASH-017#2', async ({ pages }) => {
    await openDashboard(pages);
    const headers = (await pages.dashboard.getHqReceiptsColumnHeaders()).map((h) => h.replace(/[\s⇅]+$/, '').trim());
    for (const col of ['Receipt ID', 'Customer Name', 'Amount', 'Currency', 'Category', 'Match status', 'Exception', 'Next action']) {
      assert.ok(headers.includes(col), `HQ receipts table has no "${col}" column (has ${JSON.stringify(headers)}).`);
    }
    const rows = await pages.dashboard.getHqReceiptsRowsData();
    rows.forEach((r, i) => Object.entries(r).forEach(([h, v]) => assert.ok(String(v).trim() !== '', `Row ${i} "${h}" is blank.`)));
  });

  caseTest('Dashboard|TC-DASH-018', async ({ pages }) => {
    await openDashboard(pages, 30);
    const before = await readKpis(pages);
    const subtitleBefore = await pages.dashboard.overviewDate.innerText();
    const pickers = pages.page.locator('.ant-picker input');
    await pickers.nth(0).fill(today());
    await pickers.nth(0).press('Enter');
    await pickers.nth(1).fill(daysAgo(10));
    await pickers.nth(1).press('Enter');
    await pages.page.getByRole('button', { name: /^apply$/i }).click();
    await pages.page.waitForTimeout(2000);
    const error = await pages.page.locator('.ant-message, .ant-notification, .ant-form-item-explain-error, [role="alert"]').count();
    const after = await readKpis(pages);
    const subtitleAfter = await pages.dashboard.overviewDate.innerText();
    const fromDay = pickerDay(await pickers.nth(0).inputValue());
    const toDay = pickerDay(await pickers.nth(1).inputValue());
    const rejected = error > 0 || (fromDay && toDay && fromDay <= toDay);
    assert.ok(rejected, `From > To was accepted without a validation error (subtitle "${subtitleBefore}" -> "${subtitleAfter}").`);
    assert.deepStrictEqual(after, before, 'Dashboard data changed after an invalid range.');
  });

  caseTest('Dashboard|TC-DASH-019', async ({ pages }) => {
    await openScreen(pages.page, '', { from: '01/Jan/2020', to: '05/Jan/2020' });
    await waitForRange(pages, '01/Jan/2020', '05/Jan/2020');
    const k = await readKpis(pages);
    for (const [key, v] of Object.entries(k)) assert.strictEqual(v, 0, `KPI "${KPI[key]}" is ${v} for an empty window.`);
    const split = await pages.dashboard.getCategoriesSplit();
    assert.strictEqual(split.total, 0, `Categories panel shows ${split.total} receipts for an empty window.`);
    const empty = pages.page.locator('.ant-table-placeholder, .ant-empty').first();
    await empty.scrollIntoViewIfNeeded().catch(() => {});
    assert.ok(await empty.isVisible(), 'AR receipts table does not show a "No data" state.');
  });
  // ---- UAT change requests, 12 / 18-Nov-2026 (testcases/changeRequests.testcases.js)
  caseTest('Dashboard|CR-DASH-001', async ({ pages }) => {
    await openDashboard(pages);
    for (const key of ['withRef', 'withoutRef', 'unapplied']) assert.strictEqual(await pages.dashboard.kpiCard(KPI[key]).count(), 1, `No "${KPI[key]}" tile.`);
    const k = await readKpis(pages);
    assert.strictEqual(k.ar + k.nonAr + k.withRef + k.withoutRef, k.credit, `AR ${k.ar} + Non-AR ${k.nonAr} + with reference ${k.withRef} + without reference ${k.withoutRef} != Credit ${k.credit}.`);
    // The categories panel (30-Nov labels): AR categories, then the two UnIdentified ones.
    const split = await pages.dashboard.getCategoriesSplit();
    const labels = ['Identified receipts', 'Exceptions Cleared', 'Unapplied Receipts', 'OverPayment Receipts', 'Short Payment Receipts',
      'WHT Payment Receipts', 'Bank Charge Payment Receipts', 'UnIdentified with reference', 'UnIdentified without reference'];
    const missing = labels.filter((l) => !Object.keys(split.items).some((x) => x.toLowerCase() === l.toLowerCase()));
    assert.deepStrictEqual(missing, [], `AR receipts Categories panel has no ${missing.join(', ')} (lists ${Object.keys(split.items).join(', ')}).`);
    const item = (l) => split.items[Object.keys(split.items).find((x) => x.toLowerCase() === l.toLowerCase())];
    for (const [l, key] of [['Unapplied Receipts', 'unapplied'], ['UnIdentified with reference', 'withRef'], ['UnIdentified without reference', 'withoutRef'], ['Identified receipts', 'identified']]) {
      assert.strictEqual(item(l), k[key], `Categories panel ${l} ${item(l)} != tile ${k[key]}.`);
    }
  });

  caseTest('Dashboard|CR-DASH-002', async ({ pages }) => {
    await openDashboard(pages);
    assert.strictEqual(await pages.dashboard.kpiCard('Auto matched').count(), 0, 'An "Auto matched" tile is still shown.');
    const k = await readKpis(pages);
    // 30-Nov: Identified counts Auto Matched only; Manual Matched receipts are the "Exceptions Cleared" tile.
    const matched = await trackerCount(pages, /^auto matched$/i);
    assert.strictEqual(k.identified, matched, `Identified receipts ${k.identified} != ${matched} Auto Matched tracker rows.`);
  });

  caseTest('Dashboard|CR-DASH-003', async ({ pages }) => {
    const { page } = pages;
    await openDashboard(pages);
    for (const label of ['Entity', 'Bank', 'Currency']) {
      const sel = multiSelect(page, label);
      assert.strictEqual(await sel.count(), 1, `No multi-select "${label}" filter.`);
      assert.match((await sel.innerText()).trim(), /^all$/i, `"${label}" filter does not default to All.`);
    }
    const all = await readKpis(pages);
    const banks = (await selectOptions(page, 'Bank')).filter((o) => !/^all$/i.test(o));
    assert.ok(banks.length > 0, 'Bank filter offers no banks.');
    const perBank = {};
    for (const bank of banks) {
      const shown = await selectOnly(page, 'Bank', bank);
      assert.strictEqual(shown, bank, `Could not narrow the Bank filter to ${bank} (shows "${shown}").`);
      perBank[bank] = (await readKpis(pages)).credit;
      assert.ok(perBank[bank] <= all.credit, `Credit with Bank = ${bank} (${perBank[bank]}) exceeds the unfiltered ${all.credit}.`);
      await openDashboard(pages);
    }
    const sum = Object.values(perBank).reduce((a, n) => a + n, 0);
    assert.strictEqual(sum, all.credit, `Credit per bank ${JSON.stringify(perBank)} adds up to ${sum}, not ${all.credit}.`);
    const bankTiles = await page.locator('.ant-statistic-title').filter({ hasText: /^(DBS|CITI|SCB)\b/i }).count();
    assert.strictEqual(bankTiles, 0, 'Bank-wise tiles are still shown below the filters.');
  });

  caseTest('Dashboard|CR-DASH-004', async ({ pages }) => {
    await openDashboard(pages);
    const present = [];
    for (const label of [KPI.total, KPI.debit]) if (await pages.dashboard.kpiCard(label).count()) present.push(label);
    assert.deepStrictEqual(present, [], `Debit tiles still shown: ${present.join(', ')} (18-Nov #5: show credits only, hide debits).`);
  });

  caseTest('Dashboard|CR-DASH-005', async ({ pages }) => {
    await openDashboard(pages);
    const entities = (await selectOptions(pages.page, 'Entity')).filter((o) => !/^all$/i.test(o));
    assert.ok(entities.length > 0, 'Entity filter offers no entities.');
    const statementSpelling = entities.filter((e) => /INT'L|\(PTE\)|PTE LTD|INTL\b/i.test(e));
    assert.deepStrictEqual(statementSpelling, [], `Entity names taken from the bank statement text: ${statementSpelling.join(', ')}`);
    for (const re of [/^Pacific International Lines/i, /^Mariana Express Lines/i]) assert.ok(entities.some((e) => re.test(e)), `No ${re} entity (offers ${entities.join(', ')}).`);
  });

  caseTest('Dashboard|CR-DASH-006', async ({ pages }) => {
    await openDashboard(pages);
    assert.strictEqual(await pages.dashboard.kpiCard(KPI.cleared).count(), 1, 'No "Exceptions Cleared" tile.');
    const k = await readKpis(pages);
    assert.ok(Number.isInteger(k.cleared) && k.cleared >= 0, `Exceptions Cleared = ${k.cleared}.`);
    const split = await pages.dashboard.getCategoriesSplit();
    const entry = Object.entries(split.items).find(([label]) => /^exceptions cleared$/i.test(label));
    assert.ok(entry, `Categories panel has no "Exceptions Cleared" entry (${JSON.stringify(split.items)}).`);
    assert.strictEqual(entry[1], k.cleared, `Categories panel Exceptions Cleared ${entry[1]} != tile ${k.cleared}.`);
  });

  caseTest('Dashboard|CR-DASH-007', async ({ pages }) => {
    await openDashboard(pages);
    const k = await readKpis(pages);
    const split = await pages.dashboard.getCategoriesSplit();
    const arItems = Object.entries(split.items).filter(([label]) => !/^unidentified/i.test(label));
    const sum = arItems.reduce((a, [, n]) => a + n, 0);
    equalOrKnownGap(sum, k.ar, { from: daysAgo(365), to: today(), direction: -1, message: `AR categories ${JSON.stringify(Object.fromEntries(arItems))} add up to ${sum}, AR receipts tile ${k.ar}.` });
  });

  // 1-Dec #19: the Dashboard counts receipts by their bank statement (transaction) date.
  caseTest('Dashboard|CR-DASH-008', async ({ pages }) => {
    const from = daysAgo(7);
    await openDashboard(pages, 7);
    const k = await readKpis(pages);
    // read a wider window, then keep the rows whose statement date is in the 7 days
    await openScreen(pages.page, '/tracker', { days: 30 });
    const rows = await readAllPages(pages.page);
    const inRange = rows.filter((r) => inDayRange(r['Bank Statement Date'], from, today()));
    const bookedOnly = rows.filter((r) => !inRange.includes(r) && inDayRange(r['Accounting Date'], from, today())).length;
    assert.strictEqual(k.credit, inRange.length, `Credit transactions ${k.credit} != ${inRange.length} tracker rows with Bank Statement Date ${from} – ${today()}${bookedOnly ? ` (${bookedOnly} more booked in the range with an earlier statement date)` : ''}.`);
  });
});

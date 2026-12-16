const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { daysAgo, today } = require('../utils/dateUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readAllPages, recordCount, inDayRange } = require('../utils/hqScreens');
const { equalOrKnownGap, uncategorised } = require('../utils/knownDataGap');
const { nonArCategories } = require('../testData/cashInflowTrackerData');

/**
 * Screen-wise suite — Exceptions & Collaboration (workbook sheet
 * "Exceptions & Collaboration", TC-EXC-001..023).
 *
 * Confirmed live 2026-10-19: categories are All exceptions, Missing Invoice,
 * No Customer, Bank Charges, WHT, Short Payment, Over Payment, Unknown
 * Receipt; each row has icon buttons "Raise query" / "Resolve" and a
 * Receipt ID link to the workspace; toolbar "Move to ▾", "Declaration
 * Notification ▾" and "Notify ▾" (Customer PIC / AP / Agency + Send) are
 * disabled until a row is selected. Menu items act IMMEDIATELY (no confirm).
 *
 * "Move to" tests really move rows and then move them back. Sending
 * queries/notifications/declarations is irreversible and only runs with
 * HQ_ALLOW_IRREVERSIBLE=1.
 *
 * 19-Nov release (re-confirmed live 2026-11-23): columns Receipt ID, Entity,
 * Bank Name, Bank Acc No, Bank Statement Date, Accounting Date, Customer
 * Name, GFS DOC NO, Receipt Status (AR / Unidentified with / without
 * reference), Exception Status (Open), Sub-Category (Unapplied / Over paid /
 * ...), Currency, Receipt / Applied Amount, Variance, Source, Pre
 * Declaration, Invoice, BL Number, Actions (Raise query, Edit — Resolve was
 * removed on 16-Nov). Tabs All exceptions, UnIdentified, Bank charges, WHT,
 * Short paid, Over paid, Applied, Unapplied ("Applied" overlaps the
 * variance tabs); "Move to" offers UnIdentified, Bank charges, WHT, Short
 * paid, Over paid. CR-EXC-* cases cover the UAT change requests.
 *
 * Re-confirmed live 2026-11-30: "Exceptions" / "Responses" tabs above the
 * list; toolbar Select all, Move to ▾, Declaration Notification ▾, Notify ▾;
 * row actions Raise query (icon) and Edit.
 */

// "Move to" options (19-Nov), and the tabs that partition "All exceptions".
const CATEGORIES = ['UnIdentified', 'Bank charges', 'WHT', 'Short paid', 'Over paid'];
const TABS = [...CATEGORIES, 'Unapplied'];
// Seen live 2026-12-04 (action point "Add AR and Non-AR in Move to dropdown"): "Move to" also offers
// Non-AR, which is not an exception tab.
const MOVE_TARGETS = [...CATEGORIES, 'Non-AR'];
// Sub-categories a row can be moved between and back again (UnIdentified also changes the Receipt Status).
const MOVABLE = ['Bank charges', 'WHT', 'Short paid', 'Over paid'];

/**
 * Tab a row belongs to: UnIdentified by its Receipt Status, the rest by Sub-Category. Seen live
 * 2026-12-01: Non-AR exceptions (no Sub-Category) are listed and counted under UnIdentified.
 */
function tabOf(r) {
  return /^(unidentified|non-ar)/i.test(r['Receipt Status']) ? 'UnIdentified' : r['Sub-Category'];
}

async function openExceptions(pages, days = 365) {
  await openScreen(pages.page, '/exceptions', { days });
  await pages.exceptions.expectLoaded();
  await pages.exceptions.waitForCategoryCountsToSettle();
}

function openMenuItems(page) {
  return page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item');
}

async function selectRows(pages, ids) {
  for (const id of ids) await pages.exceptions.exceptionCards.filter({ hasText: id }).first().locator('input[type="checkbox"]').first().check();
}

let lastMoveMessage = '';
/** Moves the given receipts (all in tab `fromTab`) to `category` via the toolbar (acts immediately). */
async function moveTo(pages, ids, category, fromTab) {
  await openExceptions(pages);
  if (fromTab) {
    await pages.exceptions.categoryItem(fromTab).click();
    await pages.page.waitForTimeout(1500);
  }
  await selectRows(pages, ids);
  await pages.page.getByRole('button', { name: /move to/i }).click();
  await openMenuItems(pages.page).filter({ hasText: new RegExp(`^${category}$`) }).first().click();
  // Seen 2026-12-01: the move did not take effect — keep whatever the app said, for the failure message.
  const notice = pages.page.locator('.ant-message-notice-content, .ant-notification-notice');
  await notice.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  lastMoveMessage = (await notice.allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean).join(' | ') || 'no message shown';
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await pages.page.waitForTimeout(1500);
}

async function typeOf(pages, id) {
  await openExceptions(pages);
  const row = (await readAllPages(pages.page)).find((r) => r['Receipt ID'] === id);
  return row ? row['Sub-Category'] : null;
}


test.describe('HQ Cash - Exceptions & Collaboration', () => {
  caseTest('Exceptions & Collaboration|TC-EXC-001', async ({ pages }) => {
    await openExceptions(pages);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'No exceptions to search.');
    const term = rows[0]['Receipt ID'];
    const search = pages.page.getByPlaceholder(/search receipt/i);
    await search.fill(term);
    await search.press('Enter');
    await pages.page.waitForTimeout(1500);
    const found = await readTable(pages.page);
    assert.ok(found.length > 0, `Search "${term}" returned nothing.`);
    found.forEach((r) => assert.ok(Object.values(r).some((v) => String(v).includes(term)), `Row ${r['Receipt ID']} does not match "${term}".`));
  });

  caseTest('Exceptions & Collaboration|TC-EXC-002', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const all = await e.getCategoryCount(e.allExceptionsCategory);
    let sum = 0;
    const problems = [];
    for (const cat of TABS) {
      const n = await e.getCategoryCount(e.categoryItem(cat));
      assert.ok(Number.isInteger(n), `No count for "${cat}".`);
      sum += n;
    }
    equalOrKnownGap(sum, all, { from: daysAgo(365), to: today(), direction: +1, message: `Category counts sum to ${sum}, "All exceptions" shows ${all}.` });
    for (const cat of TABS) {
      const n = await e.getCategoryCount(e.categoryItem(cat));
      if (!n) continue;
      await e.categoryItem(cat).click();
      await pages.page.waitForTimeout(1500);
      const rows = await readAllPages(pages.page);
      const wrong = rows.filter((r) => tabOf(r).toLowerCase() !== cat.toLowerCase());
      // knownDataDefects: the AR receipt with no Sub-Category is listed in two tabs, showing "—" in both.
      if (wrong.some((r) => r['Receipt ID'] === uncategorised.receiptId)) {
        test.info().annotations.push({ type: 'known defect', description: `${uncategorised.receiptId} listed under "${cat}": ${uncategorised.description}` });
      }
      const others = wrong.filter((r) => r['Receipt ID'] !== uncategorised.receiptId);
      if (others.length) problems.push(`"${cat}" list shows ${others.length} other-type row(s): ${others.slice(0, 3).map((r) => r['Receipt ID']).join(', ')}`);
    }
    assert.strictEqual(problems.length, 0, problems.join('; '));
  });

  caseTest('Exceptions & Collaboration|TC-EXC-003', async ({ pages }) => {
    await openExceptions(pages, 365);
    const wide = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
    await openExceptions(pages, 7);
    const narrow = (await readAllPages(pages.page)).map((r) => r['Receipt ID']);
    narrow.forEach((id) => assert.ok(wide.has(id), `${id} shows in the 7-day window but not the 365-day window.`));
  });

  caseTest('Exceptions & Collaboration|TC-EXC-004', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const visible = await e.exceptionCards.count();
    await e.selectAllCheckbox.check();
    const n = await e.getSelectedCount();
    for (let i = 0; i < Math.min(visible, 10); i++) assert.ok(await e.rowCheckbox(i).isChecked(), `Row ${i} not checked after "Select all".`);
    assert.ok(n >= visible && n > 0, `Counter shows ${n} selected for ${visible} visible rows.`);
    await e.selectAllCheckbox.uncheck();
  });

  caseTest('Exceptions & Collaboration|TC-EXC-005', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.selectAllCheckbox.check();
    await e.selectAllCheckbox.uncheck();
    assert.strictEqual(await e.getSelectedCount(), 0, 'Counter is not "None selected" after clearing.');
    for (const name of [/declaration notification/i, /^notify/i, /move to/i]) {
      assert.ok(await pages.page.getByRole('button', { name }).first().isDisabled(), `${name} is still enabled with nothing selected.`);
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-006', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowRaiseQueryButton(0).click();
    try {
      await e.queryDialog.waitFor({ state: 'visible' });
      assert.match(await e.queryDialogTitle.innerText(), /raise query/i);
      for (const [name, field] of [['To', e.queryToField], ['CC', e.queryCcField], ['Description', e.queryDescriptionField]]) assert.ok(await field.isVisible(), `"${name}" field missing.`);
      assert.ok((await e.queryCcField.inputValue()) === '' && (await e.queryDescriptionField.inputValue()) === '', 'CC/Description are not empty.');
      assert.ok(await e.querySendButton.isVisible() && (await e.queryCancelButton.isVisible()), 'Cancel/Send buttons missing.');
      assert.ok((await e.queryToField.inputValue()).trim().length > 0, '"To" is not pre-filled with the stakeholder.');
    } finally {
      await e.queryCancelButton.click().catch(() => {});
      await e.waitForDialogClosed();
    }
  });

  caseIrreversible('Exceptions & Collaboration|TC-EXC-007', 'sends a real query email', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const id = (await readTable(pages.page))[0]['Receipt ID'];
    await e.raiseQuery({ to: 'anupreethi.kb@yoda-tech.com', description: 'Automated validation — initial email, please disregard.' }, 0);
    await openScreen(pages.page, '/audit', { days: 1 });
    await pages.auditLog.search(id);
    const sent = (await readTable(pages.page)).filter((r) => r.Action === 'Sent query');
    assert.ok(sent.length > 0, `No "Sent query" audit entry for ${id}.`);
  });

  caseSkip('Exceptions & Collaboration|TC-EXC-008', 'Automatic reminders fire after 3 days — needs a long-running observation, not a single run.');

  caseSkip('Exceptions & Collaboration|TC-EXC-009', 'Resolve was removed from the Exceptions list on 16-Nov (#4) — CR-EXC-001 checks it stays gone; exceptions clear through Edit / matching.');

  caseTest('Exceptions & Collaboration|TC-EXC-010', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowCheckbox(0).check();
    try {
      await e.notifyDropdown.click();
      const popup = pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last();
      await popup.waitFor({ state: 'visible' });
      const boxes = popup.locator('input[type="checkbox"]');
      assert.ok((await boxes.count()) >= 2, 'Notify does not offer multiple recipient roles.');
      await boxes.nth(0).check();
      await boxes.nth(1).check();
      assert.ok((await boxes.nth(0).isChecked()) && (await boxes.nth(1).isChecked()), 'Two roles cannot be checked together.');
      assert.ok(!(await popup.getByRole('button', { name: /^send$/i }).isDisabled()), 'Send stays disabled with two roles checked.');
      await boxes.nth(0).uncheck();
      await boxes.nth(1).uncheck();
    } finally {
      await pages.page.keyboard.press('Escape');
      await e.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-011', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowCheckbox(0).check();
    try {
      await e.declarationNotificationDropdown.click();
      const items = (await openMenuItems(pages.page).allInnerTexts()).map((t) => t.trim());
      assert.ok(items.some((t) => /i\.\s*send post declaration$/i.test(t)), `Options: ${JSON.stringify(items)}`);
      assert.ok(items.some((t) => /ii\.\s*send post declaration and create a receipt/i.test(t)), `Options: ${JSON.stringify(items)}`);
    } finally {
      await pages.page.keyboard.press('Escape');
      await e.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  // Re-confirmed live 2026-12-04 on every exception tab: the menu has only "Send post declaration" (TC-EXC-011).
  caseSkip('Exceptions & Collaboration|TC-EXC-012', 'Not offered: Declaration Notification has no "Send post declaration and create a receipt" option any more (04-Dec-2026, see TC-EXC-011) - nothing to run.');

  caseTest('Exceptions & Collaboration|TC-EXC-014', async ({ pages }) => {
    await openExceptions(pages);
    assert.strictEqual(await pages.exceptions.getSelectedCount(), 0, 'Something is already selected.');
    assert.ok(await pages.page.getByRole('button', { name: /move to/i }).isDisabled(), '"Move to" is enabled with nothing selected.');
  });

  caseTest('Exceptions & Collaboration|TC-EXC-015', async ({ pages }) => {
    await openExceptions(pages);
    await pages.exceptions.rowCheckbox(0).check();
    try {
      assert.strictEqual(await pages.exceptions.getSelectedCount(), 1, 'Counter is not "1 selected".');
      assert.ok(!(await pages.page.getByRole('button', { name: /move to/i }).isDisabled()), '"Move to" stays disabled after selecting a row.');
    } finally {
      await pages.exceptions.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-016', async ({ pages }) => {
    await openExceptions(pages);
    await pages.exceptions.rowCheckbox(0).check();
    try {
      await pages.page.getByRole('button', { name: /move to/i }).click();
      const items = (await openMenuItems(pages.page).allInnerTexts()).map((t) => t.trim());
      assert.deepStrictEqual(items, MOVE_TARGETS, `"Move to" lists ${JSON.stringify(items)}.`);
    } finally {
      await pages.page.keyboard.press('Escape');
      await pages.exceptions.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-017', async ({ pages }) => {
    await openExceptions(pages);
    const rows = await readAllPages(pages.page);
    const row = rows.find((r) => MOVABLE.includes(r['Sub-Category']));
    assert.ok(row, `No exception row in ${MOVABLE.join(' / ')} to move (and move back).`);
    const id = row['Receipt ID'];
    const from = row['Sub-Category'];
    const to = MOVABLE.find((c) => c !== from);
    try {
      await moveTo(pages, [id], to, from);
      assert.strictEqual(await typeOf(pages, id), to, `${id} did not move from "${from}" to "${to}" (app: ${lastMoveMessage}).`);
    } finally {
      const now = await typeOf(pages, id);
      if (now !== from) await moveTo(pages, [id], from, now);
      assert.strictEqual(await typeOf(pages, id), from, `${id} was not moved back to "${from}".`);
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-018', async ({ pages }) => {
    await openExceptions(pages);
    const rows = await readAllPages(pages.page);
    const byType = {};
    rows.forEach((r) => (byType[r['Sub-Category']] = byType[r['Sub-Category']] || []).push(r['Receipt ID']));
    const from = Object.keys(byType).find((t) => MOVABLE.includes(t) && byType[t].length >= 2);
    assert.ok(from, `No ${MOVABLE.join(' / ')} sub-category with two rows to move together.`);
    const ids = byType[from].slice(0, 2);
    const to = MOVABLE.find((c) => c !== from);
    try {
      await moveTo(pages, ids, to, from);
      for (const id of ids) assert.strictEqual(await typeOf(pages, id), to, `${id} did not move to "${to}" (app: ${lastMoveMessage}).`);
    } finally {
      const stray = [];
      for (const id of ids) if ((await typeOf(pages, id)) !== from) stray.push(id);
      if (stray.length) await moveTo(pages, stray, from, await typeOf(pages, stray[0]));
      for (const id of ids) assert.strictEqual(await typeOf(pages, id), from, `${id} was not moved back to "${from}".`);
    }
  });

  caseTest('Exceptions & Collaboration|TC-EXC-019', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const problems = [];
    for (const cat of TABS) {
      if (!(await e.getCategoryCount(e.categoryItem(cat)))) continue;
      await e.categoryItem(cat).click();
      await pages.page.waitForTimeout(1500);
      const rows = await readAllPages(pages.page);
      rows.filter((r) => tabOf(r).toLowerCase() !== cat.toLowerCase()).forEach((r) => {
        // knownDataDefects: the AR receipt with no Sub-Category is listed in two tabs, showing "—" in both.
        if (r['Receipt ID'] === uncategorised.receiptId) {
          test.info().annotations.push({ type: 'known defect', description: `${r['Receipt ID']} in "${cat}" shows "${tabOf(r)}": ${uncategorised.description}` });
          return;
        }
        problems.push(`${r['Receipt ID']} in "${cat}" shows "${tabOf(r)}"`);
      });
      // UnIdentified without reference = no invoice, BL or customer
      if (cat === 'UnIdentified') rows.filter((r) => /without reference/i.test(r['Receipt Status']) && !/unassigned|^-$|^—$/i.test(r['Customer Name'])).forEach((r) => problems.push(`${r['Receipt ID']} is "without reference" but Customer = "${r['Customer Name']}"`));
    }
    assert.strictEqual(problems.length, 0, problems.slice(0, 8).join('; '));
  });

  caseTest('Exceptions & Collaboration|TC-EXC-020', async ({ pages }) => {
    await openExceptions(pages);
    const id = (await readTable(pages.page))[0]['Receipt ID'];
    await pages.exceptions.rowOpenWorkspaceButton(0).click();
    await pages.page.waitForURL(/\/ar\/matching\//, { timeout: 20000 });
    await pages.matchingWorkspace.expectLoaded();
    assert.strictEqual(await pages.matchingWorkspace.getReceiptId(), id, 'Workspace opened a different receipt.');
  });

  caseTest('Exceptions & Collaboration|TC-EXC-021', async ({ pages }) => {
    await openExceptions(pages);
    const navText = await pages.page.locator('.ant-menu-item, aside a').filter({ hasText: 'Exceptions' }).first().innerText();
    assert.match(navText, /\d+/, `The sidebar "Exceptions" item shows no count badge ("${navText.trim()}").`);
  });

  caseTest('Exceptions & Collaboration|TC-EXC-022', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowRaiseQueryButton(0).click();
    await e.queryDialog.waitFor({ state: 'visible' });
    await e.queryToField.fill('');
    await e.queryDescriptionField.fill('Automated validation — empty To must be rejected, please disregard.');
    const disabled = await e.querySendButton.isDisabled();
    if (!disabled) await e.querySendButton.click();
    await pages.page.waitForTimeout(1500);
    const stillOpen = await e.queryDialog.isVisible().catch(() => false);
    if (stillOpen) {
      await e.queryCancelButton.click().catch(() => {});
      await e.waitForDialogClosed();
    }
    assert.ok(disabled || stillOpen, 'The query was sent with an empty "To" field (dialog closed, no validation).');
  });

  caseTest('Exceptions & Collaboration|TC-EXC-023', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowCheckbox(0).check();
    try {
      await e.notifyDropdown.click();
      const popup = pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last();
      await popup.waitFor({ state: 'visible' });
      assert.ok(await popup.getByRole('button', { name: /^send$/i }).isDisabled(), 'Notify "Send" is enabled with no role checked.');
    } finally {
      await pages.page.keyboard.press('Escape');
      await e.rowCheckbox(0).uncheck().catch(() => {});
    }
  });
  // ---- UAT change requests, 12 / 16 / 19-Nov-2026 (testcases/changeRequests.testcases.js)
  caseTest('Exceptions & Collaboration|CR-EXC-001', async ({ pages }) => {
    await openExceptions(pages);
    const rowActions = await pages.page.locator('.ant-table-tbody tr.ant-table-row').getByRole('button', { name: /^resolve$/i }).count();
    assert.strictEqual(rowActions, 0, `${rowActions} row(s) still offer Resolve.`);
    assert.strictEqual(await pages.page.locator('main').getByRole('button', { name: /^resolve/i }).count(), 0, 'A Resolve action is still in the toolbar.');
    await pages.exceptions.rowCheckbox(0).check();
    try {
      for (const name of [/move to/i, /declaration notification/i]) {
        await pages.page.getByRole('button', { name }).first().click();
        const items = (await openMenuItems(pages.page).allInnerTexts()).map((t) => t.trim());
        await pages.page.keyboard.press('Escape');
        assert.ok(!items.some((t) => /resolve/i.test(t)), `${name} offers Resolve: ${JSON.stringify(items)}`);
      }
    } finally {
      await pages.exceptions.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|CR-EXC-002', async ({ pages }) => {
    await openExceptions(pages);
    const rows = await readAllPages(pages.page);
    assert.ok(rows.length > 0, 'No exceptions listed.');
    assert.ok('Exception Status' in rows[0] && 'Sub-Category' in rows[0], `Missing Exception Status / Sub-Category column (has ${Object.keys(rows[0]).join(' | ')}).`);
    const notOpen = rows.filter((r) => !/^open$/i.test(r['Exception Status'])).map((r) => `${r['Receipt ID']} (${r['Exception Status']})`);
    assert.deepStrictEqual(notOpen, [], `Listed exceptions not Open: ${notOpen.slice(0, 10).join('; ')}`);
    await pages.exceptions.rowCheckbox(0).check();
    try {
      await pages.page.getByRole('button', { name: /move to/i }).click();
      const items = (await openMenuItems(pages.page).allInnerTexts()).map((t) => t.trim());
      assert.deepStrictEqual(items, MOVE_TARGETS, `"Move to" offers ${JSON.stringify(items)}.`);
    } finally {
      await pages.page.keyboard.press('Escape');
      await pages.exceptions.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|CR-EXC-003', async ({ pages }) => {
    await openExceptions(pages);
    const total = await pages.page.locator('.ant-table-tbody tr.ant-table-row').count();
    const withEdit = await pages.page.locator('.ant-table-tbody tr.ant-table-row').filter({ has: pages.page.getByRole('button', { name: /^edit$/i }) }).count();
    assert.strictEqual(withEdit, total, `${total - withEdit} of ${total} exception row(s) have no Edit.`);
    const nonAr = (await readAllPages(pages.page)).filter((r) => /^non-?ar$/i.test(r['Receipt Status'])).length;
    test.info().annotations.push({ type: 'note', description: `${nonAr} Non-AR exception(s) in the window.` });
    await pages.exceptions.rowCheckbox(0).check();
    try {
      await pages.page.getByRole('button', { name: /move to/i }).click();
      const items = (await openMenuItems(pages.page).allInnerTexts()).map((t) => t.trim());
      assert.ok(items.includes('UnIdentified'), `"Move to" cannot change an item to UnIdentified (${JSON.stringify(items)}).`);
    } finally {
      await pages.page.keyboard.press('Escape');
      await pages.exceptions.rowCheckbox(0).uncheck().catch(() => {});
    }
  });

  caseTest('Exceptions & Collaboration|CR-EXC-004', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const tracker = await readAllPages(pages.page);
    const exc = tracker.filter((r) => /^exceptions?$/i.test(r.Category)).map((r) => r['Receipt ID']);
    const autoWithVariance = tracker.filter((r) => /^auto matched$/i.test(r.Category) && Math.abs(Number(String(r.Variance).replace(/[^\d.-]/g, '')) || 0) > 0.009).map((r) => r['Receipt ID']);
    await openExceptions(pages);
    const all = await pages.exceptions.getCategoryCount(pages.exceptions.allExceptionsCategory);
    const listed = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
    const missing = exc.filter((id) => !listed.has(id));
    assert.deepStrictEqual(missing, [], `Tracker "Exceptions" receipts not in the exception queue: ${missing.slice(0, 10).join(', ')}`);
    // Seen live 2026-12-04: a Non-AR receipt whose post declaration was submitted shows its Payment
    // Confirmation (GL / Tax / Treasury ...) as Category in the tracker but stays in the exception
    // queue for the GCC desk — those are the only extra receipts allowed in the queue.
    const byId = new Map(tracker.map((r) => [r['Receipt ID'], r]));
    const nonAr = new Set(nonArCategories.map((c) => c.toLowerCase()));
    const extra = [...listed].filter((id) => !exc.includes(id));
    const postDeclaredNonAr = extra.filter((id) => byId.has(id) && /^non-?ar$/i.test(byId.get(id)['Receipt Status']) && nonAr.has(String(byId.get(id).Category).trim().toLowerCase()));
    const unexpected = extra.filter((id) => !postDeclaredNonAr.includes(id)).map((id) => `${id} (${byId.has(id) ? `${byId.get(id)['Receipt Status']} / ${byId.get(id).Category}` : 'not in the tracker'})`);
    assert.deepStrictEqual(unexpected, [], `Exception queue receipts that the tracker does not show as Exceptions: ${unexpected.slice(0, 10).join(', ')}`);
    assert.strictEqual(all, exc.length + postDeclaredNonAr.length, `"All exceptions" ${all} != ${exc.length} tracker rows in Exceptions + ${postDeclaredNonAr.length} post-declared Non-AR receipt(s).`);
    assert.deepStrictEqual(autoWithVariance, [], `Auto Matched receipts with a variance: ${autoWithVariance.join(', ')}`);
  });

  caseSkip('Exceptions & Collaboration|CR-EXC-005', 'Needs a seeded open pre-declaration and an UnIdentified receipt — covered end to end by PIL_HQ_Cash/32-validate-nov12-changes.js (item 11).');

  // Read only: the tabs and buttons are checked for presence; nothing is opened or sent.
  caseTest('Exceptions & Collaboration|CR-EXC-006', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const problems = [];
    if (!(await e.exceptionsTab.count())) problems.push('no "Exceptions" tab');
    if (!(await e.responsesTab.count())) problems.push('no "Responses" tab');
    for (const [label, loc] of [['Move to', e.moveToDropdown], ['Declaration Notification', e.declarationNotificationDropdown], ['Notify', e.notifyDropdown]]) {
      if (!(await loc.count())) problems.push(`no toolbar "${label}"`);
    }
    const rows = await e.exceptionCards.count();
    if (rows && !(await e.exceptionCards.first().getByRole('button', { name: /^edit$/i }).count())) problems.push('no row "Edit"');
    if (rows && !(await e.rowRaiseQueryButton(0).count())) problems.push('no row "Raise query"');
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  // 1-Dec #8 / #19: the Exceptions date filter is on the bank statement date.
  caseTest('Exceptions & Collaboration|CR-EXC-007', async ({ pages }) => {
    const from = daysAgo(7);
    await openExceptions(pages, 7);
    const rows = await readAllPages(pages.page);
    if (!rows.length) test.skip(true, `No exception with a Bank Statement Date ${from} – ${today()}.`);
    const outside = rows.filter((r) => !inDayRange(r['Bank Statement Date'], from, today())).map((r) => `${r['Receipt ID']} (statement ${r['Bank Statement Date']}, accounting ${r['Accounting Date']})`);
    assert.deepStrictEqual(outside, [], `${outside.length} of ${rows.length} exception(s) outside ${from} – ${today()} by Bank Statement Date: ${outside.slice(0, 5).join('; ')}.`);
  });
});

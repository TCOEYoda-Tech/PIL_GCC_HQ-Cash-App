const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { daysAgo, today, fileTimestamp } = require('../utils/dateUtils');
const { readWorkbookRows } = require('../utils/fileUtils');
const { buildReceiptFile } = require('../utils/receiptFileBuilder');
const { VALID_HEADERS } = require('../testData/receiptLoadTestTemplates');
const { BasePage } = require('../pages/BasePage');
const settingsData = require('../testData/settingsData');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readHeaders, pickerDay, blank, amount } = require('../utils/hqScreens');

/**
 * Screen-wise suite — UI/UX (workbook sheet "UIUx": TC-SS / AL / CR / RU /
 * RMW / EXC / CIT cases written against the UI design).
 *
 * Same screens as specs 27-34, checked for the UI behaviour these cases
 * describe. Confirmed live 2026-10-19 where the build differs from the
 * design: no "Send reminder" row action, no "Edit match", no "Export PDF",
 * no "Credit only"/"Needs review" chips, no "Oracle GFS connection" card,
 * no GM option in Notify, Audit receipt IDs are not links.
 *
 * Settings changes are made in edit mode and discarded by a reload (and
 * verified). One small receipt file is uploaded for the upload cases.
 * Approve / Resolve / sending are irreversible and need HQ_ALLOW_IRREVERSIBLE=1.
 */

const NAV = (page) => new BasePage(page);
const RUN = `UX-${fileTimestamp()}`;

async function openSettings(pages) {
  // Open by URL: the left-nav click intermittently timed out (2026-10-20 run).
  await pages.page.goto(`${AR_URL}/settings`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pages.settings.expectLoaded();
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
}

async function field(card, label) {
  const lines = (await card.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith(label));
  if (i < 0) return null;
  return lines[i].slice(label.length).trim() || lines[i + 1] || null;
}

async function openExceptions(pages) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.expectLoaded();
  await pages.exceptions.waitForCategoryCountsToSettle();
}

async function withRowSelected(pages, indexes, fn) {
  for (const i of indexes) await pages.exceptions.rowCheckbox(i).check();
  try {
    await fn();
  } finally {
    await pages.page.keyboard.press('Escape').catch(() => {});
    for (const i of indexes) await pages.exceptions.rowCheckbox(i).uncheck().catch(() => {});
  }
}

const menuItems = (page) => page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item');

async function openWorkspaceFor(pages, pick) {
  await openScreen(pages.page, '/tracker');
  const rows = await readTable(pages.page);
  const idx = rows.findIndex(pick);
  if (idx < 0) return null;
  await pages.cashInflowTracker.openTransactionRow(rows[idx]['Receipt ID']);
  await pages.matchingWorkspace.expectLoaded();
  await pages.page.locator('.ant-card-head-title').first().waitFor({ state: 'visible', timeout: 20000 });
  return rows[idx];
}


test.describe('HQ Cash - UI/UX', () => {
  // ---------------- Settings ----------------
  caseTest('UIUx|TC-SS-011', async ({ pages }) => {
    await openSettings(pages);
    try {
      await pages.settings.openNotificationsEdit();
      assert.ok(await pages.settings.picFrequencySelect.isVisible(), 'No Customer PIC reminders dropdown in edit mode.');
      assert.ok(await pages.settings.gmDigestFrequencySelect.isVisible(), 'No GM exception digest dropdown in edit mode.');
      assert.ok(await pages.settings.agencyAlertsToggle.isVisible(), 'No Agency alerts toggle in edit mode.');
    } finally {
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
    }
  });

  caseTest('UIUx|TC-SS-012', async ({ pages }) => {
    await openSettings(pages);
    try {
      await pages.settings.openNotificationsEdit();
      await pages.settings.setAgencyAlerts(false);
      assert.strictEqual(await pages.settings.isAgencyAlertsEnabled(), false, 'Toggle did not switch off.');
      await pages.settings.setAgencyAlerts(true);
      assert.strictEqual(await pages.settings.isAgencyAlertsEnabled(), true, 'Toggle did not switch back on.');
    } finally {
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
    }
  });

  caseTest('UIUx|TC-SS-013', async ({ pages }) => {
    const s = pages.settings;
    await openSettings(pages);
    const before = await field(s.notificationsCard, 'Customer PIC reminders');
    try {
      await s.openNotificationsEdit();
      const change = await s.changeSelectToADifferentValue(s.picDaySelect);
      await s.leaveEdit(s.editNotificationsButton, s.agencyAlertsToggle);
      const summary = await field(s.notificationsCard, 'Customer PIC reminders');
      assert.ok(summary.includes(change.to.replace(/^day\s*/i, '')), `Read-only summary "${summary}" does not show the new value "${change.to}".`);
    } finally {
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
      await s.expectLoaded();
      assert.strictEqual(await field(s.notificationsCard, 'Customer PIC reminders'), before, 'Customer PIC reminders not back to its original value after reload.');
    }
  });

  caseTest('UIUx|TC-SS-014', async ({ pages }) => {
    await openSettings(pages);
    const c = pages.settings.matchingRulesCard;
    const m = settingsData.matchingRules;
    assert.strictEqual(await field(c, 'Priority order'), m.priorityOrder);
    assert.strictEqual(await field(c, 'Auto-apply threshold'), m.autoApplyThreshold);
    assert.strictEqual(await field(c, 'Currency variance tolerance'), m.currencyVarianceTolerance);
    assert.strictEqual(await field(c, 'Continue on currency variance'), m.continueOnCurrencyVariance);
  });

  caseTest('UIUx|TC-SS-015', async ({ pages }) => {
    await openSettings(pages);
    const c = pages.settings.entityScopeCard;
    const e = settingsData.entityScope;
    assert.strictEqual(await field(c, 'HQ (Principal)'), e.hqPrincipal);
    assert.strictEqual(await field(c, 'Agency receipts'), e.agencyReceipts);
    assert.strictEqual(await field(c, 'Non-AR receipts'), e.nonArReceipts);
  });

  caseSkip('UIUx|TC-SS-016', 'The "Oracle GFS connection" card was removed from Settings in the 2026-10-19 release.');

  caseTest('UIUx|TC-SS-010', async ({ pages }) => {
    const s = pages.settings;
    await openSettings(pages);
    const before = await field(s.notificationsCard, 'Customer PIC reminders');
    await s.openNotificationsEdit();
    await s.changeSelectToADifferentValue(s.picDaySelect);
    await NAV(pages.page).goToDashboard();
    await NAV(pages.page).goToSettings();
    await s.expectLoaded();
    assert.strictEqual(await field(s.notificationsCard, 'Customer PIC reminders'), before, 'An unsaved Notifications change survived navigating away.');
  });

  // ---------------- Audit Trails ----------------
  caseTest('UIUx|TC-AL-011', async ({ pages }) => {
    await openScreen(pages.page, '/audit');
    const action = (await readTable(pages.page))[0].Action;
    await pages.auditLog.search(action);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, `Search "${action}" returned nothing.`);
    rows.forEach((r) => assert.ok(Object.values(r).some((v) => String(v).includes(action)), `Row "${r.Action}" does not match "${action}".`));
  });

  caseTest('UIUx|TC-AL-012', async ({ pages }) => {
    await openScreen(pages.page, '/audit', { days: 7 });
    const file = await pages.auditLog.exportAuditLog();
    const parsed = await readWorkbookRows(file);
    for (const col of ['Timestamp', 'Actor', 'Action', 'Details']) assert.ok(parsed.headers.some((h) => new RegExp(col, 'i').test(h)), `Export has no "${col}" column (${parsed.headers.join(', ')}).`);
    assert.ok(parsed.rows.length > 0, 'Export is empty.');
  });

  caseTest('UIUx|TC-AL-013', async ({ pages }) => {
    await openScreen(pages.page, '/audit');
    const links = await pages.page.locator('.ant-table-tbody a').count();
    assert.ok(links > 0, 'Receipt references in Audit Trails are plain text — no clickable link to the workspace.');
  });

  caseTest('UIUx|TC-AL-014', async ({ pages }) => {
    await openScreen(pages.page, '/audit');
    await pages.auditLog.search('System');
    const rows = pages.page.locator('.ant-table-tbody tr.ant-table-row');
    assert.ok((await rows.count()) > 0, 'No System rows.');
    assert.strictEqual(await rows.locator('button, input, a, [contenteditable="true"]').count(), 0, 'System rows have controls.');
  });

  caseTest('UIUx|TC-AL-011#2', async ({ pages }) => {
    await openScreen(pages.page, '/audit');
    await pages.auditLog.search('ZZZZ999QA');
    assert.ok(await pages.page.getByText(/no audit entries match/i).isVisible(), 'No empty-state message.');
    assert.ok((await readHeaders(pages.page)).length > 0, 'Table headers are hidden in the empty state.');
  });

  // ---------------- Created Receipts ----------------
  caseTest('UIUx|TC-CR-006', async ({ pages }) => {
    await openScreen(pages.page, '/created');
    const text = await pages.page.locator('main, .ant-layout-content').first().innerText();
    const created = Number((text.match(/receipts created\s*\n?\s*([\d,]+)/i) || [])[1]?.replace(/,/g, ''));
    const footer = Number((text.match(/([\d,]+)\s+records/i) || [])[1]?.replace(/,/g, ''));
    assert.ok(Number.isFinite(created) && Number.isFinite(footer), `Could not read tile (${created}) / footer (${footer}).`);
    assert.strictEqual(created, footer, `"Receipts created" ${created} != table total ${footer}.`);
  });

  caseTest('UIUx|TC-CR-007', async ({ pages }) => {
    await openScreen(pages.page, '/created');
    const sgd = pages.page.locator('main, .ant-layout-content').first().getByRole('button', { name: /^SGD$/ });
    assert.ok(await sgd.count(), 'No SGD chip.');
    await sgd.click();
    await pages.page.waitForTimeout(1500);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'SGD chip shows no rows.');
    rows.forEach((r) => assert.strictEqual(r.Currency, 'SGD', `${r['Receipt ID']} shows ${r.Currency} under the SGD chip.`));
  });

  caseTest('UIUx|TC-CR-008', async ({ pages }) => {
    await openScreen(pages.page, '/created');
    const customer = (await readTable(pages.page)).map((r) => r.Customer).find((c) => c && c !== '-');
    assert.ok(customer, 'No customer name to search.');
    await pages.createdReceipts.search(customer);
    await pages.page.waitForTimeout(1500);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, `Search "${customer}" returned nothing.`);
    rows.forEach((r) => assert.ok(Object.values(r).some((v) => String(v).toLowerCase().includes(customer.toLowerCase())), `${r['Receipt ID']} does not match "${customer}".`));
  });

  caseTest('UIUx|TC-CR-009', async ({ pages }) => {
    await openScreen(pages.page, '/created');
    const rows = await readTable(pages.page);
    const notCreated = rows.filter((r) => !/^receipt created$/i.test(r.Status));
    const noDoc = rows.filter((r) => blank(r['Doc number']) || /^[-—0]$/.test(r['Doc number'].trim()));
    assert.strictEqual(notCreated.length, 0, `${notCreated.length} row(s) not "Receipt Created" (e.g. ${notCreated[0] && `${notCreated[0]['Receipt ID']}: ${notCreated[0].Status}`}).`);
    assert.strictEqual(noDoc.length, 0, `${noDoc.length} row(s) without a document number.`);
  });

  // ---------------- Receipt Upload ----------------
  caseTest('UIUx|TC-RU-006', async ({ pages }) => {
    const dir = path.resolve(process.cwd(), 'load-test-files', RUN);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${RUN}-ux-upload.xlsx`);
    await buildReceiptFile(file, VALID_HEADERS, [[today().replace(/\//g, '-'), `${RUN}-R1`, 'QA UX Customer', `INV-${RUN}-1`, 'USD', '1234.50', `DOC-${RUN}-1`, 'Receipt Created']], 'xlsx');
    await openScreen(pages.page, '/upload', { days: 1 });
    await pages.gfsReceiptUpload.browseAndUploadFile(file);
    let row = null;
    for (let i = 0; i < 24 && !row; i++) {
      await pages.page.waitForTimeout(5000);
      await openScreen(pages.page, '/upload', { days: 1 });
      row = (await readTable(pages.page)).find((r) => r.File === path.basename(file)) || null;
    }
    assert.ok(row, 'Uploaded file is not listed in Recent ingests.');
    for (const col of ['File', 'Records', 'Status']) assert.ok(!blank(row[col]), `Recent ingests "${col}" is blank.`);
    assert.ok('Bank' in row, 'Recent ingests shows no Bank column for the uploaded file.');
  });

  caseTest('UIUx|TC-RU-007', async ({ pages }) => {
    await openScreen(pages.page, '/upload', { days: 7 });
    const rows = await readTable(pages.page);
    const statuses = [...new Set(rows.map((r) => r.Status))];
    assert.ok(statuses.length > 0, 'No ingests to inspect.');
    const unknown = statuses.filter((s) => !/^(processing|processed|failed)$/i.test(s));
    assert.strictEqual(unknown.length, 0, `Unexpected status labels: ${unknown.join(', ')}`);
    assert.ok((await pages.page.locator('.ant-table-tbody .ant-progress').count()) > 0 || !statuses.some((s) => /processing/i.test(s)), 'A "Processing" ingest shows no progress bar.');
  });

  caseTest('UIUx|TC-RU-008', async ({ pages }) => {
    await openScreen(pages.page, '/upload', { days: 7 });
    const rows = (await readTable(pages.page)).filter((r) => /processed/i.test(r.Status));
    assert.ok(rows.length > 0, 'No processed ingests.');
    rows.forEach((r) => assert.ok(Number.isInteger(Number(r.Records)) && Number(r.Records) >= 0, `${r.File}: Records "${r.Records}" is not a count.`));
  });

  caseTest('UIUx|TC-RU-012', async ({ pages }) => {
    const dir = path.resolve(process.cwd(), 'load-test-files', RUN);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${RUN}-unsupported.docx`);
    fs.writeFileSync(file, 'not a word document either');
    await openScreen(pages.page, '/upload', { days: 1 });
    const accept = await pages.page.locator('input[type="file"]').first().getAttribute('accept');
    assert.ok(!/docx/i.test(accept || ''), `The picker accepts .docx (${accept}).`);
    await pages.gfsReceiptUpload.browseAndUploadFile(file);
    await pages.page.waitForTimeout(4000);
    const error = (await pages.page.locator('.ant-message-error, .ant-notification-notice-error, [role="alert"]').count()) > 0;
    await openScreen(pages.page, '/upload', { days: 1 });
    const listed = (await readTable(pages.page)).some((r) => r.File === path.basename(file));
    assert.ok(error && !listed, `.docx: error shown=${error}, listed in Recent ingests=${listed}.`);
  });

  // ---------------- Matching Workspace ----------------
  // Only Exceptions receipts offer Approve match (seen live 2026-12-01; matched ones have no actions).
  caseIrreversible('UIUx|TC-RMW-006', 'approves a real match', async ({ pages }) => {
    const r = await openWorkspaceFor(pages, (x) => /^exceptions?$/i.test(x.Category));
    assert.ok(r, 'No Exceptions receipt to approve.');
    await pages.page.getByRole('button', { name: /^approve match$/i }).click();
    await pages.page.waitForTimeout(3000);
    await openScreen(pages.page, '/audit', { days: 1 });
    await pages.auditLog.search(r['Receipt ID']);
    assert.ok((await readTable(pages.page)).some((x) => /approv/i.test(x.Action)), 'No "Approved match" audit entry.');
  });

  caseTest('UIUx|TC-RMW-007', async ({ pages }) => {
    const r = await openWorkspaceFor(pages, (x) => String(x.Invoice || '').split(',').filter((s) => s.trim() && s.trim() !== '-').length > 1);
    if (!r) {
      test.skip(true, 'No multi-invoice receipt in the last 365 days.');
      return;
    }
    const text = await pages.page.locator('main, .ant-layout-content').first().innerText();
    assert.match(text, /multi invoice/i, 'Suggested action does not show "Multi Invoice Matches".');
    assert.match(text, /\d+\s*%/, 'No confidence score shown for the split suggestion.');
  });

  caseTest('UIUx|TC-RMW-008', async ({ pages }) => {
    await openWorkspaceFor(pages, () => true);
    assert.ok((await pages.page.getByRole('button', { name: /^edit match$/i }).count()) > 0, 'No "Edit match" action in the workspace (removed in the 2026-10-19 build; edits moved to the tracker row).');
  });

  caseSkip('UIUx|TC-RMW-009', 'Removed in the 30-Nov layout: the "Suggested action" card (AUTO APPLY) is gone — an Auto Matched receipt shows no actions and its declarations instead (CR-RMW-010).');

  caseTest('UIUx|TC-RMW-010', async ({ pages }) => {
    await openWorkspaceFor(pages, (x) => /^exceptions?$/i.test(x.Category));
    await pages.page.getByRole('button', { name: /^send query$/i }).click();
    const dialog = pages.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal').first();
    try {
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      await dialog.locator('#cc').fill('qa@example.com');
      await dialog.locator('#desc').fill('Draft only — not sent.');
      assert.strictEqual(await dialog.locator('#cc').inputValue(), 'qa@example.com', 'CC does not accept input.');
      assert.ok((await dialog.locator('#to').inputValue()).trim().length > 0, '"To" is not pre-filled with the stakeholder.');
    } finally {
      await dialog.getByRole('button', { name: /^cancel$/i }).click().catch(() => {});
    }
  });

  caseTest('UIUx|TC-RMW-013', async ({ pages }) => {
    const r = await openWorkspaceFor(pages, (x) => /^exceptions?$/i.test(x.Category) && amount(x.Variance) && Math.abs(amount(x.Variance)) > 0);
    assert.ok(r, 'No Exception receipt with a variance to inspect.');
    const approve = pages.page.getByRole('button', { name: /^approve match$/i });
    if (await approve.isDisabled()) return;
    // Only click when a confirmation step is guaranteed not to post: probe for a guard without committing.
    test.info().annotations.push({ type: 'note', description: `Approve is enabled for ${r['Receipt ID']} (variance ${r.Variance}); not clicked — committing would post the match.` });
    assert.fail(`"Approve match" is enabled on ${r['Receipt ID']} despite an unresolved variance (${r.Variance}); no block/confirmation is visible before approval.`);
  });

  // ---------------- Exceptions ----------------
  caseTest('UIUx|TC-EXC-010', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowRaiseQueryButton(0).click();
    try {
      await e.queryDialog.waitFor({ state: 'visible' });
      assert.ok((await e.queryToField.inputValue()).trim().length > 0, '"To" is not pre-filled with the stakeholder.');
    } finally {
      await e.queryCancelButton.click().catch(() => {});
      await e.waitForDialogClosed();
    }
  });

  caseTest('UIUx|TC-EXC-011', async ({ pages }) => {
    await openExceptions(pages);
    assert.ok((await pages.exceptions.rowSendReminderButton(0).count()) > 0, 'Exception rows have no "Send reminder" action (only Raise query / Resolve).');
  });

  caseTest('UIUx|TC-EXC-012', async ({ pages }) => {
    await openExceptions(pages);
    await withRowSelected(pages, [0, 1], async () => {
      assert.strictEqual(await pages.exceptions.getSelectedCount(), 2, 'Counter does not show "2 selected".');
      assert.ok(!(await pages.exceptions.declarationNotificationDropdown.isDisabled()), 'Declaration Notification stays disabled.');
      assert.ok(!(await pages.exceptions.notifyDropdown.isDisabled()), 'Notify stays disabled.');
    });
  });

  caseTest('UIUx|TC-EXC-013', async ({ pages }) => {
    await openExceptions(pages);
    await withRowSelected(pages, [0], async () => {
      await pages.exceptions.notifyDropdown.click();
      const popup = pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last();
      const text = await popup.innerText();
      const missing = ['Customer PIC', 'AP', 'Agency', 'GM'].filter((o) => !new RegExp(`(^|\\n)${o}(\\n|$)`).test(text));
      assert.ok(/send/i.test(text), 'Notify has no Send button.');
      assert.strictEqual(missing.length, 0, `Notify lacks: ${missing.join(', ')} (offers: ${text.replace(/\n/g, ', ')}).`);
    });
  });

  caseTest('UIUx|TC-EXC-014', async ({ pages }) => {
    await openExceptions(pages);
    await withRowSelected(pages, [0, 1], async () => {
      await pages.exceptions.declarationNotificationDropdown.click();
      const items = (await menuItems(pages.page).allInnerTexts()).map((t) => t.trim());
      assert.strictEqual(items.length, 2, `Declaration Notification offers ${JSON.stringify(items)}.`);
      assert.match(items[0], /send post declaration$/i);
      assert.match(items[1], /send post declaration and create a receipt/i);
    });
  });

  caseIrreversible('UIUx|TC-EXC-015', 'resolves a real exception', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    const before = await e.getCategoryCount(e.allExceptionsCategory);
    await e.rowResolveButton(0).click();
    await e.resolveSuccessToast.waitFor({ state: 'visible', timeout: 10000 });
    await openExceptions(pages);
    assert.strictEqual(await e.getCategoryCount(e.allExceptionsCategory), before - 1, 'Count did not drop by 1.');
  });

  caseTest('UIUx|TC-EXC-016', async ({ pages }) => {
    await openExceptions(pages);
    const wanted = ['Currency Difference', 'Missing Invoice', 'Multiple Matches', 'No Customer', 'Bank Charges', 'WHT', 'Short Payment', 'Over Payment', 'Unknown Receipt'];
    const missing = [];
    for (const cat of wanted) if (!(await pages.exceptions.categoryItem(cat).count())) missing.push(cat);
    const wht = pages.exceptions.whtCategory;
    if (await wht.count()) {
      await wht.click();
      await pages.page.waitForTimeout(1500);
      (await readTable(pages.page)).forEach((r) => assert.strictEqual(r.Exception, 'WHT', `${r.Receipt} under WHT shows "${r.Exception}".`));
    }
    assert.strictEqual(missing.length, 0, `Category tabs missing: ${missing.join(', ')}.`);
  });

  caseTest('UIUx|TC-EXC-014#2', async ({ pages }) => {
    await openExceptions(pages);
    const e = pages.exceptions;
    await e.rowRaiseQueryButton(0).click();
    await e.queryDialog.waitFor({ state: 'visible' });
    await e.queryToField.fill('');
    await e.queryDescriptionField.fill('');
    const disabled = await e.querySendButton.isDisabled();
    if (!disabled) await e.querySendButton.click();
    await pages.page.waitForTimeout(1500);
    const stillOpen = await e.queryDialog.isVisible().catch(() => false);
    if (stillOpen) {
      await e.queryCancelButton.click().catch(() => {});
      await e.waitForDialogClosed();
    }
    assert.ok(disabled || stillOpen, 'The query was submitted with empty To and Description.');
  });

  caseTest('UIUx|TC-EXC-015#2', async ({ pages }) => {
    await openExceptions(pages);
    assert.strictEqual(await pages.exceptions.getSelectedCount(), 0, 'Something is selected.');
    assert.ok(await pages.exceptions.declarationNotificationDropdown.isDisabled(), 'Declaration Notification is enabled with nothing selected.');
    assert.ok(await pages.exceptions.notifyDropdown.isDisabled(), 'Notify is enabled with nothing selected.');
  });

  // ---------------- Cash Inflow Tracker ----------------
  caseTest('UIUx|TC-CIT-006', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const excel = await pages.cashInflowTracker.exportCashInflowTrackerExcel();
    assert.ok(fs.existsSync(excel), 'Excel export did not download.');
    await pages.page.keyboard.press('Escape');
    assert.ok((await pages.cashInflowTracker.exportPdfButton.count()) > 0, 'No "Export PDF" option on the tracker.');
  });

  caseTest('UIUx|TC-CIT-007', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const wanted = ['Credit only', 'HQ only', 'Needs review', 'Matched', 'Multi invoice', 'Unknown customer'];
    const missing = [];
    for (const chip of wanted) if (!(await pages.page.getByRole('button', { name: new RegExp(`^${chip}$`, 'i') }).count())) missing.push(chip);
    assert.strictEqual(missing.length, 0, `Quick filter chips missing: ${missing.join(', ')}.`);
  });

  caseTest('UIUx|TC-CIT-008', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const rows = (await readTable(pages.page)).filter((r) => /^[-—]?$/.test(String(r.Invoice).trim()));
    assert.ok(rows.length > 0, 'No row without an extracted invoice.');
    // 19-Nov columns: "Applied Amount" (was Entered Amount), "Customer Name" (was Name of Customer);
    // an unmatched row shows "—" for both amounts.
    rows.forEach((r) => {
      assert.ok(!blank(r['Applied Amount']) && !blank(r.Variance), `${r['Receipt ID']}: blank Applied Amount/Variance.`);
      if (/^exceptions?$/i.test(r.Category)) assert.ok(/^(unassigned|-|—)$/i.test(r['Customer Name']) || /^ar$/i.test(r['Receipt Status']), `${r['Receipt ID']}: customer "${r['Customer Name']}" for an unmatched row.`);
    });
  });

  caseTest('UIUx|TC-CIT-009', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const rows = await readTable(pages.page);
    const target = rows[Math.min(1, rows.length - 1)];
    await pages.cashInflowTracker.openTransactionRow(target['Receipt ID']);
    await pages.page.waitForURL(/\/ar\/matching\//, { timeout: 20000 });
    await pages.matchingWorkspace.expectLoaded();
    assert.strictEqual(await pages.matchingWorkspace.getReceiptId(), target['Receipt ID'], 'Workspace opened a different receipt.');
  });

  caseTest('UIUx|TC-CIT-016', async ({ pages }) => {
    await openScreen(pages.page, '/tracker', { days: 30 });
    const before = (await readTable(pages.page)).map((r) => r['Receipt ID']).join(',');
    const pickers = pages.page.locator('.ant-picker input');
    await pickers.nth(0).fill(today());
    await pickers.nth(0).press('Enter');
    await pickers.nth(1).fill(daysAgo(10));
    await pickers.nth(1).press('Enter');
    await pages.page.getByRole('button', { name: /^apply$/i }).click();
    await pages.page.waitForTimeout(2500);
    const error = (await pages.page.locator('.ant-message, .ant-notification, .ant-form-item-explain-error, [role="alert"]').count()) > 0;
    const fromDay = pickerDay(await pickers.nth(0).inputValue());
    const toDay = pickerDay(await pickers.nth(1).inputValue());
    const after = (await readTable(pages.page)).map((r) => r['Receipt ID']).join(',');
    assert.ok(error || (fromDay <= toDay && after === before), `From > To accepted (from ${fromDay}, to ${toDay}); table changed: ${before !== after}.`);
  });
});

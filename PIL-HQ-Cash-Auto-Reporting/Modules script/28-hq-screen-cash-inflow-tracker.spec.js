const assert = require('assert');
const fs = require('fs');
const { test } = require('../testContexts/baseTest');
const { readWorkbookRows } = require('../utils/fileUtils');
const { AR_URL } = require('../utils/config');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readAllPages, recordCount, readHeaders, amount, blank, sgtDay } = require('../utils/hqScreens');
const ExcelJS = require('exceljs');
const JSZip = require('jszip');
const { nonArCategories } = require('../testData/cashInflowTrackerData');

/**
 * Screen-wise suite — Cash Inflow Tracker (workbook sheet "Cash Inflow
 * Tracker": TC-CIT-* plus the inline-edit cases TC-EXC-008..018 filed there,
 * and the UAT change requests CR-CIT-001..008).
 *
 * 19-Nov release (re-confirmed live 2026-11-23): columns Receipt ID, Entity,
 * Bank Name, Bank Acc No, Bank Statement Date, Accounting Date, Customer Name,
 * GFS DOC NO, Receipt Status (AR / Non-AR / Unidentified with reference /
 * Unidentified without reference), Category (Auto Matched / Manual Matched /
 * Exceptions), Currency, Receipt Amount, Applied Amount, Variance, Source,
 * Pre Declaration (Yes / No), Invoice, BL Number (30-Nov: plus Reference
 * Number after Bank Acc No and Comments after BL Number); four category tiles AR,
 * Non-AR, Unidentified with reference, Unidentified without reference
 * (toggle buttons); "Export Excel ▾" -> Export Cash Inflow Tracker / Export
 * GFS Receipt File (a .zip, one workbook per bank account).
 *
 * The tracker is read-only since the 4-Nov call (#19): row editing moved to
 * the Exceptions grid, so the inline-edit cases run there (same Edit / Save /
 * Cancel row, inputs "Applied Amount", "Invoice", "BL Number"). The BL edit
 * REALLY changes one exception and restores it; invoice / amount edits re-run
 * the ageing lookup and matching, so they only run with HQ_ALLOW_IRREVERSIBLE=1.
 * Target: env CIT_EDIT_TARGET, else the first editable exception.
 */

const BLANK_MARKERS = /^([-—–]|not found)$/i;
const viewText = (v) => (BLANK_MARKERS.test(String(v || '').trim()) ? '' : String(v || '').trim());
const TILES = ['AR', 'Non-AR', 'Unidentified with reference', 'Unidentified without reference'];

async function openTracker(pages, days = 365) {
  await openScreen(pages.page, '/tracker', { days });
  await pages.cashInflowTracker.expectLoaded();
}

async function openExceptions(pages, days = 365) {
  await openScreen(pages.page, '/exceptions', { days });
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

let target = null; // { id, original }
async function editTarget(pages) {
  if (target) return target;
  await openExceptions(pages);
  const rows = await readTable(pages.page);
  const pick = (process.env.CIT_EDIT_TARGET && rows.find((r) => r['Receipt ID'] === process.env.CIT_EDIT_TARGET))
    || rows.find((r) => viewText(r['BL Number']) && amount(r['Applied Amount']) !== null)
    // seen 2026-12-01: saving an Unapplied row (Applied Amount "—") spins with no message and saves nothing
    || rows.find((r) => viewText(r['BL Number']) && /unapplied/i.test(r['Sub-Category']))
    || rows[0];
  assert.ok(pick, 'No exception receipt to edit in the last 365 days.');
  target = { id: pick['Receipt ID'], original: snapshot(pick) };
  return target;
}

async function saveFields(pages, id, fields) {
  await exceptionRow(pages, id);
  const t = pages.cashInflowTracker;
  const row = t.rowByReceiptId(id);
  await t.startRowEdit(row);
  if (fields.invoice !== undefined) await t.rowEditInput(row, 'Invoice').fill(fields.invoice);
  if (fields.bl !== undefined) await t.rowEditInput(row, 'BL Number').fill(fields.bl);
  if (fields.applied !== undefined) await t.rowEditInput(row, 'Applied Amount').fill(fields.applied === null ? '' : String(fields.applied));
  await t.saveRowEdit(row);
}

async function restore(pages) {
  if (!target) return;
  const row = await exceptionRow(pages, target.id);
  assert.ok(row, `Receipt ${target.id} is no longer in Exceptions — check it by hand.`);
  const now = snapshot(row);
  const o = target.original;
  const fields = {};
  if (now.invoice !== o.invoice) fields.invoice = o.invoice;
  if (now.bl !== o.bl) fields.bl = o.bl;
  if (now.applied !== o.applied) fields.applied = o.applied;
  if (Object.keys(fields).length) await saveFields(pages, target.id, fields);
  assert.deepStrictEqual(snapshot(await exceptionRow(pages, target.id)), o, `Receipt ${target.id} was not restored to its original values.`);
}

async function auditEntriesFor(pages, id) {
  await openScreen(pages.page, '/audit', { days: 1 });
  await pages.auditLog.search(id);
  return (await readTable(pages.page)).filter((r) => Object.values(r).some((v) => String(v).includes(id)));
}

async function clickTile(page, tile) {
  await page.getByRole('button', { name: tile, exact: true }).click();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

/** Receipt ids of a GFS receipt export: a .zip holding one workbook per bank account ("*Receipt Number" column). */
async function gfsReceiptIds(file) {
  const buffers = [];
  if (/\.zip$/i.test(file)) {
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    for (const name of Object.keys(zip.files).filter((n) => /\.xlsx$/i.test(n))) buffers.push(await zip.files[name].async('nodebuffer'));
  } else buffers.push(fs.readFileSync(file));
  const ids = [];
  let hasColumn = false;
  for (const buf of buffers) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const sheet = wb.worksheets[0];
    let receiptCol = null;
    for (let r = 1; r <= sheet.rowCount; r++) {
      const row = sheet.getRow(r);
      if (!receiptCol) {
        row.eachCell((cell, col) => { if (/receipt number/i.test(String(cell.text))) receiptCol = col; });
        continue;
      }
      const v = String(row.getCell(receiptCol).text || '').trim();
      if (v) ids.push(v);
    }
    hasColumn = hasColumn || !!receiptCol;
  }
  return { ids, files: buffers.length, hasColumn };
}


test.describe('HQ Cash - Cash Inflow Tracker', () => {
  test.afterAll(async ({ browser }) => {
    // Safety net: if an edit test failed midway, put the receipt back.
    if (!target) return;
    const { TestContext } = require('../testContexts/testContext');
    const ctx = await browser.newContext({ storageState: require('../utils/config').STORAGE_STATE_PATH });
    try {
      const page = await ctx.newPage();
      const pages = new TestContext(page);
      await restore(pages);
    } catch (e) {
      console.error(`afterAll restore of ${target.id} failed: ${e.message}`);
    } finally {
      await ctx.close();
    }
  });

  caseTest('Cash Inflow Tracker|TC-CIT-001', async ({ pages }) => {
    await openTracker(pages);
    const headers = await readHeaders(pages.page);
    for (const col of ['Receipt ID', 'Entity', 'Accounting Date', 'Bank Statement Date', 'Receipt Status', 'Category']) {
      assert.ok(headers.includes(col), `No "${col}" column (has ${JSON.stringify(headers)}).`);
    }
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'Tracker lists no records for the last 365 days.');
    rows.forEach((r) => assert.ok(/^RCT-/.test(r['Receipt ID']) || r['Receipt ID'], `A row has no Receipt ID: ${JSON.stringify(r)}`));
  });

  caseTest('Cash Inflow Tracker|TC-CIT-002', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readTable(pages.page);
    const problems = [];
    rows.forEach((r) => {
      for (const col of ['Entity', 'Bank Name', 'Bank Acc No', 'Currency']) if (blank(viewText(r[col]))) problems.push(`${r['Receipt ID']}: blank ${col}`);
      if (!/^[A-Z]{3}$/.test(r.Currency || '')) problems.push(`${r['Receipt ID']}: currency "${r.Currency}"`);
      if (!(amount(r['Receipt Amount']) > 0)) problems.push(`${r['Receipt ID']}: Receipt Amount "${r['Receipt Amount']}" is not a credit`);
    });
    assert.strictEqual(problems.length, 0, `Master data gaps: ${problems.slice(0, 10).join('; ')}`);
  });

  caseTest('Cash Inflow Tracker|TC-CIT-003', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readTable(pages.page);
    const withInvoice = rows.find((r) => viewText(r.Invoice));
    assert.ok(withInvoice, 'No row with an invoice to search for.');
    const term = viewText(withInvoice.Invoice).split(',')[0].trim();
    await pages.cashInflowTracker.search(term);
    const found = await readTable(pages.page);
    assert.ok(found.length > 0, `Search "${term}" returned nothing.`);
    // Search also matches amounts, which render with thousands separators ("216,290.00USD").
    const norm = (v) => String(v).toUpperCase().replace(/,/g, '');
    found.forEach((r) => assert.ok(Object.values(r).some((v) => norm(v).includes(norm(term))), `Row ${r['Receipt ID']} does not contain "${term}".`));
  });

  caseTest('Cash Inflow Tracker|TC-CIT-004', async ({ pages }) => {
    await openTracker(pages, 365);
    const wide = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
    await openTracker(pages, 7);
    const narrow = (await readAllPages(pages.page)).map((r) => r['Receipt ID']);
    assert.ok(narrow.length <= wide.size, `7-day window shows ${narrow.length} rows, more than the 365-day window (${wide.size}).`);
    narrow.forEach((id) => assert.ok(wide.has(id), `${id} appears in the 7-day window but not the 365-day window.`));
  });

  // The quick-filter chips (HQ only / Exception / Matched / ...) were replaced by the four category tiles on 18-Nov.
  caseTest('Cash Inflow Tracker|TC-CIT-004#2', async ({ pages }) => {
    const failures = [];
    for (const tile of TILES) {
      await openTracker(pages);
      await clickTile(pages.page, tile);
      const rows = await readAllPages(pages.page);
      const bad = rows.filter((r) => r['Receipt Status'].toLowerCase() !== tile.toLowerCase());
      if (bad.length) failures.push(`"${tile}": ${bad.length}/${rows.length} rows don't fit (e.g. ${bad[0]['Receipt ID']} ${bad[0]['Receipt Status']})`);
    }
    assert.strictEqual(failures.length, 0, failures.join('; '));
  });

  caseTest('Cash Inflow Tracker|TC-CIT-005', async ({ pages }) => {
    await openTracker(pages);
    const onScreen = await readAllPages(pages.page);
    const file = await pages.cashInflowTracker.exportCashInflowTrackerExcel();
    const parsed = await readWorkbookRows(file);
    assert.strictEqual(parsed.rows.length, onScreen.length, `Export has ${parsed.rows.length} rows, the screen lists ${onScreen.length}.`);
    const idKey = parsed.headers.find((h) => /receipt id/i.test(h));
    const fileIds = new Set(parsed.rows.map((r) => String(r[idKey]).trim()));
    onScreen.forEach((r) => assert.ok(fileIds.has(r['Receipt ID']), `${r['Receipt ID']} is on screen but not in the export.`));
  });

  caseTest('Cash Inflow Tracker|TC-CIT-006', async ({ pages }) => {
    await openTracker(pages);
    const onScreen = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
    const file = await pages.cashInflowTracker.exportGfsReceiptFileExcel();
    const { ids, hasColumn } = await gfsReceiptIds(file);
    assert.ok(hasColumn, 'GFS Receipt File has no "Receipt Number" column.');
    assert.ok(ids.length > 0, 'GFS Receipt File lists no receipts.');
    ids.forEach((id) => assert.ok(onScreen.has(id), `GFS file lists ${id}, which is not in the tracker window.`));
  });

  // ---- Inline edits — on the Exceptions grid since the 4-Nov call (#19)
  caseIrreversible('Cash Inflow Tracker|TC-EXC-008', 'invoice edit re-runs the ageing lookup and matching', async ({ pages }) => {
    const { id, original } = await editTarget(pages);
    const tag = `QA${Date.now().toString().slice(-6)}`;
    try {
      await saveFields(pages, id, { invoice: original.invoice ? `${original.invoice},${tag}` : tag });
      const now = await exceptionRow(pages, id);
      assert.ok(now && viewText(now.Invoice).split(',').map((s) => s.trim()).includes(tag), `Invoice reads "${now && now.Invoice}" after saving.`);
    } finally {
      await restore(pages);
    }
  });

  caseTest('Cash Inflow Tracker|TC-EXC-009', async ({ pages }) => {
    const { id } = await editTarget(pages);
    const tag = `QABL${Date.now().toString().slice(-6)}`;
    try {
      await saveFields(pages, id, { bl: tag });
      const now = await exceptionRow(pages, id);
      assert.ok(now, `${id} left Exceptions after editing its BL Number.`);
      assert.strictEqual(viewText(now['BL Number']), tag, `BL Number reads "${now['BL Number']}" after saving.`);
    } finally {
      await restore(pages);
    }
  });

  caseIrreversible('Cash Inflow Tracker|TC-EXC-010', 'amount edit changes the variance / matching', async ({ pages }) => {
    const { id, original } = await editTarget(pages);
    const next = Number(((original.applied || 0) + 0.01).toFixed(2));
    try {
      await saveFields(pages, id, { applied: next });
      const now = await exceptionRow(pages, id);
      assert.strictEqual(now && amount(now['Applied Amount']), next, `Applied Amount reads "${now && now['Applied Amount']}" after saving.`);
    } finally {
      await restore(pages);
    }
  });

  caseTest('Cash Inflow Tracker|TC-EXC-011', async ({ pages }) => {
    const { id } = await editTarget(pages);
    await exceptionRow(pages, id);
    const t = pages.cashInflowTracker;
    const row = t.rowByReceiptId(id);
    await t.startRowEdit(row);
    const labels = await row.locator('input[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')).filter((l) => !/^select row/i.test(l)));
    await t.cancelRowEdit(row);
    assert.ok(labels.includes('Invoice') && labels.includes('Applied Amount'), `Row edit offers ${labels.join(', ')}.`);
    assert.ok(labels.includes('Currency'), `Currency is not editable in the row edit (only ${labels.join(', ')}).`);
  });

  caseTest('Cash Inflow Tracker|TC-EXC-012', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readTable(pages.page);
    const editable = await pages.page.locator('.ant-table-tbody tr.ant-table-row').getByRole('button', { name: /^edit$/i }).count();
    assert.strictEqual(editable, 0, `${editable} tracker row(s) carry an Edit button — the tracker must be read-only.`);
    const auto = rows.filter((r) => /^auto matched$/i.test(r.Category)).map((r) => r['Receipt ID']);
    assert.ok(auto.length > 0, 'No Auto Matched receipts to check.');
    await openExceptions(pages);
    const listed = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
    const editableAuto = auto.filter((id) => listed.has(id));
    assert.deepStrictEqual(editableAuto, [], `Auto Matched receipts listed (editable) in Exceptions: ${editableAuto.join(', ')}`);
  });

  caseTest('Cash Inflow Tracker|TC-EXC-013', async ({ pages }) => {
    const { id } = await editTarget(pages);
    const tag = `QABL${Date.now().toString().slice(-6)}`;
    const before = (await auditEntriesFor(pages, id)).length;
    try {
      await saveFields(pages, id, { bl: tag });
    } finally {
      await restore(pages);
    }
    const entries = await auditEntriesFor(pages, id);
    assert.ok(entries.length > before, `No new audit entry for ${id} after editing (was ${before}, now ${entries.length}).`);
    const latest = entries[0];
    const detail = `${latest.Action} ${latest.Details}`;
    assert.ok(latest.Actor && latest.Timestamp, 'Latest audit entry lacks actor/timestamp.');
    assert.ok(/bl/i.test(detail) && detail.includes(tag), `Audit entry does not show the field, old and new value: "${detail}".`);
  });

  caseSkip('Cash Inflow Tracker|TC-EXC-014', 'Expected behaviour is unconfirmed in the workbook ("logged or not logged as per the requirement (please confirm)").');

  caseTest('Cash Inflow Tracker|TC-EXC-015', async ({ pages }) => {
    const { id, original } = await editTarget(pages);
    const before = (await auditEntriesFor(pages, id)).length;
    await exceptionRow(pages, id);
    const t = pages.cashInflowTracker;
    const row = t.rowByReceiptId(id);
    await t.startRowEdit(row);
    await t.rowEditInput(row, 'BL Number').fill(`CANCELLED${Date.now().toString().slice(-4)}`);
    await t.cancelRowEdit(row);
    assert.deepStrictEqual(snapshot(await exceptionRow(pages, id)), original, 'Row changed after Cancel.');
    const after = (await auditEntriesFor(pages, id)).length;
    assert.strictEqual(after, before, `Cancel created ${after - before} audit entr(ies).`);
  });

  caseIrreversible('Cash Inflow Tracker|TC-EXC-016', 'an accepted invalid amount changes the receipt', async ({ pages }) => {
    const { id, original } = await editTarget(pages);
    const results = [];
    try {
      for (const bad of ['-50', 'abc']) {
        await exceptionRow(pages, id);
        const t = pages.cashInflowTracker;
        const row = t.rowByReceiptId(id);
        await t.startRowEdit(row);
        await t.rowEditInput(row, 'Applied Amount').fill(bad);
        await t.rowSaveButton(row).click();
        await pages.page.waitForTimeout(1500);
        const stillEditing = await t.rowSaveButton(row).isVisible().catch(() => false);
        const error = (await pages.page.locator('.ant-form-item-explain-error, .ant-message-error, .ant-notification-notice-error, [role="alert"]').count()) > 0;
        if (stillEditing) await t.cancelRowEdit(row).catch(() => {});
        const now = snapshot(await exceptionRow(pages, id));
        results.push({ bad, blocked: (stillEditing || error) && now.applied === original.applied, saved: now.applied });
        if (now.applied !== original.applied) await restore(pages);
      }
    } finally {
      await restore(pages);
    }
    const accepted = results.filter((r) => !r.blocked);
    assert.strictEqual(accepted.length, 0, `Invalid amounts accepted: ${accepted.map((r) => `"${r.bad}" -> saved ${r.saved}`).join('; ')}`);
  });

  caseTest('Cash Inflow Tracker|TC-EXC-017', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readTable(pages.page);
    await pages.cashInflowTracker.openTransactionRow(0);
    await pages.page.waitForURL(/\/ar\/matching\//, { timeout: 20000 });
    await pages.matchingWorkspace.expectLoaded();
    assert.strictEqual(await pages.matchingWorkspace.getReceiptId(), rows[0]['Receipt ID'], 'Workspace opened a different receipt.');
    for (const panel of ['Raw bank statement', 'AR aging matches']) assert.ok(await pages.page.getByText(panel).first().isVisible(), `"${panel}" panel missing.`);
  });

  // "Entered Amount" is "Applied Amount" since 19-Nov; a receipt with nothing applied carries its full amount as variance.
  caseTest('Cash Inflow Tracker|TC-EXC-018', async ({ pages }) => {
    await openTracker(pages);
    const rows = (await readAllPages(pages.page)).filter((r) => amount(r['Receipt Amount']) !== null);
    assert.ok(rows.length > 0, 'No rows with a Receipt Amount.');
    const bad = rows.filter((r) => Math.abs(amount(r['Receipt Amount']) - (amount(r['Applied Amount']) || 0) - amount(r.Variance)) > 0.01);
    assert.strictEqual(bad.length, 0, `Variance != Receipt - Applied for: ${bad.slice(0, 10).map((r) => `${r['Receipt ID']} (${r['Receipt Amount']} - ${r['Applied Amount']} vs ${r.Variance})`).join('; ')}`);
  });

  caseTest('Cash Inflow Tracker|TC-CIT-019', async ({ pages }) => {
    await openTracker(pages);
    await pages.cashInflowTracker.search('ZZZ999QA');
    assert.ok(await pages.page.getByText(/no transactions match this filter/i).isVisible(), 'No empty-state message for a search with no matches.');
    assert.strictEqual((await readTable(pages.page)).length, 0, 'Rows shown for a search with no matches.');
  });

  caseTest('Cash Inflow Tracker|TC-CIT-020', async ({ pages }) => {
    await openTracker(pages);
    const rows = (await readTable(pages.page)).filter((r) => !viewText(r.Invoice));
    assert.ok(rows.length > 0, 'No row without an extracted invoice to check.');
    const broken = [];
    rows.forEach((r) => Object.entries(r).forEach(([h, v]) => { if (h !== 'Actions' && blank(v)) broken.push(`${r['Receipt ID']}: "${h}" is blank`); }));
    assert.strictEqual(broken.length, 0, `Blank cells instead of placeholders: ${broken.slice(0, 8).join('; ')}`);
  });

  // ---- UAT change requests, 12 / 18 / 19-Nov-2026 (testcases/changeRequests.testcases.js)
  caseTest('Cash Inflow Tracker|CR-CIT-001', async ({ pages }) => {
    const { page } = pages;
    await openScreen(page, '', { days: 365 });
    const tileValue = async (label) => Number((await pages.dashboard.getKpiValue(pages.dashboard.kpiCard(label))).replace(/[^\d]/g, ''));
    const dash = {
      AR: await tileValue('AR receipts'),
      'Non-AR': await tileValue('Non-AR receipts'),
      'Unidentified with reference': await tileValue('UnIdentified with reference'),
      'Unidentified without reference': await tileValue('UnIdentified without reference'),
    };
    await openTracker(pages);
    const total = await recordCount(page);
    const problems = [];
    for (const tile of TILES) {
      assert.strictEqual(await page.getByRole('button', { name: tile, exact: true }).count(), 1, `No "${tile}" tile.`);
      await clickTile(page, tile);
      const rows = await readAllPages(page);
      const wrong = rows.filter((r) => r['Receipt Status'].toLowerCase() !== tile.toLowerCase());
      if (wrong.length) problems.push(`"${tile}" lists ${wrong.length} other row(s), e.g. ${wrong[0]['Receipt ID']} (${wrong[0]['Receipt Status']})`);
      if (rows.length !== dash[tile]) problems.push(`"${tile}" lists ${rows.length}, Dashboard shows ${dash[tile]}`);
      await clickTile(page, tile);
      const cleared = await recordCount(page);
      if (cleared !== total) problems.push(`clicking "${tile}" again leaves ${cleared} of ${total} rows`);
    }
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  caseTest('Cash Inflow Tracker|CR-CIT-002', async ({ pages }) => {
    const { page } = pages;
    await openTracker(pages);
    const all = await readAllPages(page);
    const pick = ['AR', 'Unidentified with reference'];
    for (const tile of pick) await clickTile(page, tile);
    const rows = await readAllPages(page);
    const want = all.filter((r) => pick.some((p) => p.toLowerCase() === r['Receipt Status'].toLowerCase())).length;
    assert.strictEqual(rows.length, want, `Tiles ${pick.join(' + ')} list ${rows.length} rows, expected ${want} (the category filter is not multi-select).`);
    const file = await pages.cashInflowTracker.exportCashInflowTrackerExcel();
    const parsed = await readWorkbookRows(file);
    const ids = new Set(rows.map((r) => r['Receipt ID']));
    const idKey = parsed.headers.find((h) => /receipt id/i.test(h));
    const extra = parsed.rows.filter((r) => !ids.has(String(r[idKey]).trim())).length;
    assert.ok(parsed.rows.length === rows.length && extra === 0, `Export holds ${parsed.rows.length} rows (${extra} outside the filter), the filtered grid ${rows.length}.`);
  });

  caseTest('Cash Inflow Tracker|CR-CIT-003', async ({ pages }) => {
    await openTracker(pages);
    const headers = await readHeaders(pages.page);
    const ordered = ['Receipt ID', 'Entity', 'Bank Name', 'Bank Acc No', 'Reference Number', 'Bank Statement Date', 'Accounting Date', 'Customer Name', 'GFS DOC NO',
      'Receipt Status', 'Category', 'Currency', 'Receipt Amount', 'Applied Amount', 'Variance', 'Source', 'Pre Declaration', 'Invoice', 'BL Number'];
    const idx = ordered.map((h) => headers.indexOf(h));
    const missing = ordered.filter((h, i) => idx[i] < 0);
    assert.deepStrictEqual(missing, [], `Missing columns ${missing.join(', ')} (has ${headers.join(' | ')}).`);
    const outOfOrder = idx.slice(1).map((v, i) => (v < idx[i] ? `${ordered[i + 1]} before ${ordered[i]}` : null)).filter(Boolean);
    assert.deepStrictEqual(outOfOrder, [], `Columns not in the agreed order: ${outOfOrder.join('; ')}.`);
    // 30-Nov: a "Comments" column follows BL Number; Invoice / BL Number close the receipt columns.
    const tail = headers.filter((h) => h !== 'Comments').slice(-2);
    assert.deepStrictEqual(tail, ['Invoice', 'BL Number'], `Invoice / BL Number are not the last receipt columns (${headers.join(' | ')}).`);
    assert.ok(headers.includes('Comments') && headers.indexOf('Comments') > headers.indexOf('BL Number'), `No "Comments" column after BL Number (${headers.join(' | ')}).`);
    assert.ok(headers.includes('Category') && !headers.some((h) => /sub-?category/i.test(h)), `Expected "Category", not "Subcategory" (${headers.join(' | ')}).`);
    assert.ok(headers.includes('Pre Declaration'), `No "Pre Declaration" column (${headers.join(' | ')}).`);
    const values = new Set((await readAllPages(pages.page)).map((r) => r['Pre Declaration']));
    [...values].forEach((v) => assert.match(v, /^(yes|no)$/i, `Pre Declaration holds "${v}", expected Yes / No.`));
  });

  caseTest('Cash Inflow Tracker|CR-CIT-004', async ({ pages }) => {
    await openTracker(pages);
    const rows = (await readAllPages(pages.page)).filter((r) => /^exceptions?$/i.test(r.Category));
    assert.ok(rows.length > 0, 'No Exceptions rows to check.');
    const filled = rows.filter((r) => viewText(r['GFS DOC NO'])).map((r) => `${r['Receipt ID']} (${r['GFS DOC NO']})`);
    assert.deepStrictEqual(filled, [], `GFS DOC NO filled on receipts not uploaded to GFS: ${filled.slice(0, 10).join('; ')}`);
  });

  caseTest('Cash Inflow Tracker|CR-CIT-005', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readAllPages(pages.page);
    // Seen live 2026-12-03: a submitted Non-AR post declaration turns the receipt's Category into its
    // Payment Confirmation (GL / Tax / Treasury / AP Refund ...) — allowed on Non-AR receipts only.
    const nonAr = new Set(nonArCategories.map((c) => c.toLowerCase()));
    const unexpected = new Set(rows.filter((r) => !/^(auto matched|manual matched|exceptions?|completed)$/i.test(r.Category)
      && !(/^non-?ar$/i.test(r['Receipt Status']) && nonAr.has(String(r.Category).trim().toLowerCase()))).map((r) => `${r.Category} (${r['Receipt Status']})`));
    assert.deepStrictEqual([...unexpected], [], `Unexpected Category: ${[...unexpected].join(', ')}.`);
    const withVariance = rows.filter((r) => /^auto matched$/i.test(r.Category) && (Math.abs(amount(r.Variance) || 0) > 0.009 || amount(r['Applied Amount']) !== amount(r['Receipt Amount'])));
    assert.deepStrictEqual(withVariance.map((r) => `${r['Receipt ID']} (${r['Receipt Amount']} / ${r['Applied Amount']} / ${r.Variance})`), [], 'Auto Matched receipts carrying a variance.');
  });

  caseTest('Cash Inflow Tracker|CR-CIT-006', async ({ pages }) => {
    await openScreen(pages.page, '', { days: 365 });
    const credit = Number((await pages.dashboard.getKpiValue(pages.dashboard.kpiCard('Credit transactions'))).replace(/[^\d]/g, ''));
    await openTracker(pages);
    const rows = await recordCount(pages.page);
    assert.strictEqual(rows, credit, `Tracker lists ${rows} records, Dashboard Credit transactions ${credit} for the same window.`);
  });

  caseTest('Cash Inflow Tracker|CR-CIT-007', async ({ pages }) => {
    await openTracker(pages, 30);
    const rows = await readAllPages(pages.page);
    const file = await pages.cashInflowTracker.exportGfsReceiptFileExcel();
    const { ids, files } = await gfsReceiptIds(file);
    const inFile = new Set(ids);
    const nonAr = rows.filter((r) => /^non-?ar$/i.test(r['Receipt Status']) && inFile.has(r['Receipt ID'])).map((r) => r['Receipt ID']);
    const missing = rows.filter((r) => !/^non-?ar$/i.test(r['Receipt Status']) && !inFile.has(r['Receipt ID'])).map((r) => `${r['Receipt ID']} (${r['Receipt Status']})`);
    assert.deepStrictEqual(nonAr, [], `Non-AR receipts in the GFS export (${files} workbook(s)): ${nonAr.join(', ')}`);
    assert.deepStrictEqual(missing, [], `Receipts missing from the GFS export (${files} workbook(s)): ${missing.slice(0, 10).join('; ')}`);
  });

  caseTest('Cash Inflow Tracker|CR-CIT-008', async ({ pages }) => {
    await openTracker(pages);
    const edit = await pages.page.locator('.ant-table-tbody tr.ant-table-row').getByRole('button', { name: /^edit$/i }).count();
    assert.strictEqual(edit, 0, `${edit} tracker row(s) still offer Edit.`);
  });

  // 30-Nov #1: a pre-declaration matched without a variance is "Auto Matched" in the tracker.
  caseTest('Cash Inflow Tracker|CR-CIT-009', async ({ pages }) => {
    const { page } = pages;
    await page.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.locator('.ant-table thead th').first().waitFor({ state: 'visible', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const auto = (await readAllPages(page)).filter((p) => /^closed$/i.test(p.Status) && !blank(p['Matched Source'])
      && amount(p['Bank Statement Amount']) !== null && amount(p['Bank Statement Amount']) === amount(p['Pre Declaration Amount']));
    if (!auto.length) test.skip(true, 'No Closed pre-declaration matched without a variance.');
    await openTracker(pages);
    const rows = await readAllPages(page);
    const refs = (p) => p['Invoice/BLNumber'].split(/[,;\s]+/).filter(Boolean);
    const problems = [];
    for (const p of auto) {
      const hit = rows.filter((r) => refs(p).some((ref) => [r.Invoice, r['BL Number']].some((v) => String(v || '').split(/[,;\s]+/).includes(ref))));
      if (!hit.length) { problems.push(`${p['Pre-Declaration ID']} (${refs(p).join(', ')}): no tracker receipt`); continue; }
      hit.filter((r) => !/^auto matched$/i.test(r.Category)).forEach((r) => problems.push(`${p['Pre-Declaration ID']} -> ${r['Receipt ID']} is "${r.Category}"`));
    }
    assert.deepStrictEqual(problems, [], `Auto-matched pre-declarations: ${problems.join('; ')}.`);
  });

  // 30-Nov #8: two decimals across the application (a rounding variance may show more, CR-RMW-009).
  caseTest('Cash Inflow Tracker|CR-CIT-010', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readAllPages(pages.page);
    assert.ok(rows.length, 'No tracker rows to check.');
    const bad = [];
    for (const r of rows) {
      for (const k of ['Receipt Amount', 'Applied Amount', 'Variance']) {
        const v = String(r[k] || '').trim();
        if (blank(v) || /^[-—–]$/.test(v)) continue;
        const dp = (v.match(/\.(\d+)/) || ['', ''])[1].length;
        const roundingVariance = k === 'Variance' && dp > 2 && Math.abs(amount(v)) < 0.01;
        if (dp !== 2 && !roundingVariance) bad.push(`${r['Receipt ID']} ${k} "${v}"`);
      }
    }
    assert.deepStrictEqual(bad, [], `Amounts not shown with two decimals: ${bad.slice(0, 10).join('; ')}${bad.length > 10 ? ` (+${bad.length - 10} more)` : ''}.`);
  });

  // 1-Dec #7: customer name shown; the Invoice and BL Number columns do not repeat the same reference.
  caseTest('Cash Inflow Tracker|CR-CIT-011', async ({ pages }) => {
    await openTracker(pages);
    const rows = await readAllPages(pages.page);
    const matched = rows.filter((r) => /^ar$/i.test(r['Receipt Status']) && /^(auto|manual) matched$/i.test(r.Category));
    const noName = matched.filter((r) => !viewText(r['Customer Name'])).map((r) => r['Receipt ID']);
    const same = rows.filter((r) => viewText(r.Invoice) && viewText(r.Invoice) === viewText(r['BL Number'])).map((r) => `${r['Receipt ID']} (${r.Invoice})`);
    const problems = [];
    if (noName.length) problems.push(`${noName.length} matched AR row(s) without a Customer Name: ${noName.slice(0, 5).join(', ')}`);
    if (same.length) problems.push(`${same.length} row(s) with the same value in Invoice and BL Number: ${same.slice(0, 5).join(', ')}`);
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  // 1-Dec #8: the date filter is on the bank statement date.
  caseTest('Cash Inflow Tracker|CR-CIT-012', async ({ pages }) => {
    await openTracker(pages, 30);
    const wide = await readAllPages(pages.page);
    // a day whose receipts include some booked on another day shows the difference best
    const days = [...new Set(wide.map((r) => r['Bank Statement Date']))].filter(Boolean);
    const day = days.find((d) => wide.some((r) => r['Bank Statement Date'] === d && sgtDay(r['Accounting Date']) !== sgtDay(d))) || days[0];
    if (!day) test.skip(true, 'No tracker rows in the last 30 days.');
    // the grid shows dates as DD/Mon/YYYY, the pickers' own format
    await openScreen(pages.page, '/tracker', { from: day, to: day });
    const listed = await readAllPages(pages.page);
    const outside = listed.filter((r) => sgtDay(r['Bank Statement Date']) !== sgtDay(day)).map((r) => `${r['Receipt ID']} (statement ${r['Bank Statement Date']}, accounting ${r['Accounting Date']})`);
    const expected = wide.filter((r) => sgtDay(r['Bank Statement Date']) === sgtDay(day)).length;
    assert.deepStrictEqual(outside, [], `Range ${day} lists rows with another Bank Statement Date: ${outside.slice(0, 5).join('; ')}.`);
    assert.strictEqual(listed.length, expected, `Range ${day} lists ${listed.length} row(s); ${expected} have that Bank Statement Date.`);
  });
});

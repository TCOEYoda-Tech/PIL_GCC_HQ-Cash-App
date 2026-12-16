const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { daysAgo, today } = require('../utils/dateUtils');
const { readWorkbookRows } = require('../utils/fileUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readAllPages, appDate, sgtDay, pickerDay } = require('../utils/hqScreens');

/**
 * Screen-wise suite — Audit Trails (workbook sheet "Audit Trails",
 * TC-AL-001..014).
 *
 * Confirmed live 2026-10-19: /ar/audit lists Timestamp / Actor / Action /
 * Details (20 per page, "Page x of y · N records"), a "Search actor,
 * action, receipt…" box and "Export audit trails". System entries (e.g.
 * "Payment confirmed", "Pre Declaration match") carry Actor "System"; user
 * entries ("Edit", "Move to", "Sent query", "Exception resolved", "GFS
 * Receipt File") carry the user's name. Receipt IDs in Details are plain
 * text, there is no per-receipt "Audit Trail" button on the receipt lists,
 * and "Edit" entries read just "<receipt> edited".
 *
 * Read-only.
 */

async function openAudit(pages, days = 365) {
  await openScreen(pages.page, '/audit', { days });
  await pages.auditLog.expectLoaded();
}

async function search(pages, term) {
  await pages.auditLog.search(term);
  return readTable(pages.page);
}

function newestFirst(rows) {
  const t = rows.map((r) => appDate(r.Timestamp)).filter(Boolean).map((d) => d.getTime());
  for (let i = 1; i < t.length; i++) if (t[i - 1] < t[i]) return `row ${i} (${rows[i].Timestamp}) is newer than row ${i - 1} (${rows[i - 1].Timestamp})`;
  return null;
}

/** Receipt with the most audit entries among the tracker's receipts. */
let richest = null;
async function richestReceipt(pages) {
  if (richest) return richest;
  // Seen live 2026-12-06: the tracker's newest receipts only carry "Edit" entries, so first take the
  // receipts Audit Trails itself shows with the most distinct actions (as spec 24 does).
  await openAudit(pages);
  const entries = await readAllPages(pages.page, 10).catch(() => []);
  const actionsById = new Map();
  for (const e of entries) {
    for (const id of new Set(Object.values(e).join(' ').match(/RCT-[0-9a-f-]{36}/gi) || [])) {
      if (!actionsById.has(id)) actionsById.set(id, new Set());
      actionsById.get(id).add(e.Action);
    }
  }
  const top = [...actionsById].filter(([, a]) => a.size > 1).sort((a, b) => b[1].size - a[1].size).map(([id]) => id).slice(0, 3);
  if (top.length) {
    const distinct = (rows) => new Set(rows.map((r) => r.Action)).size;
    let best = { id: null, rows: [] };
    for (const id of top) {
      const rows = await search(pages, id);
      if (distinct(rows) > distinct(best.rows) || (distinct(rows) === distinct(best.rows) && rows.length > best.rows.length)) best = { id, rows };
    }
    if (best.id) { richest = best; return best; }
  }
  await openScreen(pages.page, '/tracker');
  // Seen live 2026-12-01: an Auto Matched receipt's only entry is "Payment confirmed"; a Manual
  // Matched one went through an exception and an approval, so look those up first.
  const rank = (r) => (/^manual matched$/i.test(r.Category) ? 0 : /^exceptions?$/i.test(r.Category) ? 1 : 2);
  const ids = (await readAllPages(pages.page)).sort((x, y) => rank(x) - rank(y)).map((r) => r['Receipt ID']).slice(0, 10);
  await openAudit(pages);
  let best = { id: null, rows: [] };
  for (const id of ids) {
    const rows = await search(pages, id);
    if (rows.length > best.rows.length) best = { id, rows };
  }
  richest = best;
  return best;
}


test.describe('HQ Cash - Audit Trails', () => {
  caseTest('Audit Trails|TC-AL-001', async ({ pages }) => {
    await openAudit(pages);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'Audit Trails is empty for the last 365 days.');
    const order = newestFirst(rows);
    assert.ok(!order, `Not most-recent-first: ${order}.`);
    const systemRows = await search(pages, 'System');
    assert.ok(systemRows.some((r) => r.Actor === 'System'), 'No system-generated entries in the trail.');
  });

  caseTest('Audit Trails|TC-AL-002', async ({ pages }) => {
    await openAudit(pages);
    const actor = (await readTable(pages.page)).map((r) => r.Actor).find((a) => a && a !== 'System');
    assert.ok(actor, 'No user actor to search for.');
    const rows = await search(pages, actor);
    assert.ok(rows.length > 0, `Search "${actor}" returned nothing.`);
    rows.forEach((r) => assert.ok(Object.values(r).some((v) => String(v).includes(actor)), `Row "${r.Action} | ${r.Details}" does not match "${actor}".`));
  });

  caseTest('Audit Trails|TC-AL-003', async ({ pages }) => {
    await openAudit(pages, 7);
    // The footer can still show the default window's count right after Apply
    // (2026-10-21: read 192 while the 7-day filter held 396) — read until stable.
    const readFooter = () => pages.page.getByText(/\d+\s+records/i).first().innerText().catch(() => '');
    let footer = await readFooter();
    for (let i = 0; i < 10; i++) {
      await pages.page.waitForTimeout(1500);
      const again = await readFooter();
      if (again === footer) break;
      footer = again;
    }
    const total = Number((footer.match(/(\d+)\s+records/i) || [])[1]);
    const file = await pages.auditLog.exportAuditLog();
    const parsed = await readWorkbookRows(file);
    assert.ok(Number.isFinite(total), `No "N records" footer to compare with ("${footer}").`);
    assert.strictEqual(parsed.rows.length, total, `Export has ${parsed.rows.length} rows; the screen's filter holds ${total}.`);
  });

  caseTest('Audit Trails|TC-AL-004', async ({ pages }) => {
    await openAudit(pages);
    const rows = (await search(pages, 'System')).filter((r) => r.Actor === 'System');
    assert.ok(rows.length > 0, 'No System entries.');
    const thin = rows.filter((r) => !String(r.Details || '').trim());
    assert.strictEqual(thin.length, 0, `${thin.length} System entr(ies) have no Details.`);
  });

  caseTest('Audit Trails|TC-AL-005', async ({ pages }) => {
    await openAudit(pages);
    await pages.page.getByRole('button', { name: 'Account menu' }).click();
    const menu = await pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last().innerText();
    await pages.page.keyboard.press('Escape');
    const me = menu.split('\n').map((s) => s.trim()).filter(Boolean)[0];
    const userActions = (await readTable(pages.page)).filter((r) => /edit|move to|sent query|exception resolved|gfs receipt file/i.test(r.Action));
    assert.ok(userActions.length > 0, 'No user-initiated entries on the first page.');
    const wrong = userActions.filter((r) => r.Actor === 'System' || !r.Actor);
    assert.strictEqual(wrong.length, 0, `User actions logged without a user: ${wrong.map((r) => r.Action).join(', ')}`);
    assert.ok(userActions.some((r) => r.Actor === me), `None of the user actions are attributed to the signed-in user "${me}".`);
  });

  caseTest('Audit Trails|TC-AL-006', async ({ pages }) => {
    await openAudit(pages, 7);
    const from = pickerDay(daysAgo(7));
    const to = pickerDay(today());
    const outside = (await readTable(pages.page)).filter((r) => { const d = sgtDay(r.Timestamp); return !d || d < from || d > to; });
    assert.strictEqual(outside.length, 0, `${outside.length} entr(ies) outside ${from}..${to}, e.g. ${outside[0] && outside[0].Timestamp}.`);
  });

  caseTest('Audit Trails|TC-AL-007', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const perReceiptButton = await pages.page.locator('.ant-table-tbody').getByRole('button', { name: /audit trail/i }).count();
    const best = await richestReceipt(pages);
    assert.ok(best.id && best.rows.length > 0, 'No receipt has audit entries to view.');
    best.rows.forEach((r) => assert.ok(String(r.Details).includes(best.id), `Trail for ${best.id} includes another receipt's entry: "${r.Details}".`));
    assert.ok(perReceiptButton > 0, 'Receipt lists have no per-receipt "Audit Trail" action (the trail is only reachable by searching Audit Trails).');
  });

  caseTest('Audit Trails|TC-AL-008', async ({ pages }) => {
    const best = await richestReceipt(pages);
    const actions = [...new Set(best.rows.map((r) => r.Action))];
    assert.ok(actions.length > 1, `${best.id} history has only ${JSON.stringify(actions)} — not a multi-step movement history.`);
  });

  caseTest('Audit Trails|TC-AL-009', async ({ pages }) => {
    await openAudit(pages);
    const edits = (await search(pages, 'Edit')).filter((r) => r.Action === 'Edit');
    assert.ok(edits.length > 0, 'No "Edit" entries to inspect.');
    const missing = edits.filter((r) => !/(from|old).+(to|new)|→|->/i.test(r.Details));
    assert.strictEqual(missing.length, 0, `Edit entries without old/new values, e.g. "${missing[0] && missing[0].Details}".`);
  });

  caseTest('Audit Trails|TC-AL-010', async ({ pages }) => {
    const best = await richestReceipt(pages);
    const order = newestFirst(best.rows);
    assert.ok(!order, `${best.id} trail not chronological: ${order}.`);
  });

  caseTest('Audit Trails|TC-AL-011', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const ids = (await readTable(pages.page)).map((r) => r['Receipt ID']).slice(0, 2);
    assert.strictEqual(ids.length, 2, 'Need two receipts.');
    await openAudit(pages);
    const a = await search(pages, ids[0]);
    const b = await search(pages, ids[1]);
    a.forEach((r) => assert.ok(!String(r.Details).includes(ids[1]), `${ids[0]}'s trail shows ${ids[1]}.`));
    b.forEach((r) => assert.ok(!String(r.Details).includes(ids[0]), `${ids[1]}'s trail shows ${ids[0]}.`));
  });

  for (const key of ['Audit Trails|TC-AL-012', 'Audit Trails|TC-AL-014']) {
    caseTest(key, async ({ pages }) => {
      await openAudit(pages);
      // The Receipt ID column links to the receipt's detail page — navigation, not an edit control.
      // Seen live 2026-12-06: entries for uploads / declaration replies carry a link-style "1 File Uploaded" /
      // "1 attachment received" button that lists the attached file(s) — a viewer, not an edit control.
      const VIEWER = /^\s*(RCT-[0-9a-f-]{36}|\d+ (files? uploaded|attachments? received))\s*$/i;
      const controls = await pages.page.locator('.ant-table-tbody').locator('button, input, [contenteditable="true"], a:not([href*="/matching/"])')
        .evaluateAll((els, re) => els.filter((e) => !(e.matches('button.ant-btn-link') && new RegExp(re, 'i').test(e.textContent))).map((e) => e.textContent.trim()), VIEWER.source);
      assert.deepStrictEqual(controls, [], `${controls.length} interactive control(s) on audit rows: ${controls.join(', ')}.`);
      const viewer = pages.page.locator('.ant-table-tbody button.ant-btn-link').filter({ hasText: /attachment|file/i }).first();
      if (await viewer.count()) {
        await viewer.click();
        await pages.page.waitForTimeout(1000);
        const opened = pages.page.locator('.ant-modal:visible, .ant-popover:visible, .ant-drawer:visible');
        assert.strictEqual(await opened.locator('input:not([type=hidden]), textarea, [contenteditable="true"]').count(), 0, 'The attachment viewer offers an editable field.');
        await pages.page.keyboard.press('Escape');
        await pages.page.locator('.ant-modal-close:visible, .ant-drawer-close:visible').first().click({ timeout: 2000 }).catch(() => {});
        await pages.page.waitForTimeout(500);
      }
      await pages.page.locator('.ant-table-tbody tr.ant-table-row').first().dblclick();
      assert.strictEqual(await pages.page.locator('.ant-table-tbody input, .ant-modal:visible').count(), 0, 'Double-clicking a row opened an editor.');
    });
  }

  caseTest('Audit Trails|TC-AL-013', async ({ pages }) => {
    await openAudit(pages);
    const uploads = (await search(pages, 'GFS Receipt File')).filter((r) => r.Action === 'GFS Receipt File');
    assert.ok(uploads.length > 0, 'No GFS upload entries.');
    const vague = uploads.filter((r) => !/\.(xlsx|xls|csv)\b/i.test(r.Details));
    assert.strictEqual(vague.length, 0, `Upload entries don't name the file uploaded, e.g. "${vague[0] && vague[0].Details}".`);
  });
});

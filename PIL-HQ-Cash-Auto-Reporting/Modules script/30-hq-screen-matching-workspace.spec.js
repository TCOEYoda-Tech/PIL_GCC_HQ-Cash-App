const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const path = require('path');
const { openScreen, readTable, readAllPages, waitOutRateLimit } = require('../utils/hqScreens');
const { parseArAgeingDynamic } = require('../testData/preDeclarationInterimSource');

/**
 * Screen-wise suite — Receipt Matching Workspace (workbook sheet "Receipt
 * Matching Workspace", TC-RMW-001..012).
 *
 * Confirmed live 2026-10-19: /ar/matching/<id> shows "Matching workspace ·
 * <Receipt ID> · <entity>", three cards (Raw bank statement — OCR extracted
 * VALUE DATE / AMT / Invoice / BL / Customer detected; AR aging matches —
 * Sorted by confidence, "Exact" tag; Suggested action — e.g. "AUTO APPLY /
 * Ready to auto-apply", "UNKNOWN CUSTOMER", "Variance USD 640.18") and the
 * actions Send query / Reject / Approve match. No extraction-confidence %
 * is rendered.
 *
 * Approve / Reject change the receipt for good and only run with
 * HQ_ALLOW_IRREVERSIBLE=1.
 *
 * Re-confirmed live 2026-11-23: same three cards; the result card adds
 * Category / Currency / Variance; the tracker's "Category" column now holds
 * the match status (Auto Matched / Manual Matched / Exceptions). CR-RMW-*
 * cases cover the UAT change requests of 12, 16 and 19-Nov.
 *
 * Re-confirmed live 2026-11-30 (label changes): no "Matching workspace"
 * heading — "← Back to Cash Inflow Tracker", the receipt ID (h4), then
 * Category / Sub-Category / Receipt Status. Cards: "Raw bank statement"
 * (Bank Name, Transaction Date, Receipt Amount, Description, Invoice / BL
 * number detected, Customer detected, Customer found), "AR aging matches"
 * (matches, then Total Invoice Amount, Receipt Amount, Variance),
 * "Declarations" (Pre / Post Declaration Yes/No, Date, Status) and "Audit
 * Trail" (Action, Name, Timestamp). The "Suggested action" card is gone;
 * label and value share one line, tab-separated.
 *
 * 30-Nov feedback (CR-RMW-007..011): Approve match with a variance ->
 * Manual Matched with the variance kept; ageing amounts in two decimals;
 * rounding differences shown as a match; matched lines show their
 * declarations; PIL and MEL ageing kept apart. The ageing reports used for
 * CR-RMW-008 / 011 are HQ_PIL_AGEING_FILE / HQ_MEL_AGEING_FILE (repo root).
 *
 * 01-Dec action points (CR-RMW-012..021): audit trail remarks (who / what /
 * when); declarations below the ageing; customer detection from column A or
 * N of the Remittance Info, cross-referenced with the customer master; a
 * notification when nothing matches the ageing; and the Raw bank statement
 * fields Ordering Party Name / Remittance Name (under Description), Customer
 * Code / Customer Site (under Customer detected) and 'Record found' (count).
 * Seen live 2026-12-01: the bank card still shows Customer detected and
 * Customer found only; the Audit Trail has Action, Name, Timestamp.
 */

const AGEING_FILES = {
  PIL: path.resolve(__dirname, '..', process.env.HQ_PIL_AGEING_FILE || 'AR ageing_17Nov.xlsx'),
  MEL: path.resolve(__dirname, '..', process.env.HQ_MEL_AGEING_FILE || 'AR Aging report - MELL (1).xlsx'),
};
let ageingCache = null;
/** { PIL, MEL } invoice / BL indexes of the two entities' ageing reports. */
async function ageing() {
  if (!ageingCache) ageingCache = { PIL: await parseArAgeingDynamic(AGEING_FILES.PIL), MEL: await parseArAgeingDynamic(AGEING_FILES.MEL) };
  return ageingCache;
}
const entityKey = (entity) => (/mariana|\bmel/i.test(entity || '') ? 'MEL' : /pacific|\bpil/i.test(entity || '') ? 'PIL' : null);

/** Rows of the AR aging matches table (Invoice, BL Number, Customer Name, Invoice date, Invoice Amount, Currency). */
async function ageingRows(locator) {
  const lines = (await locator.innerText()).split('\n').map((l) => l.split('\t').map((c) => c.trim()));
  const head = lines.find((c) => c[0] === 'Invoice' && c.includes('Invoice Amount'));
  if (!head) {
    // Seen live 2026-12-04: one small card per matched invoice (title = invoice; variance, Customer,
    // Invoice date, Outstanding, Applied amount, BL Number) instead of a table.
    const out = [];
    const inner = locator.locator('.ant-card');
    for (let i = 0; i < await inner.count(); i++) {
      const c = inner.nth(i);
      const invoice = (await c.locator('.ant-card-head-title').first().innerText().catch(() => '')).trim();
      const f = await cardFields(c);
      out.push({ Invoice: invoice, 'BL Number': f['BL Number'], 'Customer Name': f.Customer, 'Invoice date': f['Invoice date'], 'Invoice Amount': f.Outstanding, 'Applied amount': f['Applied amount'], Variance: f.variance });
    }
    return out;
  }
  return lines.filter((c) => c.length === head.length && c[0] !== 'Invoice').map((c) => Object.fromEntries(head.map((h, i) => [h, c[i]])));
}

/** Value under a header label (Category / Sub-Category / Receipt Status) of the open detail page. */
async function headerField(pages, label) {
  const lines = (await pages.page.locator('main, .ant-layout-content').first().innerText()).split('\n').map((l) => l.trim());
  const i = lines.indexOf(label);
  return i >= 0 ? lines[i + 1] || '' : '';
}

const decimals = (v) => (String(v || '').match(/\.(\d+)/) || ['', ''])[1].length;

/** Opens a receipt's detail page by its ID (the same /ar/matching/<uuid> URL the tracker links to). */
async function openById(pages, id) {
  const url = `${AR_URL}/matching/${String(id).replace(/^RCT-/, '')}`;
  await pages.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // Each detail page is ~40 requests; opening many in a row hits the 300 / minute limit.
  await waitOutRateLimit(pages.page, url);
  await pages.matchingWorkspace.expectLoaded();
  await panelsLoaded(pages);
}

/**
 * Fields of a card as an object: "Label<TAB>value" lines (the 30-Nov layout) and, seen live
 * 2026-12-04 in the Raw bank statement card, a label line followed by its value line.
 */
async function cardFields(locator) {
  const o = {};
  let text = await locator.innerText();
  const head = await locator.locator('.ant-card-head').first().innerText().catch(() => '');
  if (head && text.startsWith(head)) text = text.slice(head.length);
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim());
  const set = (k, v) => { k = k.trim(); if (k && !(k in o)) o[k] = String(v).trim(); };
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('\t')) { const [k, ...v] = lines[i].split('\t'); set(k, v.join(' ')); continue; }
    // a lone line followed by a "label<TAB>value" line is a section title (e.g. "Pre Declaration")
    if (i + 1 < lines.length && !lines[i + 1].includes('\t')) { set(lines[i], lines[i + 1]); i++; }
  }
  return o;
}
/** Case-insensitive lookup of the first field whose label is one of the alternatives. */
const fieldKey = (f, alternatives) => Object.keys(f).find((k) => alternatives.some((a) => k.toLowerCase() === a.toLowerCase()));

/** "2,500.00USD" / "USD 2,500.00" -> 2500 (NaN when there is no number). */
const money = (v) => (/\d/.test(String(v || '')) ? Number(String(v).replace(/[^\d.-]/g, '')) : NaN);

let byStatus = null;
async function receipts(pages) {
  if (byStatus) return byStatus;
  await openScreen(pages.page, '/tracker');
  const rows = await readTable(pages.page);
  const hrefs = await pages.page.locator('.ant-table-tbody tr.ant-table-row td a').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
  byStatus = rows.map((r, i) => ({ id: r['Receipt ID'], status: /^exceptions?$/i.test(r.Category) ? 'Exception' : r.Category, invoice: r.Invoice, entity: r.Entity, variance: r.Variance, href: hrefs[i] }));
  return byStatus;
}

async function openWorkspace(pages, pick, label) {
  const list = await receipts(pages);
  const r = list.find(pick);
  if (!r) return null;
  await pages.page.goto(`${AR_URL.replace(/\/ar$/, '')}${r.href}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pages.matchingWorkspace.expectLoaded();
  await panelsLoaded(pages);
  return { ...r, label };
}

async function panelsLoaded(pages) {
  await pages.page.getByText('Raw bank statement', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 });
}

const card = (pages, title) => pages.page.locator('.ant-card').filter({ has: pages.page.locator('.ant-card-head-title', { hasText: title }) }).first();

/** Audit Trail card of the open detail page as { headers, rows } (tab-separated lines under "Action  Name  Timestamp"). */
async function auditTrail(pages) {
  const lines = (await card(pages, 'Audit Trail').innerText().catch(() => '')).split('\n').map((l) => l.split('\t').map((c) => c.trim()));
  const at = lines.findIndex((c) => c[0] === 'Action' && c.length > 1);
  if (at < 0) return { headers: [], rows: [] };
  const headers = lines[at];
  const rows = lines.slice(at + 1).filter((c) => c.length === headers.length).map((c) => Object.fromEntries(headers.map((h, i) => [h, c[i]])));
  return { headers, rows };
}

/** Where the customer name was detected (Column A / Column N / undetected), or null when the screen does not say. */
function detectionSource(f) {
  const key = Object.keys(f).find((k) => /detected from|detection source|customer source|source of customer/i.test(k));
  if (key) return f[key];
  const m = String(f['Customer detected'] || '').match(/column\s*([AN])\b/i);
  return m ? `Column ${m[1].toUpperCase()}` : null;
}

/** Index in the bank card of the first field label matching `re` (-1 when missing). */
const fieldIndex = (f, re) => Object.keys(f).findIndex((k) => re.test(k));

/** Raw bank statement fields of the first `n` receipts on the first tracker page (one detail page each). */
async function rawCards(pages, n = 5) {
  const out = [];
  for (const r of (await receipts(pages)).slice(0, n)) {
    await openById(pages, r.id);
    out.push({ ...r, raw: await cardFields(card(pages, 'Raw bank statement')), ageing: await ageingRows(card(pages, 'AR aging matches')), audit: await auditTrail(pages) });
  }
  return out;
}
let rawCache = null;
const firstRawCards = async (pages) => (rawCache = rawCache || await rawCards(pages));

/** Checks that the bank card has a field matching `re`, placed after the `anchor` field. */
async function bankFieldAfter(pages, re, anchor, name) {
  const list = await firstRawCards(pages);
  assert.ok(list.length, 'No receipt to open.');
  const problems = [];
  for (const r of list) {
    const i = fieldIndex(r.raw, re);
    const a = fieldIndex(r.raw, anchor);
    if (i < 0) problems.push(`${r.id}: no ${name}`);
    else if (a >= 0 && i < a) problems.push(`${r.id}: ${name} is above ${anchor}`);
  }
  assert.deepStrictEqual(problems, [], `${problems.join('; ')} (fields: ${Object.keys(list[0].raw).join(', ')}).`);
}

const notDetected = (v) => /^(not detected|undetected|[-—–]?)$/i.test(String(v || '').trim());


test.describe('HQ Cash - Receipt Matching Workspace', () => {
  caseTest('Receipt Matching Workspace|TC-RMW-001', async ({ pages }) => {
    const r = await openWorkspace(pages, () => true);
    assert.ok(r, 'No receipt to open.');
    const raw = await card(pages, 'Raw bank statement').innerText();
    // 2026-12-04: "Transaction Date" reads "Statement Date", "Customer found" reads "Customer records".
    for (const label of [/bank name/i, /transaction date|statement date/i, /receipt amount/i, /description/i, /invoice number detected/i, /bl number detected/i, /customer detected/i, /customer (found|records)/i]) {
      assert.match(raw, label, `Raw bank statement panel lacks ${label}.`);
    }
  });

  caseTest('Receipt Matching Workspace|TC-RMW-002', async ({ pages }) => {
    await openWorkspace(pages, () => true);
    const text = await pages.page.locator('main, .ant-layout-content').first().innerText();
    const hasBar = (await pages.page.locator('.ant-progress').count()) > 0;
    assert.ok(/extraction confidence/i.test(text) && /\d+\s*%/.test(text) && hasBar, 'No "Extraction confidence" percentage/progress bar is shown in the workspace.');
  });

  // Seen live 2026-12-01: the 30-Nov AR aging matches card is a plain table (Invoice, BL Number,
  // Customer Name, Invoice date, Invoice Amount, Currency) — no confidence order, "Exact" tag or pre-selection.
  caseSkip('Receipt Matching Workspace|TC-RMW-003', 'Removed in the 30-Nov layout: AR aging matches no longer shows a confidence score or "Sorted by confidence" — it lists the matched invoices only.');

  caseSkip('Receipt Matching Workspace|TC-RMW-004', 'Removed in the 30-Nov layout: no "Exact" tag or pre-selection — a matched receipt shows its invoices, and Auto Matched receipts have no approval step.');

  caseTest('Receipt Matching Workspace|TC-RMW-005', async ({ pages }) => {
    const list = await receipts(pages);
    let found = null;
    for (const r of list.filter((x) => x.status === 'Exception')) {
      await pages.page.goto(`${AR_URL.replace(/\/ar$/, '')}${r.href}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await panelsLoaded(pages);
      // The variance sits in the AR aging matches card since 30-Nov ("Suggested action" was removed).
      const f = await cardFields(card(pages, 'AR aging matches'));
      if (f.Variance && money(f.Variance) !== 0) { found = { id: r.id, text: f.Variance }; break; }
    }
    assert.ok(found, 'No Exception receipt shows a non-zero Variance in its AR aging matches panel.');
  });

  caseIrreversible('Receipt Matching Workspace|TC-RMW-006', 'approves a real match', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Exception');
    await pages.page.getByRole('button', { name: /^approve match$/i }).click();
    await pages.page.waitForTimeout(3000);
    await openScreen(pages.page, '/tracker');
    const now = (await readTable(pages.page)).find((x) => x['Receipt ID'] === r.id);
    assert.ok(now && /matched|ready/i.test(now.Category), `${r.id} status after approval: ${now && now.Category}`);
  });

  // Re-confirmed live 2026-12-04: the detail screen offers only "Send query" and "Approve match".
  caseSkip('Receipt Matching Workspace|TC-RMW-007', 'Removed: "Reject" was taken out of the workspace (build of 2-Nov-2026) - only Send query / Approve match remain (re-confirmed 04-Dec-2026).');

  caseTest('Receipt Matching Workspace|TC-RMW-008', async ({ pages }) => {
    await openWorkspace(pages, () => true);
    await pages.page.getByRole('button', { name: /^send query$/i }).click();
    const dialog = pages.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal').first();
    try {
      await dialog.waitFor({ state: 'visible', timeout: 10000 });
      assert.match(await dialog.innerText(), /raise query/i, 'Send query did not open the "Raise query" modal.');
      for (const id of ['#to', '#cc', '#desc']) assert.ok(await dialog.locator(id).isVisible(), `Field ${id} missing.`);
      assert.ok((await dialog.locator('#to').inputValue()).trim().length > 0, '"To" is not pre-filled with the stakeholder.');
    } finally {
      await dialog.getByRole('button', { name: /^cancel$/i }).click().catch(() => {});
    }
  });

  // The split confirmation belongs to Approve match, which approves at once if no pop-up appears.
  caseIrreversible('Receipt Matching Workspace|TC-RMW-009', 'approves the receipt if no confirmation pop-up appears', async ({ pages }) => {
    const multi = (x) => x.status === 'Exception' && String(x.invoice || '').split(',').filter((v) => v.trim() && !/^[-—]$/.test(v.trim())).length > 1;
    const r = await openWorkspace(pages, multi);
    if (!r) test.skip(true, 'No multi-invoice Exception receipt on the first tracker page.');
    await pages.page.getByRole('button', { name: /^approve match$/i }).click();
    const dialog = pages.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal').first();
    assert.ok(await dialog.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false), `${r.id}: Approve match did not open a confirmation pop-up.`);
    try {
      const text = await dialog.innerText();
      const invoices = String(r.invoice).split(',').map((v) => v.trim()).filter(Boolean);
      assert.ok(/multi.?invoice|split/i.test(text) || invoices.every((v) => text.includes(v)), `${r.id}: the pop-up neither mentions the split nor lists the invoices ${invoices.join(', ')}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    } finally {
      await dialog.getByRole('button', { name: /^cancel$/i }).click().catch(() => {});
    }
  });

  caseTest('Receipt Matching Workspace|TC-RMW-010', async ({ pages }) => {
    await openWorkspace(pages, () => true);
    await pages.matchingWorkspace.goBackToTracker();
    await pages.page.waitForURL(/\/ar\/tracker/, { timeout: 20000 });
    await pages.cashInflowTracker.expectLoaded();
  });

  caseSkip('Receipt Matching Workspace|TC-RMW-011', 'Removed: "Reject" was taken out of the workspace (build of 2-Nov-2026) - only Send query / Approve match remain (re-confirmed 04-Dec-2026).');

  caseTest('Receipt Matching Workspace|TC-RMW-012', async ({ pages }) => {
    const list = await receipts(pages);
    let checked = null;
    for (const r of list.filter((x) => x.status === 'Exception')) {
      // openById waits out the 300 requests / minute page that opening detail pages back to back hits (2026-12-01).
      await openById(pages, r.id);
      const matches = await card(pages, 'AR aging matches').innerText();
      if (!/no ar aging record could be matched/i.test(matches)) continue;
      checked = r.id;
      assert.match(matches, /manual lookup required/i, `${r.id}: no prompt to look up manually.`);
      assert.strictEqual(await card(pages, 'AR aging matches').getByText(/^exact$/i).count(), 0, `${r.id}: an invoice is tagged Exact despite no match.`);
      break;
    }
    assert.ok(checked, 'No receipt without an AR match found to check.');
  });
  // ---- UAT change requests, 12 / 16 / 19-Nov-2026 (testcases/changeRequests.testcases.js)
  caseTest('Receipt Matching Workspace|CR-RMW-001', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Exception') || await openWorkspace(pages, () => true);
    assert.ok(r, 'No receipt to open.');
    // Bank statement and ageing panels; the result is the Category / Sub-Category / Receipt Status
    // header (the "Suggested action" card was removed on 30-Nov); Variance sits under the ageing panel.
    for (const title of ['Raw bank statement', 'AR aging matches']) assert.strictEqual(await card(pages, title).count(), 1, `${r.id}: no "${title}" panel.`);
    const main = await pages.page.locator('main, .ant-layout-content').first().innerText();
    for (const label of ['Category', 'Receipt Status']) assert.ok(main.split('\n').some((l) => l.trim() === label), `${r.id}: no "${label}" in the result header.`);
    const f = await cardFields(card(pages, 'AR aging matches'));
    assert.ok(f.Variance && !Number.isNaN(money(f.Variance)), `${r.id}: no Variance field (${JSON.stringify(f)}).`);
    const expected = Math.round((money(f['Receipt Amount']) - money(f['Total Invoice Amount'])) * 100) / 100;
    assert.strictEqual(Math.abs(money(f.Variance)), Math.abs(expected), `${r.id}: Variance ${f.Variance} != Receipt Amount ${f['Receipt Amount']} - Total Invoice Amount ${f['Total Invoice Amount']}.`);
  });

  caseTest('Receipt Matching Workspace|CR-RMW-002', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Auto Matched') || await openWorkspace(pages, () => true);
    assert.ok(r, 'No receipt to open.');
    const raw = await card(pages, 'Raw bank statement').innerText();
    assert.match(raw, /description/i, `${r.id}: the bank panel shows no raw description.`);
    // Ageing extract on top, pre / post-declaration data below (the "Declarations" card).
    const decl = card(pages, 'Declarations');
    assert.strictEqual(await decl.count(), 1, `${r.id}: no "Declarations" panel with the pre / post-declaration data.`);
    const declText = await decl.innerText();
    for (const label of [/pre declaration/i, /post declaration/i]) assert.match(declText, label, `${r.id}: the Declarations panel has no ${label}.`);
    const main = await pages.page.locator('main, .ant-layout-content').first().innerText();
    assert.match(main, /match(ed)? source/i, `${r.id}: the detail screen shows no Match source (pre-declaration / post-declaration / ageing) — panels: Raw bank statement, AR aging matches, Declarations, Audit Trail.`);
  });

  caseTest('Receipt Matching Workspace|CR-RMW-003', async ({ pages }) => {
    // Seen live 2026-12-04: an Auto Matched receipt can have no AR ageing line at all ("No AR aging
    // record could be matched automatically" — matched through a declaration); take the first of up
    // to five Auto Matched receipts that does have one.
    const tried = new Set();
    let r = null;
    let matches = [];
    for (let n = 0; n < 5; n++) {
      r = await openWorkspace(pages, (x) => x.status === 'Auto Matched' && !tried.has(x.id));
      if (!r) break;
      tried.add(r.id);
      matches = (await card(pages, 'AR aging matches').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
      if (!matches.some((l) => /no ar aging record could be matched/i.test(l))) break;
      r = null;
    }
    if (!r && tried.size) test.skip(true, `None of the Auto Matched receipts opened (${[...tried].join(', ')}) has an AR ageing match.`);
    assert.ok(r, 'No Auto Matched receipt to open.');
    // "Customer<TAB>name" since 30-Nov; the older layout put the value on the next line.
    const i = matches.findIndex((l) => /^customer( name)?(\t|$)/i.test(l));
    const name = i < 0 ? '' : (matches[i].split('\t')[1] || matches[i + 1] || '').trim();
    assert.ok(name && !/^[-—]$|not detected/i.test(name), `${r.id}: no AR Ageing customer name under the AR aging matches (${matches.join(' | ')}).`);
  });

  caseTest('Receipt Matching Workspace|CR-RMW-004', async ({ pages }) => {
    const r = await openWorkspace(pages, () => true);
    assert.ok(r, 'No receipt to open.');
    const text = await pages.page.locator('main, .ant-layout-content').first().innerText();
    assert.match(text, /audit trail|history|timeline/i, `${r.id}: the detail screen has no Audit Trail / history section.`);
  });

  caseTest('Receipt Matching Workspace|CR-RMW-006', async ({ pages }) => {
    const r = await openWorkspace(pages, () => true);
    assert.ok(r, 'No receipt to open.');
    assert.ok(await pages.matchingWorkspace.backToTrackerButton.isVisible(), 'No "Back to Cash Inflow Tracker" link.');
    const want = {
      // 2026-12-04 renames: Transaction Date -> Statement Date, Customer found -> Customer records.
      'Raw bank statement': ['Bank Name', 'Transaction Date|Statement Date', 'Receipt Amount', 'Description', 'Invoice number detected', 'BL number detected', 'Customer detected', 'Customer found|Customer records'],
      'AR aging matches': ['Total Invoice Amount', 'Receipt Amount', 'Variance'],
      Declarations: ['Pre Declaration', 'Post Declaration', 'Date', 'Status'],
    };
    const problems = [];
    for (const [title, labels] of Object.entries(want)) {
      const f = await cardFields(card(pages, title));
      labels.filter((l) => !fieldKey(f, l.split('|'))).forEach((l) => problems.push(`${title}: no "${l}"`));
    }
    const audit = await card(pages, 'Audit Trail').innerText().catch(() => '');
    if (!/action\s+name\s+timestamp/i.test(audit)) problems.push('Audit Trail: no Action / Name / Timestamp columns');
    assert.deepStrictEqual(problems, [], `${r.id}: ${problems.join('; ')}.`);
  });

  // Clicking Approve match approves at once when the pop-up is missing — so this only runs when irreversible actions are allowed.
  caseIrreversible('Receipt Matching Workspace|CR-RMW-005', 'approves the receipt if no confirmation pop-up appears', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Exception');
    assert.ok(r, 'No Exception receipt to open.');
    await pages.page.getByRole('button', { name: /^approve match$/i }).click();
    const dialog = pages.page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal, .ant-popover:visible, .ant-popconfirm:visible').first();
    const shown = await dialog.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
    assert.ok(shown, `${r.id}: Approve match did not open a confirmation pop-up.`);
    try {
      const confirm = dialog.getByRole('button', { name: /^(approve|confirm|ok|yes)/i }).last();
      assert.ok(await dialog.locator('textarea, input[type="text"]').count(), 'The pop-up has no comment field.');
      assert.ok(await dialog.getByRole('button', { name: /^cancel$/i }).count(), 'The pop-up has no Cancel.');
      if (!(await confirm.isDisabled())) {
        // Seen live 2026-12-06: the pop-up marks "Approve match by" and "Add Comments" required (*) and keeps
        // Approve enabled. Click it with both empty while every write request is blocked: the comment is
        // mandatory if the form shows the required errors and tries to send nothing.
        const writes = [];
        const block = (route) => (route.request().method() === 'GET' ? route.fallback() : (writes.push(route.request().url()), route.abort()));
        await pages.page.route('**/api/**', block);
        try {
          await confirm.click();
          await pages.page.waitForTimeout(1500);
          const errors = (await dialog.locator('.ant-form-item-explain-error').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
          assert.deepStrictEqual(writes, [], `Approve with no comment tried to save: ${writes.join(', ')}.`);
          assert.ok(errors.some((e) => /comment/i.test(e)), `Approve with no comment shows no required-comment message (messages: ${JSON.stringify(errors)}).`);
          test.info().annotations.push({ type: 'pass', description: `Approve with no comment is refused: ${errors.join(' / ')}` });
        } finally {
          await pages.page.unroute('**/api/**', block);
        }
      }
    } finally {
      await dialog.getByRole('button', { name: /^cancel$/i }).click().catch(() => {});
    }
  });

  // 30-Nov #3: approving changes the receipt for good, so it only runs with HQ_ALLOW_IRREVERSIBLE=1.
  caseIrreversible('Receipt Matching Workspace|CR-RMW-007', 'approves an exception receipt that has a variance', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Exception' && Math.abs(money(x.variance)) > 0);
    if (!r) test.skip(true, 'No Exception receipt with a variance on the first tracker page.');
    const before = await cardFields(card(pages, 'AR aging matches'));
    const raw = await cardFields(card(pages, 'Raw bank statement'));
    await pages.page.getByRole('button', { name: /^approve match$/i }).click();
    const dialog = pages.page.locator('.ant-modal:visible').first();
    assert.ok(await dialog.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false), `${r.id}: Approve match did not open a confirmation pop-up.`);
    // Seen live 2026-12-06: the pop-up also requires "Approve match by" (a select) before the comment.
    const by = dialog.locator('.ant-select').first();
    if (await by.count()) {
      await by.click();
      const opt = pages.page.locator('.ant-select-dropdown:visible .ant-select-item-option').first();
      await opt.waitFor({ state: 'visible', timeout: 10000 });
      await pages.page.waitForTimeout(400);
      test.info().annotations.push({ type: 'approveMatchBy', description: (await opt.innerText()).trim() });
      await opt.click();
    }
    await dialog.locator('textarea').first().fill('QA automation: approved with variance (30-Nov #3)');
    await dialog.getByRole('button', { name: /^(approve|confirm|ok|yes)/i }).last().click();
    await dialog.waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {});
    await openById(pages, r.id);
    const after = await cardFields(card(pages, 'AR aging matches'));
    const rawAfter = await cardFields(card(pages, 'Raw bank statement'));
    const problems = [];
    const category = await headerField(pages, 'Category');
    if (!/^manual matched$/i.test(category)) problems.push(`Category is "${category}", expected Manual Matched`);
    if (money(after.Variance) !== money(before.Variance)) problems.push(`Variance ${before.Variance} -> ${after.Variance}`);
    if (money(rawAfter['Receipt Amount']) !== money(raw['Receipt Amount'])) problems.push(`Receipt Amount ${raw['Receipt Amount']} -> ${rawAfter['Receipt Amount']}`);
    assert.deepStrictEqual(problems, [], `${r.id} after Approve match: ${problems.join('; ')}.`);
  });

  // 30-Nov #8: the ageing report carries 4 decimals; the app shows them rounded to 2.
  caseTest('Receipt Matching Workspace|CR-RMW-008', async ({ pages }) => {
    const idx = await ageing();
    const list = (await receipts(pages)).slice(0, 15);
    const problems = [];
    let checked = 0;
    for (const r of list) {
      await openById(pages, r.id);
      const rows = await ageingRows(card(pages, 'AR aging matches'));
      if (!rows.length) continue;
      checked++;
      const f = await cardFields(card(pages, 'AR aging matches'));
      for (const k of ['Total Invoice Amount', 'Receipt Amount', 'Variance']) if (f[k] && decimals(f[k]) !== 2) problems.push(`${r.id} ${k} "${f[k]}"`);
      for (const a of rows) {
        if (decimals(a['Invoice Amount']) !== 2) problems.push(`${r.id} ${a.Invoice} Invoice Amount "${a['Invoice Amount']}"`);
        const recs = [...(idx.PIL.invoiceRefIndex.get(a.Invoice) || []), ...(idx.MEL.invoiceRefIndex.get(a.Invoice) || [])];
        const amounts = recs.flatMap((x) => [x.outstandingAmount, x.originalInvoiceAmount]).filter((x) => typeof x === 'number');
        if (amounts.length && !amounts.some((x) => Math.round(x * 100) / 100 === money(a['Invoice Amount']))) {
          problems.push(`${r.id} ${a.Invoice} Invoice Amount ${a['Invoice Amount']} is not the ageing amount rounded to 2 decimals (${amounts.join(' / ')})`);
        }
      }
      if (checked >= 5) break;
    }
    if (!checked) test.skip(true, 'No receipt on the first tracker page has an AR aging match.');
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  // 30-Nov #9: depends on a receipt that differs from its ageing by rounding only.
  caseTest('Receipt Matching Workspace|CR-RMW-009', async ({ pages }) => {
    await openScreen(pages.page, '/tracker');
    const rows = await readAllPages(pages.page);
    const rounding = rows.filter((x) => { const v = Math.abs(money(x.Variance)); return v > 0 && (v < 0.01 || decimals(x.Variance) > 2); });
    if (!rounding.length) test.skip(true, 'No receipt with a rounding-only variance (|variance| < 0.01) in the current data — needs an ageing invoice with 4-decimal amounts. The internal variance email is checked by mail, not here.');
    const bad = [];
    for (const x of rounding) {
      if (/^exceptions?$/i.test(x.Category)) bad.push(`${x['Receipt ID']} is in Exceptions (variance ${x.Variance})`);
      if (decimals(x.Variance) < 4 || decimals(x.Variance) > 5) bad.push(`${x['Receipt ID']} variance "${x.Variance}" not shown with 4-5 decimals`);
    }
    assert.deepStrictEqual(bad, [], bad.join('; '));
  });

  // 30-Nov #10: matched lines show the declarations and no suggested action.
  caseTest('Receipt Matching Workspace|CR-RMW-010', async ({ pages }) => {
    const r = await openWorkspace(pages, (x) => x.status === 'Auto Matched');
    if (!r) test.skip(true, 'No Auto Matched receipt on the first tracker page.');
    const decl = card(pages, 'Declarations');
    assert.strictEqual(await decl.count(), 1, `${r.id}: no Declarations panel.`);
    const f = await cardFields(decl);
    const missing = ['Pre Declaration', 'Post Declaration', 'Date', 'Status'].filter((l) => !(l in f));
    assert.deepStrictEqual(missing, [], `${r.id}: the Declarations panel has no ${missing.join(', ')}.`);
    const main = await pages.page.locator('main, .ant-layout-content').first().innerText();
    assert.doesNotMatch(main, /suggested action/i, `${r.id}: a matched line still shows "Suggested action".`);
  });

  // 30-Nov #11: PIL and MEL ageing are separate; a receipt matches only its own entity's ageing.
  caseTest('Receipt Matching Workspace|CR-RMW-011', async ({ pages }) => {
    const idx = await ageing();
    const list = (await receipts(pages)).filter((x) => entityKey(x.entity)).slice(0, 20);
    const problems = [];
    const notInEither = [];
    let checked = 0;
    for (const r of list) {
      await openById(pages, r.id);
      const rows = await ageingRows(card(pages, 'AR aging matches'));
      if (!rows.length) continue;
      const own = entityKey(r.entity);
      const other = own === 'PIL' ? 'MEL' : 'PIL';
      for (const a of rows) {
        const inOwn = idx[own].invoiceRefIndex.has(a.Invoice) || idx[own].blNumberIndex.has(a['BL Number']);
        const inOther = idx[other].invoiceRefIndex.has(a.Invoice) || idx[other].blNumberIndex.has(a['BL Number']);
        if (inOwn) checked++;
        else if (inOther) problems.push(`${r.id} (${own}, ${r.entity}) matched ${a.Invoice} / ${a['BL Number']} from the ${other} ageing`);
        else notInEither.push(`${r.id} ${a.Invoice}`);
      }
    }
    if (!checked && !problems.length) test.skip(true, `No AR aging match on the first tracker page found in ${path.basename(AGEING_FILES.PIL)} / ${path.basename(AGEING_FILES.MEL)}${notInEither.length ? ` (not in either report: ${notInEither.slice(0, 5).join(', ')})` : ''}.`);
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  // 1-Dec #9: who modified what and when, with the remark.
  caseTest('Receipt Matching Workspace|CR-RMW-012', async ({ pages }) => {
    const manual = (await receipts(pages)).find((x) => /^manual matched$/i.test(x.status));
    const r = manual || (await receipts(pages))[0];
    assert.ok(r, 'No receipt to open.');
    await openById(pages, r.id);
    const { headers, rows } = await auditTrail(pages);
    const problems = [];
    for (const h of [/^action$/i, /^name$/i, /^timestamp$/i, /remark|comment|detail/i]) if (!headers.some((x) => h.test(x))) problems.push(`no ${h} column`);
    const remarkCol = headers.find((x) => /remark|comment|detail/i.test(x));
    if (manual) {
      const byUser = rows.filter((x) => x.Name && !/^system$/i.test(x.Name));
      if (!byUser.length) problems.push(`Manual Matched receipt has no entry by a user (${rows.map((x) => `${x.Action}/${x.Name}`).join(', ') || 'no entries'})`);
      else if (remarkCol && byUser.every((x) => notDetected(x[remarkCol]))) problems.push('user entries carry no remark');
    }
    assert.deepStrictEqual(problems, [], `${r.id} Audit Trail (${headers.join(' | ')}): ${problems.join('; ')}.`);
  });

  // 1-Dec #10: pre / post-declaration shown below the ageing.
  caseTest('Receipt Matching Workspace|CR-RMW-013', async ({ pages }) => {
    const r = (await receipts(pages))[0];
    assert.ok(r, 'No receipt to open.');
    await openById(pages, r.id);
    const ageingBox = await card(pages, 'AR aging matches').boundingBox();
    const declBox = await card(pages, 'Declarations').boundingBox();
    assert.ok(declBox, `${r.id}: no Declarations panel.`);
    assert.ok(declBox.y >= ageingBox.y + ageingBox.height - 2, `${r.id}: the Declarations panel (top ${Math.round(declBox.y)}) is not below AR aging matches (bottom ${Math.round(ageingBox.y + ageingBox.height)}).`);
  });

  caseSkip('Receipt Matching Workspace|CR-RMW-014', 'Needs a customer master / ageing push while UnIdentified receipts are open (1-Dec #11) — run after the next customer data push: note the UnIdentified receipts before, push, then check which moved out of UnIdentified.');

  // 1-Dec #12: column A of the Remittance Info, else column N, else undetected — and the screen says which.
  caseTest('Receipt Matching Workspace|CR-RMW-015', async ({ pages }) => {
    const list = await firstRawCards(pages);
    assert.ok(list.length, 'No receipt to open.');
    const problems = [];
    for (const r of list) {
      const src = detectionSource(r.raw);
      if (src === null) problems.push(`${r.id}: no detection source (Customer detected "${r.raw['Customer detected']}")`);
      else if (!/column\s*a|column\s*n|not detected|undetected/i.test(src)) problems.push(`${r.id}: detection source "${src}" is not Column A / Column N / undetected`);
      else if (notDetected(r.raw['Customer detected']) !== /not detected|undetected/i.test(src)) problems.push(`${r.id}: Customer detected "${r.raw['Customer detected']}" but source "${src}"`);
    }
    assert.deepStrictEqual(problems, [], `${problems.join('; ')} (bank card fields: ${Object.keys(list[0].raw).join(', ')}).`);
  });

  // 1-Dec #13: detected from column N -> customer master -> ageing (no invoice / BL number on the line).
  caseTest('Receipt Matching Workspace|CR-RMW-016', async ({ pages }) => {
    const list = await firstRawCards(pages);
    if (!list.some((r) => detectionSource(r.raw) !== null)) test.skip(true, 'The screen does not show where the customer was detected yet (CR-RMW-015), so column-N receipts cannot be picked.');
    const colN = list.filter((r) => /column\s*n/i.test(detectionSource(r.raw) || '') && notDetected(r.raw['Invoice number detected']) && notDetected(r.raw['BL number detected']));
    if (!colN.length) test.skip(true, 'No receipt on the first tracker page whose customer came from column N without an invoice / BL number.');
    const problems = [];
    for (const r of colN) {
      const found = Number((r.raw['Record found'] || r.raw['Customer found'] || '').replace(/[^\d]/g, '')) || 0;
      if (!found) continue;
      const name = r.raw['Customer detected'].replace(/\(.*\)/, '').trim().toLowerCase();
      if (!r.ageing.length) problems.push(`${r.id}: ${r.raw['Customer detected']} is in the master (${found}) but has no AR aging matches`);
      else if (!r.ageing.some((a) => String(a['Customer Name'] || '').toLowerCase().includes(name) || name.includes(String(a['Customer Name'] || '').toLowerCase()))) {
        problems.push(`${r.id}: AR aging matches are for ${[...new Set(r.ageing.map((a) => a['Customer Name']))].join(', ')}, not ${r.raw['Customer detected']}`);
      }
    }
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });

  // 1-Dec #14: nothing in the ageing -> notify the team so they can trigger a post-declaration.
  caseTest('Receipt Matching Workspace|CR-RMW-017', async ({ pages }) => {
    const exc = (await receipts(pages)).filter((x) => x.status === 'Exception');
    const problems = [];
    let checked = 0;
    for (const r of exc.slice(0, 10)) {
      await openById(pages, r.id);
      if ((await ageingRows(card(pages, 'AR aging matches'))).length) continue;
      checked++;
      const { rows } = await auditTrail(pages);
      if (!rows.some((x) => /notif|post declaration|no (ageing|aging) match/i.test(Object.values(x).join(' ')))) problems.push(`${r.id} (${rows.map((x) => x.Action).join(', ') || 'no audit entries'})`);
      if (checked >= 5) break;
    }
    if (!checked) test.skip(true, 'No Exception receipt without an AR aging match on the first tracker page.');
    assert.deepStrictEqual(problems, [], `Exceptions with no ageing match and no notification in their Audit Trail: ${problems.join('; ')}.`);
  });

  // 1-Dec #15-18: Raw bank statement fields.
  caseTest('Receipt Matching Workspace|CR-RMW-018', async ({ pages }) => {
    await bankFieldAfter(pages, /ordering party/i, /^description$/i, 'Ordering Party Name');
    await bankFieldAfter(pages, /remittance name/i, /^description$/i, 'Remittance Name');
  });

  caseTest('Receipt Matching Workspace|CR-RMW-019', async ({ pages }) => {
    await bankFieldAfter(pages, /customer code|account no/i, /^customer detected$/i, 'Customer Code');
  });

  caseTest('Receipt Matching Workspace|CR-RMW-020', async ({ pages }) => {
    await bankFieldAfter(pages, /customer site|site (number|no)/i, /^customer detected$/i, 'Customer Site');
  });

  caseTest('Receipt Matching Workspace|CR-RMW-021', async ({ pages }) => {
    const list = await firstRawCards(pages);
    assert.ok(list.length, 'No receipt to open.');
    const problems = [];
    for (const r of list) {
      // 2026-12-04: the count is labelled "Customer records".
      const key = Object.keys(r.raw).find((k) => /^(records? found|customer records)$/i.test(k));
      if (!key) { problems.push(`${r.id}: no "Record found" (has ${Object.keys(r.raw).filter((k) => /found/i.test(k)).join(', ') || 'no "found" field'})`); continue; }
      if (!/^\d+$/.test(r.raw[key])) problems.push(`${r.id}: Record found "${r.raw[key]}" is not just a number`);
      else if (notDetected(r.raw['Customer detected']) && Number(r.raw[key]) !== 0) problems.push(`${r.id}: customer not detected but Record found ${r.raw[key]}`);
    }
    assert.deepStrictEqual(problems, [], problems.join('; '));
  });
});

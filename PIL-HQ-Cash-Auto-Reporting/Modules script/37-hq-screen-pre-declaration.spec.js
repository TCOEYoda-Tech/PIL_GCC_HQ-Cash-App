const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { daysAgo, today } = require('../utils/dateUtils');
const { captureDownload, readWorkbookRows } = require('../utils/fileUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, applyRange, waitOutRateLimit, readAllPages, readHeaders, recordCount, sidebar, pickerValues, amount, appDate, sgtDay } = require('../utils/hqScreens');

/**
 * Screen-wise suite — Pre Declaration (UAT change requests of 12, 16, 18 and
 * 19-Nov-2026, testcases/changeRequests.testcases.js, CR-PD-001..012).
 *
 * Confirmed live 2026-11-23: grid "Pre-Declaration ID, Received Date, Payment
 * Date, Response Date, From, Entity, Bank Name, Pre Declaration Amount, Bank
 * Statement Amount, Invoice Amount, Matched Source, Currency, Invoice/BLNumber,
 * Attachments, Status, Action"; empty date pickers + Apply / Reset / Export
 * Excel; Status select (All / Open / Closed) that applies on selection (Apply
 * stays disabled until a date range is entered); Action "Force Close" on Open
 * rows, "No action needed" on Closed rows; attachments are download links.
 * 30-Nov: a "Customer Name" column follows From.
 *
 * Read-only: Force Close and sending the Pre Declaration Form are not clicked
 * (CR-PD-014 opens the Force Close pop-up only with HQ_ALLOW_IRREVERSIBLE=1).
 *
 * 30-Nov feedback (CR-PD-013..019): force close remark mandatory and shown in
 * the table; payment confirmation emails ('Payment confirmed' / 'Payment
 * confirmed with variance', receipt number, sent at once); the message sent
 * shown on this screen. The app logs each confirmation in Audit Trails
 * ("Payment confirmed | Receipt ID: RCT-..."), which is what is read here; the
 * email subject / body need the requester's mailbox (CR-PD-016).
 */

/** Closed pre-declarations matched without a variance (bank amount = pre-declaration amount). */
const autoMatched = (rows) => rows.filter((r) => /^closed$/i.test(r.Status) && !isBlank(r['Matched Source'])
  && amount(r['Bank Statement Amount']) !== null && amount(r['Bank Statement Amount']) === amount(r['Pre Declaration Amount']));

async function auditRows(pages, days = 60) {
  await openScreen(pages.page, '/audit', { days });
  return readAllPages(pages.page);
}

const isBlank = (v) => /^[-—–]?$/.test(String(v || '').trim());

async function openPreDeclaration(pages) {
  await pages.page.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitOutRateLimit(pages.page, `${AR_URL}/pre-declaration`);
  await pages.page.locator('.ant-table thead th').first().waitFor({ state: 'visible', timeout: 30000 });
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
}

async function pickStatus(page, option) {
  await page.locator('main .ant-select').first().click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: new RegExp(`^${option}$`, 'i') }).first().click();
  const apply = page.getByRole('button', { name: /^apply$/i }).first();
  if (await apply.isEnabled().catch(() => false)) await apply.click();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

const idOf = (r) => r['Pre-Declaration ID'];

test.describe('HQ Cash - Pre Declaration', () => {
  caseTest('Pre Declaration|CR-PD-001', async ({ pages }) => {
    const { page } = pages;
    const ranges = { 'Pre Declaration': [daysAgo(20), daysAgo(18)], 'Cash Inflow Tracker': [daysAgo(15), daysAgo(13)], Exceptions: [daysAgo(10), daysAgo(8)] };
    await openPreDeclaration(pages);
    for (const [screen, [from, to]] of Object.entries(ranges)) {
      if (screen !== 'Pre Declaration') await sidebar(page, screen).click();
      await page.locator('.ant-picker input').first().waitFor({ state: 'visible', timeout: 30000 });
      await applyRange(page, from, to);
    }
    const seen = {};
    for (const screen of Object.keys(ranges)) {
      await sidebar(page, screen).click();
      await page.waitForTimeout(2500);
      seen[screen] = (await pickerValues(page)).join(' - ');
    }
    const wrong = Object.entries(ranges).filter(([s, r]) => seen[s] !== r.join(' - ')).map(([s, r]) => `${s} shows "${seen[s]}" (applied ${r.join(' - ')})`);
    assert.deepStrictEqual(wrong, [], `Screens did not keep their own range: ${wrong.join('; ')}`);
  });

  caseTest('Pre Declaration|CR-PD-002', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const pickers = await pickerValues(page);
    const status = (await page.locator('main .ant-select').first().innerText()).trim();
    const rows = await readAllPages(page);
    assert.ok(pickers.every((v) => !v), `Date filter is pre-filled on opening: ${pickers.join(' - ')}.`);
    assert.match(status, /^all$/i, `Status filter opens on "${status}", expected All.`);
    assert.strictEqual(rows.length, await recordCount(page), 'Listed rows differ from the "records" total.');
    assert.ok(await page.locator('button[aria-label="Page 1"], .ant-pagination').count(), 'No paging control.');
    const statuses = new Set(rows.map((r) => r.Status));
    // "Force closed" added with action item 1 (01-Dec list: forced close and who force closed), seen live 2026-12-06.
    [...statuses].forEach((s) => assert.match(s, /^(open|closed|force closed)$/i, `Unexpected status "${s}".`));
  });

  caseTest('Pre Declaration|CR-PD-003', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const all = await readAllPages(page);
    await pickStatus(page, 'Open');
    const open = await readAllPages(page);
    await pickStatus(page, 'Closed');
    const closed = await readAllPages(page);
    // Seen live 2026-12-06: a "Force closed" status (action item 1) sits beside Open / Closed.
    let forced = [];
    if (all.some((r) => /^force closed$/i.test(r.Status))) { await pickStatus(page, 'Force closed'); forced = await readAllPages(page); }
    await applyRange(page, daysAgo(7), today());
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const afterReset = await readAllPages(page);
    open.forEach((r) => assert.match(r.Status, /^open$/i, `Open filter lists ${idOf(r)} (${r.Status}).`));
    closed.forEach((r) => assert.match(r.Status, /^closed$/i, `Closed filter lists ${idOf(r)} (${r.Status}).`));
    forced.forEach((r) => assert.match(r.Status, /^force closed$/i, `Force closed filter lists ${idOf(r)} (${r.Status}).`));
    assert.strictEqual(open.length + closed.length + forced.length, all.length, `Open ${open.length} + Closed ${closed.length} + Force closed ${forced.length} != All ${all.length}.`);
    assert.ok((await pickerValues(page)).every((v) => !v), 'Reset did not clear the date range.');
    assert.match((await page.locator('main .ant-select').first().innerText()).trim(), /^all$/i, 'Reset did not set the status back to All.');
    // Reset clears the date range (asserted above), so it lists every pre-declaration, not just the
    // 365-day window `all` was read with: it must still contain every one of those rows.
    const resetIds = new Set(afterReset.map(idOf));
    const lost = all.filter((r) => !resetIds.has(idOf(r))).map(idOf);
    assert.deepStrictEqual(lost, [], `After Reset ${afterReset.length} rows, missing ${lost.join(', ')} from the ${all.length} listed before.`);
  });

  caseTest('Pre Declaration|CR-PD-004', async ({ pages }) => {
    await openPreDeclaration(pages);
    const headers = await readHeaders(pages.page);
    // 18-Nov #10 order; each entry matches one header
    const ordered = [/^pre[- ]?declaration id$/i, /^received date$/i, /^response (sent )?date$/i, /^from$/i, /^entity$/i, /^bank( name)?$/i, /^payment date$/i,
      /^pre[- ]?declaration amount$/i, /^bank( statement)? amount$/i, /^(invoice|ageing) amount$/i, /^currency$/i, /^status$/i, /^action$/i];
    const idx = ordered.map((re) => headers.findIndex((h) => re.test(h)));
    const missing = ordered.filter((re, i) => idx[i] < 0).map(String);
    assert.deepStrictEqual(missing, [], `Missing columns ${missing.join(', ')} (has ${headers.join(' | ')}).`);
    for (const re of [/^customer name$/i, /^matched source$/i, /^invoice\/ ?bl ?number$/i, /^attachments?$/i]) assert.ok(headers.some((h) => re.test(h)), `No ${re} column (has ${headers.join(' | ')}).`);
    const outOfOrder = idx.slice(1).map((v, i) => (v < idx[i] ? `${headers[v]} before ${headers[idx[i]]}` : null)).filter(Boolean);
    assert.deepStrictEqual(outOfOrder, [], `Columns not in the agreed order: ${outOfOrder.join('; ')} (has ${headers.join(' | ')}).`);
  });

  caseTest('Pre Declaration|CR-PD-005', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const listed = await readAllPages(page);
    const headers = await readHeaders(page);
    const file = await captureDownload(page, () => page.getByRole('button', { name: /export excel/i }).click());
    const { headers: fileHeaders, rows } = await readWorkbookRows(file);
    assert.strictEqual(rows.filter((r) => Object.values(r).some(Boolean)).length, listed.length, `Export has ${rows.length} rows, the screen lists ${listed.length}.`);
    const norm = (h) => h.toLowerCase().replace(/[^a-z]/g, '');
    const missing = headers.filter((h) => !/^(action|attachments?)$/i.test(h)).filter((h) => !fileHeaders.some((f) => norm(f) === norm(h)));
    assert.deepStrictEqual(missing, [], `Export lacks screen columns ${missing.join(', ')} (file: ${fileHeaders.join(' | ')}).`);
    const ids = new Set(rows.map((r) => r['Pre-Declaration ID'] || r['Pre Declaration ID']).filter(Boolean));
    listed.forEach((r) => assert.ok(!ids.size || ids.has(idOf(r)), `${idOf(r)} is not in the export.`));
  });

  caseTest('Pre Declaration|CR-PD-006', async ({ pages }) => {
    await openPreDeclaration(pages);
    const rows = await readAllPages(pages.page);
    assert.ok(rows.length > 0, 'No pre-declarations listed.');
    const seen = new Map();
    for (const r of rows) {
      const id = idOf(r);
      const m = String(id || '').match(/^Pre_(\d{2})(\d{2})(\d{2})_\d{3,}$/);
      assert.ok(m, `"${id}" is not a pre-declaration ID (Pre_YYMMDD_NNN).`);
      assert.strictEqual(`20${m[1]}-${m[2]}-${m[3]}`, sgtDay(r['Received Date']), `${id} does not carry its received date ${r['Received Date']}.`);
      assert.ok(!seen.has(id), `ID ${id} is used twice.`);
      seen.set(id, r);
    }
  });

  caseTest('Pre Declaration|CR-PD-007', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const all = await readAllPages(page);
    assert.ok(all.length > 0, 'No pre-declarations listed.');
    // prefer a row whose payment date differs from its received date
    const probe = all.find((r) => sgtDay(r['Payment Date']) !== sgtDay(r['Received Date'])) || all[0];
    const received = probe['Received Date'].slice(0, 11);
    await applyRange(page, received, received);
    const byReceived = await readAllPages(page);
    const want = all.filter((r) => r['Received Date'].startsWith(received)).map(idOf).sort();
    assert.deepStrictEqual(byReceived.map(idOf).sort(), want, `Range ${received} lists ${byReceived.map(idOf).join(', ') || 'nothing'}; received that day: ${want.join(', ')}.`);
    if (sgtDay(probe['Payment Date']) !== sgtDay(probe['Received Date'])) {
      const paid = probe['Payment Date'].slice(0, 11);
      await applyRange(page, paid, paid);
      const byPaid = (await readAllPages(page)).map(idOf);
      const wrong = all.filter((r) => r['Payment Date'].startsWith(paid) && !r['Received Date'].startsWith(paid) && byPaid.includes(idOf(r))).map(idOf);
      assert.deepStrictEqual(wrong, [], `Range ${paid} lists pre-declarations paid that day but received on another day: ${wrong.join(', ')} — the filter is on Payment Date.`);
    }
  });

  caseTest('Pre Declaration|CR-PD-008', async ({ pages }) => {
    await openPreDeclaration(pages);
    const rows = await readAllPages(pages.page);
    rows.forEach((r) => {
      if (/^open$/i.test(r.Status)) assert.match(r.Action, /force close/i, `Open ${idOf(r)} offers "${r.Action}", expected Force Close.`);
      else assert.doesNotMatch(r.Action, /force close/i, `${r.Status} ${idOf(r)} still offers Force Close.`);
    });
  });

  caseTest('Pre Declaration|CR-PD-009', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const links = await page.locator('.ant-table-tbody tr.ant-table-row').evaluateAll((trs) => trs.map((tr) => {
      const id = tr.querySelector('td')?.innerText.trim();
      const a = [...tr.querySelectorAll('a[href*="/attachments/"]')].map((x) => ({ href: x.getAttribute('href'), name: x.innerText.trim() }));
      return { id, a };
    }));
    assert.ok(links.length > 0, 'No pre-declarations listed.');
    const without = links.filter((l) => !l.a.length).map((l) => l.id);
    assert.deepStrictEqual(without, [], `No attachment download link on ${without.join(', ')}.`);
    const first = links[0].a[0];
    const res = await page.request.get(new URL(first.href, AR_URL).toString());
    assert.strictEqual(res.status(), 200, `Downloading "${first.name}" returned HTTP ${res.status()}.`);
    assert.ok((await res.body()).length > 0, `"${first.name}" downloaded empty.`);
  });

  caseTest('Pre Declaration|CR-PD-010', async ({ pages }) => {
    await openPreDeclaration(pages);
    const matched = (await readAllPages(pages.page)).filter((r) => /^closed$/i.test(r.Status) && !isBlank(r['Matched Source']));
    if (!matched.length) test.skip(true, 'No Closed pre-declaration with a Matched Source to check.');
    const bad = matched.filter((r) => amount(r['Bank Statement Amount']) === null || amount(r['Invoice Amount']) === null)
      .map((r) => `${idOf(r)} (bank "${r['Bank Statement Amount']}", invoice "${r['Invoice Amount']}")`);
    assert.deepStrictEqual(bad, [], `Matched pre-declarations without bank / ageing amount: ${bad.join('; ')}`);
  });

  caseTest('Pre Declaration|CR-PD-011', async ({ pages }) => {
    await pages.page.goto(`${AR_URL}/settings`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const section = pages.page.getByText('Pre Declaration Form', { exact: true }).first();
    await section.waitFor({ state: 'visible', timeout: 30000 });
    // Sending emails every agency PIC — presence only, never clicked here.
    const send = pages.page.getByRole('button', { name: /send pre declaration form/i });
    assert.strictEqual(await send.count(), 1, 'No "Send Pre Declaration Form" button in Settings.');
    assert.ok(await send.isEnabled(), '"Send Pre Declaration Form" is disabled.');
  });

  caseSkip('Pre Declaration|CR-PD-012', 'Needs seeded interim / bank statement / pre-declaration emails — covered end to end by PIL_HQ_Cash/32-validate-nov12-changes.js (items 6 and 7).');

  caseSkip('Pre Declaration|CR-PD-013', 'Post Declaration is in progress in the app (30-Nov #2) — test once it is completed: a line still in exception after a post-declaration keeps its pre-declaration Open.');

  // Clicking Force Close closes the pre-declaration at once when the pop-up is missing.
  caseIrreversible('Pre Declaration|CR-PD-014', 'force-closes a pre-declaration if no remark pop-up appears', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const row = page.locator('.ant-table-tbody tr.ant-table-row').filter({ has: page.getByRole('button', { name: /force close/i }) }).first();
    if (!(await row.count())) test.skip(true, 'No Open pre-declaration to try Force Close on.');
    const id = (await row.locator('td').first().innerText()).trim();
    await row.getByRole('button', { name: /force close/i }).click();
    const dialog = page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal, .ant-popover:visible').first();
    assert.ok(await dialog.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false), `${id}: Force Close did not open a pop-up asking for a remark.`);
    try {
      assert.ok(await dialog.locator('textarea, input[type="text"]').count(), `${id}: the Force Close pop-up has no remark field.`);
      const confirm = dialog.getByRole('button', { name: /^(force close|confirm|ok|yes|submit)/i }).last();
      assert.ok(await confirm.isDisabled(), `${id}: Force Close can be confirmed without a remark.`);
    } finally {
      await dialog.getByRole('button', { name: /^cancel$/i }).click().catch(() => {});
    }
    await openPreDeclaration(pages);
    const after = (await readAllPages(page)).find((r) => idOf(r) === id);
    assert.ok(after && /^open$/i.test(after.Status), `${id} is "${after && after.Status}" after Cancel, expected Open.`);
  });

  caseTest('Pre Declaration|CR-PD-015', async ({ pages }) => {
    await openPreDeclaration(pages);
    const headers = await readHeaders(pages.page);
    const col = headers.find((h) => /^(force close )?remarks?$/i.test(h));
    assert.ok(col, `No Remarks column on the Pre Declaration screen (${headers.join(' | ')}).`);
    // Closed without a match = force closed.
    const forced = (await readAllPages(pages.page)).filter((r) => /^closed$/i.test(r.Status) && isBlank(r['Matched Source']));
    if (!forced.length) test.skip(true, 'No force-closed pre-declaration listed.');
    const without = forced.filter((r) => isBlank(r[col])).map(idOf);
    assert.deepStrictEqual(without, [], `Force-closed pre-declarations without a remark: ${without.join(', ')}.`);
  });

  caseSkip('Pre Declaration|CR-PD-016', "Needs the requester's Outlook mailbox (subject 'Payment confirmed' + receipt number / 'Payment confirmed with variance' + remark in the body) — renew the OWA session with utils/owaAuthSetup.js (MFA) and check the inbox; CR-PD-017 / 018 check the confirmations the app logs.");

  caseTest('Pre Declaration|CR-PD-017', async ({ pages }) => {
    await openPreDeclaration(pages);
    const auto = autoMatched(await readAllPages(pages.page));
    if (!auto.length) test.skip(true, 'No Closed pre-declaration matched without a variance.');
    await openScreen(pages.page, '/tracker');
    const tracker = await readAllPages(pages.page);
    const audit = await auditRows(pages);
    const confirmed = audit.filter((a) => /^payment confirmed/i.test(a.Action)).map((a) => a.Details).join(' ');
    const refs = (p) => p['Invoice/BLNumber'].split(/[,;\s]+/).filter(Boolean);
    const problems = [];
    for (const p of auto) {
      const receipts = tracker.filter((r) => /^auto matched$/i.test(r.Category) && refs(p).some((ref) => [r.Invoice, r['BL Number']].some((v) => String(v || '').split(/[,;\s]+/).includes(ref))));
      receipts.filter((r) => !confirmed.includes(r['Receipt ID'])).forEach((r) => problems.push(`${idOf(p)} -> ${r['Receipt ID']}`));
    }
    assert.deepStrictEqual(problems, [], `Auto-matched receipts without a "Payment confirmed" entry carrying the receipt number: ${problems.join('; ')}.`);
  });

  caseTest('Pre Declaration|CR-PD-018', async ({ pages }) => {
    const audit = await auditRows(pages);
    const at = (a) => appDate(a.Timestamp);
    const matches = audit.filter((a) => /^pre declaration match/i.test(a.Action)).map(at).filter(Boolean);
    const confirmations = audit.filter((a) => /^payment confirmed/i.test(a.Action));
    if (!confirmations.length) test.skip(true, 'No "Payment confirmed" entry in the last 60 days.');
    const late = confirmations.filter((c) => {
      const t = at(c);
      const before = matches.filter((m) => m <= t).sort((x, y) => y - x)[0];
      return !before || t - before > 2 * 60 * 1000;
    }).map((c) => `${c.Timestamp} ${c.Details}`);
    assert.deepStrictEqual(late, [], `"Payment confirmed" more than 2 minutes after its "Pre Declaration match" (or with none before it): ${late.join('; ')}.`);
  });

  caseTest('Pre Declaration|CR-PD-019', async ({ pages }) => {
    const { page } = pages;
    await openPreDeclaration(pages);
    const headers = await readHeaders(page);
    const column = headers.find((h) => /^(message|messages|message sent|response|response sent|email|email sent|message log)$/i.test(h));
    const expandable = await page.locator('.ant-table-row-expand-icon').count();
    assert.ok(column || expandable, `The Pre Declaration screen shows only the Response Date, not the message that was sent (no message column or expandable row; columns ${headers.join(' | ')}).`);
    if (column) {
      const responded = (await readAllPages(page)).filter((r) => !isBlank(r['Response Date']));
      const without = responded.filter((r) => isBlank(r[column])).map(idOf);
      assert.deepStrictEqual(without, [], `Pre-declarations with a Response Date but no message shown: ${without.join(', ')}.`);
    }
  });
});

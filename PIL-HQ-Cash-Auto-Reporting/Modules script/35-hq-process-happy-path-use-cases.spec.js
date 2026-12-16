const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const fs = require('fs');
const path = require('path');
const { openScreen, readTable, readAllPages, appDate, amount, blank } = require('../utils/hqScreens');
const { MONTHS, fileTimestamp } = require('../utils/dateUtils');
const { loadSeed, closeEnough, isoDay } = require('../testData/processSeedSource');
const { buildReceiptFile } = require('../utils/receiptFileBuilder');
const { validTemplates, VALID_HEADERS } = require('../testData/receiptLoadTestTemplates');
const { GfsReceiptUploadPage } = require('../pages/GfsReceiptUploadPage');

/**
 * Process-level suites — workbook sheets "Happy Path" (TC-HP-*), "Use
 * Cases" (TC-UC-*) and "Process Workflow" (TC-PW-*).
 *
 * Most of these describe the bot's back-end steps (mailbox download,
 * extraction, matching passes, payment-confirmation emails). Where the
 * outcome is visible in the UI it is checked there; the end-to-end email
 * flows themselves are exercised by specs 19 (DBS statement -> HQ
 * receipts) and 21 (Pre-Declaration + Interim -> auto match), and those
 * cases are skipped here with that pointer. Manual approvals and
 * declarations are irreversible and need HQ_ALLOW_IRREVERSIBLE=1.
 *
 * 18/19-Nov-2026 data model (re-confirmed live 2026-12-01): the tracker's
 * "Receipt Status" holds the classification (AR / Non-AR / Unidentified with
 * / without reference — was Category HQ / NAR / AR) and "Category" the match
 * result (Auto Matched / Manual Matched / Exceptions — was Status). Exception
 * queues are the tabs UnIdentified, Bank charges, WHT, Short paid, Over paid,
 * Applied, Unapplied (were Missing Invoice, No Customer, ..., Unknown
 * Receipt); exception rows carry "Receipt ID" and "Sub-Category". Tables page
 * with the app's own "Next page" button (utils/hqScreens readAllPages).
 */

const FLOW_19 = 'Bot-side step — exercised end to end by spec 19 (DBS statement email -> HQ receipts); not observable as a separate UI step.';
const FLOW_21 = 'Bot-side step — exercised end to end by spec 21 (Pre-Declaration + Interim statement -> auto match); not observable as a separate UI step.';
const EMAIL = 'Needs access to the bot/notification mailboxes to verify emails — not available to the UI suite.';
const DATA_SOURCE = "Depends on the bot's external datasets (Sampoorna's file / Agency Control Team AP-GL data), which the UI does not expose.";

let cache = {};

const isException = (r) => /^exceptions?$/i.test(String(r.Category || '').trim());
const isAuto = (r) => /^auto matched$/i.test(String(r.Category || '').trim());
const statusOf = (r) => String((r || {})['Receipt Status'] || '').trim();
const CLASSES = ['AR', 'Non-AR', 'Unidentified with reference', 'Unidentified without reference'];

async function trackerRows(pages) {
  if (!cache.tracker) {
    await openScreen(pages.page, '/tracker');
    cache.tracker = await readAllPages(pages.page);
  }
  return cache.tracker;
}

async function exceptionRows(pages, category) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  const chip = pages.exceptions.categoryItem(category);
  if (!(await chip.count())) return null;
  await chip.click();
  await pages.page.waitForTimeout(1500);
  return readTable(pages.page);
}

async function categoryNames(pages) {
  await openScreen(pages.page, '/exceptions');
  return (await pages.page.getByRole('button', { name: /^[A-Za-z ]+\s*\d+$/ }).allInnerTexts()).map((t) => t.replace(/\s*\d+\s*$/, '').trim());
}

async function auditFor(pages, id) {
  await openScreen(pages.page, '/audit');
  await pages.auditLog.search(id);
  return (await readTable(pages.page)).filter((r) => String(r.Details).includes(id));
}

async function richestHistory(pages) {
  if (cache.richest) return cache.richest;
  // Seen live 2026-12-01: an Auto Matched receipt's only entry is "Payment confirmed" — look up Manual Matched first.
  const rank = (r) => (/^manual matched$/i.test(r.Category) ? 0 : isException(r) ? 1 : 2);
  const ids = [...(await trackerRows(pages))].sort((a, b) => rank(a) - rank(b)).map((r) => r['Receipt ID']).slice(0, 10);
  let best = { id: null, rows: [] };
  for (const id of ids) {
    const rows = await auditFor(pages, id);
    if (rows.length > best.rows.length) best = { id, rows };
  }
  cache.richest = best;
  return best;
}

// ---- Irreversible process actions (run only with HQ_ALLOW_IRREVERSIBLE=1) ----

const startedAt = Date.now();
const auditTime = (t) => {
  const d = appDate(t);
  return d ? d.getTime() : 0;
};

/** Picks an exception (optionally of one category), sends a post declaration from the toolbar and verifies it. */
async function postDeclaration(pages, { category, createReceipt }) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  if (category) {
    const chip = pages.exceptions.categoryItem(category);
    assert.ok((await chip.count()) && (await pages.exceptions.getCategoryCount(chip)) > 0, `No "${category}" exception to declare.`);
    await chip.click();
    await pages.page.waitForTimeout(1500);
  }
  const rows = await readTable(pages.page);
  assert.ok(rows.length > 0, 'No exception to declare.');
  const id = rows[0]['Receipt ID'];
  await pages.exceptions.rowCheckbox(0).check();
  await pages.exceptions.sendPostDeclaration({ createReceipt });
  await pages.page.waitForTimeout(3000);

  const entries = (await auditFor(pages, id)).filter((r) => auditTime(r.Timestamp) >= startedAt - 120000);
  assert.ok(entries.some((r) => /declaration/i.test(`${r.Action} ${r.Details}`)), `No post-declaration audit entry for ${id} after sending.`);
  if (createReceipt) {
    await openScreen(pages.page, '/created', { days: 30 });
    await pages.createdReceipts.search(id);
    const created = (await readTable(pages.page)).filter((r) => Object.values(r).some((v) => String(v).includes(id)));
    assert.ok(created.length > 0, `${id} did not appear in Created Receipts after "Send post declaration and create a receipt".`);
    return { id, created: created[0] };
  }
  return { id };
}

/** Opens an Exception receipt in the Matching Workspace, approves it and verifies the tracker status and audit entry. */
async function approveMatch(pages) {
  const exc = (await trackerRows(pages)).find((r) => isException(r));
  assert.ok(exc, 'No Exception receipt to approve.');
  const id = exc['Receipt ID'];
  await openScreen(pages.page, '/tracker');
  await pages.cashInflowTracker.openTransactionRow(id);
  await pages.matchingWorkspace.expectLoaded();
  await pages.page.getByRole('button', { name: /^approve match$/i }).click();
  await pages.page.waitForTimeout(3000);
  cache.tracker = null;
  const now = (await trackerRows(pages)).find((r) => r['Receipt ID'] === id);
  assert.ok(now && /matched/i.test(now.Category), `${id} Category after Approve match: "${now && now.Category}".`);
  const entries = (await auditFor(pages, id)).filter((r) => auditTime(r.Timestamp) >= startedAt - 120000);
  assert.ok(entries.length > 0, `No audit entry recorded for approving ${id}.`);
  return id;
}

async function classificationCheck(pages) {
  const rows = await trackerRows(pages);
  const bad = rows.filter((r) => !CLASSES.includes(statusOf(r)));
  assert.strictEqual(bad.length, 0, `Receipts without exactly one Receipt Status (${CLASSES.join(' / ')}): ${bad.map((r) => `${r['Receipt ID']} "${statusOf(r)}"`).join(', ')}`);
}

async function docNumberCheck(pages) {
  await openScreen(pages.page, '/created');
  const rows = (await readTable(pages.page)).filter((r) => /^receipt created$/i.test(r.Status));
  assert.ok(rows.length > 0, 'No "Receipt Created" rows.');
  const docs = rows.map((r) => r['Doc number']);
  const invalid = rows.filter((r) => blank(r['Doc number']) || /^[-—0]$/.test(r['Doc number'].trim()));
  const dupes = docs.filter((d, i) => docs.indexOf(d) !== i);
  assert.strictEqual(invalid.length, 0, `Created receipts without a document number: ${invalid.map((r) => r['Receipt ID']).join(', ')}`);
  assert.strictEqual(dupes.length, 0, `Duplicate document numbers: ${[...new Set(dupes)].join(', ')}`);
}

async function auditHistoryCheck(pages) {
  const best = await richestHistory(pages);
  assert.ok(best.rows.length > 1, `No receipt has more than one audit entry (best: ${best.id}, ${best.rows.length}).`);
  const t = best.rows.map((r) => appDate(r.Timestamp)).filter(Boolean).map((d) => d.getTime());
  for (let i = 1; i < t.length; i++) assert.ok(t[i - 1] >= t[i], `${best.id} trail not chronological at row ${i}.`);
  best.rows.forEach((r) => assert.ok(r.Actor && r.Action && r.Timestamp, `Incomplete entry: ${JSON.stringify(r)}`));
}

async function shortPaymentCheck(pages) {
  const rows = await exceptionRows(pages, 'Short paid');
  assert.ok(rows, 'No "Short paid" category.');
  rows.forEach((r) => assert.ok(amount(r.Variance) !== null && amount(r.Variance) !== 0, `${r['Receipt ID']} is Short paid but shows variance "${r.Variance}".`));
}

async function overPaymentCheck(pages) {
  const rows = await exceptionRows(pages, 'Over paid');
  assert.ok(rows, 'No "Over paid" category.');
  rows.forEach((r) => assert.ok(amount(r.Variance) > 0, `${r['Receipt ID']} is Over paid but shows variance "${r.Variance}".`));
}

async function markNonArCheck(pages) {
  const exc = (await trackerRows(pages)).find((r) => isException(r));
  assert.ok(exc, 'No exception receipt to inspect.');
  await pages.page.goto(`${AR_URL}/tracker`, { waitUntil: 'domcontentloaded' });
  await openScreen(pages.page, '/tracker');
  await pages.cashInflowTracker.openTransactionRow(exc['Receipt ID']);
  await pages.matchingWorkspace.expectLoaded();
  const ws = await pages.page.locator('main, .ant-layout-content').first().innerText();
  await openScreen(pages.page, '/exceptions');
  const toolbar = await pages.page.locator('main, .ant-layout-content').first().innerText();
  assert.ok(/mark as non.?ar/i.test(ws + toolbar), 'No "Mark as NON-AR" action in the workspace or Exceptions screen.');
}

// ---- Source-driven process checks ----------------------------------------
// Compare the app with the seed files (testData/processSeedSource.js) instead
// of skipping the bot-side steps. The tracker lists credits only (2026-10-21
// UI: "Credits with a receipt amount greater than zero appear here").

const appDay = (iso) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${MONTHS[Number(m) - 1]}/${y}`;
};
const sameAmount = (text, n) => closeEnough(amount(text), n);
const refsOf = (r) => `${r.Invoice || ''} ${r['BL Number'] || ''}`;
const note = (description) => test.info().annotations.push({ type: 'note', description });

/** Tracker rows the seeded DBS statement produced: its account, on its statement day. */
async function statementRows(pages, seed) {
  const day = appDay(seed.statementDay);
  return (await trackerRows(pages)).filter((r) => r['Bank Statement Date'] === day && String(r['Bank Acc No']).endsWith(seed.account));
}

/**
 * The seed, or a skip when its statement day is no longer in the app. Seen live 2026-12-02: after
 * the data reset the tracker has no 2026-10-19 receipts at all, so every seed check either failed
 * or passed with nothing to check.
 */
async function seedInApp(pages) {
  const seed = await loadSeed();
  const rows = await statementRows(pages, seed);
  test.skip(!rows.length, `No tracker receipts on the seeded statement day ${seed.statementDay} (account ${seed.account}) - the app data was reset after that load. Reseed via specs 19/21 to run this case.`);
  return seed;
}

/** The tracker row for one statement credit (same amount; a reference token on the line, when it has one). */
function rowForLine(rows, line) {
  const byAmount = rows.filter((r) => sameAmount(r['Receipt Amount'], line.credit));
  return (line.ar && byAmount.find((r) => refsOf(r).includes(line.ar.token))) || byAmount[0] || null;
}

async function ingestionCheck(pages) {
  const seed = await seedInApp(pages);
  const rows = await statementRows(pages, seed);
  const missing = seed.credits.filter((l) => !rowForLine(rows, l));
  assert.strictEqual(missing.length, 0, `Statement credits (${seed.statementDay}, account ${seed.account}) missing from the tracker: ${missing.map((l) => `row ${l.rowIndex} ${l.credit}`).join(', ')}.`);
  note(`All ${seed.credits.length} credit lines of "${seed.files.dbs}" dated ${seed.statementDay} are in the tracker.`);
}

async function extractionCheck(pages) {
  const seed = await seedInApp(pages);
  const rows = await statementRows(pages, seed);
  const debits = rows.filter((r) => seed.debitsOnly.some((l) => sameAmount(r['Receipt Amount'], l.debit)));
  assert.strictEqual(debits.length, 0, `Debit lines extracted as receipts: ${debits.map((r) => `${r['Receipt ID']} ${r['Receipt Amount']}`).join(', ')}.`);
  const all = await trackerRows(pages);
  const carried = seed.otherDayLines.filter((l) => l.isCredit && l.ar && all.some((r) => refsOf(r).includes(l.ar.token)));
  const carriedByText = seed.otherDayLines.filter((l) => l.isCredit).map((l) => (l.description2.match(/\b[A-Z]{2,4}\d{6,}\b/) || [])[0]).filter(Boolean);
  const leaked = all.filter((r) => carriedByText.some((t) => refsOf(r).includes(t)));
  assert.strictEqual(carried.length + leaked.length, 0, `Lines dated outside the statement day (${seed.statementDay}) were extracted: ${leaked.map((r) => r['Receipt ID']).join(', ')}.`);
  assert.ok(rows.every((r) => amount(r['Receipt Amount']) > 0), 'Tracker shows a non-positive receipt amount.');
}

async function hqRoutingCheck(pages) {
  const seed = await seedInApp(pages);
  const rows = await statementRows(pages, seed);
  const bad = seed.credits.filter((l) => l.ar).map((l) => ({ l, r: rowForLine(rows, l) })).filter(({ r }) => !r || statusOf(r) !== 'AR');
  assert.strictEqual(bad.length, 0, `Credits whose invoice/BL is in the AR Ageing but not routed as AR: ${bad.map(({ l, r }) => `row ${l.rowIndex} ${l.ar.token} -> ${r ? statusOf(r) : 'missing'}`).join(', ')}.`);
}

async function directMatchCheck(pages) {
  const seed = await seedInApp(pages);
  const rows = await statementRows(pages, seed);
  const wrong = [];
  for (const l of seed.credits.filter((x) => x.ar)) {
    const r = rowForLine(rows, l);
    if (!r) continue;
    const auto = isAuto(r);
    if (l.expectAutoMatch !== auto) wrong.push(`row ${l.rowIndex} ${l.ar.token} ${l.credit} (AR outstanding ${l.arRecord.outstandingAmount} ${l.arRecord.invoiceCurrency}) shows "${r.Category}", expected ${l.expectAutoMatch ? 'Auto Matched' : 'not Auto Matched'}`);
  }
  assert.strictEqual(wrong.length, 0, `Direct-match outcome differs from the AR Ageing: ${wrong.join('; ')}.`);
}

async function fallbackCustomerCheck(pages) {
  const seed = await seedInApp(pages);
  const names = [...new Set(seed.arIndex.records.map((r) => (r.customerName || '').toUpperCase()).filter((n) => n.length >= 6))];
  const candidates = seed.credits.filter((l) => !l.ar && names.some((n) => l.text.toUpperCase().includes(n)));
  test.skip(candidates.length === 0, `No credit in "${seed.files.dbs}" lacks an invoice/BL while naming an AR customer — nothing to verify the Customer Master fallback against.`);
  const rows = await statementRows(pages, seed);
  const bad = candidates.filter((l) => statusOf(rowForLine(rows, l)) !== 'AR');
  assert.strictEqual(bad.length, 0, `Credits naming an AR customer not routed as AR: ${bad.map((l) => `row ${l.rowIndex}`).join(', ')}.`);
}

async function finalValidationCheck(pages) {
  const seed = await seedInApp(pages);
  const rows = (await statementRows(pages, seed)).filter((r) => isAuto(r));
  assert.ok(rows.length > 0, 'No Auto Matched receipt on the statement day to validate.');
  const bad = [];
  for (const r of rows) {
    const token = refsOf(r).split(/[\s,]+/).find((t) => seed.arIndex.invoiceRefIndex.has(t) || seed.arIndex.blNumberIndex.has(t));
    const recs = token ? seed.arIndex.invoiceRefIndex.get(token) || seed.arIndex.blNumberIndex.get(token) : [];
    const ok = recs.some((rec) => sameAmount(r['Receipt Amount'], rec.outstandingAmount) && (rec.invoiceCurrency || seed.currency) === r.Currency);
    if (!ok) bad.push(`${r['Receipt ID']} ${r['Receipt Amount']} ${token || '(no AR reference)'}`);
  }
  assert.strictEqual(bad.length, 0, `Auto Matched receipts whose amount/currency disagree with the AR Ageing: ${bad.join(', ')}.`);
}

function formByToken(seed, token) {
  return seed.preDeclarations.find((p) => p.form.invoiceOrBl === token);
}

async function interimCheck(pages) {
  const seed = await seedInApp(pages);
  const p = seed.preDeclarations.find((x) => x.expected.interimCandidates.length > 0);
  assert.ok(p, 'No Pre-Declaration form has a same-day Interim Bank Statement credit to match against.');
  const iRow = p.expected.interimRow || p.expected.interimCandidates[0];
  const all = await trackerRows(pages);
  const receipt = all.find((r) => sameAmount(r['Receipt Amount'], iRow.credit) && r.Currency === iRow.currency && refsOf(r).includes(p.form.invoiceOrBl));
  assert.ok(receipt, `No tracker receipt for the interim credit ${iRow.credit} ${iRow.currency} referencing ${p.form.invoiceOrBl} (form "${p.file}").`);
  const auto = isAuto(receipt);
  assert.strictEqual(auto, p.expected.status === 'Auto Matched', `${receipt['Receipt ID']} is "${receipt.Category}"; expected ${p.expected.status} — ${p.expected.reason}.`);
  note(`Form "${p.file}": ${p.expected.status} (${p.expected.reason}); app shows ${receipt['Receipt ID']} "${receipt.Category}".`);
}

async function preDeclaredFormsCheck(pages) {
  const seed = await seedInApp(pages);
  const all = await trackerRows(pages);
  const wrong = [];
  for (const p of seed.preDeclarations.filter((x) => x.form.invoiceOrBl)) {
    const autos = all.filter((r) => isAuto(r) && refsOf(r).includes(p.form.invoiceOrBl) && sameAmount(r['Receipt Amount'], p.form.paymentAmount));
    if (p.expected.status === 'Auto Matched' && !autos.length) wrong.push(`"${p.file}" should be Auto Matched but no receipt is`);
    if (p.expected.status !== 'Auto Matched' && autos.length) wrong.push(`"${p.file}" should not be Auto Matched (${p.expected.reason}) but ${autos.map((r) => r['Receipt ID']).join(', ')} is`);
  }
  assert.strictEqual(wrong.length, 0, wrong.join('; '));
}

async function preDeclarationCapturedCheck(pages) {
  const seed = await seedInApp(pages);
  const p = seed.preDeclarations.find((x) => x.expected.interimCandidates.length > 0);
  assert.ok(p, 'No Pre-Declaration form with a matching interim credit.');
  const all = await trackerRows(pages);
  assert.ok(all.some((r) => refsOf(r).includes(p.form.invoiceOrBl) && sameAmount(r['Receipt Amount'], p.form.paymentAmount)), `Pre-Declaration "${p.file}" (${p.form.paymentAmount} ${p.form.invoiceOrBl}) was not captured into the tracker.`);
}

async function consolidatedFallbackCheck(pages) {
  const seed = await seedInApp(pages);
  const past = seed.preDeclarations.filter((p) => p.form.invoiceOrBl && p.form.paymentDate && new Date(p.form.paymentDate) < new Date(new Date().toDateString()));
  assert.ok(past.length > 0, 'No Pre-Declaration form with an earlier payment date.');
  const all = await trackerRows(pages);
  const wrong = [];
  for (const p of past) {
    // Consolidated statement credit on the form's payment date with the same amount and reference.
    const consolidated = seed.lines.find((l) => l.isCredit && l.day === isoDay(new Date(p.form.paymentDate)) && closeEnough(l.credit, p.form.paymentAmount) && l.description2.includes(p.form.invoiceOrBl));
    const autos = all.filter((r) => isAuto(r) && refsOf(r).includes(p.form.invoiceOrBl) && sameAmount(r['Receipt Amount'], p.form.paymentAmount));
    if (!consolidated && autos.length) wrong.push(`"${p.file}" has no consolidated credit on ${isoDay(new Date(p.form.paymentDate))} yet ${autos.map((r) => r['Receipt ID']).join(', ')} is Auto Matched`);
    if (consolidated && !autos.length) wrong.push(`"${p.file}" matches consolidated row ${consolidated.rowIndex} but is not Auto Matched`);
  }
  assert.strictEqual(wrong.length, 0, wrong.join('; '));
}

async function interimLoadedCheck(pages) {
  const seed = await seedInApp(pages);
  const codes = [...new Set(seed.interim.rows.map((r) => r.accountCode).filter(Boolean))];
  const nums = [...new Set(seed.interim.rows.map((r) => r.accountNumber).filter(Boolean))];
  const all = await trackerRows(pages);
  const loaded = all.filter((r) => codes.includes(r['Bank Acc No']) || nums.some((n) => n && String(r['Bank Acc No']).endsWith(n)));
  assert.ok(loaded.length > 0, `No tracker receipt on any Interim Bank Statement account (${codes.join(', ')}).`);
  note(`${loaded.length} receipt(s) on interim accounts: ${[...new Set(loaded.map((r) => r['Bank Acc No']))].join(', ')}.`);
}

async function deferredReceiptCheck(pages) {
  const seed = await seedInApp(pages);
  const p = seed.preDeclarations.find((x) => x.expected.status === 'Auto Matched' && x.expected.interimRow);
  test.skip(!p, 'No seed Pre-Declaration auto-matches an interim credit (all three are "Not Auto Matched"), so there is no interim match whose deferred receipt creation could be observed.');
  const receipt = (await trackerRows(pages)).find((r) => refsOf(r).includes(p.expected.resolvedToken) && isAuto(r));
  assert.ok(receipt, `Interim match for "${p.file}" is not Auto Matched in the tracker.`);
}

async function exceptionRoutingCheck(pages) {
  const exc = (await trackerRows(pages)).filter((r) => isException(r));
  assert.ok(exc.length > 0, 'No Exception receipts in the tracker.');
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  const queue = new Set((await readAllPages(pages.page)).map((r) => r['Receipt ID']));
  const missing = exc.filter((r) => !queue.has(r['Receipt ID']));
  assert.strictEqual(missing.length, 0, `Exception receipts missing from the Exceptions queue: ${missing.map((r) => r['Receipt ID']).join(', ')}.`);
}

async function agencyCheck(pages) {
  const seed = await seedInApp(pages);
  const agencyLines = seed.statementLines.filter((l) => l.agentOffice);
  assert.ok(agencyLines.length > 0, `No line of "${seed.files.dbs}" names an Agent Mapping Office Name.`);
  const rows = await statementRows(pages, seed);
  const credits = agencyLines.filter((l) => l.isCredit);
  // Rule (confirmed by the user 2026-10-22): a line matching an Agent Mapping Office Name counts as AR
  // (Dashboard "Agency receipts"; tracker Category "AR"), every other non-HQ line as Non-AR.
  const notAgency = credits.filter((l) => statusOf(rowForLine(rows, l)) !== 'AR');
  assert.strictEqual(notAgency.length, 0, `Agent-file credits not classified AR (Agent file match): ${notAgency.map((l) => `row ${l.rowIndex} ${l.agentOffice}`).join(', ')}.`);
  const listedDebits = agencyLines.filter((l) => !l.isCredit && rows.some((r) => sameAmount(r['Receipt Amount'], l.debit)));
  assert.strictEqual(listedDebits.length, 0, `Agent-file debit lines listed as receipts: ${listedDebits.map((l) => `row ${l.rowIndex}`).join(', ')}.`);
  note(`${agencyLines.length} statement line(s) match an Agent Office Name (${credits.length} credit): ${agencyLines.map((l) => `row ${l.rowIndex} ${l.agentOffice}`).join('; ')}.`);
}

async function nonArCheck(pages) {
  const seed = await seedInApp(pages);
  const lines = seed.credits.filter((l) => !l.ar && !l.agentOffice);
  assert.ok(lines.length > 0, 'No statement credit without an AR reference or agent match.');
  const rows = await statementRows(pages, seed);
  const bad = lines.filter((l) => statusOf(rowForLine(rows, l)) !== 'Non-AR');
  assert.strictEqual(bad.length, 0, `Credits with no AR/agent match not marked Non-AR: ${bad.map((l) => `row ${l.rowIndex} ${l.credit} -> ${statusOf(rowForLine(rows, l)) || 'missing'}`).join(', ')}.`);
}

// "Move to" sub-categories a row can be moved between and back (19-Nov).
const EXC_CATEGORIES = ['Bank charges', 'WHT', 'Short paid', 'Over paid'];

async function exceptionTypeOf(pages, id) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  const row = (await readAllPages(pages.page)).find((r) => r['Receipt ID'] === id);
  return row ? row['Sub-Category'] : null;
}

async function moveExceptionTo(pages, id, category) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  const search = pages.page.getByPlaceholder(/search receipt/i);
  await search.fill(id);
  await search.press('Enter');
  await pages.page.waitForTimeout(1500);
  await pages.exceptions.exceptionCards.filter({ hasText: id }).first().locator('input[type="checkbox"]').first().check();
  await pages.page.getByRole('button', { name: /move to/i }).click();
  await pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item').filter({ hasText: new RegExp(`^${category}$`) }).first().click();
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await pages.page.waitForTimeout(1500);
}

/** Re-classifies one exception and puts it back (TC-PW-032). */
async function manualClassificationCheck(pages) {
  await openScreen(pages.page, '/exceptions');
  await pages.exceptions.waitForCategoryCountsToSettle();
  const row = (await readAllPages(pages.page)).find((r) => EXC_CATEGORIES.includes(r['Sub-Category']));
  assert.ok(row, 'No exception to classify.');
  const id = row['Receipt ID'];
  const from = row['Sub-Category'];
  const to = EXC_CATEGORIES.find((c) => c !== from);
  try {
    await moveExceptionTo(pages, id, to);
    assert.strictEqual(await exceptionTypeOf(pages, id), to, `${id} was not re-classified from "${from}" to "${to}".`);
  } finally {
    if ((await exceptionTypeOf(pages, id)) !== from) await moveExceptionTo(pages, id, from);
    assert.strictEqual(await exceptionTypeOf(pages, id), from, `${id} was not restored to "${from}".`);
  }
}

/** Uploads a one-row GFS receipt numbers file and confirms Created Receipts picks it up (TC-UC-011 / TC-PW-035). */
async function gfsUploadCheck(pages) {
  const testId = `PW035-${fileTimestamp()}`;
  const built = validTemplates.find((t) => t.variant === 'valid-single-row').build(testId);
  const expected = Object.fromEntries(VALID_HEADERS.map((h, i) => [h, built.rows[0][i]]));
  const dir = path.resolve(process.cwd(), 'load-test-files', testId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${testId}.xlsx`);
  await buildReceiptFile(file, built.headers, built.rows, built.extension);

  await openScreen(pages.page, '/upload', { days: 1 });
  const [response] = await Promise.all([
    pages.page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 30000 }).catch(() => null),
    pages.gfsReceiptUpload.browseAndUploadFile(file),
  ]);
  if (response) assert.ok(response.ok(), `Upload rejected: HTTP ${response.status()}.`);

  const deadline = Date.now() + 5 * 60 * 1000;
  let row = null;
  while (!row && Date.now() < deadline) {
    await openScreen(pages.page, '/created', { days: 60 });
    await pages.createdReceipts.search(expected.Invoice);
    row = (await readTable(pages.page)).find((r) => r.Invoice === expected.Invoice) || null;
    if (!row) await pages.page.waitForTimeout(15000);
  }
  assert.ok(row, `Uploaded receipt (Invoice ${expected.Invoice}) did not appear in Created Receipts within 5 min.`);
  assert.strictEqual(row['Doc number'], expected['Doc number'], `Doc number "${row['Doc number']}", expected "${expected['Doc number']}".`);
}


test.describe('HQ Cash - Happy Path', () => {
  caseTest('Happy Path|TC-HP-001', async ({ pages }) => ingestionCheck(pages));
  caseTest('Happy Path|TC-HP-002', async ({ pages }) => extractionCheck(pages));
  caseTest('Happy Path|TC-HP-003', async ({ pages }) => classificationCheck(pages));
  caseTest('Happy Path|TC-HP-004', async ({ pages }) => {
    const auto = (await trackerRows(pages)).filter((r) => isAuto(r));
    assert.ok(auto.length > 0, 'No Auto Matched receipts.');
    await openScreen(pages.page, '/created');
    const created = new Set((await readTable(pages.page)).map((r) => r['Receipt ID']));
    const missing = auto.filter((r) => !created.has(r['Receipt ID']));
    assert.strictEqual(missing.length, 0, `Auto Matched receipts not in Created Receipts File: ${missing.map((r) => r['Receipt ID']).join(', ')}`);
  });
  caseTest('Happy Path|TC-HP-005', async ({ pages }) => fallbackCustomerCheck(pages));
  caseTest('Happy Path|TC-HP-006', async ({ pages }) => interimCheck(pages));
  caseTest('Happy Path|TC-HP-007', async ({ pages }) => preDeclaredFormsCheck(pages));
  caseTest('Happy Path|TC-HP-008', async ({ pages }) => finalValidationCheck(pages));
  caseTest('Happy Path|TC-HP-009', async ({ pages }) => docNumberCheck(pages));
  caseTest('Happy Path|TC-HP-010', async ({ pages }) => auditHistoryCheck(pages));
});

test.describe('HQ Cash - Use Cases', () => {
  caseTest('Use Cases|TC-UC-001', async ({ pages }) => {
    const auto = (await trackerRows(pages)).find((r) => isAuto(r));
    assert.ok(auto, 'No Auto Matched receipt.');
    const entries = await auditFor(pages, auto['Receipt ID']);
    assert.ok(entries.some((r) => /match/i.test(`${r.Action} ${r.Details}`)), `No audit entry records the auto-match (source/confidence) for ${auto['Receipt ID']}.`);
  });
  caseTest('Use Cases|TC-UC-002', async ({ pages }) => {
    const names = await categoryNames(pages);
    assert.ok(names.some((n) => /cross currency|currency difference/i.test(n)), `No "Cross Currency" exception flag/category (categories: ${names.join(', ')}).`);
  });
  caseTest('Use Cases|TC-UC-003', async ({ pages }) => shortPaymentCheck(pages));
  caseTest('Use Cases|TC-UC-004', async ({ pages }) => overPaymentCheck(pages));
  caseTest('Use Cases|TC-UC-005', async ({ pages }) => {
    const names = await categoryNames(pages);
    await openScreen(pages.page, '/tracker');
    const tracker = await pages.page.locator('main, .ant-layout-content').first().innerText();
    assert.ok(names.some((n) => /intercompany|\bIC\b/i.test(n)) || /intercompany/i.test(tracker), 'No "Intercompany (IC)" flag anywhere in Exceptions or the tracker.');
  });
  caseTest('Use Cases|TC-UC-006', async ({ pages }) => nonArCheck(pages));
  caseSkip('Use Cases|TC-UC-007', DATA_SOURCE);
  caseIrreversible('Use Cases|TC-UC-008', 'submits a post declaration that creates a GFS receipt', async ({ pages }) => {
    // Unidentified receipt -> manual validation via "Send post declaration and create a receipt".
    await postDeclaration(pages, { category: 'UnIdentified', createReceipt: true });
  });
  caseTest('Use Cases|TC-UC-009', async ({ pages }) => markNonArCheck(pages));
  caseIrreversible('Use Cases|TC-UC-010', 'sends a post declaration for a partial payment', async ({ pages }) => {
    await postDeclaration(pages, { category: 'Short paid', createReceipt: true });
  });
  caseIrreversible('Use Cases|TC-UC-011', 'uploads a GFS receipt numbers file (adds a receipt)', async ({ pages }) => gfsUploadCheck(pages));
  caseTest('Use Cases|TC-UC-012', async ({ pages }) => {
    await openScreen(pages.page, '/upload', { days: 1 });
    const n = await pages.page.getByRole('button', { name: /download template/i }).or(pages.page.getByRole('link', { name: /download template/i })).count();
    assert.ok(n > 0, 'No "Download Template" option on the upload screen.');
  });
  caseTest('Use Cases|TC-UC-013', async ({ pages }) => {
    // "Unknown Receipt" became the UnIdentified tab (2-Nov / 19-Nov).
    const rows = await exceptionRows(pages, 'UnIdentified');
    assert.ok(rows, 'No separate "UnIdentified" queue for unidentified receipts.');
    test.info().annotations.push({ type: 'note', description: `Queue verified (${rows.length} item(s)); the escalation email to internal teams is not verifiable from the UI.` });
  });
});

test.describe('HQ Cash - Process Workflow', () => {
  caseTest('Process Workflow|TC-PW-001', async ({ pages }) => ingestionCheck(pages));
  caseTest('Process Workflow|TC-PW-002', async ({ pages }) => extractionCheck(pages));
  caseTest('Process Workflow|TC-PW-004', async ({ pages }) => hqRoutingCheck(pages));
  caseTest('Process Workflow|TC-PW-005', async ({ pages }) => directMatchCheck(pages));
  caseTest('Process Workflow|TC-PW-006', async ({ pages }) => fallbackCustomerCheck(pages));
  caseTest('Process Workflow|TC-PW-009', async ({ pages }) => finalValidationCheck(pages));
  caseTest('Process Workflow|TC-PW-003', async ({ pages }) => classificationCheck(pages));
  caseTest('Process Workflow|TC-PW-008', async ({ pages }) => preDeclaredFormsCheck(pages));
  caseTest('Process Workflow|TC-PW-007', async ({ pages }) => interimCheck(pages));
  caseTest('Process Workflow|TC-PW-010', async ({ pages }) => agencyCheck(pages));
  caseSkip('Process Workflow|TC-PW-011', DATA_SOURCE);
  caseSkip('Process Workflow|TC-PW-012', EMAIL);
  caseTest('Process Workflow|TC-PW-013', async ({ pages }) => {
    const rows = await exceptionRows(pages, 'UnIdentified');
    assert.ok(rows, 'No separate "UnIdentified" queue.');
  });
  caseIrreversible('Process Workflow|TC-PW-014', 'approves a receipt through the manual path', async ({ pages }) => {
    await approveMatch(pages);
  });
  caseTest('Process Workflow|TC-PW-015', async ({ pages }) => markNonArCheck(pages));
  caseIrreversible('Process Workflow|TC-PW-016', 'sends a post declaration for a partial payment', async ({ pages }) => {
    await postDeclaration(pages, { category: 'Short paid', createReceipt: false });
  });
  caseTest('Process Workflow|TC-PW-018', async ({ pages }) => shortPaymentCheck(pages));
  caseTest('Process Workflow|TC-PW-019', async ({ pages }) => overPaymentCheck(pages));
  caseTest('Process Workflow|TC-PW-020', async ({ pages }) => {
    const rows = await exceptionRows(pages, 'UnIdentified');
    assert.ok(rows, 'No "UnIdentified" category.');
    // The category exists but the current seed data may have no unknown transactions.
    test.skip(rows.length === 0, 'No "UnIdentified" exceptions in the current data to verify against.');
    // Non-AR exceptions are listed under UnIdentified too (seen live 2026-12-01).
    rows.forEach((r) => assert.match(statusOf(r), /^(unidentified|non-ar)/i, `${r['Receipt ID']} in the UnIdentified queue has Receipt Status "${statusOf(r)}".`));
  });
  caseIrreversible('Process Workflow|TC-PW-021', 'sends a post declaration and creates a receipt', async ({ pages }) => {
    const { id, created } = await postDeclaration(pages, { createReceipt: true });
    assert.match(created.Status || '', /receipt created/i, `${id} shows "${created.Status}" in Created Receipts, expected "Receipt created".`);
  });
  caseTest('Process Workflow|TC-PW-022', async ({ pages }) => preDeclarationCapturedCheck(pages));
  caseTest('Process Workflow|TC-PW-023', async ({ pages }) => consolidatedFallbackCheck(pages));
  caseTest('Process Workflow|TC-PW-024', async ({ pages }) => interimCheck(pages));
  caseTest('Process Workflow|TC-PW-025', async ({ pages }) => preDeclaredFormsCheck(pages));
  caseTest('Process Workflow|TC-PW-028', async ({ pages }) => interimCheck(pages));
  caseTest('Process Workflow|TC-PW-029', async ({ pages }) => deferredReceiptCheck(pages));
  caseTest('Process Workflow|TC-PW-030', async ({ pages }) => consolidatedFallbackCheck(pages));
  caseTest('Process Workflow|TC-PW-031', async ({ pages }) => exceptionRoutingCheck(pages));
  caseSkip('Process Workflow|TC-PW-026', EMAIL);
  caseTest('Process Workflow|TC-PW-027', async ({ pages }) => interimLoadedCheck(pages));
  caseIrreversible('Process Workflow|TC-PW-032', 're-classifies an exception and restores it', async ({ pages }) => manualClassificationCheck(pages));
  caseTest('Process Workflow|TC-PW-033', async ({ pages }) => docNumberCheck(pages));
  caseTest('Process Workflow|TC-PW-034', async ({ pages }) => auditHistoryCheck(pages));
  caseIrreversible('Process Workflow|TC-PW-035', 'uploads a GFS receipt numbers file (adds a receipt)', async ({ pages }) => gfsUploadCheck(pages));
});

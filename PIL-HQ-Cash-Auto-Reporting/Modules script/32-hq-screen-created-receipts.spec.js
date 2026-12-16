const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { daysAgo, today } = require('../utils/dateUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, sgtDay, pickerDay, blank } = require('../utils/hqScreens');

/**
 * Screen-wise suite — Created Receipts File (workbook sheet "Created
 * Receipts File", TC-CR-001..006).
 *
 * Confirmed live 2026-10-19: /ar/created shows tiles "Receipts created",
 * "Document numbers generated" and "Latest batch" (e.g. GFS-2026-1019),
 * one chip per currency present (incl. junk codes such as "???" uploaded by
 * load tests), a "Search customer, invoice, doc number…" box, and a
 * paginated grid (Created date / Receipt ID / Customer / Invoice / Currency
 * / Amount / Doc number / Status) with a "Page x of y · N records" footer.
 *
 * Read-only.
 */

async function openCreated(pages, days = 365) {
  await openScreen(pages.page, '/created', { days });
  await pages.createdReceipts.expectLoaded();
}

async function tile(pages, label) {
  const text = await pages.page.locator('main, .ant-layout-content').first().innerText();
  // The label must be a line of its own: the page subtitle "Receipts posted to Oracle GFS with
  // document numbers generated" (followed by "Date") also contains the tile label.
  const m = text.match(new RegExp(`(?:^|\\n)\\s*${label}\\s*(?:\\t|\\n)\\s*([^\\n]+)`, 'i'));
  return m ? m[1].trim() : null;
}

async function chip(pages, name) {
  return pages.page.locator('main, .ant-layout-content').first().getByRole('button', { name: new RegExp(`^${name}$`) });
}


test.describe('HQ Cash - Created Receipts File', () => {
  caseTest('Created Receipts File|TC-CR-001', async ({ pages }) => {
    await openCreated(pages);
    // Tiles fill in after the grid; read until both are populated (a read
    // mid-load gave "119 vs 0" on 2026-10-20 while the settled tiles were 873/873).
    let created = 0;
    let docs = 0;
    // On 2026-10-21 "Document numbers generated" still read 0 after 10s at 365 days
    // while settled tiles were 1202/1202 — wait up to 30s for them to agree.
    // Seen 2026-12-04: "Document numbers generated" stayed 0 for 30s when the tile's request was
    // rate-limited, while a fresh load read 382 / 382 — reload once before comparing.
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await openCreated(pages);
      for (let i = 0; i < 30; i++) {
        created = Number((await tile(pages, 'Receipts created') || '').replace(/[^\d]/g, ''));
        docs = Number((await tile(pages, 'Document numbers generated') || '').replace(/[^\d]/g, ''));
        if (created > 0 && docs === created) break;
        await pages.page.waitForTimeout(1000);
      }
      if (created > 0 && docs === created) break;
    }
    assert.ok(Number.isFinite(created) && created >= 0, `"Receipts created" tile unreadable.`);
    assert.strictEqual(created, docs, `Receipts created ${created} != Document numbers generated ${docs}.`);
  });

  caseTest('Created Receipts File|TC-CR-002', async ({ pages }) => {
    await openCreated(pages);
    const batch = await tile(pages, 'Latest batch');
    assert.match(batch || '', /^GFS-\d{4}-\d{4}$/, `Latest batch reads "${batch}".`);
    const rows = await readTable(pages.page);
    const newest = rows.map((r) => sgtDay(r['Created date'])).filter(Boolean).sort().pop();
    assert.ok(newest, 'No created dates to compare the batch against.');
    const [y, m, d] = newest.split('-');
    assert.strictEqual(batch, `GFS-${y}-${m}${d}`, `Latest batch ${batch} does not match the newest created date ${newest}.`);
  });

  caseTest('Created Receipts File|TC-CR-003', async ({ pages }) => {
    await openCreated(pages);
    const usd = await chip(pages, 'USD');
    assert.ok(await usd.count(), 'No USD currency chip.');
    await usd.click();
    await pages.page.waitForTimeout(1500);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, 'USD chip shows no rows.');
    const other = rows.filter((r) => r.Currency !== 'USD');
    assert.strictEqual(other.length, 0, `USD filter shows ${other.length} non-USD row(s), e.g. ${other[0] && other[0].Currency}.`);
  });

  caseTest('Created Receipts File|TC-CR-004', async ({ pages }) => {
    await openCreated(pages);
    const sample = (await readTable(pages.page)).find((r) => /^DOC-/.test(r['Doc number']));
    assert.ok(sample, 'No row with a DOC- document number to search for.');
    await pages.createdReceipts.search(sample['Doc number']);
    await pages.page.waitForTimeout(1500);
    const rows = await readTable(pages.page);
    assert.ok(rows.length > 0, `Search "${sample['Doc number']}" returned nothing.`);
    rows.forEach((r) => assert.ok(Object.values(r).some((v) => String(v).includes(sample['Doc number'])), `Row ${r['Receipt ID']} does not match.`));
  });

  caseTest('Created Receipts File|TC-CR-005', async ({ pages }) => {
    await openCreated(pages);
    const rows = (await readTable(pages.page)).filter((r) => /^receipt created$/i.test(r.Status));
    assert.ok(rows.length > 0, 'No "Receipt Created" rows to check.');
    const bad = rows.filter((r) => blank(r['Doc number']) || /^[-—0]$/.test(r['Doc number'].trim()));
    assert.strictEqual(bad.length, 0, `"Receipt Created" without a real document number: ${bad.map((r) => `${r['Receipt ID']} (doc "${r['Doc number']}")`).join(', ')}`);
  });

  caseTest('Created Receipts File|TC-CR-006', async ({ pages }) => {
    await openCreated(pages, 7);
    const from = pickerDay(daysAgo(7));
    const to = pickerDay(today());
    const rows = await readTable(pages.page);
    const outside = rows.filter((r) => { const d = sgtDay(r['Created date']); return !d || d < from || d > to; });
    assert.strictEqual(outside.length, 0, `${outside.length} row(s) outside ${from}..${to}, e.g. ${outside[0] && outside[0]['Created date']}.`);
  });
});

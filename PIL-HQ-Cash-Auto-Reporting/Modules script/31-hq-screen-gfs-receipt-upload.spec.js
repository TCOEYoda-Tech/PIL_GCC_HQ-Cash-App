const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('../testContexts/baseTest');
const { daysAgo, today, fileTimestamp } = require('../utils/dateUtils');
const { buildReceiptFile } = require('../utils/receiptFileBuilder');
const { VALID_HEADERS } = require('../testData/receiptLoadTestTemplates');
const { GfsReceiptUploadPage } = require('../pages/GfsReceiptUploadPage');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readHeaders, sgtDay, pickerDay, amount } = require('../utils/hqScreens');

/**
 * Screen-wise suite — GFS Receipt Upload (workbook sheet "GFS Receipt
 * Upload", TC-RU-001..014).
 *
 * Confirmed live 2026-10-19: /ar/upload ("Receipt Upload") accepts
 * .xlsx/.xls/.csv via a drag-and-drop zone or "Browse files"; uploads POST
 * to /ar/upload; "Recent ingests" lists File / Records / Uploaded / Status
 * (no Bank column). Uploaded rows land in Created Receipts.
 *
 * Uploads REAL test files (USD/SGD rows tagged "RU-<timestamp>") — the same
 * kind of data specs 13 and 20 already upload on every run.
 */

const RUN = `RU-${fileTimestamp()}`;
const FILES_DIR = path.resolve(process.cwd(), 'load-test-files', RUN);
const CURRENCIES = ['USD', 'SGD'];
const state = { batch: null, single: null };
// Persisted so tests that check the batch still find it after Playwright
// restarts the worker following a failure (in-memory state is lost then).
const BATCH_STATE = path.resolve(process.cwd(), 'load-test-files', 'ru-last-batch.json');
const BATCH_MAX_AGE_MS = 30 * 60 * 1000;

function rowsFor(testId, count) {
  return Array.from({ length: count }, (_, i) => [
    today().replace(/\//g, '-'),
    `${testId}-R${i + 1}`,
    `QA Customer ${i + 1}`,
    `INV-${testId}-${i + 1}`,
    CURRENCIES[i % 2],
    (1000 + i * 111.25).toFixed(2),
    `DOC-${testId}-${i + 1}`,
    'Receipt Created',
  ]);
}

async function makeFile(name, rows, ext = 'xlsx') {
  fs.mkdirSync(FILES_DIR, { recursive: true });
  const file = path.join(FILES_DIR, `${name}.${ext}`);
  await buildReceiptFile(file, VALID_HEADERS, rows, ext);
  return file;
}

async function openUpload(pages) {
  await openScreen(pages.page, '/upload', { days: 1 });
  await pages.gfsReceiptUpload.expectLoaded();
}

async function ingestStatus(pages, fileName, { timeoutMs = 120000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let status = null;
  while (Date.now() < deadline) {
    await openUpload(pages);
    const row = (await readTable(pages.page)).find((r) => r.File === fileName);
    status = row ? row.Status : null;
    if (row && !/processing/i.test(row.Status)) return row;
    await pages.page.waitForTimeout(5000);
  }
  return status ? { Status: status } : null;
}

async function uploadByBrowse(pages, file) {
  await openUpload(pages);
  const [resp] = await Promise.all([
    pages.page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 60000 }).catch(() => null),
    pages.gfsReceiptUpload.browseAndUploadFile(file),
  ]);
  return resp;
}

async function uploadByDrop(pages, file) {
  await openUpload(pages);
  const b64 = fs.readFileSync(file).toString('base64');
  const name = path.basename(file);
  const dataTransfer = await pages.page.evaluateHandle(({ b64, name }) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    return dt;
  }, { b64, name });
  // The drop zone is the card around "Just drag and drop your files here"
  // (re-confirmed live 2026-10-20 — there is no .ant-upload-drag wrapper).
  const zone = pages.page.locator('.ant-card').filter({ hasText: /just drag and drop/i }).first();
  const respPromise = pages.page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 60000 }).catch(() => null);
  for (const type of ['dragenter', 'dragover', 'drop']) await zone.dispatchEvent(type, { dataTransfer });
  return respPromise;
}

async function createdRows(pages, testId, expected, { timeoutMs = 300000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let rows = [];
  while (Date.now() < deadline) {
    await openScreen(pages.page, '/created', { days: 1 });
    await pages.createdReceipts.search(testId);
    rows = (await readTable(pages.page)).filter((r) => Object.values(r).some((v) => String(v).includes(testId)));
    if (rows.length >= expected) return rows;
    await pages.page.waitForTimeout(15000);
  }
  return rows;
}


async function uploadBatch(pages) {
  const testId = `${RUN}-BAT`;
  const rows = rowsFor(testId, 5);
  const file = await makeFile(`${testId}-batch`, rows);
  const resp = await uploadByBrowse(pages, file);
  state.batch = { testId, file, rows, at: Date.now() };
  fs.mkdirSync(path.dirname(BATCH_STATE), { recursive: true });
  fs.writeFileSync(BATCH_STATE, JSON.stringify(state.batch));
  return resp;
}

/** The batch uploaded by TC-RU-010 in this run (or within the last 30 min); uploads one if there is none. */
async function ensureBatch(pages) {
  if (state.batch) return state.batch;
  try {
    const saved = JSON.parse(fs.readFileSync(BATCH_STATE, 'utf8'));
    if (Date.now() - saved.at < BATCH_MAX_AGE_MS && fs.existsSync(saved.file)) {
      state.batch = saved;
      return saved;
    }
  } catch {
    // no saved batch
  }
  await uploadBatch(pages);
  return state.batch;
}

test.describe('HQ Cash - GFS Receipt Upload', () => {
  caseTest('GFS Receipt Upload|TC-RU-001', async ({ pages }) => {
    await openScreen(pages.page, '/upload', { days: 7 });
    const from = pickerDay(daysAgo(7));
    const to = pickerDay(today());
    const rows = await readTable(pages.page);
    const outside = rows.filter((r) => { const d = sgtDay(r.Uploaded); return !d || d < from || d > to; });
    assert.strictEqual(outside.length, 0, `${outside.length} ingest(s) outside ${from}..${to}, e.g. ${outside[0] && outside[0].Uploaded}.`);
  });

  caseTest('GFS Receipt Upload|TC-RU-002', async ({ pages }) => {
    const testId = `${RUN}-DROP`;
    const file = await makeFile(`${testId}-drag-drop`, rowsFor(testId, 1));
    const resp = await uploadByDrop(pages, file);
    assert.ok(resp, 'Dropping the file sent no upload request.');
    const row = await ingestStatus(pages, path.basename(file));
    assert.ok(row, 'Dropped file does not appear in Recent ingests.');
    assert.match(row.Status, /processed/i, `Dropped file status: ${row.Status}`);
  });

  caseTest('GFS Receipt Upload|TC-RU-003', async ({ pages }) => {
    const testId = `${RUN}-SGL`;
    const file = await makeFile(`${testId}-browse`, rowsFor(testId, 1));
    const resp = await uploadByBrowse(pages, file);
    assert.ok(resp && resp.status() < 300, `Upload response: ${resp ? resp.status() : 'none'}`);
    const row = await ingestStatus(pages, path.basename(file));
    assert.ok(row && /processed/i.test(row.Status), `Browsed file status: ${row && row.Status}`);
    state.single = { testId, file, rows: rowsFor(testId, 1) };
  });

  caseTest('GFS Receipt Upload|TC-RU-010', async ({ pages }) => {
    const resp = await uploadBatch(pages);
    assert.ok(resp && resp.status() < 300, `Batch upload response: ${resp ? resp.status() : 'none'}`);
    const row = await ingestStatus(pages, path.basename(state.batch.file));
    assert.ok(row && /processed/i.test(row.Status), `Batch status: ${row && row.Status}`);
    assert.strictEqual(await pages.page.locator('.ant-message-error, .ant-notification-notice-error').count(), 0, 'An error message was shown for the batch.');
  });

  caseTest('GFS Receipt Upload|TC-RU-004', async ({ pages }) => {
    await ensureBatch(pages);
    const rows = await createdRows(pages, state.batch.testId, state.batch.rows.length);
    assert.strictEqual(rows.length, state.batch.rows.length, `${rows.length}/${state.batch.rows.length} uploaded receipts appear in Created Receipts.`);
    const wrong = rows.filter((r) => !/^receipt created$/i.test(r.Status));
    assert.strictEqual(wrong.length, 0, `Status is not "Receipt Created" for: ${wrong.map((r) => `${r['Receipt ID']} (${r.Status})`).join(', ')}`);
  });

  caseTest('GFS Receipt Upload|TC-RU-005', async ({ pages }) => {
    await ensureBatch(pages);
    const row = await ingestStatus(pages, path.basename(state.batch.file));
    assert.match(row.Status, /processed/i, `Upload finished as "${row.Status}".`);
  });

  for (const key of ['GFS Receipt Upload|TC-RU-006', 'GFS Receipt Upload|TC-RU-011']) {
    caseTest(key, async ({ pages }) => {
      await ensureBatch(pages);
      const rows = await createdRows(pages, state.batch.testId, state.batch.rows.length);
      const problems = [];
      const docs = rows.map((r) => r['Doc number']);
      state.batch.rows.forEach((src) => {
        const r = rows.find((x) => x['Receipt ID'] === src[1]);
        if (!r) return problems.push(`${src[1]} missing`);
        if (r['Doc number'] !== src[6]) problems.push(`${src[1]}: Doc number "${r['Doc number']}" (expected ${src[6]})`);
        if (r.Invoice !== src[3]) problems.push(`${src[1]}: Invoice "${r.Invoice}" (expected ${src[3]})`);
        if (amount(r.Amount) !== Number(src[5])) problems.push(`${src[1]}: Amount "${r.Amount}" (expected ${src[5]})`);
      });
      assert.strictEqual(new Set(docs).size, docs.length, `Duplicate document numbers: ${docs.join(', ')}`);
      assert.strictEqual(problems.length, 0, problems.join('; '));
    });
  }

  caseTest('GFS Receipt Upload|TC-RU-007', async ({ pages }) => {
    await openUpload(pages);
    const headers = await readHeaders(pages.page);
    assert.ok(headers.includes('Bank'), `Recent ingests has no "Bank" column to show the auto-detected bank (columns: ${JSON.stringify(headers)}).`);
  });

  caseTest('GFS Receipt Upload|TC-RU-008', async ({ pages }) => {
    const testId = `${RUN}-STS`;
    const file = await makeFile(`${testId}-status`, rowsFor(testId, 2));
    await uploadByBrowse(pages, file);
    const seen = new Set();
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await openUpload(pages);
      const row = (await readTable(pages.page)).find((r) => r.File === path.basename(file));
      if (row) seen.add(row.Status);
      if (row && /processed|failed/i.test(row.Status)) break;
      await pages.page.waitForTimeout(3000);
    }
    assert.ok([...seen].some((s) => /processed/i.test(s)), `Upload never reached "Processed" (seen: ${[...seen].join(' -> ') || 'nothing'}).`);
  });

  caseTest('GFS Receipt Upload|TC-RU-009', async ({ pages }) => {
    await ensureBatch(pages);
    const rows = await createdRows(pages, state.batch.testId, state.batch.rows.length);
    const problems = [];
    state.batch.rows.forEach((src) => {
      const r = rows.find((x) => x['Receipt ID'] === src[1]);
      if (!r) return problems.push(`${src[1]} missing`);
      if (r.Customer !== src[2]) problems.push(`${src[1]}: Customer "${r.Customer}" (expected ${src[2]})`);
      if (r.Currency !== src[4]) problems.push(`${src[1]}: Currency "${r.Currency}" (expected ${src[4]})`);
      if (!/^\d{2}\/[A-Za-z]{3}\/\d{4}/.test(r['Created date'] || '')) problems.push(`${src[1]}: Created date "${r['Created date']}" not DD/Mon/YYYY`);
    });
    assert.strictEqual(problems.length, 0, problems.join('; '));
  });

  caseTest('GFS Receipt Upload|TC-RU-012', async ({ pages }) => {
    await ensureBatch(pages);
    const row = await ingestStatus(pages, path.basename(state.batch.file));
    assert.strictEqual(Number(row.Records), state.batch.rows.length, `Records shows ${row.Records} for a ${state.batch.rows.length}-row file.`);
  });

  caseTest('GFS Receipt Upload|TC-RU-013', async ({ pages }) => {
    fs.mkdirSync(FILES_DIR, { recursive: true });
    const file = path.join(FILES_DIR, `${RUN}-unsupported.txt`);
    fs.writeFileSync(file, 'Plain text — not a receipt file.\n');
    await openUpload(pages);
    await pages.gfsReceiptUpload.browseAndUploadFile(file);
    await pages.page.waitForTimeout(4000);
    const error = (await pages.page.locator('.ant-message-error, .ant-notification-notice-error, .ant-upload-list-item-error, [role="alert"]').count()) > 0;
    await openUpload(pages);
    const listed = (await readTable(pages.page)).some((r) => r.File === path.basename(file));
    assert.ok(error && !listed, `Unsupported .txt file: error shown=${error}, listed in Recent ingests=${listed}.`);
  });

  caseTest('GFS Receipt Upload|TC-RU-014', async ({ pages }) => {
    fs.mkdirSync(FILES_DIR, { recursive: true });
    const file = path.join(FILES_DIR, `${RUN}-corrupted.xlsx`);
    fs.writeFileSync(file, 'this is not a real xlsx archive');
    await uploadByBrowse(pages, file);
    const row = await ingestStatus(pages, path.basename(file), { timeoutMs: 60000 });
    const error = (await pages.page.locator('.ant-message-error, .ant-notification-notice-error').count()) > 0;
    assert.ok((row && /failed/i.test(row.Status)) || error, `Corrupted file ended as "${row ? row.Status : 'not listed'}" with no error.`);
    if (row) assert.ok(!(Number(row.Records) > 0), `Corrupted file reports ${row.Records} records.`);
  });
});

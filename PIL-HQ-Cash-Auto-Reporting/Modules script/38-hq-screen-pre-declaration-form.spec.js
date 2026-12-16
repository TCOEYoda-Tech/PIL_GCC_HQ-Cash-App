const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { captureDownload, readWorkbookRows } = require('../utils/fileUtils');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { readAllPages, waitOutRateLimit, sgtDay } = require('../utils/hqScreens');
const { today } = require('../utils/dateUtils');

/**
 * Screen-wise suite — Pre Declaration Form (01-Dec-2026 action points #1-6,
 * testcases/changeRequests.testcases.js, CR-PDF-001..008).
 *
 * The form is a public page, /pre-declaration/<token>, opened from the link
 * that Settings > "Send Pre Declaration Form" emails to Exceptions Notify To
 * (Outlook wraps it in a safelinks URL); it posts to
 * /api/v1/ar/pre-declaration-forms/<token>. With an unknown token the page
 * reads "This Pre Declaration Form is not available — Use the link in the Pre
 * Declaration email. If the link has expired, wait for the next month's
 * letter." (seen live 2026-12-01).
 *
 * Form (01-Dec): "Every field is required except Remarks, then submit" —
 * Email; Payment detail (Invoices/BL) radio: "Enter Invoice/BLNumber,
 * Currency and Amount" / "Upload Excel or CSV"; Invoice/BLNumber, Currency,
 * Amount, + Add invoice, Total Invoices / Total Amount; Supporting document
 * (Upload files); Customer Name; Transaction Reference Number; Entity;
 * Payment Date; Payment method; Remitted Bank Name; Remitted Bank account
 * number; Remarks.
 *
 * HQ_PREDECL_FORM_URL, or else the file .predecl-form-url at the repo root
 * (git-ignored: the link carries the form token) = the link from the email,
 * as is or still wrapped by Outlook safelinks; several links (e.g. last
 * month's too) separated by commas / new lines for CR-PDF-001. Without one
 * only the token-free part of CR-PDF-001 runs and the rest are skipped.
 *
 * Read-only cases abort any POST to the form API, so nothing is submitted.
 * CR-PDF-008 submits a real pre-declaration (payment date today, an invoice
 * that matches nothing, so it stays Open) and only runs with
 * HQ_ALLOW_IRREVERSIBLE=1.
 */

const URL_FILE = path.resolve(__dirname, '..', '.predecl-form-url');
/** Outlook safelinks carry the real link in their url= parameter. */
const unwrap = (u) => (/safelinks\.protection\.outlook\.com/i.test(u) ? new URL(u).searchParams.get('url') || u : u);
const FORM_URLS = (process.env.HQ_PREDECL_FORM_URL || (fs.existsSync(URL_FILE) ? fs.readFileSync(URL_FILE, 'utf8') : ''))
  .split(/[,\s]+/).filter(Boolean).map(unwrap);
const NO_LINK = "Set HQ_PREDECL_FORM_URL (or put it in .predecl-form-url) to the link in this month's Pre Declaration email (Settings > Send Pre Declaration Form emails it to Exceptions Notify To).";
/** The link with its token hidden, for messages and reports. */
const masked = (u) => u.replace(/(\/pre-declaration\/)[^/?#]+/, '$1…');
const SUBMIT_API = '**/api/v1/ar/pre-declaration-forms/**';
const FIELDS = ['Email', 'Payment detail (Invoices/BL)', 'Invoice/BLNumber', 'Currency', 'Amount', 'Supporting document', 'Customer Name',
  'Transaction Reference Number', 'Entity', 'Payment Date', 'Payment method', 'Remitted Bank Name', 'Remitted Bank account number', 'Remarks'];
const ENTITIES = ['Pacific International Lines Private Limited', 'Mariana Express Lines Private Limited'];
const MANUAL = 'Enter Invoice/BLNumber, Currency and Amount';
// Seen live 2026-12-06: the option now reads "Upload the Excel or CSV file using this template".
const EXCEL = /^Upload (the )?Excel or CSV/;

// One-page PDF, enough for an upload / download round trip.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** A fresh, signed-out page on the form (POSTs to the form API aborted unless `submit`), plus the number of POSTs tried. */
async function openForm(browser, url = FORM_URLS[0], { submit = false } = {}) {
  if (!url) test.skip(true, NO_LINK);
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const posts = { count: 0 };
  await page.route(SUBMIT_API, (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts.count++;
    return submit ? route.continue() : route.abort();
  });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitOutRateLimit(page, url);
  await page.getByText(/Pre Declaration Form/).first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  return { context, page, posts };
}

async function expectFormShown(page, url) {
  const body = await page.locator('body').innerText();
  assert.doesNotMatch(body, /not available/i, `The link does not open the form (${masked(url)}): ${body.replace(/\s+/g, ' ').slice(0, 160)}`);
  await page.locator('form').first().waitFor({ state: 'visible', timeout: 15000 });
}

const labels = async (page) => (await page.locator('form .ant-form-item-label label').allInnerTexts()).map((l) => l.trim()).filter(Boolean);
const item = (page, label) => page.locator('.ant-form-item').filter({ has: page.locator('.ant-form-item-label label', { hasText: new RegExp(`^${esc(label)}$`, 'i') }) }).first();
const isRequired = (page, label) => item(page, label).locator('.ant-form-item-label label').first().evaluate((l) => l.classList.contains('ant-form-item-required'));

async function chooseSource(page, option) {
  await page.locator('form .ant-radio-wrapper').filter({ hasText: option }).first().click();
  await page.waitForTimeout(500);
}

/** Picks `option` (first option when omitted) in a field's select; returns the chosen text. */
async function pick(page, label, option) {
  await item(page, label).locator('.ant-select').first().click();
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().waitFor({ state: 'visible', timeout: 10000 });
  const o = option ? options.filter({ hasText: option }).first() : options.first();
  const text = (await o.innerText()).trim();
  // Seen live 2026-12-06: right after the date picker closes, the select's dropdown is still animating
  // ("element is not stable") and then closes; let it settle, and fall back to the keyboard.
  await page.waitForTimeout(400);
  await o.click({ timeout: 5000 }).catch(async () => {
    const sel = item(page, label).locator('.ant-select').first();
    if (!(await page.locator('.ant-select-dropdown:visible').count())) await sel.click();
    await page.waitForTimeout(400);
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  });
  await page.waitForTimeout(300);
  return text;
}

async function selectOptions(page, label) {
  await item(page, label).locator('.ant-select').first().click();
  const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const texts = (await options.allInnerTexts()).map((t) => t.trim());
  await page.keyboard.press('Escape');
  return texts;
}

async function attachPdf(page, name) {
  await item(page, 'Supporting document').locator('input[type="file"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: PDF });
  await page.waitForTimeout(800);
}

test.describe('HQ Cash - Pre Declaration Form', () => {
  caseTest('Pre Declaration Form|CR-PDF-001', async ({ browser }) => {
    for (const url of FORM_URLS) {
      const { context, page } = await openForm(browser, url);
      try { await expectFormShown(page, url); } finally { await context.close(); }
    }
    // The page shown for an unusable link must not tell users their link expires.
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(`${new URL(AR_URL).origin}/pre-declaration/qa-unknown-link`, { waitUntil: 'networkidle', timeout: 60000 });
      const text = (await page.locator('body').innerText()).replace(/\s+/g, ' ').trim();
      assert.doesNotMatch(text, /expire/i, `The form page still says links expire: "${text}".${FORM_URLS.length ? '' : ` (${NO_LINK})`}`);
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-002', async ({ browser }) => {
    const { context, page } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      await chooseSource(page, EXCEL);
      // Seen live 2026-12-06: offered as "Download this Excel file to update details and upload it again" + a "Download Excel" button.
      const name = /template|download excel/i;
      const link = page.locator('form').getByRole('link', { name }).or(page.locator('form').getByRole('button', { name })).first();
      assert.ok(await link.count(), `With "${EXCEL}" chosen the form offers no Excel template to download.`);
      const file = await captureDownload(page, () => link.click());
      assert.match(file, /\.(xlsx|xls|csv)$/i, `The template is not an Excel / CSV file: ${file}.`);
      const { headers, rows } = await readWorkbookRows(file);
      const top = [...headers, ...rows.slice(0, 4).flatMap((r) => Object.values(r))].join(' | ');
      const missing = [/invoice\s*\/?\s*bl\s*number|invoice|bl/i, /currency/i, /amount/i].filter((re) => !re.test(top)).map(String);
      assert.deepStrictEqual(missing, [], `The template has no ${missing.join(', ')} column (top rows: ${top}).`);
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-003', async ({ browser }) => {
    const { context, page } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      const all = await labels(page);
      const at = all.findIndex((l) => /^payment detail/i.test(l));
      assert.ok(at >= 0, `No Payment detail option on the form (fields: ${all.join(', ')}).`);
      const before = all.slice(0, at).filter((l) => !/^email$/i.test(l));
      assert.deepStrictEqual(before, [], `Payment detail is not at the top: ${before.join(', ')} come before it.`);
      const options = (await page.locator('form .ant-radio-wrapper').allInnerTexts()).map((t) => t.trim());
      assert.ok(options.length === 2 && options[0] === MANUAL && EXCEL.test(options[1]), `Payment detail options are ${options.join(' / ')}.`);
      const checked = (await page.locator('form .ant-radio-wrapper-checked').first().innerText()).trim();
      assert.strictEqual(checked, MANUAL, `"${checked}" is chosen by default.`);
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-004', async ({ browser }) => {
    const { context, page } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      await chooseSource(page, EXCEL);
      const text = (await page.locator('form').first().innerText()).replace(/\s+/g, ' ');
      // Seen live 2026-12-06: "Upload the Excel or CSV file using this template" / "Download this Excel file to update details and upload it again".
      assert.match(text, /attach[^.]*template|template[^.]*attach|upload[^.]*using this template|download this excel file[^.]*upload/i, `With "${EXCEL}" chosen no note asks the user to attach the Excel template (form text: ${text.slice(0, 300)}).`);
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-005', async ({ browser }) => {
    const { context, page, posts } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      const all = await labels(page);
      const label = all.find((l) => /recipient'?’?s?\s*name/i.test(l));
      assert.ok(label, `No Recipient's name field on the form (fields: ${all.join(', ')}).`);
      assert.ok(await isRequired(page, label), `"${label}" is not marked required.`);
      await page.locator('form').getByRole('button', { name: /^submit$/i }).click();
      await page.waitForTimeout(1000);
      const error = await item(page, label).locator('.ant-form-item-explain-error').allInnerTexts();
      assert.ok(error.some((e) => /required/i.test(e)), `Submitting without "${label}" shows no required message.`);
      assert.strictEqual(posts.count, 0, 'The empty form was posted.');
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-006', async ({ browser }) => {
    const { context, page } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      await attachPdf(page, 'qa-remittance-advice.pdf');
      const doc = item(page, 'Supporting document');
      const listed = (await doc.locator('.ant-upload-list-item').allInnerTexts()).map((t) => t.trim());
      assert.ok(listed.some((t) => /qa-remittance-advice\.pdf/i.test(t)), `The PDF is not listed under Supporting document (${listed.join(', ') || 'nothing listed'}).`);
      assert.strictEqual(await doc.locator('.ant-upload-list-item-error').count(), 0, 'The PDF is listed with an error.');
      const errors = await doc.locator('.ant-form-item-explain-error').allInnerTexts();
      assert.deepStrictEqual(errors, [], `Supporting document shows: ${errors.join('; ')}.`);
    } finally {
      await context.close();
    }
  });

  caseTest('Pre Declaration Form|CR-PDF-007', async ({ browser }) => {
    const { context, page, posts } = await openForm(browser);
    try {
      await expectFormShown(page, FORM_URLS[0]);
      const all = await labels(page);
      const idx = FIELDS.map((f) => all.findIndex((l) => l.toLowerCase() === f.toLowerCase()));
      const problems = [];
      FIELDS.forEach((f, i) => { if (idx[i] < 0) problems.push(`no "${f}"`); });
      idx.slice(1).forEach((v, i) => { if (v >= 0 && idx[i] >= 0 && v < idx[i]) problems.push(`"${FIELDS[i + 1]}" before "${FIELDS[i]}"`); });
      for (const f of FIELDS.filter((x, i) => idx[i] >= 0)) {
        const req = await isRequired(page, f);
        if (f === 'Remarks' ? req : !req) problems.push(`"${f}" is ${req ? '' : 'not '}marked required`);
      }
      const main = await page.locator('main').innerText();
      for (const t of ['Add invoice', 'Total Invoices', 'Total Amount', 'Every field is required except Remarks']) if (!main.includes(t)) problems.push(`no "${t}"`);
      const entities = await selectOptions(page, 'Entity');
      ENTITIES.filter((e) => !entities.includes(e)).forEach((e) => problems.push(`Entity has no "${e}" (${entities.join(', ')})`));
      await page.locator('form').getByRole('button', { name: /^submit$/i }).click();
      await page.waitForTimeout(1000);
      const errors = (await page.locator('form .ant-form-item-explain-error').allInnerTexts()).map((e) => e.trim());
      for (const m of ['Email is required.', 'Customer Name is required.', 'Entity is required.', 'Payment Date is required.']) if (!errors.includes(m)) problems.push(`empty Submit shows no "${m}"`);
      if (posts.count) problems.push('the empty form was posted');
      assert.deepStrictEqual(problems, [], `${problems.join('; ')} (fields: ${all.join(', ')}).`);
    } finally {
      await context.close();
    }
  });

  // Creates a real pre-declaration (stays Open: its invoice matches nothing) — the team force-closes it afterwards.
  caseIrreversible('Pre Declaration Form|CR-PDF-008', 'submits a real pre-declaration with a PDF attachment', async ({ pages, browser }) => {
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(2, 12);
    const invoice = process.env.HQ_PREDECL_FORM_INVOICE || `QAPDF${stamp}`;
    const pdfName = `qa-remittance-${stamp}.pdf`;
    const { context, page, posts } = await openForm(browser, FORM_URLS[0], { submit: true });
    try {
      await expectFormShown(page, FORM_URLS[0]);
      await item(page, 'Email').locator('input').fill(process.env.HQ_PREDECL_FORM_EMAIL || 'anupreethi.kb@yoda-tech.com');
      await item(page, 'Invoice/BLNumber').locator('input').fill(invoice);
      await pick(page, 'Currency', 'SGD');
      await item(page, 'Amount').locator('input').fill('1.23');
      await attachPdf(page, pdfName);
      await item(page, 'Customer Name').locator('input').fill('QA Automation');
      const recipient = (await labels(page)).find((l) => /recipient'?’?s?\s*name/i.test(l));
      if (recipient) await item(page, recipient).locator('input').fill('QA Automation');
      await item(page, 'Transaction Reference Number').locator('input').fill(`QA${stamp}`);
      await pick(page, 'Entity', ENTITIES[0]);
      // pre-declarations are seeded with today's date
      await item(page, 'Payment Date').locator('.ant-picker').click();
      await page.locator('.ant-picker-dropdown:visible .ant-picker-today-btn, .ant-picker-dropdown:visible .ant-picker-cell-today').first().click();
      await pick(page, 'Payment method');
      await pick(page, 'Remitted Bank Name');
      await pick(page, 'Remitted Bank account number');
      // Seen live 2026-12-06: a required "Remitted Amount" field was added to the form.
      if ((await labels(page)).some((l) => /^remitted amount$/i.test(l))) await item(page, 'Remitted Amount').locator('input').fill('1.23');
      await item(page, 'Remarks').locator('textarea').fill('QA automation — PDF attachment check (1-Dec #6)');
      await page.locator('form').getByRole('button', { name: /^submit$/i }).click();
      const ok = await page.getByText('Submitted', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false);
      const errors = await page.locator('.ant-message-error, form .ant-form-item-explain-error').allInnerTexts();
      assert.ok(ok, `The form was not submitted (${posts.count} POST): ${errors.join('; ') || 'no message shown'}.`);
    } finally {
      await context.close();
    }

    // What was saved: the new pre-declaration, its date and its PDF.
    const app = pages.page;
    await app.goto(`${AR_URL}/pre-declaration`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitOutRateLimit(app, `${AR_URL}/pre-declaration`);
    await app.locator('.ant-table thead th').first().waitFor({ state: 'visible', timeout: 30000 });
    await app.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const row = (await readAllPages(app)).find((r) => String(r['Invoice/BLNumber'] || '').split(/[,;\s]+/).includes(invoice));
    assert.ok(row, `No pre-declaration with Invoice/BLNumber ${invoice} after submitting.`);
    const problems = [];
    if (!/^open$/i.test(row.Status)) problems.push(`Status "${row.Status}"`);
    if (sgtDay(row['Payment Date']) !== sgtDay(today())) problems.push(`Payment Date ${row['Payment Date']}, expected ${today()}`);
    const cell = app.locator('.ant-table-tbody tr.ant-table-row').filter({ hasText: invoice }).first().locator('a').filter({ hasText: /\.pdf$/i }).first();
    if (!(await cell.count())) problems.push(`no PDF attachment link (Attachments "${row.Attachments}")`);
    else {
      const file = await captureDownload(app, () => cell.click());
      const head = fs.readFileSync(file).subarray(0, 5).toString();
      if (head !== '%PDF-') problems.push(`the downloaded attachment ${file} is not a PDF (starts "${head}")`);
    }
    assert.deepStrictEqual(problems, [], `${row['Pre-Declaration ID']} (${invoice}): ${problems.join('; ')}.`);
  });
});

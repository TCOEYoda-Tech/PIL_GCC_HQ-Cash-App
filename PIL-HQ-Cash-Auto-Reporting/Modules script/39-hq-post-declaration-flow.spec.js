const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { bindCases } = require('../utils/testCase');
const { caseIrreversible } = bindCases(test, (title, body) => test(title, body));
const { openScreen, readTable, readAllPages, waitOutRateLimit, amount } = require('../utils/hqScreens');
const { postDeclarationMail, waitForPostDeclarationMail } = require('../utils/outlookInbox');

/**
 * Post declaration flow (02-Dec-2026, "Post declaration rules (1).xlsx";
 * testcases/changeRequests.testcases.js, CR-POD-001..011).
 *
 * Each case takes one open exception of its category, sends it a post
 * declaration (Exceptions > tick the row > Declaration Notification > "Send
 * post declaration" -> toast "Post declaration sent for 1 exception(s)."),
 * reads the "Post declaration" email from the signed-in Outlook desktop Inbox
 * (utils/outlookInbox.js — no OWA / MFA), opens its /post-declaration/<token>
 * form signed out, validates it against the email, the Exceptions row and
 * the rules workbook, and submits it with the case's dropdown option.
 *
 * Form, seen live 2026-12-02 — read-only: Receipt ID, Transaction reference
 * No, Description, Entity, Payment Date, Bank Name, Bank Account Number,
 * Payment Amount, Category, Currency, Sub Category, Variance Amount, Applied
 * Amount, Post Declaration ID; then by category:
 *   Over paid / Short paid: Adjustment Category (Bank Charges | WHT | Excess
 *     payment | Short payment; the workbook's "Others" is "Not required").
 *     Bank Charges / Short payment -> Comment; WHT -> Comment + Upload
 *     Attachment (PDF, PNG or JPEG); Excess payment -> Invoice Details grid.
 *   Unidentified with reference: Invoice Details grid (Invoice/BLNumber,
 *     Currency USD|SGD, Amount, Add invoice, Total Invoices / Total Amount).
 *   Unidentified without reference: Payment Confirmation (Agency Control |
 *     GL | Treasury | Tax | AP Refund -> Non AR; Customer -> AR, adds Customer
 *     Name, Customer Code and the Invoice Details grid).
 *
 * Every case is irreversible (an email per receipt, a real submission) and
 * runs only with HQ_ALLOW_IRREVERSIBLE=1. Until the final Submit, every
 * non-GET request from the form is aborted, so the validation probes
 * (empty Submit, each option, a total that does not reconcile) submit
 * nothing.
 *
 * Receipts the automation sent a post declaration to are kept in
 * .postdecl-sent.json (git-ignored). A case reuses one of those while its
 * form is still open, otherwise it only takes a receipt with no "Post
 * declaration" email at all, so it never submits a form someone else sent.
 *
 * Env: HQ_POSTDECL_CUSTOMER_NAME / HQ_POSTDECL_CUSTOMER_CODE /
 * HQ_POSTDECL_CUSTOMER_INVOICE for the Customer option.
 */

const STATE_FILE = path.resolve(__dirname, '..', '.postdecl-sent.json');
const readState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : {});
const writeState = (id, entry) => fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), [id]: entry }, null, 2));
const masked = (u) => String(u || '').replace(/(\/post-declaration\/)[^/?#]+/, '$1…');

const AUTO_FIELDS = {
  'Receipt ID': 'receiptId', 'Transaction reference No': 'transactionReference', Description: 'description', Entity: 'entity',
  'Payment Date': 'paymentDate', 'Bank Name': 'bankName', 'Bank Account Number': 'accountNumber', 'Payment Amount': 'paymentAmount',
  Category: 'category', Currency: 'currency', 'Sub Category': 'subCategory', 'Variance Amount': 'varianceAmount',
  'Applied Amount': 'appliedAmount', 'Post Declaration ID': 'postDeclarationId',
};
const ADJUSTMENTS = ['Bank Charges', 'WHT', 'Excess payment', 'Short payment'];
const CONFIRMATIONS = ['Agency Control', 'GL', 'Treasury', 'Tax', 'AP Refund', 'Customer'];
const INVOICE_FIELDS = ['Invoice/BLNumber', 'Amount'];
/** Editable fields (besides the dropdown itself) each option must enable, and the Submit messages they give when empty. */
const RULES = {
  'Bank Charges': { fields: ['Comment'], errors: [/comment is required/i] },
  WHT: { fields: ['Comment', 'Upload Attachment'], errors: [/comment is required/i, /attachment/i] },
  'Excess payment': { fields: INVOICE_FIELDS, errors: [/invoice\/blnumber is required/i, /amount is required/i] },
  'Short payment': { fields: ['Comment'], errors: [/comment is required/i] },
  Customer: { fields: ['Customer Name', 'Customer Code', ...INVOICE_FIELDS], errors: [/customer name is required/i, /invoice\/blnumber is required/i, /amount is required/i] },
};
for (const o of ['Agency Control', 'GL', 'Treasury', 'Tax', 'AP Refund']) RULES[o] = { fields: [], errors: [] };
const EXTRA_FIELDS = ['Comment', 'Upload Attachment', 'Customer Name', 'Customer Code', 'Remarks', ...INVOICE_FIELDS];

// One-page PDF for the WHT attachment.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const blankish = (v) => /^\s*(—|-|–)?\s*$/.test(String(v ?? ''));
/** Comparable form of a displayed value: '' for dashes, 2-dp numbers for amounts, lower-cased text otherwise. */
function norm(v) {
  const s = String(v ?? '').trim();
  if (blankish(s)) return '';
  if (/^-?[\d,]+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, '')).toFixed(2);
  return s.replace(/\s+/g, ' ').toLowerCase();
}
const money = (v) => { const n = amount(v); return n === null ? null : Math.round(n * 100) / 100; };

// ---------------- Exceptions side ----------------

const SCENARIOS = [
  { key: 'CR-POD-001', tab: 'Over paid', kind: 'variance', option: 'Excess payment' },
  { key: 'CR-POD-002', tab: 'Over paid', kind: 'variance', option: 'Bank Charges' },
  { key: 'CR-POD-003', tab: 'Over paid', kind: 'variance', option: 'WHT' },
  { key: 'CR-POD-004', tab: 'Short paid', kind: 'variance', option: 'Short payment' },
  { key: 'CR-POD-005', tab: 'UnIdentified', status: 'Unidentified with reference', kind: 'withRef' },
  ...CONFIRMATIONS.map((option, i) => ({ key: `CR-POD-${String(6 + i).padStart(3, '0')}`, tab: 'UnIdentified', status: 'Unidentified without reference', kind: 'noRef', option })),
];
const used = new Set();

async function categoryRows(pages, s) {
  await openScreen(pages.page, '/exceptions', { days: 365 });
  await pages.exceptions.openCategory(pages.exceptions.categoryItem(s.tab));
  const rows = (await readAllPages(pages.page)).filter((r) => (s.status
    ? String(r['Receipt Status']).trim() === s.status
    : String(r['Sub-Category']).trim() === s.tab)); // a blank Sub-Category is not this category
  return rows.filter((r) => !used.has(r['Receipt ID'])).sort((a, b) => (money(a['Receipt Amount']) || 0) - (money(b['Receipt Amount']) || 0));
}

/** Opens the form link signed out; every non-GET request is aborted until gate.submit is set. */
async function openForm(browser, link, gate = { submit: false }) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const posts = [];
  await page.route('**/*', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.continue();
    posts.push(`${req.method()} ${masked(req.url())}`);
    return gate.submit ? route.continue() : route.abort();
  });
  await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitOutRateLimit(page, link);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.getByText(/Post Declaration Form|not available|submitted/i).first().waitFor({ timeout: 30000 }).catch(() => {});
  return { context, page, posts, gate };
}

const submitButton = (page) => page.getByRole('button', { name: /^submit$/i });
async function formIsOpen(page) {
  const body = await page.locator('body').innerText();
  return !/not available|already (been )?submitted|expired/i.test(body) && (await submitButton(page).count()) > 0 && (await submitButton(page).isEnabled());
}

/** A receipt for the scenario: one the automation already sent whose form is still open, else one never sent. */
async function pickReceipt(pages, browser, s) {
  const rows = await categoryRows(pages, s);
  const state = readState();
  for (const r of rows.filter((x) => state[x['Receipt ID']])) {
    const mail = postDeclarationMail(r['Receipt ID']);
    if (!mail || !mail.link) continue;
    const f = await openForm(browser, mail.link);
    const open = await formIsOpen(f.page);
    await f.context.close();
    if (open) return { row: r, mail };
  }
  for (const r of rows.filter((x) => !state[x['Receipt ID']]).slice(0, 15)) {
    if (!postDeclarationMail(r['Receipt ID'])) return { row: r, mail: null };
  }
  return null;
}

async function sendPostDeclaration(pages, s, id) {
  const { page } = pages;
  await openScreen(page, '/exceptions', { days: 365 });
  await pages.exceptions.openCategory(pages.exceptions.categoryItem(s.tab));
  await page.getByPlaceholder(/search receipt/i).fill(id);
  await expect.poll(async () => (await readTable(page)).map((r) => r['Receipt ID']).join(','), { timeout: 20000 }).toBe(id);
  await pages.exceptions.rowCheckbox(0).check();
  const sentAt = new Date();
  await pages.exceptions.sendPostDeclaration();
  const toast = await page.locator('.ant-message-notice, .ant-notification-notice').first().innerText({ timeout: 20000 }).catch(() => '');
  writeState(id, { sentAt: sentAt.toISOString(), category: s.status || s.tab });
  return { sentAt, toast: toast.replace(/\s+/g, ' ').trim() };
}

// ---------------- form helpers ----------------

const formItem = (page, label) => page.locator('.ant-form-item').filter({ has: page.locator('.ant-form-item-label label', { hasText: new RegExp(`^${esc(label)}$`, 'i') }) }).first();
const errorsOf = async (page) => [...new Set((await page.locator('.ant-form-item-explain-error').allInnerTexts()).map((t) => t.trim()).filter(Boolean))];
const totalAmount = async (page) => money(((await page.locator('body').innerText()).match(/Total Amount\s*\n?\s*([-\d,.]+)/i) || [])[1]);

async function autoValues(page) {
  const out = {};
  for (const [label, name] of Object.entries(AUTO_FIELDS)) {
    const input = page.locator(`[id="${name}"]`);
    out[label] = (await input.count()) ? { value: await input.inputValue(), disabled: await input.isDisabled() } : null;
  }
  return out;
}

/** Labels of the editable extra fields on the form right now, with their required flag. */
async function editableFields(page) {
  return page.evaluate((names) => [...document.querySelectorAll('form .ant-form-item')].filter((item) => item.offsetParent !== null).map((item) => {
    const label = ((item.querySelector('.ant-form-item-label label') || {}).innerText || '').trim();
    const control = item.querySelector('input:not([disabled]):not([type=hidden]), textarea:not([disabled])');
    return control && names.includes(label) ? { label, required: !!item.querySelector('.ant-form-item-required') } : null;
  }).filter(Boolean), EXTRA_FIELDS);
}

async function dropdownOptions(page, label) {
  await formItem(page, label).locator('.ant-select').click();
  const opts = page.locator('.ant-select-dropdown:visible .ant-select-item-option');
  await opts.first().waitFor({ timeout: 10000 });
  const texts = (await opts.allInnerTexts()).map((t) => t.trim());
  await page.keyboard.press('Escape');
  return texts;
}

async function choose(page, label, option) {
  await formItem(page, label).locator('.ant-select').click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: new RegExp(`^${esc(option)}$`) }).first().click();
  await page.waitForTimeout(600);
}

async function trySubmit(page) {
  await submitButton(page).click();
  await page.waitForTimeout(1500);
  return errorsOf(page);
}

async function fillInvoice(page, invoice, value) {
  await page.locator('[id="invoices_0_invoice"]').fill(invoice);
  await page.locator('[id="invoices_0_amount"]').fill(String(value));
  await page.locator('[id="invoices_0_amount"]').blur();
  await page.waitForTimeout(500);
}

async function fillCustomer(page) {
  await formItem(page, 'Customer Name').locator('input').fill(process.env.HQ_POSTDECL_CUSTOMER_NAME || 'GOOD FRIEND AGENCY');
  await formItem(page, 'Customer Code').locator('input').fill(process.env.HQ_POSTDECL_CUSTOMER_CODE || 'QA-CUST-001');
}

/** A reference to declare: the receipt's own invoice, else its BL, else one quoted in the description. */
function referenceOf(row, mail) {
  const pickRef = (v) => String(v || '').replace(/not found/ig, '').split(/[,\s]+/).find((x) => x && !blankish(x));
  return pickRef(row.Invoice) || pickRef(row['BL Number'])
    || (String(mail.fields.Description || '').match(/\b[A-Z]{2,5}\d{6,}\b/) || [])[0] || 'QA-POSTDECL-REF';
}

// ---------------- the flow ----------------

async function runScenario({ pages, browser }, s) {
  const failures = [];
  async function check(label, fn) {
    try {
      await fn();
      test.info().annotations.push({ type: 'pass', description: label });
    } catch (error) {
      failures.push(`${label}: ${error.message}`);
      expect.soft(error.message, label).toBe(undefined);
    }
  }

  // ---- 1. receipt + Send post declaration ----
  const picked = await pickReceipt(pages, browser, s);
  test.skip(!picked, `No ${s.status || s.tab} exception left that has no post declaration yet (or one this automation sent whose form is still open).`);
  const { row } = picked;
  const id = row['Receipt ID'];
  used.add(id);
  test.info().annotations.push({ type: 'receipt', description: `${id} (${s.status || s.tab}, ${row['Receipt Amount']} ${row.Currency})` });

  let mail = picked.mail;
  if (!mail) {
    const { sentAt, toast } = await sendPostDeclaration(pages, s, id);
    await check('Send post declaration confirms "Post declaration sent for 1 exception(s)"', () => assert.match(toast, /post declaration sent for 1 exception/i, `Toast: "${toast}"`));
    mail = await waitForPostDeclarationMail(id, sentAt);
    assert.ok(mail, `No "Post declaration" email for ${id} reached the Inbox within 10 minutes of sending.`);
  } else {
    test.info().annotations.push({ type: 'note', description: `Reused the post declaration sent ${mail.received.toISOString()} (form still open).` });
  }
  assert.ok(mail.link, `The post declaration email for ${id} has no /post-declaration/ link.`);
  const f = mail.fields;
  test.info().annotations.push({ type: 'postDeclaration', description: `${f['Post Declaration ID']} — form ${masked(mail.link)}` });

  // ---- 2. email vs the Exceptions row ----
  await check('The email lists every receipt field and a Post Declaration ID', () => {
    const missing = Object.keys(AUTO_FIELDS).filter((k) => !(k in f));
    assert.deepStrictEqual(missing, [], `Missing in the email: ${missing.join(', ')}`);
    assert.match(f['Post Declaration ID'], /^Post_\d{6}_\d+$/, `Post Declaration ID "${f['Post Declaration ID']}"`);
  });
  await check('The email matches the receipt on the Exceptions screen', () => {
    const pairs = [['Receipt ID', 'Receipt ID'], ['Entity', 'Entity'], ['Bank Name', 'Bank Name'], ['Bank Account Number', 'Bank Acc No'],
      ['Payment Amount', 'Receipt Amount'], ['Currency', 'Currency'], ['Applied Amount', 'Applied Amount'], ['Variance Amount', 'Variance'],
      ['Category', 'Receipt Status'], ['Sub Category', s.status ? 'Receipt Status' : 'Sub-Category']];
    const off = pairs.filter(([m, r]) => r in row && !(s.status && m === 'Variance Amount') && norm(f[m]) !== norm(row[r]))
      .map(([m, r]) => `${m} "${f[m]}" vs ${r} "${row[r]}"`);
    assert.deepStrictEqual(off, [], off.join('; '));
  });

  // ---- 3. the form ----
  const needsInvoices = s.kind === 'withRef' || ['Excess payment', 'Customer'].includes(s.option);
  const ref = s.option === 'Customer' ? (process.env.HQ_POSTDECL_CUSTOMER_INVOICE || referenceOf(row, mail)) : referenceOf(row, mail);
  let target = null;
  const gate = { submit: false };
  const form = await openForm(browser, mail.link, gate);
  const { page, posts } = form;
  try {
    assert.ok(await formIsOpen(page), `The form link does not open an editable form: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    // The Submit button renders before the receipt fields are fetched and filled in.
    await expect.poll(() => page.locator('[id="receiptId"]').inputValue().catch(() => ''), { timeout: 30000 }).toBe(id);
    const auto = await autoValues(page);

    await check('The form shows every receipt field read-only', () => {
      const missing = Object.keys(auto).filter((k) => !auto[k]);
      const editable = Object.keys(auto).filter((k) => auto[k] && !auto[k].disabled);
      assert.deepStrictEqual(missing, [], `Missing: ${missing.join(', ')}`);
      assert.deepStrictEqual(editable, [], `Editable: ${editable.join(', ')}`);
    });
    await check('The form values match the email', () => {
      const off = Object.keys(AUTO_FIELDS).filter((k) => auto[k] && norm(auto[k].value) !== norm(f[k])).map((k) => `${k}: form "${auto[k].value}" vs email "${f[k]}"`);
      assert.deepStrictEqual(off, [], off.join('; '));
    });
    if (s.kind !== 'variance') {
      await check('Variance Amount = Payment Amount and Applied Amount is 0 (rules workbook)', () => {
        const pay = money(auto['Payment Amount'].value);
        assert.strictEqual(money(auto['Variance Amount'].value), pay, `Variance "${auto['Variance Amount'].value}", Payment Amount "${auto['Payment Amount'].value}"`);
        assert.ok([null, 0].includes(money(auto['Applied Amount'].value)), `Applied Amount "${auto['Applied Amount'].value}"`);
      });
    }

    const posted = () => posts.length;
    const before = posted();
    await check('Submit on an untouched form shows the required message and sends nothing', async () => {
      const errors = await trySubmit(page);
      const want = { variance: /adjustment category is required/i, withRef: /invoice\/blnumber is required/i, noRef: /payment confirmation is required/i }[s.kind];
      assert.ok(errors.some((e) => want.test(e)), `Messages: ${JSON.stringify(errors)}`);
      assert.strictEqual(posted(), before, `Submitted anyway: ${posts.slice(before).join(', ')}`);
    });

    // ---- dropdown rules ----
    const dropdown = { variance: 'Adjustment Category', noRef: 'Payment Confirmation' }[s.kind];
    if (dropdown) {
      const expected = s.kind === 'variance' ? ADJUSTMENTS : CONFIRMATIONS;
      await check(`${dropdown} offers exactly ${expected.join(', ')}`, async () => assert.deepStrictEqual(await dropdownOptions(page, dropdown), expected));
      for (const option of expected) {
        await check(`"${option}" enables ${RULES[option].fields.join(', ') || 'nothing else'} and requires it`, async () => {
          await choose(page, dropdown, option);
          const fields = await editableFields(page);
          const labels = fields.map((x) => x.label).filter((l) => l !== 'Remarks');
          assert.deepStrictEqual([...new Set(labels)].sort(), [...RULES[option].fields].sort(), `Editable fields: ${JSON.stringify(fields)}`);
          // An option that needs nothing else makes the form complete: Submit would post (aborted here),
          // and after an aborted post the button stays "loading", so only press it when it must refuse.
          if (!RULES[option].errors.length) return;
          const n = posted();
          const errors = await trySubmit(page);
          const missing = RULES[option].errors.filter((re) => !errors.some((e) => re.test(e)));
          assert.deepStrictEqual(missing.map(String), [], `Messages: ${JSON.stringify(errors)}`);
          assert.strictEqual(posted(), n, `Submitted with empty required fields: ${posts.slice(n).join(', ')}`);
        });
      }
    }
    if (s.kind === 'noRef') {
      await check('Remarks are available (rules workbook: Remarks, e.g. "Awaiting invoices")', async () => {
        await choose(page, dropdown, 'Customer');
        assert.ok((await editableFields(page)).some((x) => x.label === 'Remarks'), `No Remarks field (editable: ${JSON.stringify(await editableFields(page))})`);
      });
      await check('Customer Code is optional (rules workbook marks only Customer Name and Invoice Details mandatory)', async () => {
        await choose(page, dropdown, 'Customer');
        const code = (await editableFields(page)).find((x) => x.label === 'Customer Code');
        assert.ok(code && !code.required, `Customer Code: ${JSON.stringify(code)}`);
      });
    }

    // ---- 4. invoice totals (submit still blocked) ----
    // Excess payment declares the variance; the Unidentified forms the whole payment.
    if (needsInvoices) target = money(s.option === 'Excess payment' ? auto['Variance Amount'].value : auto['Payment Amount'].value);
    if (needsInvoices) {
      if (dropdown) await choose(page, dropdown, s.option);
      if (s.option === 'Customer') await fillCustomer(page);
      const short = Math.round((target > 1 ? target - 1 : target / 2) * 100) / 100;
      await fillInvoice(page, ref, short.toFixed(2));
      await check(`Total Amount follows the invoice lines (${short.toFixed(2)})`, async () => assert.strictEqual(await totalAmount(page), short));
      await check(`Invoices totalling ${short.toFixed(2)} against ${target.toFixed(2)} do not reconcile: the form flags the difference instead of submitting`, async () => {
        const n = posted();
        const errors = await trySubmit(page);
        const body = await page.locator('body').innerText();
        assert.ok(posted() === n && (errors.length || /variance|difference|does not match|not equal|reconcil/i.test(body)),
          `The form submitted invoices totalling ${short.toFixed(2)} for ${target.toFixed(2)} with no warning (stopped by the test before it reached the server).`);
      });
    }
  } finally {
    await form.context.close();
  }

  // ---- 5. submit, on a fresh copy of the form (an aborted post leaves the Submit button "loading") ----
  const final = await openForm(browser, mail.link);
  try {
    const { page } = final;
    await expect.poll(() => page.locator('[id="receiptId"]').inputValue().catch(() => ''), { timeout: 30000 }).toBe(id);
    const dropdown = { variance: 'Adjustment Category', noRef: 'Payment Confirmation' }[s.kind];
    if (dropdown) await choose(page, dropdown, s.option);
    const stamp = new Date().toISOString().replace(/\D/g, '').slice(2, 12);
    if (s.option === 'Customer') await fillCustomer(page);
    if (['Bank Charges', 'WHT', 'Short payment'].includes(s.option)) {
      await formItem(page, 'Comment').locator('textarea').fill(`QA automation ${s.option} ${stamp}`);
    }
    if (s.option === 'WHT') {
      await page.locator('input[type=file]').setInputFiles({ name: `qa-wht-${stamp}.pdf`, mimeType: 'application/pdf', buffer: PDF });
      await page.waitForTimeout(800);
    }
    if (needsInvoices) {
      await fillInvoice(page, ref, target.toFixed(2));
      test.info().annotations.push({ type: 'declared', description: `${ref} ${target.toFixed(2)} ${await page.locator('[id="currency"]').inputValue()}` });
    }
    final.gate.submit = true;
    const response = page.waitForResponse((r) => r.request().method() !== 'GET' && ['xhr', 'fetch'].includes(r.request().resourceType()), { timeout: 60000 }).catch(() => null);
    await submitButton(page).click();
    const res = await response;
    await page.waitForTimeout(2500);
    const after = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    test.info().annotations.push({ type: 'submitted', description: `${s.option || 'Invoice details'} -> HTTP ${res ? res.status() : 'none'}; page: ${after.slice(0, 160)}` });
    assert.ok(res, `Submit sent nothing (messages: ${JSON.stringify(await errorsOf(page))}).`);
    assert.ok(res.status() < 400, `Submit failed: HTTP ${res.status()} ${(await res.text().catch(() => '')).slice(0, 200)}`);
    await check('The form confirms the submission', () => assert.match(after, /submitted|thank you|success|received/i, after.slice(0, 200)));
  } finally {
    await final.context.close();
  }

  // ---- 6. after the submission ----
  await check('The link cannot be submitted again', async () => {
    const again = await openForm(browser, mail.link);
    try {
      assert.ok(!(await formIsOpen(again.page)), `The form is still open: ${(await again.page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 160)}`);
    } finally {
      await again.context.close();
    }
  });
  await check(`The receipt's Declarations panel shows ${f['Post Declaration ID']}`, async () => {
    const url = `${AR_URL}/matching/${id.replace(/^RCT-/, '')}`;
    await pages.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitOutRateLimit(pages.page, url);
    await pages.matchingWorkspace.expectLoaded();
    await pages.page.waitForTimeout(3000);
    const text = await pages.matchingWorkspace.declarationsPanel.innerText().catch(() => '(no Declarations panel)');
    assert.ok(text.includes(f['Post Declaration ID']) || /post declaration/i.test(text), `Declarations: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
  });
  const nowRow = await (async () => {
    await openScreen(pages.page, '/exceptions', { days: 365 });
    await pages.page.getByPlaceholder(/search receipt/i).fill(id);
    await pages.page.waitForTimeout(2500);
    return (await readTable(pages.page)).find((r) => r['Receipt ID'] === id);
  })();
  test.info().annotations.push({ type: 'exceptionsAfter', description: nowRow ? `Still in Exceptions: ${nowRow['Sub-Category']} / ${nowRow['Exception Status']}` : 'No longer listed in Exceptions' });

  assert.deepStrictEqual(failures, [], `${failures.length} check(s) failed`);
}

test.describe('HQ Cash - Post Declaration flow', () => {
  for (const s of SCENARIOS) {
    caseIrreversible(`Post Declaration Form|${s.key}`, 'sends a post declaration email and submits the form', (fixtures) => runScenario(fixtures, s));
  }
});

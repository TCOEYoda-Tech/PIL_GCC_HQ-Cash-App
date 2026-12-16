// Seeds the HQ Cash app: one email per file to the AR ingestion inbox via
// Outlook Web, with the subjects the bot keys off and the requested CCs.
// Usage (from PIL_HQ_Cash): node send-seed-emails.js [startIndex] [count]
//   e.g. node send-seed-emails.js 2 1   -> sends only the DBS statement
//   Seed files are read from SEED_DIR (default: ../PIL-HQ-Cash-Auto-Reporting, where they live).
//   SEED_CC="a@x.com,b@x.com" overrides the CC list.
// Each email is confirmed sent (compose closes, no prompt) before the next.
//
// Dates: before sending, dated copies of the seed files are prepared so the
// bot processes them today — DBS statement dated YESTERDAY, Interim statement
// and Pre-Declaration forms dated TODAY (utils: seedDateShift). The originals
// are not modified. SEED_KEEP_DATES=1 sends the original files unchanged;
// --dry-run prepares the dated copies and prints them without sending.
const path = require('path');
// This copy sits in the PIL_HQ_Cash project root (the original is in
// PIL-HQ-Cash-Auto-Reporting/data-seeding), so the project root is its own folder.
const root = __dirname;
const SEED_DIR = process.env.SEED_FILE ? path.dirname(path.resolve(process.env.SEED_FILE))
  : path.resolve(process.env.SEED_DIR || path.join(root, '..', 'PIL-HQ-Cash-Auto-Reporting'));
const { chromium } = require(require.resolve('@playwright/test', { paths: [root] }));
const { OWA_URL, OWA_STORAGE_STATE_PATH } = require(root + '/utils/config');
const { OwaPage } = require(root + '/pages/OwaPage');

const TO = 'gcc-touchless-ar-test@yoda-tech.com';
// Known display names Outlook shows on a recipient chip instead of the address.
const DISPLAY_NAMES = { 'gcc-touchless-ar-test@yoda-tech.com': ['cash application'] };
// CC list from SEED_CC (comma-separated); defaults to the requester only.
const CC = (process.env.SEED_CC || 'anupreethi.kb@yoda-tech.com').split(',').map((x) => x.trim()).filter(Boolean);
// SEED_FILE="<path>" SEED_SUBJECT="<subject>" sends just that one file, unchanged.
const SINGLE = process.env.SEED_FILE ? { file: path.basename(process.env.SEED_FILE), subject: process.env.SEED_SUBJECT } : null;
if (SINGLE && !SINGLE.subject) throw new Error('SEED_SUBJECT is required with SEED_FILE.');
const MAILS = SINGLE ? [SINGLE] : [
  { file: 'Agent Mapping - Ramya File 1 (10).xlsx', subject: 'Agent File' },
  { file: '7. AR ageing (12) (2) (6).xlsx', subject: 'Aging Report' },
  { file: 'DBS USD 2026 Oct19 (1).xlsx', subject: 'AR Cash App' },
  { file: 'Pre_Declaration_automatch (4) (1).xlsx', subject: 'Pre-declaration' },
  { file: 'Pre_Declaration_automatch (11).xlsx', subject: 'Pre-declaration' },
  { file: 'Pre_Declaration_automatch_p (1).xlsx', subject: 'Pre-declaration' },
  { file: 'Interim Bank Statement (1) (2) (1) (4).xlsx', subject: 'Interim Bank Statement' },
];
const args = process.argv.slice(2).filter((a) => a !== '--dry-run');
const DRY_RUN = process.argv.includes('--dry-run');
const KEEP_DATES = !!SINGLE || /^(1|true)$/i.test(process.env.SEED_KEEP_DATES || '');
const start = Number(args[0] || 0);
const count = Number(args[1] || MAILS.length);
const { prepareDatedSeedFiles } = require(root + '/utils/seedDateShift');

async function recipientsOk(page) {
  const attrs = (await page.locator('[aria-label*="@"], [title*="@"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-label') || ''} ${e.getAttribute('title') || ''}`).join(' '))).toLowerCase();
  const chips = (await page.locator('span[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).map((l) => l.toLowerCase());
  const byName = (a) => chips.some((l) => l.endsWith(a.split('@')[0].replace(/[._]/g, ' ').toLowerCase()));
  // Outlook resolves some addresses to their mailbox display name, e.g. the
  // ingestion inbox shows as "Cash Application" (seen 2026-10-25).
  const byDisplayName = (a) => (DISPLAY_NAMES[a.toLowerCase()] || []).some((n) => chips.some((l) => l.includes(n)));
  return [TO, ...CC].filter((a) => !attrs.includes(a.toLowerCase()) && !byName(a) && !byDisplayName(a));
}

(async () => {
  let fileDir = SEED_DIR;
  if (!KEEP_DATES) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const { outDir, log } = await prepareDatedSeedFiles({
      srcDir: SEED_DIR,
      outDir: path.join(root, 'seed-dated', stamp),
      dbs: 'DBS USD 2026 Oct19 (1).xlsx',
      interim: 'Interim Bank Statement (1) (2) (1) (4).xlsx',
      preDeclarations: MAILS.filter((m) => m.subject === 'Pre-declaration').map((m) => m.file),
      copy: MAILS.filter((m) => /^(Agent File|Aging Report)$/.test(m.subject)).map((m) => m.file),
    });
    log.forEach((l) => console.log(`DATES: ${l}`));
    console.log(`DATES: sending the dated copies from ${outDir}`);
    fileDir = outDir;
  }
  if (DRY_RUN) {
    console.log('DRY RUN: nothing sent.');
    return;
  }
  const browser = await chromium.launch();
  const context = await browser.newContext({ storageState: OWA_STORAGE_STATE_PATH, viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const owa = new OwaPage(page);
  try {
    for (const m of MAILS.slice(start, start + count)) {
      const filePath = path.join(fileDir, m.file);
      await page.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await owa.newMailButton.waitFor({ state: 'visible', timeout: 30000 });
      await owa.openNewMail();
      await owa.fillRecipient(TO);
      await owa.fillCc(CC);

      // Subject: set the real <input> directly and confirm it stuck.
      await owa.subjectField.click();
      await owa.subjectField.fill(m.subject);
      if ((await owa.subjectField.inputValue()) !== m.subject) throw new Error(`Subject did not stick for ${m.file}.`);
      await owa.fillBody('Hi,');
      await owa.attachFile(filePath);
      // Files over ~10 MB: Outlook asks "How do you want to share this file?" —
      // the bot reads attachments, so attach a copy, never a OneDrive link (seen 2026-11-17).
      const share = page.locator('[role="dialog"]').filter({ hasText: /how do you want to share this file/i });
      if (await share.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) {
        await share.getByText('Attach as a copy', { exact: true }).click();
      }
      await page.getByText(path.basename(filePath), { exact: false }).first().waitFor({ state: 'visible', timeout: 60000 });

      const missing = await recipientsOk(page);
      if (missing.length) {
        const shot = path.join(root, 'execution-results', `seed-recipient-check-${Date.now()}.png`);
        await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
        throw new Error(`Recipients missing for ${m.file}: ${missing.join(', ')} — not sent. Screenshot: ${shot}`);
      }
      if ((await owa.subjectField.inputValue()) !== m.subject) throw new Error(`Subject lost before sending ${m.file}.`);

      // Wait for the attachment upload to finish: its card shows the size ("34 KB").
      const card = page.locator('[role="listitem"], div').filter({ hasText: path.basename(filePath).slice(0, 20) }).filter({ hasText: /\d+(\.\d+)?\s*(KB|MB)\b/ }).first();
      await card.waitFor({ state: 'visible', timeout: 300000 });

      // Sent = the compose form closes. If Outlook says attachments are still
      // loading, dismiss and retry; any other prompt is surfaced, not ignored.
      let closed = false;
      for (let attempt = 1; attempt <= 8 && !closed; attempt++) {
        await page.locator('button[aria-label="Send"]').first().click();
        closed = await owa.subjectField.waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false);
        if (closed) break;
        const wait = page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: /please wait to send|still loading/i });
        if (await wait.count()) {
          await wait.getByRole('button', { name: /^ok$/i }).first().click();
          await page.waitForTimeout(5000);
          continue;
        }
        break;
      }
      if (!closed) {
        const dialog = await page.locator('[role="dialog"], [role="alertdialog"]').allInnerTexts().catch(() => []);
        throw new Error(`Compose did not close after Send for ${m.file}. Dialog: ${JSON.stringify(dialog).slice(0, 300)}`);
      }
      await page.waitForTimeout(3000);
      console.log(`SENT "${m.subject}" — ${m.file}`);
    }
  } finally {
    await page.waitForTimeout(5000);
    await browser.close();
  }
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { OWA_URL, OWA_STORAGE_STATE_PATH } = require('./utils/config');
const { OwaPage } = require('./pages/OwaPage');

const TO = 'gcc-touchless-ar-test@yoda-tech.com';
const SUBJECT = 'AR Cash App';
const BODY = 'Hi,';

/**
 * Sends one real email, via your real Outlook account, to
 * gcc-touchless-ar-test@yoda-tech.com with a generated DBS bank statement
 * Excel file attached (200 varied transaction rows by default — see
 * generate-cash-inflow-load-test-file.js). Requires a captured OWA session
 * (npm run owa:login).
 *
 * Run with: node send-cash-inflow-load-test-email.js [pathToExcelFile]
 *   Defaults to the most recently generated file under load-test-files/.
 */
function latestGeneratedFile() {
  const dir = path.resolve(process.cwd(), 'load-test-files');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('cash-inflow-load-test-') && f.endsWith('.xlsx'))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!files.length) throw new Error(`No generated file found in ${dir}. Run generate-cash-inflow-load-test-file.js first.`);
  return path.join(dir, files[0].f);
}

(async () => {
  const filePath = process.argv[2] ? path.resolve(process.cwd(), process.argv[2]) : latestGeneratedFile();
  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }
  if (!fs.existsSync(OWA_STORAGE_STATE_PATH)) {
    console.error(`No captured OWA session found at ${OWA_STORAGE_STATE_PATH}. Run "npm run owa:login" first.`);
    process.exit(1);
  }

  console.log(`Sending "${path.basename(filePath)}" to ${TO} with subject "${SUBJECT}"...`);

  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const context = await browser.newContext({ storageState: OWA_STORAGE_STATE_PATH, viewport: null });
  const page = await context.newPage();
  const owa = new OwaPage(page);

  try {
    await page.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await owa.newMailButton.waitFor({ state: 'visible', timeout: 20000 });
    await owa.openNewMail();
    await owa.fillRecipient(TO);
    await owa.fillSubject(SUBJECT);
    await owa.fillBody(BODY);

    console.log('Attaching file...');
    await owa.attachFile(filePath);

    // Wait for the attachment chip (by filename) to render, confirming the
    // upload actually completed before we click Send.
    const fileName = path.basename(filePath);
    await page.getByText(fileName, { exact: false }).first().waitFor({ state: 'visible', timeout: 30000 });
    console.log('Attachment confirmed in compose pane.');

    await owa.send();
    console.log(`PASS: Email sent to ${TO}.`);
  } catch (error) {
    console.error('FAILED to send email:', error.message);
    await browser.close();
    process.exit(1);
  }

  await browser.close();
})();

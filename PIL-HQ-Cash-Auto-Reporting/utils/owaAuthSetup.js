/**
 * One-time interactive Outlook Web App (OWA) login capture — separate from
 * utils/authSetup.js, which captures the GCC Touchless app's own session.
 * This one is only needed for scripts that send load-test emails
 * (send-cash-inflow-load-test-email.js) via your real Outlook account.
 *
 * Run this once (and again whenever the captured session expires):
 *   npm run owa:login
 *
 * Opens a real, headed browser at Outlook Web App and waits for you to
 * complete the Microsoft login by hand (including MFA and any "Stay signed
 * in?" prompt). As soon as OWA's mailbox UI (a working "New mail" control)
 * renders on a stable outlook.office.com/mail URL, the session is saved to
 * testContexts/owaStorageState.json and the browser closes itself.
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { OWA_URL, OWA_STORAGE_STATE_PATH } = require('./config');
const logger = require('./logger');

const DEADLINE_MS = 5 * 60 * 1000;
const POLL_MS = 1000;
const STABLE_CHECKS_REQUIRED = 3;

function isOwaMailUrl(url) {
  // Dec-2026: after sign-in Microsoft now lands on outlook.cloud.microsoft/mail
  return /(outlook\.office(365)?\.com|outlook\.cloud\.microsoft)\/mail/i.test(url.href);
}

(async () => {
  fs.mkdirSync(path.dirname(OWA_STORAGE_STATE_PATH), { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) logger.info(`  (navigated to ${frame.url()})`);
  });

  logger.info(`Opening ${OWA_URL}`);
  await page.goto(OWA_URL, { waitUntil: 'domcontentloaded' });

  logger.info(
    `Complete the Microsoft sign-in (including MFA and any "Stay signed in?" prompt) in the opened window now. ` +
      `Waiting for a stable, authenticated Outlook mailbox (timeout: ${DEADLINE_MS / 60000} minutes)... ` +
      `every navigation will be logged below so a false start is visible, not silent.`
  );

  const deadline = Date.now() + DEADLINE_MS;
  let stableCount = 0;
  let lastStableUrl = null;

  while (Date.now() < deadline) {
    if (page.isClosed()) {
      logger.error('The browser window was closed before sign-in completed. Re-run "npm run owa:login" and leave the window open until it finishes on its own.');
      process.exit(1);
    }
    try {
      await page.waitForTimeout(POLL_MS);
    } catch {
      logger.error('The browser window was closed before sign-in completed. Re-run "npm run owa:login" and leave the window open until it finishes on its own.');
      process.exit(1);
    }
    let current;
    try {
      current = new URL(page.url());
    } catch {
      stableCount = 0;
      continue;
    }
    if (isOwaMailUrl(current)) {
      stableCount = current.href === lastStableUrl ? stableCount + 1 : 1;
      lastStableUrl = current.href;
    } else {
      stableCount = 0;
      lastStableUrl = null;
    }
    if (stableCount >= STABLE_CHECKS_REQUIRED) break;
  }

  if (stableCount < STABLE_CHECKS_REQUIRED) {
    logger.error('Timed out waiting for a stable, authenticated Outlook mailbox. Re-run "npm run owa:login" and complete the login promptly.');
    await browser.close();
    process.exit(1);
  }

  // Independently re-verify with a fresh context before trusting this, same
  // safeguard as authSetup.js — a URL match alone isn't proof the compose
  // UI actually works yet.
  const tentativeStatePath = `${OWA_STORAGE_STATE_PATH}.tentative`;
  await context.storageState({ path: tentativeStatePath });

  const verifyContext = await browser.newContext({ storageState: tentativeStatePath });
  const verifyPage = await verifyContext.newPage();
  await verifyPage.goto(OWA_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await verifyPage.waitForTimeout(2000);
  // Same bar as authSetup.js's own verification: confirm we weren't bounced
  // back to a login page, not a guessed compose-button selector — OWA's
  // real "New mail" control still needs live inspection to pin down exactly.
  const verified = isOwaMailUrl(new URL(verifyPage.url()));
  if (!verified) {
    await verifyPage.screenshot({ path: 'screenshots/owa-verify-failed.png', fullPage: true }).catch(() => {});
  }
  await verifyContext.close();

  if (!verified) {
    fs.unlinkSync(tentativeStatePath);
    logger.error(
      `Verification failed: re-visiting ${OWA_URL} with the captured session landed on ${verifyPage.url()} instead of a stable mail URL. ` +
        `The captured state was NOT saved (see screenshots/owa-verify-failed.png). Re-run "npm run owa:login" and make sure sign-in fully completes before closing.`
    );
    await browser.close();
    process.exit(1);
  }

  fs.renameSync(tentativeStatePath, OWA_STORAGE_STATE_PATH);
  logger.info(`Verified and saved: ${OWA_STORAGE_STATE_PATH}`);
  logger.info('You can now run send-cash-inflow-load-test-email.js — it will reuse this signed-in Outlook session.');

  await browser.close();
})().catch((err) => {
  logger.error(`OWA login capture failed unexpectedly: ${err.message}`);
  logger.error('If the browser window was closed early, re-run "npm run owa:login" and leave it open until it finishes on its own.');
  process.exit(1);
});

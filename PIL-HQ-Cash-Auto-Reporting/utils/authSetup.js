/**
 * One-time interactive login capture.
 *
 * The GCC Touchless app only authenticates via "Sign in with your PIL Microsoft
 * account" (Azure AD SSO) — there is no in-app username/password form, so the
 * login step (including any MFA challenge) cannot be scripted headlessly.
 *
 * Run this once (and again whenever the captured session expires):
 *   npm run auth:login
 *
 * It opens a real, headed browser at the sign-in page and waits for you to
 * complete the Microsoft login by hand. As soon as the app redirects back to
 * an authenticated page, the browser storage state (cookies + local storage)
 * is written to testContexts/storageState.json. Every spec in tests/ then
 * reuses that file via playwright.config.js so no test drives the SSO flow
 * itself.
 *
 * Robustness: if the window gets closed before sign-in finishes, or the
 * 5-minute window lapses with no MFA completed, this automatically opens a
 * FRESH window and tries again (up to MAX_ATTEMPTS) within this same
 * invocation — no need to re-run "npm run auth:login" by hand for a false
 * start. The one thing that can never be automated is the human actually
 * completing MFA in whichever window is currently open.
 *
 * No-op when already signed in: before opening anything, this does a quick
 * headless check of the existing storageState.json — if it's still valid,
 * it logs that and exits immediately rather than opening an interactive
 * window for no reason.
 */
const { chromium } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { BASE_URL, AR_PATH, AR_URL, SIGN_IN_PATH, STORAGE_STATE_PATH } = require('./config');
const logger = require('./logger');

const DEADLINE_MS = 5 * 60 * 1000;
const POLL_MS = 1000;
const STABLE_CHECKS_REQUIRED = 3; // must hold the same non-sign-in, same-origin URL for 3 consecutive polls
const MAX_ATTEMPTS = 3;

function isOnSignIn(url) {
  return url.pathname.startsWith(SIGN_IN_PATH);
}
function isSameOrigin(url) {
  return url.origin === new URL(BASE_URL).origin;
}

/** Quick headless check: is the already-captured session (if any) still good enough to skip opening an interactive window? */
async function isCurrentSessionValid() {
  if (!fs.existsSync(STORAGE_STATE_PATH)) return false;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
    const page = await context.newPage();
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    const navTab = page.getByRole('link', { name: /cash application/i }).first();
    await navTab.waitFor({ state: 'visible', timeout: 30000 }); // real, live self-heal can take up to ~30s
    return true;
  } catch {
    return false;
  } finally {
    await browser.close();
  }
}

/** One full attempt: open a browser, wait for sign-in, verify, save. Returns true on success, false on a recoverable failure (caller may retry). */
async function attemptLogin(attemptNumber) {
  const browser = await chromium.launch({ headless: false, args: ['--start-maximized'] });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) logger.info(`  (navigated to ${frame.url()})`);
  });

  // returnTo is a best-effort hint — the server may or may not honor it (it's
  // deliberately sanitized against foreign domains, see tests/login.spec.js's
  // open-redirect tests). If honored, this lands you straight on /ar instead
  // of a multi-desk landing page after login.
  const startUrl = `${BASE_URL}${SIGN_IN_PATH}?returnTo=${encodeURIComponent(AR_PATH)}`;
  logger.info(`[Attempt ${attemptNumber}/${MAX_ATTEMPTS}] Opening ${startUrl}`);
  await page.goto(startUrl, { waitUntil: 'domcontentloaded' });

  // Clicking this button reveals no secret and completes no auth by itself —
  // it only starts the Microsoft OAuth redirect, the same first step a human
  // would take. Automating it removes one manual step; whatever Microsoft
  // shows next (credentials/MFA) still needs you.
  const signInButton = page.getByRole('link', { name: /sign in with microsoft/i });
  if (await signInButton.isVisible().catch(() => false)) {
    logger.info('Clicking "Sign in with Microsoft" automatically...');
    await signInButton.click();
  }

  // If Microsoft shows an account picker (cached accounts from a previous
  // sign-in on this machine), select the expected account automatically.
  // This picks WHICH account to proceed with — it supplies no password and
  // completes no MFA challenge; if that account still requires a
  // credential/MFA prompt, Microsoft shows it next and a human still has to
  // complete it, same as if they'd clicked the tile themselves.
  const accountTile = page.getByText(/anupreethi/i).first();
  if (await accountTile.isVisible({ timeout: 8000 }).catch(() => false)) {
    logger.info('Account picker shown — clicking the "anupreethi" account automatically...');
    await accountTile.click();
  }

  logger.info(
    `If a Microsoft credentials/MFA screen appears, complete it in the opened window now — please leave it open. ` +
      `Waiting for a stable, authenticated landing page (timeout: ${DEADLINE_MS / 60000} minutes)... ` +
      `every navigation will be logged below so a false start is visible, not silent.`
  );

  const deadline = Date.now() + DEADLINE_MS;
  let stableCount = 0;
  let lastStableUrl = null;
  let closedEarly = false;

  while (Date.now() < deadline) {
    if (page.isClosed()) {
      closedEarly = true;
      break;
    }
    try {
      await page.waitForTimeout(POLL_MS);
    } catch {
      closedEarly = true;
      break;
    }
    let current;
    try {
      current = new URL(page.url());
    } catch {
      stableCount = 0;
      continue;
    }
    if (isSameOrigin(current) && !isOnSignIn(current)) {
      stableCount = current.href === lastStableUrl ? stableCount + 1 : 1;
      lastStableUrl = current.href;
    } else {
      stableCount = 0;
      lastStableUrl = null;
    }
    if (stableCount >= STABLE_CHECKS_REQUIRED) break;
  }

  if (closedEarly) {
    logger.error(`[Attempt ${attemptNumber}] The browser window was closed before sign-in completed.`);
    return false;
  }

  if (stableCount < STABLE_CHECKS_REQUIRED) {
    logger.error(`[Attempt ${attemptNumber}] Timed out waiting for a stable, authenticated landing page.`);
    await browser.close();
    return false;
  }

  // If login landed on the multi-desk home page rather than directly on /ar
  // (returnTo not honored, or a desk-selection screen is always shown first),
  // click through into the Cash Application desk automatically.
  if (!new URL(page.url()).pathname.startsWith(AR_PATH)) {
    logger.info(`Landed on ${page.url()} rather than ${AR_PATH} — looking for a "Cash Application" link to click into it.`);
    const cashApplicationLink = page.getByRole('link', { name: /cash application/i }).first();
    if (await cashApplicationLink.isVisible().catch(() => false)) {
      await cashApplicationLink.click();
      await page.waitForURL((url) => url.pathname.startsWith(AR_PATH), { timeout: 15000 }).catch(() => {});
    }
  }

  // Don't trust the in-page signal alone (this is exactly how a false positive
  // slipped through previously) — independently re-verify the captured cookies
  // actually work for a *fresh* navigation to the AR module before saving.
  const tentativeStatePath = `${STORAGE_STATE_PATH}.tentative`;
  await context.storageState({ path: tentativeStatePath });

  const verifyContext = await browser.newContext({ storageState: tentativeStatePath });
  const verifyPage = await verifyContext.newPage();
  await verifyPage.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await verifyPage.waitForTimeout(1500);
  const verifiedUrl = new URL(verifyPage.url());
  await verifyContext.close();

  if (isOnSignIn(verifiedUrl)) {
    fs.unlinkSync(tentativeStatePath);
    logger.error(`[Attempt ${attemptNumber}] Verification failed: re-visiting ${AR_URL} with the captured session bounced back to sign-in.`);
    await browser.close();
    return false;
  }

  fs.renameSync(tentativeStatePath, STORAGE_STATE_PATH);
  logger.info(`Verified and saved: ${STORAGE_STATE_PATH} (confirmed by independently re-visiting ${AR_URL} → landed on ${verifiedUrl.href})`);
  logger.info('You can now run the test suite (npm test) — it will reuse this signed-in session.');

  await browser.close();
  return true;
}

(async () => {
  fs.mkdirSync(path.dirname(STORAGE_STATE_PATH), { recursive: true });

  logger.info('Checking whether the existing session is still valid before opening a login window...');
  if (await isCurrentSessionValid()) {
    logger.info(`Already signed in — ${STORAGE_STATE_PATH} is still valid. No login window needed.`);
    process.exit(0);
  }
  logger.info('No valid session found — opening an interactive window to sign in.');

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const ok = await attemptLogin(attempt).catch((err) => {
      logger.error(`[Attempt ${attempt}] Login capture failed unexpectedly: ${err.message}`);
      return false;
    });
    if (ok) {
      process.exit(0);
    }
    if (attempt < MAX_ATTEMPTS) {
      logger.info(`Retrying automatically — opening a fresh window (attempt ${attempt + 1}/${MAX_ATTEMPTS}). Please complete the Microsoft sign-in promptly and leave the window open this time.`);
    }
  }

  logger.error(`All ${MAX_ATTEMPTS} attempts failed. This needs a human to actually complete Microsoft sign-in (including MFA) in the window and leave it open — that step can't be automated further. Re-run "npm run auth:login" when ready.`);
  process.exit(1);
})();

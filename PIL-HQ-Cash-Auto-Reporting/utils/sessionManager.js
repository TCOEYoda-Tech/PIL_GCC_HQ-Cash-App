/**
 * Central, self-healing session reuse for every standalone script and demo
 * in this project. Microsoft Entra ID MFA can never be scripted — a human
 * has to complete it at least once — but everything else around that is
 * automated here so no script has to duplicate it:
 *
 *   1. Try the captured testContexts/storageState.json as-is.
 *   2. If the app bounces to sign-in, give its silent OAuth self-heal up to
 *      35s (confirmed live: loading the root URL can trigger a real
 *      background token refresh even against a session that looks expired).
 *   3. Only if both fail, automatically launch the interactive
 *      "npm run auth:login" capture (a real browser window opens for the
 *      human to complete Microsoft sign-in + MFA in) and retry once.
 *
 * Callers get back a ready, authenticated { context, page } — or a
 * SessionExpiredError with a clear, actionable message if a human declined
 * or failed to complete the interactive step.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { AR_URL, STORAGE_STATE_PATH, timeouts } = require('./config');
const logger = require('./logger');

const SELF_HEAL_TIMEOUT_MS = 35000;

class SessionExpiredError extends Error {}

async function tryOpenValidSession(browser, contextOptions) {
  if (!fs.existsSync(STORAGE_STATE_PATH)) return null;
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH, ...contextOptions });
  const page = await context.newPage();
  await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: timeouts.navigation });
  // Substring match, not exact — confirmed live 2026-08-24 the app renamed
  // this tab from "Cash Application" to "HQ Cash Application"; an exact
  // ^...$ match silently stopped finding it, making every valid session
  // look expired.
  const navTab = page.getByRole('link', { name: /cash application/i }).first();
  try {
    await navTab.waitFor({ state: 'visible', timeout: SELF_HEAL_TIMEOUT_MS });
    return { context, page };
  } catch {
    await context.close();
    return null;
  }
}

/**
 * The app's sign-in page (GCC Touchless, since 2026-10-21) sends Microsoft
 * `prompt=select_account`, so even with a live Microsoft session the flow
 * stops on "Pick an account" instead of redirecting back silently. When the
 * captured account is listed as "Signed in", picking it completes sign-in
 * without MFA (confirmed live 2026-10-21). The refreshed session is saved.
 */
async function tryAccountPickerSignIn(browser, contextOptions) {
  if (!fs.existsSync(STORAGE_STATE_PATH)) return null;
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH, ...contextOptions });
  const page = await context.newPage();
  try {
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: timeouts.navigation });
    const signIn = page.getByRole('link', { name: /sign in with microsoft/i });
    await signIn.waitFor({ state: 'visible', timeout: 15000 });
    logger.info('Session expired — signing in again through the Microsoft account picker.');
    await signIn.click();
    await page.getByText(/pick an account/i).waitFor({ state: 'visible', timeout: 30000 });
    await page.getByText(/^signed in$/i).first().click({ timeout: 10000 });
    const appOrigin = new URL(AR_URL).origin;
    await page.waitForURL((u) => u.toString().startsWith(appOrigin) && !/sign-in/.test(u.toString()), { timeout: 60000 });
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: timeouts.navigation });
    await page.getByRole('link', { name: /cash application/i }).first().waitFor({ state: 'visible', timeout: SELF_HEAL_TIMEOUT_MS });
    await context.storageState({ path: STORAGE_STATE_PATH });
    logger.info(`Signed in again via the account picker; session saved to ${STORAGE_STATE_PATH}.`);
    return { context, page };
  } catch (error) {
    logger.info(`Account-picker sign-in did not complete (${error.message.split('\n')[0]}).`);
    await context.close();
    return null;
  }
}

function runInteractiveLogin() {
  logger.info('No valid captured session — launching "npm run auth:login" automatically.');
  logger.info('A browser window will open: complete the Microsoft sign-in (including MFA) in it, then this will continue on its own.');
  const result = spawnSync('node', [path.resolve(__dirname, 'authSetup.js')], {
    stdio: 'inherit',
    cwd: path.resolve(__dirname, '..'),
  });
  return result.status === 0;
}

/**
 * @param {import('@playwright/test').Browser} browser
 * @param {{ allowInteractiveLogin?: boolean, contextOptions?: object }} [opts]
 *   Pass allowInteractiveLogin:false for callers (e.g. CI) that must never
 *   block on a human. contextOptions is merged into browser.newContext(),
 *   e.g. { viewport: null } to respect a --start-maximized launch.
 */
async function getAuthenticatedContext(browser, { allowInteractiveLogin = true, contextOptions } = {}) {
  const existing = await tryOpenValidSession(browser, contextOptions);
  if (existing) return existing;

  const picked = await tryAccountPickerSignIn(browser, contextOptions);
  if (picked) return picked;

  if (!allowInteractiveLogin) {
    throw new SessionExpiredError(
      `No valid captured session at ${STORAGE_STATE_PATH}. Run "npm run auth:login", complete Microsoft sign-in, then retry.`
    );
  }

  if (!runInteractiveLogin()) {
    throw new SessionExpiredError(
      'Interactive login did not complete. Re-run this script and complete Microsoft sign-in (including MFA) fully before the window closes.'
    );
  }

  const fresh = await tryOpenValidSession(browser, contextOptions);
  if (!fresh) {
    throw new SessionExpiredError('Login appeared to succeed but the session still is not valid. Run "npm run auth:login" directly to diagnose.');
  }
  return fresh;
}

module.exports = { getAuthenticatedContext, SessionExpiredError };

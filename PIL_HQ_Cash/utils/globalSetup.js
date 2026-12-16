/**
 * Runs once before the whole `npm test` run. Ensures testContexts/storageState.json
 * is valid before any spec starts — reusing it as-is, letting the app's silent
 * OAuth self-heal run, or (only as a last resort) automatically launching the
 * interactive "npm run auth:login" capture for a human to complete MFA in.
 * See utils/sessionManager.js for the full self-heal order.
 *
 * Note: on the very first run ever (no storageState.json yet at config-load
 * time), playwright.config.js won't have wired `use.storageState` in for THIS
 * run — this setup step still captures the file so the next run picks it up.
 */
const { chromium } = require('@playwright/test');
const { getAuthenticatedContext } = require('./sessionManager');

module.exports = async () => {
  const browser = await chromium.launch({ headless: false });
  try {
    const { context } = await getAuthenticatedContext(browser);
    await context.close();
  } finally {
    await browser.close();
  }
};

const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext, SessionExpiredError } = require('./utils/sessionManager');

/**
 * Manual demo script — NOT part of the automated test suite. Opens the
 * app in a visible, maximized browser, then walks through: Overview ->
 * click "Cash Application" -> confirm the Dashboard loads. Stays on
 * Dashboard — does NOT navigate into Cash Inflow Tracker. The browser
 * closes itself once the flow finishes (success or failure) rather than
 * staying open.
 *
 * Session handling (capture, silent self-heal, automatic re-login if
 * genuinely expired) is centralized in utils/sessionManager.js — see that
 * file for how far "automatic" goes: everything except the human's actual
 * Microsoft MFA step is handled without asking.
 *
 * Run with: node demo-open-app.js
 */
(async () => {
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  let exitCode = 0;

  try {
    const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    console.log('App opened at', page.url());

    // Substring match, not exact — the app renamed this tab from "Cash
    // Application" to "HQ Cash Application" (confirmed live 2026-08-24).
    const navTab = page.getByRole('link', { name: /cash application/i }).first();
    await navTab.waitFor({ state: 'visible', timeout: 15000 });
    await navTab.click();
    console.log('Clicked "Cash Application" nav tab, now at', page.url());

    await page.waitForLoadState('networkidle');
    const dashboardHeading = page.getByRole('heading', { name: /^dashboard$/i }).first();
    await dashboardHeading.waitFor({ state: 'visible', timeout: 10000 });
    console.log('PASS: on Dashboard at', page.url(), '— staying here, not navigating to Cash Inflow Tracker.');
  } catch (error) {
    console.error('Demo step failed:', error instanceof SessionExpiredError ? error.message : error.message);
    exitCode = 1;
  }

  await browser.close();
  process.exit(exitCode);
})();

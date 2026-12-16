const { test, expect } = require('../testContexts/baseTest');
const { BASE_URL } = require('../utils/config');

/**
 * Opens the app and walks through: Overview -> click "Cash Application" ->
 * confirm the Dashboard loads. Stays on Dashboard — does NOT navigate into
 * Cash Inflow Tracker.
 *
 * Ported from the standalone demo-open-app.js script (which launched its own
 * visible, maximized browser via chromium.launch({ headless: false }) purely
 * for manual observation) into a real test.describe()/test() so it runs
 * through the same fixture-driven, globalSetup-authenticated session as
 * every other module and shows up in the scheduler's Excel report.
 */
test.describe('Demo - Open App', () => {
  test('opens the app and lands on the Dashboard after clicking the Cash Application nav tab', async ({ pages }) => {
    await pages.page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    console.log('App opened at', pages.page.url());

    // Substring match, not exact — the app renamed this tab from "Cash
    // Application" to "HQ Cash Application" (confirmed live 2026-08-24).
    const navTab = pages.page.getByRole('link', { name: /cash application/i }).first();
    await navTab.waitFor({ state: 'visible', timeout: 15000 });
    await navTab.click();
    console.log('Clicked "Cash Application" nav tab, now at', pages.page.url());

    await pages.page.waitForLoadState('networkidle');
    const dashboardHeading = pages.page.getByRole('heading', { name: /^dashboard$/i }).first();
    await expect(dashboardHeading).toBeVisible({ timeout: 10000 });
    console.log('PASS: on Dashboard at', pages.page.url(), '— staying here, not navigating to Cash Inflow Tracker.');
  });
});

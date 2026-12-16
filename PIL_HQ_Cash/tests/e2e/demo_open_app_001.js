const fs = require('fs');
const { chromium } = require('@playwright/test');
const { BASE_URL, STORAGE_STATE_PATH } = require('./utils/config');

/**
 * Manual demo script — NOT part of the automated test suite. Opens the
 * app in a visible, maximized browser using the session saved by
 * `npm run auth:login`, then walks through: Overview -> click "Cash
 * Application" -> click "Open full tracker" -> click the first receipt
 * row -> confirm the Receipt Matching Workspace opens. The browser stays
 * open afterward so you can keep looking around.
 *
 * Run with: node demo-open-app.js
 */
(async () => {
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    console.error(`No captured session found at ${STORAGE_STATE_PATH}.`);
    console.error('Run "npm run auth:login", complete the Microsoft sign-in once, then re-run this script.');
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: false, args: ['--start-maximized'] });
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH, viewport: null });
  const page = await context.newPage();

  try {
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    console.log('App opened at', page.url());

    const navTab = page.getByRole('link', { name: /^cash application$/i }).first();
    await navTab.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    if (await navTab.isVisible().catch(() => false)) {
      await navTab.click();
      console.log('Clicked "Cash Application" nav tab, now at', page.url());
    } else {
      console.log('Nav tab not directly visible even maximized; leaving on Overview.');
    }

    await page.getByRole('button', { name: /full tracker/i }).click();
    console.log('Clicked "Open full tracker", now at', page.url());

    await page.waitForLoadState('networkidle');
    const grid = page.locator('.ant-table').first();
    const realRows = grid.locator('tbody tr:not(.ant-table-measure-row)');
    // The table container renders immediately with an Ant Design "No data"
    // placeholder row while its data loads asynchronously — that placeholder
    // still matches "tbody tr:not(measure-row)", so waiting for the container
    // alone (as the first version of this script did) races the load and can
    // click the placeholder instead of a real row. Filter it out and wait for
    // an actual populated row instead.
    const populatedRows = realRows.filter({ hasNotText: 'No data' });
    await populatedRows.first().waitFor({ state: 'visible', timeout: 10000 });
    const firstRow = populatedRows.first();
    const receiptId = await firstRow.locator('td').first().innerText();
    console.log(`Clicking first receipt row (${receiptId})...`);
    await firstRow.click();

    await page.waitForLoadState('networkidle');
    console.log('Now at', page.url());
    // The on-page heading reads "Matching workspace" (sentence case) — the
    // browser tab title is the different string "Receipt Matching Workspace",
    // confirmed live 2026-08-20.
    const workspaceHeading = page.getByText(/^Matching workspace$/i);
    await workspaceHeading.waitFor({ state: 'visible', timeout: 10000 });
    console.log('PASS: Receipt Matching Workspace opened for', receiptId);
  } catch (error) {
    console.error('Demo step failed:', error.message);
    console.error('Browser stays open for inspection — press Ctrl+C to close.');
  }

  // Keep the process (and browser) alive so the window stays open.
  await new Promise(() => {});
})();

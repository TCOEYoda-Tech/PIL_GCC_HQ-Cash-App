const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { recordKnownDefectFailure, noteKnownDefectPassed } = require('../utils/knownCheckDefect');
const { AR_URL } = require('../utils/config');
const { today, daysAgo } = require('../utils/dateUtils');
const { BasePage } = require('../pages/BasePage');
const logger = require('../utils/logger');

/**
 * Change requests #1 and #15 (2026-10-19 release) — READ-ONLY:
 *
 *   #1  Dashboard sections are configurable / removable
 *   #15 Post-declaration email / template is configurable
 *
 * What was confirmed live 2026-10-19:
 *   - The Dashboard no longer shows the "Match Accuracy / Currency exposure"
 *     card, but no control to configure or hide sections was found.
 *   - Exceptions' toolbar "Declaration Notification ▾" (enabled once a row
 *     is selected) offers "i. Send post declaration" and "ii. Send post
 *     declaration and create a receipt". Clicking either SENDS IMMEDIATELY —
 *     there is no template dialog. This spec only opens the menu, reads it
 *     and presses Escape; it never clicks a menu item.
 *   - No post-declaration email/template configuration was found in
 *     Settings.
 *
 * The two "configuration surface" checks below therefore look for the
 * likely wording and fail with a clear "not found" message until the UI
 * for them exists (or its real label is supplied here).
 */

const DASHBOARD_CONFIG_LABEL = /customi[sz]e|configure|manage (sections|widgets|dashboard)|hide section|show\/hide|layout/i;
const TEMPLATE_CONFIG_LABEL = /post.?declaration|declaration (email|template)|email template/i;

test.describe('Dashboard Configuration and Post-Declaration Template', () => {
  test('validates dashboard section configuration and post-declaration template surfaces', async ({ pages }) => {
    const results = [];
    async function check(label, fn) {
      try {
        await fn();
        results.push({ label, status: 'PASS' });
        noteKnownDefectPassed(test.info(), label);
        logger.info(`PASS: ${label}`);
        return true;
      } catch (error) {
        if (recordKnownDefectFailure(test.info(), label)) {
          results.push({ label, status: 'KNOWN DEFECT', error: error.message });
          logger.warn(`KNOWN DEFECT: ${label} -> ${error.message}`);
          return false;
        }
        results.push({ label, status: 'FAIL', error: error.message });
        logger.error(`FAIL: ${label} -> ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }
    const page = pages.page;
    const base = new BasePage(page);

    // ================= #1 DASHBOARD SECTIONS =================
    logger.step('#1 Dashboard section configuration');
    await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.dashboard.expectLoaded();
    const cardTitles = await page.locator('.ant-card-head-title').allInnerTexts();
    logger.info(`Dashboard sections: ${JSON.stringify(cardTitles)}`);

    await check('#1 Removed "Match Accuracy / Currency exposure" section is not shown', async () => {
      assert.strictEqual(await page.getByText(/match accuracy|currency exposure/i).count(), 0, 'The section is still on the Dashboard.');
    });

    await check('#1 Dashboard offers a control to configure / remove sections', async () => {
      const byRole = page.getByRole('button', { name: DASHBOARD_CONFIG_LABEL });
      const byLabel = page.locator('[aria-label*="customi" i], [aria-label*="configure" i], [title*="customi" i], [title*="configure" i]');
      const found = (await byRole.count()) + (await byLabel.count());
      assert.ok(found > 0, 'No dashboard configuration control found (looked for customise/configure/manage sections/hide/layout). Supply the real control label if it exists.');
    });

    // ================= #15 POST-DECLARATION =================
    logger.step('#15 Post-declaration notification and template');
    await page.goto(`${AR_URL}/exceptions`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.exceptions.expectLoaded();
    await pages.exceptions.applyDateFilter(daysAgo(365), today());

    await check('#15 "Declaration Notification" menu offers both post-declaration options (menu read only, nothing sent)', async () => {
      const firstRow = pages.exceptions.exceptionCards.first();
      await firstRow.waitFor({ state: 'visible', timeout: 20000 });
      const box = firstRow.locator('input[type="checkbox"]').first();
      await box.check();
      try {
        const menuButton = page.getByRole('button', { name: /declaration notification/i }).first();
        assert.ok(!(await menuButton.isDisabled()), '"Declaration Notification" stays disabled with a row selected.');
        await menuButton.click();
        const items = (await page.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-item').allInnerTexts()).map((t) => t.trim());
        await page.keyboard.press('Escape');
        logger.info(`Declaration Notification options: ${JSON.stringify(items)}`);
        assert.ok(items.some((t) => /send post declaration$/i.test(t)), `No "Send post declaration" option in ${JSON.stringify(items)}.`);
        assert.ok(items.some((t) => /send post declaration and create a receipt/i.test(t)), `No "Send post declaration and create a receipt" option in ${JSON.stringify(items)}.`);
      } finally {
        await page.keyboard.press('Escape').catch(() => {});
        await box.uncheck().catch(() => {});
      }
    });

    await check('#15 Settings exposes a post-declaration email / template configuration', async () => {
      await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await base.goToSettings();
      await pages.settings.expectLoaded();
      const text = await page.locator('main, .ant-layout-content').first().innerText();
      assert.ok(TEMPLATE_CONFIG_LABEL.test(text), 'No post-declaration email/template configuration found on Settings. Supply its real location/label if it lives elsewhere.');
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  });
});

const { expect } = require('@playwright/test');
const { AR_URL, timeouts } = require('../utils/config');
const { waitForSpinnerToDisappear } = require('../utils/waitUtils');
const { capture } = require('../utils/screenshotUtils');
const logger = require('../utils/logger');

/**
 * Shared shell for every screen inside the AR / Cash Application desk:
 * left navigation (Workspace + Governance sections), top bar (restart demo,
 * click meter, user profile) and generic page-readiness helpers.
 *
 * Selectors favour role/text-based locators over the app's Ant Design CSS
 * classes so they keep working across minor styling changes; adjust the
 * `locators` below in one place if the deployed markup differs.
 */
class BasePage {
  constructor(page) {
    this.page = page;

    // ---- Left navigation ----
    this.workspaceNavItem = (name) =>
      page.locator('.ant-menu-item, .ant-menu-title-content, nav a, [role="menuitem"]').filter({ hasText: name }).first();

    this.dashboardNav = this.workspaceNavItem('Dashboard');
    this.cashInflowTrackerNav = this.workspaceNavItem('Cash Inflow Tracker');
    this.exceptionsNav = this.workspaceNavItem('Exceptions');
    this.gfsReceiptFileNav = this.workspaceNavItem('GFS Receipt File');
    this.createdReceiptsNav = this.workspaceNavItem('Created Receipts');
    // Renamed "Audit Log" -> "Audit Trails" in the app (confirmed live 2026-10-19).
    this.auditLogNav = this.workspaceNavItem(/audit (log|trails)/i);
    this.settingsNav = this.workspaceNavItem('Settings');
    this.exceptionsBadge = this.exceptionsNav.locator('.ant-badge, .nav-badge, sup');

    // ---- Top bar ----
    this.restartDemoButton = page.getByRole('button', { name: /restart demo/i });
    this.userProfileChip = page.locator('.user-chip, .ant-avatar, [class*="avatar"]').first();
    this.clickMeter = page.locator('[class*="click-meter"]');
    this.toast = page.locator('.ant-message-notice-content, .ant-notification-notice-message').first();

    // Shared "matching workspace" action, reachable after opening a receipt row
    // from the Dashboard or Cash Inflow Tracker grid.
    this.approveMatchButton = page.getByRole('button', { name: /approve match/i });
  }

  async getClickMeterText() {
    return this.clickMeter.innerText();
  }

  async gotoArModule() {
    logger.step(`Navigating to ${AR_URL}`);
    await this.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: timeouts.navigation });
    await this.waitForReady();
  }

  async waitForReady() {
    await waitForSpinnerToDisappear(this.page);
    await this.page.waitForLoadState('domcontentloaded');
  }

  /**
   * Clicks a left-nav item and waits for the route to change. A click that
   * lands before the page has hydrated is silently ignored (seen live
   * 2026-10-19 — the target heading then never appears), so retry once.
   */
  async navigateVia(navLocator, urlPattern) {
    await navLocator.click();
    const arrived = await this.page.waitForURL(urlPattern, { timeout: 8000 }).then(() => true, () => false);
    if (!arrived) {
      await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await navLocator.click();
      await this.page.waitForURL(urlPattern, { timeout: 20000 });
    }
    await this.waitForReady();
  }

  async goToDashboard() {
    await this.navigateVia(this.dashboardNav, /\/ar\/?(?:[?#]|$)/);
  }

  async goToCashInflowTracker() {
    await this.navigateVia(this.cashInflowTrackerNav, /\/ar\/tracker/);
  }

  async goToExceptions() {
    await this.navigateVia(this.exceptionsNav, /\/ar\/exceptions/);
  }

  async goToGfsReceiptFile() {
    await this.navigateVia(this.gfsReceiptFileNav, /\/ar\/upload/);
  }

  async goToCreatedReceipts() {
    await this.navigateVia(this.createdReceiptsNav, /\/ar\/created/);
  }

  async goToAuditLog() {
    await this.navigateVia(this.auditLogNav, /\/ar\/audit/);
  }

  async goToSettings() {
    await this.navigateVia(this.settingsNav, /\/ar\/settings/);
  }

  async clickRestartDemo() {
    await this.restartDemoButton.click();
  }

  async expectPageTitle(title) {
    await expect(this.page.getByRole('heading', { name: title }).first()).toBeVisible({
      timeout: timeouts.expect,
    });
  }

  async takeScreenshot(label) {
    const savedPath = await capture(this.page, label);
    logger.info(`Screenshot saved: ${savedPath}`);
    return savedPath;
  }
}

module.exports = { BasePage };

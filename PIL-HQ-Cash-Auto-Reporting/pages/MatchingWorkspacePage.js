const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');

/** Receipt matching workspace, reached by clicking a row on the Dashboard or Cash Inflow Tracker grid. */
class MatchingWorkspacePage extends BasePage {
  constructor(page) {
    super(page);

    // Re-confirmed live 2026-11-30: the "Matching workspace · RCT-<id> · <entity>" heading is gone.
    // The page opens with "← Back to Cash Inflow Tracker", then the receipt ID as an <h4>, the
    // category tag and the entity; below it Category / Sub-Category / Receipt Status.
    this.pageHeading = page.locator('h4').filter({ hasText: /^RCT-/ }).first();
    this.subtitle = this.pageHeading;
    this.backToTrackerButton = page.getByText(/back to (cash inflow )?tracker/i).first();

    // ---- Panels: Raw bank statement, AR aging matches (with Total Invoice Amount / Variance),
    // Declarations (Pre / Post Declaration) and Audit Trail. "Suggested action" was removed. ----
    this.panelByTitle = (title) => page.locator('.ant-card').filter({ has: page.locator('.ant-card-head-title', { hasText: title }) }).first();
    this.rawBankStatementPanel = this.panelByTitle('Raw bank statement');
    this.arAgingMatchesPanel = this.panelByTitle('AR aging matches');
    this.declarationsPanel = this.panelByTitle('Declarations');
    this.auditTrailPanel = this.panelByTitle('Audit Trail');

    // ---- Action bar (approveMatchButton is inherited from BasePage) ----
    this.sendQueryButton = page.getByRole('button', { name: /^send query$/i });
    this.editMatchButton = page.getByRole('button', { name: /^edit match$/i });
    this.rejectButton = page.getByRole('button', { name: /^reject$/i });
  }

  /** The receipt ID shown in the page's <h4> heading. */
  async getReceiptId() {
    return (await this.pageHeading.innerText()).trim();
  }

  async goBackToTracker() {
    await this.backToTrackerButton.click();
    await this.waitForReady();
  }

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { MatchingWorkspacePage };

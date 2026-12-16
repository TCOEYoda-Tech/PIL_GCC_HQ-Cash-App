const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { fillDateInput } = require('../utils/dateUtils');

/** Exceptions & Collaboration workspace — category triage, notify/query/resolve actions. */
class ExceptionsPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /exceptions\s*&?\s*collaboration/i }).first();
    this.pageSubtitle = page.getByText(/only unresolved items require your attention/i).first();
    this.notificationIcon = page.locator('[class*="notification"], [aria-label*="notification" i]').first();

    // ---- Date filter ----
    this.fromDateInput = page.locator('.ant-picker input').nth(0);
    this.toDateInput = page.locator('.ant-picker input').nth(1);
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Left category panel — real markup (confirmed live 2026-08-19) is a
    // single .ant-card containing one <button class="ant-btn"> per category,
    // each with two <span>s: the label and a numeric count badge. ----
    // Re-confirmed live 2026-10-19: the category buttons no longer sit in
    // their own .ant-card — use the container of the "All exceptions <n>"
    // button (its siblings are the other category buttons).
    // (A page-wide `div` + `has` filter was too slow here — 45s timeouts.)
    this.categoryPanel = page.getByRole('button', { name: /^All exceptions\s*\d+$/i }).first().locator('xpath=..');
    // Re-confirmed live 2026-10-19: the toolbar now also has a count-less
    // "All exceptions" dropdown button, so match only "<label> <count>".
    this.categoryItem = (label) => this.page.getByRole('button', { name: new RegExp(`^${label}\\s*\\d+$`, 'i') }).first();
    this.allExceptionsCategory = this.categoryItem('All Exceptions');
    this.currencyDifferenceCategory = this.categoryItem('Currency Difference');
    // 19-Nov-2026 tab labels (re-confirmed 2026-11-30): "Missing Invoice" is "Unapplied" (4-Nov #16,
    // one term), "Short Payment" / "Over Payment" are "Short paid" / "Over paid"; "Applied" overlaps them.
    this.unappliedCategory = this.categoryItem('Unapplied');
    this.missingInvoiceCategory = this.unappliedCategory;
    this.appliedCategory = this.categoryItem('Applied');
    this.multipleMatchesCategory = this.categoryItem('Multiple Matches');
    this.unidentifiedCategory = this.categoryItem('UnIdentified');
    this.bankChargesCategory = this.categoryItem('Bank charges');
    this.whtCategory = this.categoryItem('WHT');
    this.shortPaymentCategory = this.categoryItem('Short paid');
    this.overPaymentCategory = this.categoryItem('Over paid');

    // ---- Selection toolbar — real markup (confirmed live 2026-08-28): a
    // single .ant-card whose body holds the "Select all" checkbox+label, a
    // "None selected" / "N selected" span, then the two dropdown buttons. ----
    this.selectionToolbar = page.locator('.ant-card').filter({ hasText: 'Select all' }).first();
    this.selectAllCheckbox = this.selectionToolbar.locator('input[type="checkbox"]').first();
    this.selectedCountText = this.selectionToolbar.locator('span').filter({ hasText: /selected/i }).first();

    // ---- Exception cards (one per receipt, repeating list) — each is an
    // .ant-card containing an "Open workspace" button (confirmed live in the
    // screenshot-provided layout; unique to per-row cards, not the toolbar,
    // category panel, or "Activity & audit trail" panel). ----
    // Re-confirmed live 2026-10-19: each exception is a table row whose
    // actions are two icon buttons (aria-label "Raise query" / "Resolve");
    // the Receipt ID link opens the Matching Workspace, replacing the old
    // "Open workspace" button, and there is no row "Send reminder" any more.
    this.exceptionCards = page.locator('.ant-table-tbody tr.ant-table-row');
    // Grid accessors used by the PIL_HQ_Cash standalone scripts.
    this.grid = page.locator('.ant-table').first();
    this.gridRows = this.grid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');
    this.gridHeaders = this.grid.locator('thead th');
    this.exceptionCard = this.exceptionCards.first();
    this.rowCheckbox = (index) => this.exceptionCards.nth(index).locator('input[type="checkbox"]').first();
    this.rowOpenWorkspaceButton = (index) => this.exceptionCards.nth(index).locator('a[href*="/ar/matching/"]').first();
    this.emptyStateMessage = page.getByText(/no open exceptions in this category/i);

    this.receiptIdField = this.exceptionCard.getByText(/receipt id/i);
    this.customerField = this.exceptionCard.getByText(/customer/i).first();
    this.amountField = this.exceptionCard.getByText(/amount/i).first();
    this.suggestedCustomerField = page.getByText(/suggested customer/i);
    this.suggestedInvoiceField = page.getByText(/suggested invoice/i);
    this.varianceField = page.getByText(/variance/i);
    this.stakeholderField = page.getByText(/stakeholder/i);

    // ---- Dropdown actions ----
    this.declarationNotificationDropdown = page.getByRole('button', { name: /declaration notification/i });
    this.sendPostDeclarationOption = page.getByRole('menuitem', { name: /send post declaration$/i });
    this.sendPostDeclarationAndCreateReceiptOption = page.getByRole('menuitem', {
      name: /send post declaration and create a receipt/i,
    });

    this.notifyDropdown = page.getByRole('button', { name: /^notify/i });
    this.notifyCustomerPicOption = page.getByRole('menuitem', { name: /customer pic/i });
    this.notifyApOption = page.getByRole('menuitem', { name: /^ap$/i });
    this.notifyAgencyOption = page.getByRole('menuitem', { name: /agency/i });
    this.notifyGmOption = page.getByRole('menuitem', { name: /^gm$/i });

    // 30-Nov-2026: "Exceptions" / "Responses" tabs above the list (Raise query stays a row icon button).
    this.exceptionsTab = page.getByRole('tab', { name: /^exceptions$/i });
    this.responsesTab = page.getByRole('tab', { name: /^responses$/i });
    this.moveToDropdown = page.getByRole('button', { name: /^move to/i });

    // ---- Row-level actions — confirmed live 2026-09-01: each exception
    // card has its own "Send reminder" / "Raise query" / "Resolve" buttons
    // (not page-level singletons), so these are index-scoped into
    // exceptionCards rather than page-wide locators. ----
    this.rowSendReminderButton = (index) => this.exceptionCards.nth(index).getByRole('button', { name: /send reminder/i });
    this.rowRaiseQueryButton = (index) => this.exceptionCards.nth(index).getByRole('button', { name: /raise query/i });
    this.rowResolveButton = (index) => this.exceptionCards.nth(index).getByRole('button', { name: /^resolve$/i });
    // Kept for back-compat with existing callers — scoped to the first card.
    this.raiseQueryButton = this.rowRaiseQueryButton(0);
    this.resolveButton = this.rowResolveButton(0);
    this.openWorkspaceButton = this.rowOpenWorkspaceButton(0);

    // ---- "Send reminder" / "Raise query" dialog — confirmed live
    // 2026-09-01: both buttons open the SAME modal shape (To/CC/Description
    // + Cancel/Send), differing only by title ("Send reminder" vs "Raise
    // query"). Ant Design leaves a closed modal's wrapper in the DOM (just
    // hidden), so `.ant-modal, [role="dialog"]` alone over-counts — scope
    // to the visible one. ----
    this.queryDialog = page.locator('.ant-modal-wrap:not(.ant-modal-hidden) .ant-modal, [role="dialog"]:visible').first();
    this.queryDialogTitle = this.queryDialog.locator('.ant-modal-title').first();
    this.queryToField = this.queryDialog.getByLabel(/^to$/i);
    this.queryCcField = this.queryDialog.getByLabel(/^cc$/i);
    this.queryDescriptionField = this.queryDialog.getByLabel(/description/i);
    this.querySendButton = this.queryDialog.getByRole('button', { name: /^send$/i });
    this.queryCancelButton = this.queryDialog.getByRole('button', { name: /^cancel$/i });

    // ---- Resolve success toast — confirmed live 2026-09-01: e.g. "RCT-...
    // resolved and marked ready for Oracle upload." ----
    this.resolveSuccessToast = page.getByText(/resolved and marked ready for oracle upload/i);
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
    await this.waitForCategoryCountsToSettle();
  }

  async openCategory(categoryLocator) {
    await categoryLocator.click();
    await this.waitForReady();
    await this.waitForCategoryCountsToSettle();
  }

  /**
   * Confirmed live 2026-08-28: the category panel's counts (and the card
   * list behind them) update asynchronously after Apply/a category click —
   * reading them immediately after waitForReady() can catch a transient "0"
   * for every category that later resolves to the real numbers once the
   * async fetch completes (reproduced: read 0 for a 90-day range, then
   * minutes later — after other work — the same range correctly showed
   * 2382, matching the Dashboard's "Pending Exceptions" KPI for that range).
   * Polls the category panel's text until two consecutive reads match, so
   * callers always see the settled value instead of the transient zero.
   */
  async waitForCategoryCountsToSettle({ maxWaitMs = 20000, pollMs = 500 } = {}) {
    const deadline = Date.now() + maxWaitMs;
    let previous = await this.categoryPanel.innerText();
    while (Date.now() < deadline) {
      await this.page.waitForTimeout(pollMs);
      const current = await this.categoryPanel.innerText();
      if (current === previous) return;
      previous = current;
    }
  }

  /** Returns the category's count, or null straight away if that category button isn't on the page. */
  async getCategoryCount(categoryLocator) {
    if ((await categoryLocator.count()) === 0) return null;
    const text = await categoryLocator.innerText();
    const match = text.match(/(\d+)/);
    return match ? Number(match[1]) : null;
  }

  /** Parses the toolbar's "None selected" / "N selected" text into a number. */
  async getColumnHeaders() {
    return (await this.gridHeaders.allInnerTexts()).map((h) => h.replace(/[s⇅↑↓]+$/, '').trim());
  }

  /** Reads every visible row into a { <Header Name>: <cell text> } object, keyed by the grid's own live headers. */
  async getRowsData() {
    const headers = await this.getColumnHeaders();
    const rowCount = await this.gridRows.count();
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const cells = await this.gridRows.nth(i).locator('td').allInnerTexts();
      const rowObj = {};
      headers.forEach((h, idx) => {
        rowObj[h] = (cells[idx] || '').trim();
      });
      rows.push(rowObj);
    }
    return rows;
  }

  async getSelectedCount() {
    const text = await this.selectedCountText.innerText();
    if (/^none/i.test(text.trim())) return 0;
    const match = text.match(/(\d+)/);
    return match ? Number(match[1]) : null;
  }

  async sendPostDeclaration({ createReceipt = false } = {}) {
    await this.declarationNotificationDropdown.click();
    if (createReceipt) {
      await this.sendPostDeclarationAndCreateReceiptOption.click();
    } else {
      await this.sendPostDeclarationOption.click();
    }
  }

  async notify(optionLocator) {
    await this.notifyDropdown.click();
    await optionLocator.click();
  }

  /** Fills the currently-open Send reminder / Raise query dialog's fields. Does not submit. */
  async fillQueryDialog({ to, cc, description }) {
    await this.queryDialog.waitFor({ state: 'visible' });
    if (to) await this.queryToField.fill(to);
    if (cc) await this.queryCcField.fill(cc);
    if (description) await this.queryDescriptionField.fill(description);
  }

  /** Waits out the antd modal close animation so `.isVisible()` right after reflects the real end state. */
  async waitForDialogClosed({ timeout = 5000 } = {}) {
    await this.queryDialog.waitFor({ state: 'hidden', timeout }).catch(() => {});
  }

  async raiseQuery({ to, cc, description }, index = 0) {
    await this.rowRaiseQueryButton(index).click();
    await this.fillQueryDialog({ to, cc, description });
    await this.querySendButton.click();
    await this.waitForDialogClosed();
  }

  async resolveSelected(index = 0) {
    await this.rowResolveButton(index).click();
  }

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { ExceptionsPage };

const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { captureDownload } = require('../utils/fileUtils');
const { fillDateInput } = require('../utils/dateUtils');

/** Full transaction ledger with filters, search, export and Oracle push actions. */
class CashInflowTrackerPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /cash inflow tracker/i }).first();

    // ---- Date filter ----
    this.fromDateInput = page.locator('input[placeholder="From Date" i], .ant-picker input').nth(0);
    this.toDateInput = page.locator('input[placeholder="To Date" i], .ant-picker input').nth(1);
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Search ----
    this.searchBox = page.getByPlaceholder(/search/i);

    // ---- Quick filter chips (real elements are plain <button>s, confirmed
    // live 2026-08-19 — the earlier .or(getByText(...)) fallback caused a
    // strict-mode violation on "Matched", which also appears as a <span> of
    // status text elsewhere on the page; getByRole alone already matches
    // case-insensitively and no other button's name contains these labels
    // as a substring, so exact:true isn't needed — and would break anyway,
    // since real labels are sentence-case, e.g. "Credit only" not "Credit Only"). ----
    this.filterChip = (label) => page.getByRole('button', { name: label });
    this.creditOnlyFilter = this.filterChip('Credit Only');
    this.hqOnlyFilter = this.filterChip('HQ Only');
    this.needsReviewFilter = this.filterChip('Needs Review');
    this.matchedFilter = this.filterChip('Matched');
    this.multiInvoiceFilter = this.filterChip('Multi Invoice');
    this.unknownCustomerFilter = this.filterChip('Unknown Customer');
    // Chips re-confirmed live 2026-10-19: HQ only, Exception, Matched,
    // Rejected, Multi invoice, Unknown customer ("Needs Review" is gone).
    // Build of 2-Nov-2026: HQ only, NAR, UnIdentified, Exception, Matched,
    // Multi invoice ("Rejected" and "Unknown customer" are gone).
    this.exceptionFilter = page.getByRole('button', { name: /^exception$/i });
    this.rejectedFilter = page.getByRole('button', { name: /^rejected$/i });
    this.narFilter = page.getByRole('button', { name: /^nar$/i });
    this.unidentifiedFilter = page.getByRole('button', { name: /^unidentified$/i });
    // 18-Nov-2026: the quick-filter chips were replaced by four category tiles (toggle buttons):
    // AR, Non-AR, Unidentified with reference, Unidentified without reference — filtering on the
    // "Receipt Status" column. Clicking a tile again clears it.
    this.categoryTiles = ['AR', 'Non-AR', 'Unidentified with reference', 'Unidentified without reference'];
    this.categoryTile = (name) => page.getByRole('button', { name, exact: true });

    // ---- Actions ----
    // Confirmed live 2026-08-20: "Export Excel" is an Ant Design dropdown
    // trigger, NOT a direct-download button — clicking it reveals a menu
    // with two independent options, each triggering its own download.
    this.exportExcelButton = page.getByRole('button', { name: /export excel/i });
    this.exportMenuItem = (label) =>
      page.locator('.ant-dropdown-menu-item, [role="menuitem"]').filter({ hasText: label }).first();
    this.exportCashInflowTrackerOption = this.exportMenuItem('Export Cash Inflow Tracker');
    this.exportGfsReceiptFileOption = this.exportMenuItem('Export GFS Receipt File');
    this.exportPdfButton = page.getByRole('button', { name: /export pdf/i });
    this.sendMatchedToOracleButton = page.getByRole('button', { name: /send matched to oracle/i });

    // ---- Grid ----
    this.grid = page.locator('table.data-table, .ant-table').first();
    this.gridScrollContainer = page.locator('.table-scroll, .ant-table-body').first();
    // Ant Design tables render a hidden "measure row" (class="ant-table-measure-row",
    // aria-hidden="true") used internally for column-width calculation — it repeats
    // the header labels as fake cell content. Excluded here; confirmed live 2026-08-19
    // (11 real rows vs. 12 raw <tr> elements on the actual Cash Inflow Tracker).
    // Also excludes the "No data" empty-state placeholder row (class="ant-table-placeholder")
    // — see DashboardPage.js for the confirmed-live explanation of why this matters.
    this.gridRows = this.grid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');
    this.gridHeaders = this.grid.locator('thead th');
    // Shown instead of the grid when a filter returns nothing (confirmed live 2026-10-19).
    this.emptyState = page.getByText(/no transactions match this filter/i);
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
    await this.waitForResults({ preferRows: true });
  }

  async search(term) {
    await this.searchBox.fill(term);
    await this.searchBox.press('Enter');
    await this.waitForReady();
    await this.waitForResults();
  }

  async applyQuickFilter(chipLocator) {
    await chipLocator.click();
    await this.waitForReady();
    await this.waitForResults();
  }

  /**
   * Re-confirmed live 2026-10-19: after Apply/search/filter the grid re-renders
   * asynchronously with no spinner (0 rows immediately, 17 rows ~4s later), so
   * waitForReady() alone returns too early. Wait for the data request to settle,
   * then for either the grid or the empty-state panel.
   */
  async waitForResults({ preferRows = false } = {}) {
    await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    if (preferRows) {
      // After a date change the page usually still shows the *previous*
      // range's empty-state panel (the default yesterday-today window is
      // empty), so "grid or empty state" would be satisfied by stale UI.
      // Wait for real rows first; only fall back to the empty state if none
      // arrive (seen 2026-10-19: specs reading 0 rows under load).
      const gotRows = await this.gridRows.first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
      if (gotRows) return;
    }
    await this.grid.or(this.emptyState).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  }

  async exportExcel() {
    return captureDownload(this.page, () => this.exportExcelButton.click());
  }

  async openExportMenu() {
    await this.exportExcelButton.click();
    await this.exportCashInflowTrackerOption.waitFor({ state: 'visible' });
  }

  async exportCashInflowTrackerExcel() {
    await this.openExportMenu();
    return captureDownload(this.page, () => this.exportCashInflowTrackerOption.click());
  }

  async exportGfsReceiptFileExcel() {
    await this.openExportMenu();
    return captureDownload(this.page, () => this.exportGfsReceiptFileOption.click());
  }

  async exportPdf() {
    return captureDownload(this.page, () => this.exportPdfButton.click());
  }

  async sendMatchedToOracle() {
    await this.sendMatchedToOracleButton.click();
  }

  // ---- Inline row editing (change requests #9-#13, confirmed live 2026-10-19) ----
  // Rows in Exception / manually-Matched status carry an "Edit" button that
  // turns the row inline-editable: "Receipt Amount", "Invoice" and
  // "BL Number" text inputs plus a "Status" select (Matched / Exception),
  // with Save / Cancel in the Actions cell. Auto Matched and Rejected rows
  // have no Edit button.

  rowByReceiptId(receiptId) {
    return this.gridRows.filter({ hasText: receiptId }).first();
  }

  rowEditButton(row) {
    return row.getByRole('button', { name: /^edit$/i });
  }

  rowSaveButton(row) {
    return row.getByRole('button', { name: /^save$/i });
  }

  rowCancelButton(row) {
    return row.getByRole('button', { name: /^cancel$/i });
  }

  rowEditInput(row, label) {
    return row.getByLabel(label, { exact: true });
  }

  rowStatusSelect(row) {
    return row.locator('.ant-select').filter({ has: this.page.getByRole('combobox', { name: 'Status' }) }).first();
  }

  async startRowEdit(row) {
    await this.rowEditButton(row).click();
    await this.rowSaveButton(row).waitFor({ state: 'visible', timeout: 10000 });
  }

  async saveRowEdit(row) {
    await this.rowSaveButton(row).click();
    // Save re-runs the ageing lookup / matching since the 19-Nov release.
    const closed = await this.rowSaveButton(row).waitFor({ state: 'hidden', timeout: 45000 }).then(() => true, () => false);
    if (!closed) {
      // Seen 2026-12-01: Save spun, then the row stayed in edit mode with nothing saved — report why.
      const shown = await this.page.locator('.ant-message-notice-content, .ant-notification-notice, .ant-form-item-explain-error, [role="alert"]').allInnerTexts().catch(() => []);
      await this.rowCancelButton(row).click().catch(() => {});
      throw new Error(`Save did not complete within 45s (row still in edit mode, edit cancelled). App message: ${shown.map((t) => t.trim()).filter(Boolean).join(' | ') || 'none shown'}.`);
    }
    await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  }

  async cancelRowEdit(row) {
    await this.rowCancelButton(row).click();
    await this.rowCancelButton(row).waitFor({ state: 'hidden', timeout: 10000 });
  }

  /** Opens the row's Status select, returns its option texts and selected index, and leaves it open. */
  async openRowStatusOptions(row) {
    await this.rowStatusSelect(row).click();
    const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible', timeout: 5000 });
    const options = dropdown.getByRole('option');
    const texts = (await options.allInnerTexts()).map((t) => t.trim());
    const selected = await options.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-selected') === 'true'));
    return { texts, selected };
  }

  /** Picks a Status option by keyboard (option-div clicks in the portal are flaky — see SettingsPage). */
  async setRowStatus(row, status) {
    const { texts, selected } = await this.openRowStatusOptions(row);
    const target = texts.findIndex((t) => t.toLowerCase() === status.toLowerCase());
    if (target < 0) {
      await this.page.keyboard.press('Escape');
      throw new Error(`Status "${status}" not offered — options: [${texts.join(', ')}].`);
    }
    const steps = target - (selected < 0 ? 0 : selected);
    for (let i = 0; i < Math.abs(steps); i++) await this.page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp');
    await this.page.keyboard.press('Enter');
  }

  async openTransactionRow(rowIndexOrText) {
    const row =
      typeof rowIndexOrText === 'number'
        ? this.gridRows.nth(rowIndexOrText)
        : this.gridRows.filter({ hasText: rowIndexOrText }).first();
    await row.click();
    await this.waitForReady();
  }

  /**
   * Sortable headers carry a trailing sort glyph ("Receipt Amount\n⇅",
   * confirmed live 2026-10-05/19) — stripped so rows are keyed by the plain
   * column name (row['Receipt Amount'] rather than row['Receipt Amount\n⇅']).
   */
  async getColumnHeaders() {
    return (await this.gridHeaders.allInnerTexts()).map((h) => h.replace(/[\s⇅↑↓]+$/, '').trim());
  }

  async getRowCount() {
    return this.gridRows.count();
  }

  /**
   * Reads every visible row into a { <Header Name>: <cell text> } object,
   * keyed by the grid's real (live) column headers rather than a fixed
   * index — robust to column reordering. Real headers confirmed live
   * 2026-08-19: Receipt, Entity, Bank, Currency, Invoice extracted, Credit
   * amount, Invoice amount, Variance, BL number, Customer Name, Category,
   * Status, Receipt status, Remarks.
   *
   * SUPERSEDED — re-confirmed live 2026-09-15, headers have changed to:
   * Receipt ID, Entity, Accounting Date, Bank Statement Date, Bank Name,
   * Bank Acc No, Currency, GFS DOC NO, Receipt Amount, Entered Amount,
   * Variance, Name of Customer, Invoice, BLNumber, Status, ReceiptStatus,
   * Category. Notably "Receipt Amount" combines amount+currency as one
   * string (e.g. "360.70USD"), not a separate "Credit amount" column.
   * Callers keying into specific header names should use the new ones —
   * this method itself is unaffected since it reads headers dynamically.
   */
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

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { CashInflowTrackerPage };

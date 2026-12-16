const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { fillDateInput } = require('../utils/dateUtils');

/**
 * Created Receipts screen — reached via the "Created Receipts" nav item,
 * real URL /ar/created (confirmed live 2026-09-16). Lists every receipt the
 * app has parsed out of an uploaded GFS Receipt File, one row per receipt
 * line, before/regardless of whether it has gone on to match a bank-side
 * Cash Inflow Tracker record. Real columns (confirmed live): Created date,
 * Receipt ID, Customer, Invoice, Currency, Amount, Doc number, Status —
 * "Receipt ID" is a server-generated id (RCT-<uuid>), NOT the "Receipt"
 * value from the uploaded file, so rows here must be located by Invoice/Doc
 * number/Amount instead.
 */
class CreatedReceiptsPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /created receipts file/i }).first();

    // ---- Date filter ----
    this.fromDateInput = page.getByLabel('Start date');
    this.toDateInput = page.getByLabel('End date');
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Search ----
    this.searchBox = page.getByPlaceholder(/search/i);

    // ---- Grid ----
    this.grid = page.locator('.ant-table').first();
    this.gridRows = this.grid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');
    this.gridHeaders = this.grid.locator('thead th');
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
  }

  async search(term) {
    await this.searchBox.fill(term);
    await this.searchBox.press('Enter');
    await this.waitForReady();
  }

  /**
   * Sortable headers carry a trailing sort glyph ("Amount\n⇅", confirmed live
   * 2026-10-19) — stripped so rows can be keyed by the plain column name.
   */
  async getColumnHeaders() {
    return (await this.gridHeaders.allInnerTexts()).map((h) => h.replace(/[\s⇅↑↓]+$/, '').trim());
  }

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

module.exports = { CreatedReceiptsPage };

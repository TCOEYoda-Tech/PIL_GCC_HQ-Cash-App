const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { fillDateInput } = require('../utils/dateUtils');

/**
 * Receipt Upload screen — reached via the "GFS Receipt File" nav item, real
 * URL /ar/upload. Confirmed live 2026-08-21: this is a drag-and-drop
 * ingestion feed ("Receipt Upload" heading, date-filtered "Recent ingests"
 * table), not the summary-cards/lifecycle screen the old mockup assumed —
 * kept as a separate page object from the stale GfsReceiptFilePage.js rather
 * than overwriting it, since the existing formal suite still targets that.
 */
class GfsReceiptUploadPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /^receipt upload$/i }).first();

    // ---- Date filter ----
    this.fromDateInput = page.getByLabel('Start date');
    this.toDateInput = page.getByLabel('End date');
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Upload ----
    this.dropzone = page.getByText(/just drag and drop your files here/i);
    this.browseFilesButton = page.getByRole('button', { name: /^browse files$/i });

    // ---- Recent ingests grid ----
    this.grid = page.locator('.ant-table').first();
    // Also excludes the "No data" empty-state placeholder row (class="ant-table-placeholder")
    // — see DashboardPage.js for the confirmed-live explanation of why this matters.
    this.gridRows = this.grid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');
    this.gridHeaders = this.grid.locator('thead th');
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
  }

  /**
   * Matches the network response for a receipt-file upload. Re-confirmed live
   * 2026-10-19: the upload is now a POST to the page's own route (/ar/upload)
   * rather than the old /created-receipts/ingest API call — both accepted so
   * either build works.
   */
  static isIngestResponse(response) {
    const request = response.request();
    if (request.method() !== 'POST') return false;
    const url = response.url();
    return url.includes('/created-receipts/ingest') || new URL(url).pathname.replace(/\/$/, '') === '/ar/upload';
  }

  /** Reads the "Recent ingests" grid into a Map of File name -> Status (e.g. "Processed", "Failed"). */
  async getIngestStatuses() {
    const rows = await this.getRowsData();
    const statuses = new Map();
    for (const row of rows) {
      if (row.File && !statuses.has(row.File)) statuses.set(row.File, row.Status);
    }
    return statuses;
  }

  /** Clicks "Browse files" and feeds the native file dialog via Playwright's filechooser interception. */
  async browseAndUploadFile(filePath) {
    const [fileChooser] = await Promise.all([this.page.waitForEvent('filechooser'), this.browseFilesButton.click()]);
    await fileChooser.setFiles(filePath);
  }

  async getColumnHeaders() {
    return this.gridHeaders.allInnerTexts();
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

module.exports = { GfsReceiptUploadPage };

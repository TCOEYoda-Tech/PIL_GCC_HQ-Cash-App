const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { captureDownload } = require('../utils/fileUtils');
const { fillDateInput } = require('../utils/dateUtils');

/** Governance > Audit Log — chronological, searchable trail of system and user actions. */
class AuditLogPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /audit (log|trails)/i }).first();

    // ---- Date filter ----
    // Confirmed live 2026-08-25: unlike Dashboard/Cash Inflow Tracker/GFS
    // Receipt Upload (DD-MM-YYYY, hyphens), this page's date inputs commit
    // DD/MM/YYYY with SLASHES — a different format per page, not a typo.
    this.fromDateInput = page.getByLabel('Start date');
    this.toDateInput = page.getByLabel('End date');
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Search ----
    // Real placeholder confirmed live: "Search actor, action…" — covers
    // BOTH the Actor and Action columns, not just one.
    this.searchBox = page.getByPlaceholder(/search actor, action/i);

    // ---- Export ----
    // Renamed "Export audit log" -> "Export audit trails" (confirmed live 2026-10-19).
    this.exportAuditLogButton = page.getByRole('button', { name: /export audit (log|trails)/i });

    // ---- Grid ----
    // Real columns confirmed live: Timestamp, Actor, Action, Details — no
    // "Entity" column (the old mockup assumed one that doesn't exist).
    this.grid = page.locator('.ant-table').first();
    this.gridHeaders = this.grid.locator('thead th');
    // Excludes both the hidden "measure row" and the "No data" empty-state
    // placeholder row — see DashboardPage.js for the confirmed-live explanation.
    this.gridRows = this.grid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');
    this.timestampColumn = this.gridRows.locator('td:nth-child(1)');
    this.actorColumn = this.gridRows.locator('td:nth-child(2)');
    this.actionColumn = this.gridRows.locator('td:nth-child(3)');
    this.detailsColumn = this.gridRows.locator('td:nth-child(4)');
    this.emptyState = page.locator('.ant-empty, [class*="empty"]');
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
    // Re-confirmed live 2026-10-19: wide ranges (now paginated, 20 rows per
    // page) re-render with a lag and no spinner — a 90-day read immediately
    // after Apply came back with 0 rows. Wait for the request to settle and
    // for rows or the empty state.
    await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await this.gridRows.first().or(this.emptyState.first()).waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  }

  async search(term) {
    await this.searchBox.fill(term);
    await this.searchBox.press('Enter');
    await this.waitForReady();
    // The result list re-renders client-side after Enter with a brief lag
    // that waitForReady() doesn't reliably catch — confirmed live 2026-08-25
    // (reading rows immediately after search() intermittently returned the
    // pre-search list instead of the filtered one).
    await this.page.waitForTimeout(800);
  }

  async exportAuditLog() {
    return captureDownload(this.page, () => this.exportAuditLogButton.click());
  }

  async getRowCount() {
    return this.gridRows.count();
  }

  async getColumnHeaders() {
    return this.gridHeaders.allInnerTexts();
  }

  async getAllTimestamps() {
    return this.timestampColumn.allInnerTexts();
  }

  async getAllActors() {
    return this.actorColumn.allInnerTexts();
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

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { AuditLogPage };

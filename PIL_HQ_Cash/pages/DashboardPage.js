const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { fillDateInput } = require('../utils/dateUtils');

/** Landing screen of the AR module — KPI cards, trend charts and the HQ Receipts grid. */
class DashboardPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /dashboard/i }).first();
    // Real markup (verified live 2026-08-19): <h4 class="ant-typography">Dashboard</h4>
    // followed by a sibling <div>HQ receipts overview · <date> – <date></div>.
    // Renamed "AR receipts overview · <date> – <date>" in the 18-Nov release.
    this.overviewDate = page.getByText(/receipts overview/i).first();

    // ---- Date filter ----
    // Real placeholder is "Select date" for both inputs (not "From Date"/"To Date"),
    // and the committed value format is DD-MM-YYYY (hyphens) — see utils/dateUtils.js.
    this.fromDateInput = page.locator('.ant-picker input').nth(0);
    this.toDateInput = page.locator('.ant-picker input').nth(1);
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- KPI cards (real markup uses Ant Design's Statistic component, not a
    // custom ".kpi-card" — confirmed live: <div class="ant-statistic"><div
    // class="ant-statistic-header"><div class="ant-statistic-title">Label</div>
    // </div><div class="ant-statistic-content">...<span class="ant-statistic-
    // content-value">N</span></div></div>. hasText matches case-insensitively,
    // so the title-case labels below still match the real sentence-case titles.) ----
    // Matched on the whole title: since 18-Nov "Non-AR receipts" contains "AR receipts".
    this.kpiCard = (label) => page.locator('.ant-statistic').filter({ has: page.locator('.ant-statistic-title').filter({ hasText: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }) });
    this.totalBankTransactionsCard = this.kpiCard('Total Bank Transactions');
    this.creditTransactionsCard = this.kpiCard('Credit Transactions');
    this.debitEliminatedCard = this.kpiCard('Debit Eliminated');
    this.hqReceiptsCard = this.kpiCard('HQ Receipts');
    this.unidentifiedReceiptsCard = this.kpiCard('UnIdentified Receipts');
    this.nonArReceiptsCard = this.kpiCard('Non-AR Receipts');
    this.autoMatchedCard = this.kpiCard('Auto Matched');
    this.pendingExceptionsCard = this.kpiCard('Pending Exceptions');
    this.readyForOracleUploadCard = this.kpiCard('Ready for Oracle Upload');

    // ---- Charts (real markup uses Ant Design's Card component: ".ant-card"
    // with the title in ".ant-card-head-title", not a custom ".chart-card") ----
    this.dailyProcessingTrendChart = page.locator('.ant-card').filter({ hasText: 'Daily Processing Trend' });
    this.receiptStatusSplitChart = page.locator('.ant-card').filter({ hasText: 'Receipt Status Split' });
    // Replaced the status donut on 18-Nov: "AR receipts Categories · <N> receipts · <label> — <n> ...".
    this.categoriesPanel = page.locator('.ant-card').filter({ hasText: /AR receipts Categories/i }).last();
    this.matchAccuracyChart = page.locator('.ant-card').filter({ hasText: 'Match Accuracy' });
    this.currencyExposureSection = page.locator('.ant-card').filter({ hasText: /currency exposure/i }).first();

    // ---- HQ Receipts grid ----
    this.hqReceiptsGrid = page.locator('table.data-table, .ant-table').first();
    this.hqReceiptsGridHeader = this.hqReceiptsGrid.locator('thead');
    // Excludes Ant Design's hidden "measure row" (see CashInflowTrackerPage.js
    // for the confirmed-live explanation) AND its "No data" empty-state
    // placeholder row (class="ant-table-placeholder", one <td colspan> with
    // no real columns) — confirmed live 2026-08-21: without this exclusion,
    // an empty grid reads as a single fake row whose only real cell text
    // ("No data") gets misread as the Receipt ID.
    this.hqReceiptsGridRows = this.hqReceiptsGrid.locator('tbody tr:not(.ant-table-measure-row):not(.ant-table-placeholder)');

    // ---- Action buttons ----
    this.fullTrackerButton = page.getByRole('button', { name: /full tracker/i });
    this.reviewExceptionsButton = page.getByRole('button', { name: /review exceptions/i });
    this.uploadToOracleButton = page.getByRole('button', { name: /upload to oracle/i });
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
  }

  /**
   * Parses the "Receipt status split" donut's legend into numbers. Real
   * markup (confirmed live 2026-08-19): "<N>\nreceipts\nMatched — <a>\n
   * Needs review — <b>\nException — <c>". This total is scoped to HQ
   * receipts specifically (equals the "HQ Receipts" KPI), not all receipts.
   */
  async getReceiptStatusSplit() {
    const text = await this.receiptStatusSplitChart.innerText();
    const total = Number(text.match(/^\D*(\d+)/)?.[1]);
    // Confirmed live 2026-08-28: the widget only renders a legend line for a
    // category when that category has at least one receipt — e.g. with 0
    // "Needs review" receipts the text is just "...Matched — 0\nException — 3"
    // with no "Needs review" line at all (even though "Matched — 0" DOES
    // render at zero). A missing line means zero, not "unknown", so default
    // to 0 instead of NaN when the regex finds nothing.
    const matched = Number(text.match(/Matched\s*—\s*(\d+)/i)?.[1] ?? 0);
    const needsReview = Number(text.match(/Needs review\s*—\s*(\d+)/i)?.[1] ?? 0);
    const exception = Number(text.match(/Exception\s*—\s*(\d+)/i)?.[1] ?? 0);
    return { total, matched, needsReview, exception };
  }

  /**
   * Parses the "AR receipts Categories" panel (18-Nov release) into
   * { total, items: { '<label>': n } }, e.g. total 83 with "Identified
   * receipts" 21, "Unapplied Receipts" 29, "UnIdentified with reference" 7.
   */
  async getCategoriesSplit() {
    const text = await this.categoriesPanel.innerText();
    const after = text.split(/AR receipts Categories/i).pop();
    const total = Number(after.match(/(\d[\d,]*)\s*receipts/i)?.[1]?.replace(/,/g, '') ?? NaN);
    const items = {};
    for (const m of after.matchAll(/([A-Za-z][A-Za-z -]*?)\s*—\s*(\d[\d,]*)/g)) items[m[1].trim()] = Number(m[2].replace(/,/g, ''));
    return { total, items };
  }

  /**
   * True while the dashboard still renders the "Match Accuracy" / "Currency
   * exposure" card. Re-confirmed live 2026-10-19 that the card has been
   * removed from the dashboard (absent even with a 365-day range holding 53
   * transactions) — callers treat a null reading as "card removed".
   */
  async hasMatchAccuracyCard() {
    return (await this.matchAccuracyChart.count()) > 0;
  }

  /** Parses the "Match accuracy" donut's percentage value, or null if the card is no longer rendered. */
  async getMatchAccuracyPercent() {
    if (!(await this.hasMatchAccuracyCard())) return null;
    const text = await this.matchAccuracyChart.innerText();
    return Number(text.match(/(\d+)%/)?.[1]);
  }

  /**
   * Parses the "Currency exposure" mini-bars (they live inside the same card
   * as "Match accuracy" — confirmed live 2026-08-19) into a { CCY: amount }
   * map, e.g. { USD: 25805 }. Handles one or more currency rows. Returns
   * null if the card is no longer rendered.
   */
  async getCurrencyExposure() {
    if (!(await this.hasMatchAccuracyCard())) return null;
    const text = await this.matchAccuracyChart.innerText();
    const afterLabel = text.split(/currency exposure/i)[1] || '';
    const lines = afterLabel
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const exposure = {};
    for (let i = 0; i < lines.length - 1; i += 2) {
      const currency = lines[i];
      const amount = Number(lines[i + 1].replace(/,/g, ''));
      if (/^[A-Z]{3}$/.test(currency) && Number.isFinite(amount)) {
        exposure[currency] = amount;
      }
    }
    return exposure;
  }

  /**
   * Reads every HQ receipts grid row's Receipt ID, Amount (numeric) and
   * Currency, using the column order confirmed live 2026-08-19: Receipt ID,
   * Customer Name, Amount, Currency, Category, Match status, Exception, Next action.
   */
  async getHqReceiptsAmounts() {
    const rowCount = await this.hqReceiptsGridRows.count();
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const cells = this.hqReceiptsGridRows.nth(i).locator('td');
      const receiptId = (await cells.nth(0).innerText()).trim();
      const amountText = (await cells.nth(2).innerText()).trim();
      const currency = (await cells.nth(3).innerText()).trim();
      const amount = Number(amountText.replace(currency, '').replace(/,/g, '').trim());
      rows.push({ receiptId, amount, currency });
    }
    return rows;
  }

  async getHqReceiptsColumnHeaders() {
    return this.hqReceiptsGridHeader.locator('th').allInnerTexts();
  }

  /** Reads every HQ receipts grid row into a { <Header Name>: <cell text> } object, keyed by the grid's own live headers. */
  async getHqReceiptsRowsData() {
    const headers = await this.getHqReceiptsColumnHeaders();
    const rowCount = await this.hqReceiptsGridRows.count();
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const cells = await this.hqReceiptsGridRows.nth(i).locator('td').allInnerTexts();
      const rowObj = {};
      headers.forEach((h, idx) => {
        rowObj[h] = (cells[idx] || '').trim();
      });
      rows.push(rowObj);
    }
    return rows;
  }

  async getKpiValue(card) {
    return card.locator('.ant-statistic-content-value').first().innerText();
  }

  async openReceiptRow(rowIndexOrText) {
    const row =
      typeof rowIndexOrText === 'number'
        ? this.hqReceiptsGridRows.nth(rowIndexOrText)
        : this.hqReceiptsGridRows.filter({ hasText: rowIndexOrText }).first();
    await row.click();
    await this.waitForReady();
  }

  async goToFullTracker() {
    await this.fullTrackerButton.click();
    await this.waitForReady();
  }

  async goToReviewExceptions() {
    await this.reviewExceptionsButton.click();
    await this.waitForReady();
  }

  async clickUploadToOracle() {
    await this.uploadToOracleButton.click();
  }

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { DashboardPage };

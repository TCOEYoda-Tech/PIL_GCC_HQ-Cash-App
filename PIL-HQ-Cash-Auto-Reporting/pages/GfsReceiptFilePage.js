const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');
const { captureDownload } = require('../utils/fileUtils');
const { fillDateInput } = require('../utils/dateUtils');

/** Oracle GFS Upload & Audit screen — batch summary, upload lifecycle and template preview. */
class GfsReceiptFilePage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /oracle gfs upload\s*&?\s*audit/i }).first();

    // ---- Date filter ----
    this.fromDateInput = page.locator('input[placeholder="From Date" i], .ant-picker input').nth(0);
    this.toDateInput = page.locator('input[placeholder="To Date" i], .ant-picker input').nth(1);
    this.applyButton = page.getByRole('button', { name: /^apply$/i });

    // ---- Banner + primary action ----
    this.readyForOracleBanner = page.getByText(/ready for oracle gfs/i);
    this.uploadNowButton = page.getByRole('button', { name: /upload now/i });

    // ---- Summary cards ----
    this.summaryCard = (label) => page.locator('.kpi-card, [class*="card"]').filter({ hasText: label });
    this.receiptsReadyCard = this.summaryCard('Receipts Ready');
    this.invoicesSettledCard = this.summaryCard('Invoices Settled');
    this.matchedPercentCard = this.summaryCard('Matched %');
    this.currenciesCard = this.summaryCard('Currencies');
    this.controlAmountCard = this.summaryCard('Control Amount');
    this.batchNumberCard = this.summaryCard('Batch Number');

    // ---- Actions ----
    this.downloadTemplateButton = page.getByRole('button', { name: /download template/i });
    this.exportExcelButton = page.getByRole('button', { name: /export excel/i });
    this.exportPdfButton = page.getByRole('button', { name: /export pdf/i });
    this.viewAuditLogButton = page.getByRole('button', { name: /view audit log/i });

    // ---- Upload Template Preview grid ----
    this.previewGrid = page.locator('table.data-table, .ant-table').first();
    this.previewGridRows = this.previewGrid.locator('tbody tr');
    this.previewGridHeaders = this.previewGrid.locator('thead th');

    // ---- Upload Lifecycle ----
    this.uploadLifecycleSection = page.locator('[class*="lifecycle"], section').filter({ hasText: /upload lifecycle/i }).first();
    this.lifecycleStage = (label) => this.uploadLifecycleSection.getByText(label, { exact: false });
    this.stageBankImported = this.lifecycleStage('Bank Imported');
    this.stageMatched = this.lifecycleStage('Matched');
    this.stageValidated = this.lifecycleStage('Validated');
    this.stageUploaded = this.lifecycleStage('Uploaded');
    this.stageCompleted = this.lifecycleStage('Completed');
  }

  async applyDateFilter(fromDate, toDate) {
    await fillDateInput(this.fromDateInput, fromDate);
    await fillDateInput(this.toDateInput, toDate);
    await this.applyButton.click();
    await this.waitForReady();
  }

  async uploadNow({ confirm = true } = {}) {
    await this.uploadNowButton.click();
    if (confirm) {
      const confirmButton = this.page.getByRole('button', { name: /^(confirm|yes|ok)$/i });
      if (await confirmButton.isVisible().catch(() => false)) {
        await confirmButton.click();
      }
    }
    await this.waitForReady();
  }

  async downloadTemplate() {
    return captureDownload(this.page, () => this.downloadTemplateButton.click());
  }

  async exportExcel() {
    return captureDownload(this.page, () => this.exportExcelButton.click());
  }

  async exportPdf() {
    return captureDownload(this.page, () => this.exportPdfButton.click());
  }

  async viewAuditLog() {
    await this.viewAuditLogButton.click();
    await this.waitForReady();
  }

  async getPreviewColumnHeaders() {
    return this.previewGridHeaders.allInnerTexts();
  }

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }
}

module.exports = { GfsReceiptFilePage };

const { expect } = require('@playwright/test');

/**
 * Outlook Web App compose flow — selectors confirmed live 2026-08-24
 * against outlook.office.com/mail. Compose renders inside an iframe;
 * Playwright's locators pierce it automatically, but role-based accessible-
 * name matching was unreliable for Subject/Message body/Attach (returned 0
 * matches even though the elements are real and visible) — raw attribute
 * locators on aria-label worked reliably instead, so those are used here.
 */
class OwaPage {
  constructor(page) {
    this.page = page;
    this.newMailButton = page.getByRole('button', { name: 'New mail', exact: true });
    this.toField = page.getByLabel('To', { exact: true });
    this.subjectField = page.locator('[aria-label="Subject"]');
    this.bodyField = page.locator('[aria-label="Message body"]').first();
    this.attachButton = page.locator('[aria-label*="Attach" i]').first();
    this.browseThisComputerOption = page.getByText('Browse this computer', { exact: false }).first();
    // getByRole('button', { name: 'Send' }) returned 0 matches live despite
    // the button being real and visible — same accessible-name quirk as
    // Subject/Message body/Attach above. Attribute selector instead.
    this.sendButton = page.locator('[aria-label="Send"]').first();
  }

  async openNewMail() {
    await this.newMailButton.click();
    await this.subjectField.waitFor({ state: 'visible', timeout: 15000 });
  }

  async fillRecipient(email) {
    await this.toField.click();
    await this.page.keyboard.type(email);
    await this.page.waitForTimeout(800);
    await this.page.keyboard.press('Escape'); // dismiss the autocomplete suggestion popup
  }

  /** Adds one or more CC recipients; each address is confirmed with ";" before the next. */
  async fillCc(emails) {
    const field = this.page.getByLabel('Cc', { exact: true });
    await field.click();
    for (const email of [].concat(emails)) {
      await this.page.keyboard.type(email);
      await this.page.waitForTimeout(500);
      await this.page.keyboard.type(';');
      await this.page.waitForTimeout(300);
    }
    // No Escape here: with the suggestion list already closed by ";", Escape
    // closes the compose form and Outlook asks to discard it (seen 2026-10-20).
  }

  async fillSubject(text) {
    await this.subjectField.click();
    await this.page.keyboard.type(text);
  }

  async fillBody(text) {
    await this.bodyField.click();
    await this.page.keyboard.type(text);
  }

  /** Clicks Attach file -> "Browse this computer" and feeds the resulting native file dialog. */
  async attachFile(filePath) {
    await this.attachButton.click();
    await this.browseThisComputerOption.waitFor({ state: 'visible', timeout: 10000 });
    const [fileChooser] = await Promise.all([this.page.waitForEvent('filechooser'), this.browseThisComputerOption.click()]);
    await fileChooser.setFiles(filePath);
  }

  async send() {
    await this.sendButton.click();
  }

  async expectComposeReady() {
    await expect(this.subjectField).toBeVisible({ timeout: 15000 });
  }
}

module.exports = { OwaPage };

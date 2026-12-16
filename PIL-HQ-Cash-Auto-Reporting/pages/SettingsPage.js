const { expect } = require('@playwright/test');
const { BasePage } = require('./BasePage');
const { timeouts } = require('../utils/config');

/**
 * Governance > Settings — configuration cards for the AR module. Real URL
 * /ar/settings. Three cards (Matching rules, Entity scope, Oracle GFS
 * connection) are read-only; "Notifications" has a pencil "Edit
 * notifications" button (confirmed live 2026-08-25) that turns its three
 * rows into live controls: two Ant Design dropdowns for "Customer PIC
 * reminders", one dropdown + a native <input type="time"> for "GM
 * exception digest", and a real role="switch" toggle for "Agency alerts".
 */
class SettingsPage extends BasePage {
  constructor(page) {
    super(page);

    this.pageHeading = page.getByRole('heading', { name: /settings/i }).first();

    this.settingsCard = (label) => page.locator('.ant-card').filter({ hasText: label }).first();
    this.matchingRulesCard = this.settingsCard('Matching rules');
    this.entityScopeCard = this.settingsCard('Entity scope');
    this.oracleGfsConnectionCard = this.settingsCard('Oracle GFS connection');
    this.notificationsCard = this.settingsCard('Notifications');

    // Real row structure (confirmed live 2026-08-25): <span>Label</span><span>Value</span>
    // as siblings — a plain getByText(label) only ever matches the label
    // span itself, never the value next to it.
    const valueOf = (labelLocator) => labelLocator.locator('xpath=following-sibling::*[1]');

    // ---- Matching Rules fields ----
    this.priorityOrderField = valueOf(this.matchingRulesCard.getByText(/priority order/i));
    this.autoApplyThresholdField = valueOf(this.matchingRulesCard.getByText(/auto.apply threshold/i));
    this.currencyVarianceToleranceField = valueOf(this.matchingRulesCard.getByText(/currency variance tolerance/i));
    this.continueOnCurrencyVarianceField = valueOf(this.matchingRulesCard.getByText(/continue on currency variance/i));

    // ---- Entity Scope fields ----
    this.hqPrincipalRow = valueOf(this.entityScopeCard.getByText(/hq \(principal\)/i));
    this.agencyReceiptsRow = valueOf(this.entityScopeCard.getByText(/agency receipts/i));
    this.nonArReceiptsRow = valueOf(this.entityScopeCard.getByText(/non-ar receipts/i));

    // ---- Oracle GFS Connection fields ----
    this.environmentField = valueOf(this.oracleGfsConnectionCard.getByText(/environment/i));
    this.batchCadenceField = valueOf(this.oracleGfsConnectionCard.getByText(/batch cadence/i));
    this.lastSyncField = this.oracleGfsConnectionCard.getByText(/last sync/i);
    this.lastSyncRow = valueOf(this.oracleGfsConnectionCard.getByText('Last sync', { exact: true }));

    // ---- Notifications: read-only summary rows ----
    this.customerPicReminderRow = valueOf(this.notificationsCard.getByText(/customer pic reminder/i));
    this.gmExceptionDigestRow = valueOf(this.notificationsCard.getByText(/gm exception digest/i));
    this.agencyAlertsRow = valueOf(this.notificationsCard.getByText(/agency alerts/i));

    // ---- Notifications: edit mode ----
    this.editNotificationsButton = this.notificationsCard.getByRole('button', { name: 'Edit notifications' });

    this.picReminderRow = this.notificationsCard.getByText('Customer PIC reminders', { exact: true }).locator('xpath=following-sibling::div[1]');
    this.picFrequencySelect = this.picReminderRow.locator('.ant-select').nth(0);
    this.picDaySelect = this.picReminderRow.locator('.ant-select').nth(1);

    this.gmDigestRow = this.notificationsCard.getByText('GM exception digest', { exact: true }).locator('xpath=following-sibling::div[1]');
    this.gmDigestFrequencySelect = this.gmDigestRow.locator('.ant-select').first();
    this.gmDigestTimeInput = this.gmDigestRow.locator('input[type="time"]');

    this.agencyAlertsToggle = this.notificationsCard.getByRole('switch', { name: 'Agency alerts' });

    // ---- Matching rules / Entity scope: Admin edit mode ----
    // Re-confirmed live 2026-10-19 (change requests #2-#4): both cards now
    // have a pencil button that turns the card into inline controls — no
    // dialog, no separate Save/Cancel buttons; clicking the pencil again
    // leaves edit mode.
    this.editMatchingRulesButton = this.matchingRulesCard.getByRole('button', { name: 'Edit matching rules' });
    this.editEntityScopeButton = this.entityScopeCard.getByRole('button', { name: 'Edit entity scope' });
    this.prioritySelect = (n) => this.matchingRulesCard.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: `Priority ${n}` }) });
    this.autoApplyThresholdInput = this.matchingRulesCard.getByRole('spinbutton', { name: 'Auto-apply threshold' });
    this.currencyVarianceToleranceInput = this.matchingRulesCard.getByRole('spinbutton', { name: 'Currency variance tolerance' });
    this.continueOnCurrencyVarianceSwitch = this.matchingRulesCard.getByRole('switch', { name: 'Continue on currency variance' });
    this.hqPrincipalSwitch = this.entityScopeCard.getByRole('switch', { name: 'HQ (Principal)' });
    this.agencyReceiptsSelect = this.entityScopeCard.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Agency receipts' }) });
    this.nonArReceiptsSelect = this.entityScopeCard.locator('.ant-select').filter({ has: page.getByRole('combobox', { name: 'Non-AR receipts' }) });
  }

  /**
   * Clicks a card's pencil and waits for an edit-only control. A click that
   * lands before the page has hydrated is silently ignored (seen live
   * 2026-10-19), so retry once before giving up.
   */
  async openCardEdit(editButton, editOnlyControl) {
    await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await editButton.click();
    if (await editOnlyControl.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) return;
    await editButton.click();
    await editOnlyControl.waitFor({ state: 'visible', timeout: 10000 });
  }

  async openMatchingRulesEdit() {
    await this.openCardEdit(this.editMatchingRulesButton, this.autoApplyThresholdInput);
  }

  async openEntityScopeEdit() {
    await this.openCardEdit(this.editEntityScopeButton, this.hqPrincipalSwitch);
  }

  /** Leaves a card's inline edit mode by clicking its pencil again, then waits for the read-only view to come back. */
  async leaveEdit(editButton, editOnlyControl) {
    await editButton.click();
    await editOnlyControl.waitFor({ state: 'hidden', timeout: 10000 });
    await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  }

  /** Sets an Ant Design InputNumber and commits it (InputNumber commits on blur). */
  async setNumber(spinbutton, value) {
    await spinbutton.fill(String(value));
    await spinbutton.press('Tab');
  }

  async expectLoaded() {
    await expect(this.pageHeading).toBeVisible({ timeout: timeouts.expect });
  }

  async getCardText(cardLocator) {
    return cardLocator.innerText();
  }

  /** Reads a "Label ... Value" row's value from a card's plain innerText (both sit on the same line, value last). */
  async getFieldValue(cardLocator, label) {
    const text = await cardLocator.innerText();
    const line = text.split('\n').find((l) => l.trim().startsWith(label));
    if (!line) return null;
    return line.slice(label.length).trim();
  }

  async openNotificationsEdit() {
    await this.openCardEdit(this.editNotificationsButton, this.agencyAlertsToggle);
  }

  /** Reads an Ant Design Select's current displayed value. */
  async getSelectValue(selectLocator) {
    return (await selectLocator.locator('.ant-select-content').innerText()).trim();
  }

  /**
   * Opens an Ant Design Select and reads its option list plus which index
   * is currently selected. Confirmed live 2026-08-25: two separate issues
   * ruled out text-based matching here —
   *   (1) clicking a specific option div directly was unreliable (these
   *       popups render in a shared portal near the bottom of <body>;
   *       clicks intermittently hit "element is not stable" or got
   *       intercepted by a leftover option from a previous dropdown) —
   *       keyboard navigation (Arrow keys + Enter) sidesteps that
   *       entirely, no floating-popup coordinates involved;
   *   (2) the CLOSED select's displayed text can differ from the OPEN
   *       option list's text (e.g. closed shows "Day 3", but the open
   *       list's options just read "1", "2", "3", …) — comparing the
   *       closed display string against option text silently failed to
   *       find a match and picked the wrong index. `aria-selected` on the
   *       option elements is the reliable, format-independent signal for
   *       "which one is currently active".
   */
  async openSelectAndGetOptions(selectLocator) {
    await selectLocator.click();
    const dropdown = this.page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible', timeout: 5000 });
    // Read the rendered option items, not role="option": Ant Design's hidden
    // accessibility listbox only exposes a window of options around the
    // active one (seen live 2026-10-19: "Priority 1" rendered Invoice/BL/
    // Customer but role=option listed just Invoice/BL).
    const options = dropdown.locator('.ant-select-item-option');
    const texts = (await options.allInnerTexts()).map((t) => t.trim());
    const selectedFlags = await options.evaluateAll((els) => els.map((el) => el.classList.contains('ant-select-item-option-selected')));
    const currentIndex = selectedFlags.findIndex(Boolean);
    return { texts, currentIndex };
  }

  async navigateSelectTo(currentIndex, targetIndex) {
    const steps = targetIndex - currentIndex;
    for (let i = 0; i < Math.abs(steps); i++) {
      await this.page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp');
    }
    await this.page.keyboard.press('Enter');
    // Wait for the popup to actually close before the next select is
    // touched — otherwise a still-closing dropdown can get picked up by
    // the next call's ".ant-select-dropdown:not(hidden)).last()" query.
    await this.page
      .locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')
      .first()
      .waitFor({ state: 'hidden', timeout: 3000 })
      .catch(() => {});
  }

  /** Opens an Ant Design Select and picks the first option whose index isn't the currently-selected one. Returns { from, to }. */
  async changeSelectToADifferentValue(selectLocator) {
    const { texts, currentIndex } = await this.openSelectAndGetOptions(selectLocator);
    const targetIndex = texts.findIndex((_, i) => i !== currentIndex);
    if (targetIndex === -1) {
      await this.page.keyboard.press('Escape');
      throw new Error(`No alternative option found among [${texts.join(', ')}].`);
    }
    await this.navigateSelectTo(currentIndex === -1 ? 0 : currentIndex, targetIndex);
    return { from: currentIndex >= 0 ? texts[currentIndex] : null, to: texts[targetIndex] };
  }

  /**
   * Selects an option on a closed Select, matched by suffix rather than
   * exact equality — the CLOSED display value passed in here (e.g. "Day
   * 3", captured from getSelectValue()) can carry a label prefix the OPEN
   * option list doesn't (e.g. just "3") — see openSelectAndGetOptions's
   * comment above for why this pattern showed up here specifically.
   */
  async selectExactOption(selectLocator, optionText) {
    const { texts, currentIndex } = await this.openSelectAndGetOptions(selectLocator);
    const targetIndex = texts.findIndex((t) => t === optionText || optionText.endsWith(t));
    if (targetIndex === -1) {
      await this.page.keyboard.press('Escape');
      throw new Error(`Option "${optionText}" not found among [${texts.join(', ')}].`);
    }
    await this.navigateSelectTo(currentIndex === -1 ? 0 : currentIndex, targetIndex);
  }

  async setAgencyAlerts(enabled) {
    const isChecked = (await this.agencyAlertsToggle.getAttribute('aria-checked')) === 'true';
    if (isChecked !== enabled) {
      await this.agencyAlertsToggle.click();
    }
  }

  async isAgencyAlertsEnabled() {
    return (await this.agencyAlertsToggle.getAttribute('aria-checked')) === 'true';
  }
}

module.exports = { SettingsPage };

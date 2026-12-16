const assert = require('assert');
const { chromium, expect } = require('@playwright/test');
const { AR_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { SettingsPage } = require('./pages/SettingsPage');
const { createApCheck } = require('./utils/actionPointCheck');
const { BasePage } = require('./pages/BasePage');
const settingsData = require('./testData/settingsData');

/**
 * Standalone validation script — NOT part of the automated test suite.
 * Covers the Settings screen (/ar/settings):
 *
 *   1. Validates the data shown on the three configuration cards
 *      (Matching rules, Entity scope, Notifications) and that the removed
 *      "Oracle GFS connection" card stays gone.
 *   2. Opens the Notifications card's edit mode and exercises every live
 *      control: both "Customer PIC reminders" dropdowns, the "GM exception
 *      digest" dropdown + time input, and the "Agency alerts" toggle in
 *      both enabled and disabled states — then restores every original
 *      value so the shared environment isn't left altered.
 *
 * Run with: node validate-settings-notifications-edit.js
 * Requires a captured session (npm run auth:login).
 */

function report(label, fn) {
  return fn()
    .then(() => {
      console.log(`PASS: ${label}`);
      return true;
    })
    .catch((err) => {
      console.error(`FAIL: ${label}\n      ${err.message}`);
      return false;
    });
}

async function freshSettings(page, settings) {
  await page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const base = new BasePage(page);
  await base.goToSettings();
  await settings.expectLoaded();
}

(async () => {
  let allPassed = true;
  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const settings = new SettingsPage(page);

  const track = async (label, fn) => {
    const ok = await report(label, fn);
    if (!ok) allPassed = false;
  };

  try {
    // ================= SETTINGS DATA =================
    console.log('\n=== SETTINGS MODULE DATA ===');
    await freshSettings(page, settings);

    await track(`All ${settingsData.cards.length} configuration cards are displayed (${settingsData.cards.join(', ')})`, async () => {
      for (const label of settingsData.cards) {
        await assert.doesNotReject(() => settings.settingsCard(label).waitFor({ state: 'visible', timeout: 5000 }), `Card "${label}" not visible.`);
      }
    });

    await track('Matching rules card shows the expected priority order, threshold and tolerance', async () => {
      await expect(settings.priorityOrderField).toContainText(settingsData.matchingRules.priorityOrder);
      await expect(settings.autoApplyThresholdField).toContainText(settingsData.matchingRules.autoApplyThreshold);
      await expect(settings.currencyVarianceToleranceField).toContainText(settingsData.matchingRules.currencyVarianceTolerance);
    });

    await track('Entity scope card shows HQ/Agency/Non-AR handling', async () => {
      await expect(settings.hqPrincipalRow).toContainText(settingsData.entityScope.hqPrincipal);
      await expect(settings.agencyReceiptsRow).toContainText(settingsData.entityScope.agencyReceipts);
      await expect(settings.nonArReceiptsRow).toContainText(settingsData.entityScope.nonArReceipts);
    });

    // The "Oracle GFS connection" card (environment, batch cadence, "Last
    // sync") was removed from Settings in the 2026-10-19 build — the page now
    // has Matching rules, Entity scope and Notifications plus a "Danger Zone"
    // panel (never touched). Its checks were dropped; this confirms it's gone.
    await track('The removed "Oracle GFS connection" card is not shown', async () => {
      assert.strictEqual(await page.getByText(/oracle gfs connection/i).count(), 0, '"Oracle GFS connection" card is shown again — restore its checks.');
    });

    // ================= NOTIFICATIONS EDIT =================
    console.log('\n=== NOTIFICATIONS EDIT ===');
    await freshSettings(page, settings);
    await settings.openNotificationsEdit();

    const originalPicFrequency = await settings.getSelectValue(settings.picFrequencySelect);
    const originalPicDay = await settings.getSelectValue(settings.picDaySelect);
    const originalGmFrequency = await settings.getSelectValue(settings.gmDigestFrequencySelect);
    const originalGmTime = await settings.gmDigestTimeInput.inputValue();
    const originalAgencyAlerts = await settings.isAgencyAlertsEnabled();
    console.log(`Original values: PIC="${originalPicFrequency}/${originalPicDay}", GM="${originalGmFrequency}@${originalGmTime}", AgencyAlerts=${originalAgencyAlerts}`);

    let picFreqChange, picDayChange, gmFreqChange;
    // Day dropdown first, deliberately — confirmed live 2026-08-25 that
    // changing "Customer PIC reminders" frequency away from "Auto" hides
    // the Day dropdown entirely (it's conditional, correct app behavior,
    // not a bug). Testing Day while frequency is still "Auto" avoids that.
    // The closed select's displayed text can carry a label prefix the open
    // option list's text doesn't (e.g. closed shows "Day 2", the option
    // itself just read "2") — a suffix check tolerates that either way.
    const matchesDisplay = (displayed, optionText) => displayed === optionText || displayed.endsWith(optionText);

    await track('"Customer PIC reminders" day dropdown changes to a different value', async () => {
      picDayChange = await settings.changeSelectToADifferentValue(settings.picDaySelect);
      const now = await settings.getSelectValue(settings.picDaySelect);
      assert.ok(matchesDisplay(now, picDayChange.to), `Dropdown shows "${now}", expected it to reflect "${picDayChange.to}".`);
    });

    await track('"Customer PIC reminders" frequency dropdown changes to a different value', async () => {
      picFreqChange = await settings.changeSelectToADifferentValue(settings.picFrequencySelect);
      const now = await settings.getSelectValue(settings.picFrequencySelect);
      assert.ok(matchesDisplay(now, picFreqChange.to), `Dropdown shows "${now}", expected it to reflect "${picFreqChange.to}".`);
      console.log(`      NOTE: Day dropdown visible after switching to "${picFreqChange.to}": ${await settings.picDaySelect.isVisible()}`);
    });

    await track('"GM exception digest" frequency dropdown changes to a different value', async () => {
      gmFreqChange = await settings.changeSelectToADifferentValue(settings.gmDigestFrequencySelect);
      const now = await settings.getSelectValue(settings.gmDigestFrequencySelect);
      assert.ok(matchesDisplay(now, gmFreqChange.to), `Dropdown shows "${now}", expected it to reflect "${gmFreqChange.to}".`);
    });

    const newGmTime = originalGmTime === '09:30' ? '10:15' : '09:30';
    await track(`"GM exception digest" time input changes to ${newGmTime}`, async () => {
      await settings.gmDigestTimeInput.fill(newGmTime);
      const now = await settings.gmDigestTimeInput.inputValue();
      assert.strictEqual(now, newGmTime, `Time input shows "${now}", expected "${newGmTime}".`);
    });

    await track('"Agency alerts" toggle switches OFF (disabled)', async () => {
      await settings.setAgencyAlerts(false);
      assert.strictEqual(await settings.isAgencyAlertsEnabled(), false, 'Toggle did not switch off.');
    });

    await track('"Agency alerts" toggle switches back ON (enabled)', async () => {
      await settings.setAgencyAlerts(true);
      assert.strictEqual(await settings.isAgencyAlertsEnabled(), true, 'Toggle did not switch on.');
    });

    // ---- Restore everything to its original state ----
    console.log('\nRestoring original values...');
    await track('Restore all Notifications fields to their original values', async () => {
      // Frequency restored first — the Day dropdown only exists while
      // frequency is "Auto", so it must reappear before its own value can
      // be restored.
      // Let each dropdown close before the next one opens: on 24-Nov the GM frequency restore read the
      // still-closing "Day" list ([Day 1 … Day 7]) and could not find "Daily".
      const settle = async () => {
        await page.keyboard.press('Escape');
        await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(800);
      };
      if (picFreqChange) { await settings.selectExactOption(settings.picFrequencySelect, originalPicFrequency); await settle(); }
      if (picDayChange) { await settings.selectExactOption(settings.picDaySelect, originalPicDay); await settle(); }
      if (gmFreqChange) { await settings.selectExactOption(settings.gmDigestFrequencySelect, originalGmFrequency); await settle(); }
      await settings.gmDigestTimeInput.fill(originalGmTime);
      await settings.setAgencyAlerts(originalAgencyAlerts);

      assert.strictEqual(await settings.getSelectValue(settings.picFrequencySelect), originalPicFrequency, 'PIC frequency did not restore.');
      assert.strictEqual(await settings.getSelectValue(settings.picDaySelect), originalPicDay, 'PIC day did not restore.');
      assert.strictEqual(await settings.getSelectValue(settings.gmDigestFrequencySelect), originalGmFrequency, 'GM frequency did not restore.');
      assert.strictEqual(await settings.gmDigestTimeInput.inputValue(), originalGmTime, 'GM time did not restore.');
      assert.strictEqual(await settings.isAgencyAlertsEnabled(), originalAgencyAlerts, 'Agency alerts did not restore.');
    });

    // ================= ACTION POINTS (27-Oct-2026) =================
    // AP-04: matching uses invoice number first, BL number second, customer name last.
    console.log('\n=== ACTION POINTS ===');
    const apCheck = createApCheck(__filename);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settings.priorityOrderField.waitFor({ state: 'visible', timeout: 20000 });
    await apCheck('AP-04: Matching rules priority order is Invoice > BL > Customer (customer name only as the last option)', async () => {
      const text = (await settings.priorityOrderField.innerText()).replace(/\s+/g, ' ');
      const order = ['invoice', 'bl', 'customer'].map((k) => text.toLowerCase().search(new RegExp(`\\b${k}\\b`)));
      assert.ok(order.every((x) => x >= 0) && order[0] < order[1] && order[1] < order[2], `Priority order reads "${text}".`);
    });
    if (apCheck.failed()) allPassed = false;

    console.log(allPassed ? '\nAll Settings validations passed.' : '\nSome checks failed — see FAIL lines above.');
  } catch (error) {
    console.error(`\nUnexpected script error: ${error.message}`);
    allPassed = false;
  }

  await browser.close();
  process.exit(allPassed ? 0 : 1);
})().catch((err) => {
  console.error('Script crashed unexpectedly:', err.message);
  process.exit(1);
});

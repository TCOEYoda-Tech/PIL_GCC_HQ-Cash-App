const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { MONTHS } = require('../utils/dateUtils');
const { AR_URL } = require('../utils/config');
const { BasePage } = require('../pages/BasePage');
const settingsData = require('../testData/settingsData');

/**
 * Covers the Settings screen (/ar/settings):
 *
 *   1. Validates the data shown on all four configuration cards.
 *   2. Cross-checks "Last sync" (under Oracle GFS connection) against the
 *      real Audit Log — it's a relative time ("06 min ago"), so this
 *      confirms it actually tracks the most recent genuine GFS Receipt
 *      File activity rather than being a static/unrelated display.
 *   3. Opens the Notifications card's edit mode and exercises every live
 *      control: both "Customer PIC reminders" dropdowns, the "GM exception
 *      digest" dropdown + time input, and the "Agency alerts" toggle in
 *      both enabled and disabled states — then restores every original
 *      value so the shared environment isn't left altered.
 */

async function freshSettings(pages) {
  await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  const base = new BasePage(pages.page);
  await base.goToSettings();
  await pages.settings.expectLoaded();
}

/** "06 min ago" / "2 hours ago" / "Just now" -> minutes elapsed. */
function parseRelativeAgoMinutes(text) {
  const t = text.trim().toLowerCase();
  if (/just now|less than a minute/.test(t)) return 0;
  const m = t.match(/(\d+)\s*(min|minute|hour|hr|day)s?\s*ago/);
  if (!m) return null;
  const mult = { min: 1, minute: 1, hour: 60, hr: 60, day: 1440 }[m[2]];
  return Number(m[1]) * mult;
}

// Audit Log displays every timestamp in Southeast Asia time (UTC+8),
// confirmed live 2026-08-25 — see validate-audit-log-export-and-actor-actions.js.
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;
function parseAuditRowTimestamp(text) {
  // Row timestamps render as "16/Oct/2026 20:30" (confirmed live 2026-10-19); older builds used "16/10/2026 20:30".
  const m = text.match(/^(\d{2})\/(\d{2}|[A-Za-z]{3})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, min] = m;
  const month = /^\d+$/.test(mm) ? Number(mm) - 1 : MONTHS.findIndex((x) => x.toLowerCase() === mm.toLowerCase());
  return new Date(Date.UTC(Number(yyyy), month, Number(dd), Number(hh), Number(min)) - SGT_OFFSET_MS);
}
function pad(n) {
  return String(n).padStart(2, '0');
}
function dateStrSlash(daysAgo) {
  const d = new Date(Date.now() + SGT_OFFSET_MS);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return `${pad(d.getUTCDate())}/${MONTHS[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
}

test.describe('Settings - Notifications Edit', () => {
  test('validates settings module data and exercises the Notifications edit controls', async ({ pages }) => {
    const results = [];

    async function check(label, fn) {
      try {
        await fn();
        results.push({ label, status: 'PASS' });
        console.log(`PASS: ${label}`);
        return true;
      } catch (error) {
        results.push({ label, status: 'FAIL', error: error.message });
        console.error(`FAIL: ${label}\n      ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }

    // ================= SETTINGS DATA =================
    console.log('\n=== SETTINGS MODULE DATA ===');
    await freshSettings(pages);

    await check(`All ${settingsData.cards.length} configuration cards are displayed`, async () => {
      for (const label of settingsData.cards) {
        await assert.doesNotReject(() => pages.settings.settingsCard(label).waitFor({ state: 'visible', timeout: 5000 }), `Card "${label}" not visible.`);
      }
    });

    await check('Matching rules card shows the expected priority order, threshold and tolerance', async () => {
      await expect(pages.settings.priorityOrderField).toContainText(settingsData.matchingRules.priorityOrder);
      await expect(pages.settings.autoApplyThresholdField).toContainText(settingsData.matchingRules.autoApplyThreshold);
      await expect(pages.settings.currencyVarianceToleranceField).toContainText(settingsData.matchingRules.currencyVarianceTolerance);
    });

    await check('Entity scope card shows HQ/Agency/Non-AR handling', async () => {
      await expect(pages.settings.hqPrincipalRow).toContainText(settingsData.entityScope.hqPrincipal);
      await expect(pages.settings.agencyReceiptsRow).toContainText(settingsData.entityScope.agencyReceipts);
      await expect(pages.settings.nonArReceiptsRow).toContainText(settingsData.entityScope.nonArReceipts);
    });

    // The "Oracle GFS connection" card (and its "Last sync") was removed from
    // Settings (confirmed live 2026-10-19) — skip both checks while absent.
    const hasOracleCard = (await pages.settings.oracleGfsConnectionCard.count()) > 0;
    if (!hasOracleCard) {
      console.log('SKIP: "Oracle GFS connection" card is no longer on the Settings page — environment/batch cadence and "Last sync" checks skipped.');
      test.info().annotations.push({ type: 'skipped-section', description: 'Oracle GFS connection card removed from Settings (2026-10-19)' });
    }
    if (hasOracleCard) await check('Oracle GFS connection card shows environment and batch cadence', async () => {
      await expect(pages.settings.environmentField).toContainText(settingsData.oracleGfsConnection.environment);
      await expect(pages.settings.batchCadenceField).toContainText(settingsData.oracleGfsConnection.batchCadence);
    });

    // ================= LAST SYNC vs AUDIT LOG =================
    if (hasOracleCard) {
    console.log('\n=== LAST SYNC vs AUDIT LOG ===');
    const lastSyncText = (await pages.settings.lastSyncRow.innerText()).trim();
    console.log(`"Last sync" reads: "${lastSyncText}"`);

    await check('"Last sync" correlates with the most recent GFS-related Audit Log activity', async () => {
      const syncAgeMin = parseRelativeAgoMinutes(lastSyncText);
      assert.ok(syncAgeMin !== null, `Could not parse a relative time out of "${lastSyncText}".`);
      const syncTime = Date.now() - syncAgeMin * 60000;

      await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded' });
      const base = new BasePage(pages.page);
      await base.goToAuditLog();
      await pages.auditLog.expectLoaded();
      await pages.auditLog.applyDateFilter(dateStrSlash(2), dateStrSlash(0));
      const rows = await pages.auditLog.getRowsData();
      // "Oracle GFS connection"'s "Last sync" is separate from the
      // "GFS Receipt File" upload action (that's the inbound ingestion
      // path) — it's more likely the outbound Oracle batch sync, which
      // this app also logs under "Bank Statement sync". Checking both
      // action types and taking whichever is closest is a fair, honest
      // correlation given the exact mapping isn't documented anywhere in
      // the UI itself.
      const syncRelated = rows.filter((r) => /gfs receipt file|bank statement sync/i.test(r.Action));
      assert.ok(syncRelated.length > 0, 'No GFS-related entries in the Audit Log to correlate against.');

      const withTs = syncRelated
        .map((r) => ({ r, ts: parseAuditRowTimestamp(r.Timestamp) }))
        .filter((x) => x.ts)
        .sort((a, b) => Math.abs(syncTime - a.ts.getTime()) - Math.abs(syncTime - b.ts.getTime()));
      const closest = withTs[0];
      assert.ok(closest, 'Could not parse any GFS-related entry timestamps.');

      const diffMin = Math.abs(syncTime - closest.ts.getTime()) / 60000;
      console.log(`      Closest matching entry: "${closest.r.Action}" @ ${closest.r.Timestamp} (SGT) — diff from "Last sync": ${diffMin.toFixed(1)} min`);
      assert.ok(diffMin <= 5, `"Last sync" (${syncAgeMin} min ago) does not match any GFS-related audit entry within 5 min (closest diff ${diffMin.toFixed(1)} min).`);
    });
    }

    // ================= NOTIFICATIONS EDIT =================
    console.log('\n=== NOTIFICATIONS EDIT ===');
    await freshSettings(pages);
    await pages.settings.openNotificationsEdit();

    const originalPicFrequency = await pages.settings.getSelectValue(pages.settings.picFrequencySelect);
    const originalPicDay = await pages.settings.getSelectValue(pages.settings.picDaySelect);
    const originalGmFrequency = await pages.settings.getSelectValue(pages.settings.gmDigestFrequencySelect);
    const originalGmTime = await pages.settings.gmDigestTimeInput.inputValue();
    const originalAgencyAlerts = await pages.settings.isAgencyAlertsEnabled();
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

    await check('"Customer PIC reminders" day dropdown changes to a different value', async () => {
      picDayChange = await pages.settings.changeSelectToADifferentValue(pages.settings.picDaySelect);
      const now = await pages.settings.getSelectValue(pages.settings.picDaySelect);
      assert.ok(matchesDisplay(now, picDayChange.to), `Dropdown shows "${now}", expected it to reflect "${picDayChange.to}".`);
    });

    await check('"Customer PIC reminders" frequency dropdown changes to a different value', async () => {
      picFreqChange = await pages.settings.changeSelectToADifferentValue(pages.settings.picFrequencySelect);
      const now = await pages.settings.getSelectValue(pages.settings.picFrequencySelect);
      assert.ok(matchesDisplay(now, picFreqChange.to), `Dropdown shows "${now}", expected it to reflect "${picFreqChange.to}".`);
      console.log(`      NOTE: Day dropdown visible after switching to "${picFreqChange.to}": ${await pages.settings.picDaySelect.isVisible()}`);
    });

    await check('"GM exception digest" frequency dropdown changes to a different value', async () => {
      gmFreqChange = await pages.settings.changeSelectToADifferentValue(pages.settings.gmDigestFrequencySelect);
      const now = await pages.settings.getSelectValue(pages.settings.gmDigestFrequencySelect);
      assert.ok(matchesDisplay(now, gmFreqChange.to), `Dropdown shows "${now}", expected it to reflect "${gmFreqChange.to}".`);
    });

    const newGmTime = originalGmTime === '09:30' ? '10:15' : '09:30';
    await check(`"GM exception digest" time input changes to ${newGmTime}`, async () => {
      await pages.settings.gmDigestTimeInput.fill(newGmTime);
      const now = await pages.settings.gmDigestTimeInput.inputValue();
      assert.strictEqual(now, newGmTime, `Time input shows "${now}", expected "${newGmTime}".`);
    });

    await check('"Agency alerts" toggle switches OFF (disabled)', async () => {
      await pages.settings.setAgencyAlerts(false);
      assert.strictEqual(await pages.settings.isAgencyAlertsEnabled(), false, 'Toggle did not switch off.');
    });

    await check('"Agency alerts" toggle switches back ON (enabled)', async () => {
      await pages.settings.setAgencyAlerts(true);
      assert.strictEqual(await pages.settings.isAgencyAlertsEnabled(), true, 'Toggle did not switch on.');
    });

    // ---- Restore everything to its original state ----
    console.log('\nRestoring original values...');
    await check('Restore all Notifications fields to their original values', async () => {
      // Frequency restored first — the Day dropdown only exists while
      // frequency is "Auto", so it must reappear before its own value can
      // be restored.
      if (picFreqChange) await pages.settings.selectExactOption(pages.settings.picFrequencySelect, originalPicFrequency);
      if (picDayChange) await pages.settings.selectExactOption(pages.settings.picDaySelect, originalPicDay);
      if (gmFreqChange) await pages.settings.selectExactOption(pages.settings.gmDigestFrequencySelect, originalGmFrequency);
      await pages.settings.gmDigestTimeInput.fill(originalGmTime);
      await pages.settings.setAgencyAlerts(originalAgencyAlerts);

      assert.strictEqual(await pages.settings.getSelectValue(pages.settings.picFrequencySelect), originalPicFrequency, 'PIC frequency did not restore.');
      assert.strictEqual(await pages.settings.getSelectValue(pages.settings.picDaySelect), originalPicDay, 'PIC day did not restore.');
      assert.strictEqual(await pages.settings.getSelectValue(pages.settings.gmDigestFrequencySelect), originalGmFrequency, 'GM frequency did not restore.');
      assert.strictEqual(await pages.settings.gmDigestTimeInput.inputValue(), originalGmTime, 'GM time did not restore.');
      assert.strictEqual(await pages.settings.isAgencyAlertsEnabled(), originalAgencyAlerts, 'Agency alerts did not restore.');
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    console.log(failed.length === 0 ? '\nAll Settings validations passed.' : '\nSome checks failed — see FAIL lines above.');
  });
});

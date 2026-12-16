const assert = require('assert');
const { test, expect } = require('../testContexts/baseTest');
const { recordKnownDefectFailure, noteKnownDefectPassed } = require('../utils/knownCheckDefect');
const { AR_URL } = require('../utils/config');
const { BasePage } = require('../pages/BasePage');
const logger = require('../utils/logger');

/**
 * Change requests #2, #3, #4 and #7 (2026-10-19 release):
 *
 *   #2 Matching rules are Admin-editable
 *   #3 Entity scope is Admin-editable
 *   #4 Matching priority/order is editable
 *   #7 Customer PIC reminder fires automatically after 3 days
 *
 * Confirmed live 2026-10-19: the "Matching rules" and "Entity scope" cards
 * each have a pencil button ("Edit matching rules" / "Edit entity scope")
 * that turns the card into inline controls — three "Priority 1/2/3"
 * dropdowns, "Auto-apply threshold" and "Currency variance tolerance"
 * number inputs and a "Continue on currency variance" switch; an
 * "HQ (Principal)" switch and "Agency receipts" / "Non-AR receipts"
 * dropdowns. There is no separate Save button: clicking the pencil again
 * leaves edit mode.
 *
 * What this spec does:
 *   1. Reads every displayed value (read-only).
 *   2. Opens each card's edit mode and checks the controls exist, reflect
 *      the displayed values and offer the expected options.
 *   3. Persistence round trip — this REALLY changes the shared dev
 *      environment's matching configuration for a few seconds: priority 1
 *      and 2 swapped, Auto-apply threshold +1, Non-AR receipts handling
 *      changed; leaves edit mode, reloads, asserts the new values stuck,
 *      then restores every original value the same way and asserts the
 *      restore stuck too. The restore runs in a finally block so a failed
 *      assertion never leaves the environment altered.
 *   4. #7: Customer PIC reminders reads "Auto · Day 3".
 *
 * Set SETTINGS_EDIT_READONLY=1 to skip step 3 (no changes made).
 */

const READ_ONLY = /^(1|true)$/i.test(process.env.SETTINGS_EDIT_READONLY || '');

async function freshSettings(pages) {
  await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const base = new BasePage(pages.page);
  await base.goToSettings();
  await pages.settings.expectLoaded();
}

/** "Invoice > BL > Customer" -> ['Invoice', 'BL', 'Customer'] */
function parsePriority(text) {
  return String(text || '')
    .split('>')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** "≥ 90%" / "± 2.0%" -> 90 / 2 */
function parsePercent(text) {
  const n = Number(String(text || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads a read-only "Label / Value" row from a card. The card's innerText
 * puts the label and its value on separate lines (confirmed live
 * 2026-10-19), so take the first non-empty line after the label — falling
 * back to the remainder of the label's own line for a same-line layout.
 */
async function readField(cardLocator, label) {
  const lines = (await cardLocator.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith(label));
  if (i < 0) return null;
  const sameLine = lines[i].slice(label.length).trim();
  return sameLine || lines[i + 1] || null;
}

async function readDisplayed(settings) {
  return {
    priority: parsePriority(await readField(settings.matchingRulesCard, 'Priority order')),
    threshold: parsePercent(await readField(settings.matchingRulesCard, 'Auto-apply threshold')),
    tolerance: parsePercent(await readField(settings.matchingRulesCard, 'Currency variance tolerance')),
    continueOnVariance: await readField(settings.matchingRulesCard, 'Continue on currency variance'),
    hqPrincipal: await readField(settings.entityScopeCard, 'HQ (Principal)'),
    agencyReceipts: await readField(settings.entityScopeCard, 'Agency receipts'),
    nonArReceipts: await readField(settings.entityScopeCard, 'Non-AR receipts'),
    picReminders: await readField(settings.notificationsCard, 'Customer PIC reminders'),
  };
}

test.describe('Settings - Admin-editable Matching Rules, Entity Scope and Priority', () => {
  test('validates matching rules, entity scope and priority order are editable and persist', async ({ pages }) => {
    const results = [];
    async function check(label, fn) {
      try {
        await fn();
        results.push({ label, status: 'PASS' });
        noteKnownDefectPassed(test.info(), label);
        logger.info(`PASS: ${label}`);
        return true;
      } catch (error) {
        if (recordKnownDefectFailure(test.info(), label)) {
          results.push({ label, status: 'KNOWN DEFECT', error: error.message });
          logger.warn(`KNOWN DEFECT: ${label} -> ${error.message}`);
          return false;
        }
        results.push({ label, status: 'FAIL', error: error.message });
        logger.error(`FAIL: ${label} -> ${error.message}`);
        expect.soft(error.message, label).toBe(undefined);
        return false;
      }
    }
    const settings = pages.settings;

    // ================= 1. DISPLAYED VALUES =================
    logger.step('Reading displayed settings');
    await freshSettings(pages);
    const original = await readDisplayed(settings);
    logger.info(`Displayed: ${JSON.stringify(original)}`);

    await check('Matching rules shows a 3-step priority order', () => {
      assert.strictEqual(original.priority.length, 3, `Priority order reads ${JSON.stringify(original.priority)}.`);
    });

    // ================= #7 AUTO REMINDER AFTER 3 DAYS =================
    await check('#7 Customer PIC reminders is automatic after 3 days ("Auto · Day 3")', () => {
      assert.ok(/auto/i.test(original.picReminders || '') && /day\s*3\b/i.test(original.picReminders || ''), `Customer PIC reminders reads "${original.picReminders}".`);
    });

    // ================= 2. EDIT MODE CONTROLS =================
    logger.step('#2 / #4 Matching rules edit mode');
    let priorityOptions = [];
    await check('#2 "Edit matching rules" opens inline edit controls', async () => {
      await settings.openMatchingRulesEdit();
      for (const n of [1, 2, 3]) await settings.prioritySelect(n).waitFor({ state: 'visible', timeout: 5000 });
      await settings.currencyVarianceToleranceInput.waitFor({ state: 'visible', timeout: 5000 });
      await settings.continueOnCurrencyVarianceSwitch.waitFor({ state: 'visible', timeout: 5000 });
    });

    await check('#4 Priority 1/2/3 dropdowns reflect the displayed order', async () => {
      const shown = [];
      for (const n of [1, 2, 3]) shown.push(await settings.getSelectValue(settings.prioritySelect(n)));
      assert.deepStrictEqual(shown, original.priority, `Edit mode shows ${JSON.stringify(shown)}, view showed ${JSON.stringify(original.priority)}.`);
    });

    await check('#4 Each priority dropdown offers Invoice, BL and Customer', async () => {
      const { texts } = await settings.openSelectAndGetOptions(settings.prioritySelect(1));
      await pages.page.keyboard.press('Escape');
      priorityOptions = texts;
      for (const want of ['Invoice', 'BL', 'Customer']) {
        assert.ok(texts.some((t) => t.toLowerCase() === want.toLowerCase()), `Priority options ${JSON.stringify(texts)} lack "${want}".`);
      }
    });

    await check('#2 Threshold / tolerance inputs and variance switch reflect the displayed values', async () => {
      assert.strictEqual(Number(await settings.autoApplyThresholdInput.inputValue()), original.threshold, 'Auto-apply threshold differs from the view.');
      assert.strictEqual(Number(await settings.currencyVarianceToleranceInput.inputValue()), original.tolerance, 'Currency variance tolerance differs from the view.');
      const on = (await settings.continueOnCurrencyVarianceSwitch.getAttribute('aria-checked')) === 'true';
      assert.strictEqual(on, /enabled/i.test(original.continueOnVariance || ''), `Switch is ${on ? 'on' : 'off'}, view shows "${original.continueOnVariance}".`);
    });

    await settings.leaveEdit(settings.editMatchingRulesButton, settings.autoApplyThresholdInput).catch(() => {});

    logger.step('#3 Entity scope edit mode');
    let nonArOptions = [];
    await check('#3 "Edit entity scope" opens inline edit controls', async () => {
      await settings.openEntityScopeEdit();
      await settings.agencyReceiptsSelect.waitFor({ state: 'visible', timeout: 5000 });
      await settings.nonArReceiptsSelect.waitFor({ state: 'visible', timeout: 5000 });
    });

    await check('#3 Entity scope controls reflect the displayed values', async () => {
      const hqOn = (await settings.hqPrincipalSwitch.getAttribute('aria-checked')) === 'true';
      assert.strictEqual(hqOn, /included/i.test(original.hqPrincipal || ''), `HQ switch is ${hqOn ? 'on' : 'off'}, view shows "${original.hqPrincipal}".`);
      assert.strictEqual(await settings.getSelectValue(settings.agencyReceiptsSelect), original.agencyReceipts, 'Agency receipts differs from the view.');
      assert.strictEqual(await settings.getSelectValue(settings.nonArReceiptsSelect), original.nonArReceipts, 'Non-AR receipts differs from the view.');
    });

    await check('#3 Non-AR receipts dropdown offers more than one handling option', async () => {
      const { texts } = await settings.openSelectAndGetOptions(settings.nonArReceiptsSelect);
      await pages.page.keyboard.press('Escape');
      nonArOptions = texts;
      logger.info(`Non-AR receipts options: ${JSON.stringify(texts)}`);
      assert.ok(texts.length > 1, `Only ${JSON.stringify(texts)} offered.`);
    });

    await settings.leaveEdit(settings.editEntityScopeButton, settings.hqPrincipalSwitch).catch(() => {});

    // ================= 3. PERSISTENCE ROUND TRIP =================
    if (READ_ONLY) {
      logger.info('SKIP: SETTINGS_EDIT_READONLY is set — persistence round trip not run, nothing changed.');
    } else {
      const newPriority = [original.priority[1], original.priority[0], original.priority[2]];
      const newThreshold = original.threshold >= 99 ? original.threshold - 1 : original.threshold + 1;
      const newNonAr = nonArOptions.find((o) => o !== original.nonArReceipts);

      async function applyMatchingRules(priority, threshold) {
        await freshSettings(pages);
        await settings.openMatchingRulesEdit();
        // Setting Priority 1 first can make the app swap the old holder into
        // its slot; re-check and set each slot in order until all three match.
        for (let pass = 0; pass < 2; pass++) {
          for (const n of [1, 2, 3]) {
            const current = await settings.getSelectValue(settings.prioritySelect(n));
            if (current !== priority[n - 1]) await settings.selectExactOption(settings.prioritySelect(n), priority[n - 1]);
          }
        }
        await settings.setNumber(settings.autoApplyThresholdInput, threshold);
        await settings.leaveEdit(settings.editMatchingRulesButton, settings.autoApplyThresholdInput);
      }
      async function applyNonAr(value) {
        await freshSettings(pages);
        await settings.openEntityScopeEdit();
        await settings.selectExactOption(settings.nonArReceiptsSelect, value);
        await settings.leaveEdit(settings.editEntityScopeButton, settings.hqPrincipalSwitch);
      }

      try {
        logger.step(`#2/#4 Persist: priority ${JSON.stringify(newPriority)}, threshold ${newThreshold}`);
        await check(`#4 Priority order change to "${newPriority.join(' > ')}" persists after leaving edit mode and reloading`, async () => {
          await applyMatchingRules(newPriority, newThreshold);
          await freshSettings(pages);
          const now = await readDisplayed(settings);
          assert.deepStrictEqual(now.priority, newPriority, `After reload the priority reads ${JSON.stringify(now.priority)}.`);
        });
        await check(`#2 Auto-apply threshold change to ${newThreshold}% persists after reloading`, async () => {
          const now = await readDisplayed(settings);
          assert.strictEqual(now.threshold, newThreshold, `After reload the threshold reads ${now.threshold}.`);
        });

        if (newNonAr) {
          logger.step(`#3 Persist: Non-AR receipts -> "${newNonAr}"`);
          await check(`#3 Non-AR receipts change to "${newNonAr}" persists after reloading`, async () => {
            await applyNonAr(newNonAr);
            await freshSettings(pages);
            const now = await readDisplayed(settings);
            assert.strictEqual(now.nonArReceipts, newNonAr, `After reload Non-AR receipts reads "${now.nonArReceipts}".`);
          });
        }
      } finally {
        logger.step('Restoring original matching rules and entity scope');
        await check('Original priority order and threshold restored (verified after reload)', async () => {
          await applyMatchingRules(original.priority, original.threshold);
          await freshSettings(pages);
          const now = await readDisplayed(settings);
          assert.deepStrictEqual(now.priority, original.priority, `Priority reads ${JSON.stringify(now.priority)} after restore.`);
          assert.strictEqual(now.threshold, original.threshold, `Threshold reads ${now.threshold} after restore.`);
        });
        if (newNonAr) {
          await check(`Original Non-AR receipts "${original.nonArReceipts}" restored (verified after reload)`, async () => {
            await applyNonAr(original.nonArReceipts);
            await freshSettings(pages);
            const now = await readDisplayed(settings);
            assert.strictEqual(now.nonArReceipts, original.nonArReceipts, `Non-AR receipts reads "${now.nonArReceipts}" after restore.`);
          });
        }
        const finalState = await readDisplayed(settings).catch(() => null);
        logger.info(`Final displayed settings: ${JSON.stringify(finalState)}`);
      }
    }

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
  });
});

const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { AR_URL } = require('../utils/config');
const { BasePage } = require('../pages/BasePage');
const settingsData = require('../testData/settingsData');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));

/**
 * Screen-wise suite — Settings (workbook sheet "Settings", TC-SET-001..010).
 *
 * Confirmed live 2026-10-19: three cards — Matching rules, Entity scope,
 * Notifications — each with an inline-edit pencil (no Save button; the
 * pencil again leaves edit mode and shows an "… updated." toast), plus a
 * "Danger Zone — Dev Only / Clear Database" panel that is NEVER touched.
 * The "Oracle GFS connection" card was removed. Leaving edit mode updates
 * the card on screen but sends no save request — values revert on reload.
 *
 * Tests that change values restore them (and verify after a reload).
 *
 * Re-confirmed live 2026-11-30: Matching rules, Entity scope, Notifications,
 * Manage Accounts (Account Number / Account Name grid, Add / Edit / Remove),
 * Pre Declaration Form (Send Pre Declaration Form), Danger Zone.
 */

async function openSettings(pages) {
  // Open by URL: the left-nav click intermittently timed out (2026-10-20 run).
  await pages.page.goto(`${AR_URL}/settings`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pages.settings.expectLoaded();
  await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
}

/** Label and value sit on separate lines in a card's innerText. */
async function field(card, label) {
  const lines = (await card.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith(label));
  if (i < 0) return null;
  return lines[i].slice(label.length).trim() || lines[i + 1] || null;
}

async function notificationsSummary(pages) {
  const c = pages.settings.notificationsCard;
  return { pic: await field(c, 'Customer PIC reminders'), gm: await field(c, 'GM exception digest'), agency: await field(c, 'Agency alerts') };
}


test.describe('HQ Cash - Settings', () => {
  let original = null;

  test.afterAll(async ({ browser }) => {
    // Safety net: a reload discards unsaved edit-mode changes; confirm the
    // read-only summary is back to what this suite first saw.
    if (!original) return;
    const ctx = await browser.newContext({ storageState: require('../utils/config').STORAGE_STATE_PATH });
    try {
      const { TestContext } = require('../testContexts/testContext');
      const pages = new TestContext(await ctx.newPage());
      await openSettings(pages);
      const now = await notificationsSummary(pages);
      if (JSON.stringify(now) !== JSON.stringify(original)) console.error(`Settings differ from the start of the suite: ${JSON.stringify(now)} vs ${JSON.stringify(original)}`);
    } finally {
      await ctx.close();
    }
  });

  caseTest('Settings|TC-SET-001', async ({ pages }) => {
    await openSettings(pages);
    original = await notificationsSummary(pages);
    const c = pages.settings.matchingRulesCard;
    const m = settingsData.matchingRules;
    assert.strictEqual(await field(c, 'Priority order'), m.priorityOrder);
    assert.strictEqual(await field(c, 'Auto-apply threshold'), m.autoApplyThreshold);
    assert.strictEqual(await field(c, 'Currency variance tolerance'), m.currencyVarianceTolerance);
    assert.strictEqual(await field(c, 'Continue on currency variance'), m.continueOnCurrencyVariance);
  });

  caseTest('Settings|TC-SET-002', async ({ pages }) => {
    await openSettings(pages);
    const c = pages.settings.entityScopeCard;
    const e = settingsData.entityScope;
    assert.strictEqual(await field(c, 'HQ (Principal)'), e.hqPrincipal);
    assert.strictEqual(await field(c, 'Agency receipts'), e.agencyReceipts);
    assert.strictEqual(await field(c, 'Non-AR receipts'), e.nonArReceipts);
  });

  caseSkip('Settings|TC-SET-003', 'The "Oracle GFS connection" card (Environment / Batch cadence / Last sync) was removed from Settings in the 2026-10-19 release.');

  caseTest('Settings|TC-SET-004', async ({ pages }) => {
    await openSettings(pages);
    await pages.settings.openNotificationsEdit();
    await pages.settings.setAgencyAlerts(true);
    assert.ok(await pages.settings.isAgencyAlertsEnabled(), 'Agency alerts did not switch on.');
    await pages.settings.leaveEdit(pages.settings.editNotificationsButton, pages.settings.agencyAlertsToggle);
    await new BasePage(pages.page).goToDashboard();
    await new BasePage(pages.page).goToSettings();
    await pages.settings.expectLoaded();
    assert.match(await field(pages.settings.notificationsCard, 'Agency alerts'), /enabled/i, 'Agency alerts is not "Enabled" after navigating away and back.');
  });

  caseSkip('Settings|TC-SET-005', 'Needs an agency-receipt exception/digest event and access to the notification mailbox to prove no email is sent.');

  caseTest('Settings|TC-SET-006', async ({ pages }) => {
    await openSettings(pages);
    await new BasePage(pages.page).goToDashboard();
    await new BasePage(pages.page).goToSettings();
    const pic = await field(pages.settings.notificationsCard, 'Customer PIC reminders');
    assert.ok(/auto/i.test(pic) && /day\s*3/i.test(pic), `Customer PIC reminders reads "${pic}" after navigating away and back.`);
  });

  caseTest('Settings|TC-SET-007', async ({ pages }) => {
    await openSettings(pages);
    await new BasePage(pages.page).goToDashboard();
    await new BasePage(pages.page).goToSettings();
    const gm = await field(pages.settings.notificationsCard, 'GM exception digest');
    assert.ok(/daily/i.test(gm) && /08:00|8\s*am/i.test(gm), `GM exception digest reads "${gm}" after navigating away and back.`);
  });

  caseTest('Settings|TC-SET-008', async ({ pages }) => {
    const s = pages.settings;
    await openSettings(pages);
    const before = { threshold: await field(s.matchingRulesCard, 'Auto-apply threshold'), pic: await field(s.notificationsCard, 'Customer PIC reminders') };
    try {
      await s.openMatchingRulesEdit();
      const thr = Number(await s.autoApplyThresholdInput.inputValue());
      await s.setNumber(s.autoApplyThresholdInput, thr >= 99 ? thr - 1 : thr + 1);
      await s.leaveEdit(s.editMatchingRulesButton, s.autoApplyThresholdInput);
      await s.openNotificationsEdit();
      await s.changeSelectToADifferentValue(s.picDaySelect);
      await s.leaveEdit(s.editNotificationsButton, s.agencyAlertsToggle);
      const shown = { threshold: await field(s.matchingRulesCard, 'Auto-apply threshold'), pic: await field(s.notificationsCard, 'Customer PIC reminders') };
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
      await s.expectLoaded();
      await pages.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      const after = { threshold: await field(s.matchingRulesCard, 'Auto-apply threshold'), pic: await field(s.notificationsCard, 'Customer PIC reminders') };
      assert.notDeepStrictEqual(shown, before, 'The edits did not even show on screen.');
      assert.deepStrictEqual(after, shown, `Edits did not persist after reload: showed ${JSON.stringify(shown)}, reload shows ${JSON.stringify(after)}.`);
    } finally {
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
      await s.expectLoaded();
      const now = { threshold: await field(s.matchingRulesCard, 'Auto-apply threshold'), pic: await field(s.notificationsCard, 'Customer PIC reminders') };
      if (JSON.stringify(now) !== JSON.stringify(before)) {
        // Persisted after all — put the originals back.
        await s.openMatchingRulesEdit();
        await s.setNumber(s.autoApplyThresholdInput, Number(String(before.threshold).replace(/[^\d.]/g, '')));
        await s.leaveEdit(s.editMatchingRulesButton, s.autoApplyThresholdInput);
        await s.openNotificationsEdit();
        await s.selectExactOption(s.picDaySelect, before.pic.match(/day\s*\d/i)[0].replace(/day\s*/i, 'Day '));
        await s.leaveEdit(s.editNotificationsButton, s.agencyAlertsToggle);
      }
    }
  });

  caseSkip('Settings|TC-SET-009', 'The "Oracle GFS connection" card and its "Last sync" value were removed from Settings in the 2026-10-19 release.');

  caseTest('Settings|TC-SET-010', async ({ pages }) => {
    const s = pages.settings;
    await openSettings(pages);
    const before = await field(s.matchingRulesCard, 'Currency variance tolerance');
    try {
      await s.openMatchingRulesEdit();
      const results = [];
      for (const bad of ['abc', '-5']) {
        await s.currencyVarianceToleranceInput.fill(bad);
        await s.currencyVarianceToleranceInput.press('Tab');
        const value = await s.currencyVarianceToleranceInput.inputValue();
        const error = (await pages.page.locator('.ant-form-item-explain-error, .ant-message-error').count()) > 0;
        const n = Number(value);
        results.push({ bad, value, ok: error || (value !== bad && Number.isFinite(n) && n >= 0) });
      }
      const accepted = results.filter((r) => !r.ok);
      assert.strictEqual(accepted.length, 0, `Invalid tolerance kept: ${accepted.map((r) => `"${r.bad}" -> "${r.value}"`).join('; ')}`);
    } finally {
      await pages.page.reload({ waitUntil: 'domcontentloaded' });
      await s.expectLoaded();
      assert.strictEqual(await field(s.matchingRulesCard, 'Currency variance tolerance'), before, 'Tolerance changed after reload.');
    }
  });

  // Read only: Add / Edit / Remove change the account list, so they are checked for presence only.
  caseTest('Settings|CR-SET-001', async ({ pages }) => {
    await openSettings(pages);
    const card = pages.settings.settingsCard('Manage Accounts');
    assert.strictEqual(await card.count(), 1, 'No "Manage Accounts" section in Settings.');
    const headers = (await card.locator('thead th').allInnerTexts()).map((h) => h.trim()).filter(Boolean);
    for (const h of ['Account Number', 'Account Name']) assert.ok(headers.includes(h), `Manage Accounts has no "${h}" column (${headers.join(' | ')}).`);
    // Accessible names are "Add account" etc. (aria-label), the visible text "Add".
    for (const b of ['Add', 'Edit', 'Remove']) assert.ok(await card.getByRole('button', { name: new RegExp(`^${b}( account)?$`, 'i') }).count() || await card.locator('button').filter({ hasText: new RegExp(`^${b}$`) }).count(), `Manage Accounts has no "${b}" button.`);
    assert.ok(await pages.page.getByText('Pre Declaration Form', { exact: true }).count(), 'No "Pre Declaration Form" section in Settings.');
  });
});

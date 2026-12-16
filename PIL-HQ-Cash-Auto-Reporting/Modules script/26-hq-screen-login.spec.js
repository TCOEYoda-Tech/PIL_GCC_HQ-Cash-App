const assert = require('assert');
const { test } = require('../testContexts/baseTest');
const { BASE_URL, AR_URL } = require('../utils/config');
const { bindCases } = require('../utils/testCase');
const { caseTest, caseSkip, caseIrreversible } = bindCases(test, (title, body) => test(title, body));

/**
 * Screen-wise suite — Login (workbook sheet "Login", TC-LOG-001..010).
 *
 * Confirmed live 2026-10-19: unauthenticated visits land on /sign-in, a
 * marketing card with a single "Sign in with Microsoft" link
 * (/api/auth/sign-in) and no credential inputs; the signed-in shell has an
 * "Account menu" button (name, email, role, Sign out) and Reference data
 * lives at /admin (Users / Roles tables).
 *
 * Signing out is irreversible for the run (it ends the shared captured
 * session every other spec uses), and failed / unprovisioned SSO logins
 * need extra accounts at the Microsoft IdP — those cases are skipped with
 * the reason recorded.
 */


test.describe('HQ Cash - Login', () => {
  caseTest('Login|TC-LOG-001', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const page = await ctx.newPage();
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForURL(/\/sign-in/, { timeout: 30000 });
      const signIn = page.getByRole('link', { name: /sign in with microsoft/i });
      await signIn.waitFor({ state: 'visible', timeout: 20000 });
      assert.match((await signIn.getAttribute('href')) || '', /\/api\/auth\/sign-in/, 'Sign-in link does not point at the SSO endpoint.');
      assert.strictEqual(await page.locator('input:visible').count(), 0, 'Sign-in page renders input fields.');
      assert.strictEqual(await page.locator('input[type="password"]').count(), 0, 'Sign-in page has a password field.');
      assert.ok((await page.locator('img[alt*="Pacific International Lines" i]').count()) > 0, 'PIL logo not shown on the sign-in page.');
    } finally {
      await ctx.close();
    }
  });

  caseTest('Login|TC-LOG-002', async ({ pages }) => {
    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.dashboard.expectLoaded();
    assert.ok(!/\/sign-in/.test(pages.page.url()), `Landed on ${pages.page.url()} instead of the app.`);
    const account = pages.page.getByRole('button', { name: 'Account menu' });
    await account.waitFor({ state: 'visible', timeout: 20000 });
    assert.ok((await account.innerText()).trim().length > 0, 'Profile chip shows no initials/name.');
    for (const item of ['Dashboard', 'Cash Inflow Tracker', 'Exceptions', 'Settings']) {
      assert.ok(await pages.page.locator('.ant-menu-item, aside a').filter({ hasText: item }).first().isVisible(), `Left nav item "${item}" not visible.`);
    }
  });

  caseTest('Login|TC-LOG-003', async ({ pages }) => {
    await pages.page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    assert.ok(!/\/sign-in/.test(pages.page.url()), `An active session was sent to the sign-in page (${pages.page.url()}).`);
    assert.strictEqual(await pages.page.locator('input[type="password"]').count(), 0, 'A credential prompt was shown despite an active session.');
  });

  caseSkip('Login|TC-LOG-004', 'Needs the browser left idle for the configured session timeout — not practical inside a scheduled run.');

  caseTest('Login|TC-LOG-005', async ({ pages }) => {
    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.dashboard.expectLoaded();
    const account = pages.page.getByRole('button', { name: 'Account menu' });
    const chipText = (await account.innerText()).replace(/\s+/g, ' ').trim();
    assert.ok(/user|admin|finance|cash/i.test(chipText), `Profile chip "${chipText}" shows no role.`);
    await account.click();
    const menu = pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last();
    await menu.waitFor({ state: 'visible', timeout: 10000 });
    const menuText = await menu.innerText();
    await pages.page.keyboard.press('Escape');
    assert.ok(/@/.test(menuText), `Account menu shows no email: "${menuText}".`);
    assert.ok(/sign out/i.test(menuText), 'Account menu has no "Sign out".');
  });

  caseIrreversible('Login|TC-LOG-006', 'signs the shared captured session out for every later spec', async ({ pages }) => {
    await pages.page.goto(AR_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pages.page.getByRole('button', { name: 'Account menu' }).click();
    await pages.page.locator('.ant-dropdown:not(.ant-dropdown-hidden)').last().getByText(/sign out/i).click();
    await pages.page.waitForURL(/\/sign-in/, { timeout: 30000 });
    await pages.page.goBack().catch(() => {});
    await pages.page.waitForTimeout(2000);
    assert.ok(/\/sign-in/.test(pages.page.url()) || (await pages.page.getByRole('link', { name: /sign in with microsoft/i }).count()) > 0, 'Back rendered an authenticated screen after sign-out.');
  }, 'HQ_ALLOW_SIGNOUT');

  caseTest('Login|TC-LOG-007', async ({ pages }) => {
    await pages.page.goto(BASE_URL.replace(/\/$/, '') + '/admin', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const body = pages.page.locator('main, .ant-layout-content').first();
    await body.getByText(/roles\s*\(\d+\)/i).first().waitFor({ state: 'visible', timeout: 30000 });
    const text = await body.innerText();
    assert.match(text, /users\s*\(\d+\)/i, 'Reference data shows no Users list.');
    assert.match(text, /deny-by-default/i, 'Reference data does not state the role/permission model.');
    assert.ok((await pages.page.locator('.ant-table-tbody tr.ant-table-row').count()) > 0, 'No users/roles rows listed.');
  });

  caseSkip('Login|TC-LOG-008', 'Requires entering invalid credentials at the Microsoft identity provider — not automated against the corporate tenant.');
  caseSkip('Login|TC-LOG-009', 'Requires a second, unprovisioned PIL account at the identity provider.');
  caseSkip('Login|TC-LOG-010', 'Requires waiting for a real token expiry mid-session.');
});

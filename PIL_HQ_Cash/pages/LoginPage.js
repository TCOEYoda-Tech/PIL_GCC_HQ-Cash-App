const { expect } = require('@playwright/test');
const { BASE_URL, SIGN_IN_PATH, timeouts } = require('../utils/config');

/**
 * The real sign-in screen at {baseUrl}/sign-in authenticates exclusively via
 * "Sign in with your PIL Microsoft account" (Azure AD SSO) — there is no
 * in-app username/password form. Because of that:
 *  - `signInWithMicrosoft()` only starts the redirect; completing the actual
 *    Microsoft credential/MFA challenge is out of scope for a scripted POM
 *    and is handled once by utils/authSetup.js (see testContexts/authFixtures.js).
 *  - Everyday specs should never need this page — they run already
 *    authenticated via the reusable storageState.
 */
class LoginPage {
  constructor(page) {
    this.page = page;
    this.welcomeHeading = page.getByRole('heading', { name: /welcome to\s*gcc touchless/i });
    this.signInHeading = page.getByRole('heading', { name: /^sign in$/i });
    this.signInWithMicrosoftButton = page.getByRole('link', { name: /sign in with microsoft/i });
    this.copyrightFooter = page.getByText(/pacific international lines/i);
  }

  async goto() {
    await this.page.goto(`${BASE_URL}${SIGN_IN_PATH}`, { waitUntil: 'domcontentloaded' });
  }

  async expectLoaded() {
    await expect(this.welcomeHeading).toBeVisible({ timeout: timeouts.expect });
    await expect(this.signInWithMicrosoftButton).toBeVisible({ timeout: timeouts.expect });
  }

  async signInWithMicrosoft() {
    await this.signInWithMicrosoftButton.click();
  }

  async isOnSignInPage() {
    return new URL(this.page.url()).pathname.startsWith(SIGN_IN_PATH);
  }
}

module.exports = { LoginPage };

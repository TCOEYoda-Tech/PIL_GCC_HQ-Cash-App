const fs = require('fs');
const path = require('path');

/**
 * Converts the Playwright-captured session (testContexts/storageState.json,
 * produced by "npm run auth:login") into a Cookie header k6 can send on
 * every request — k6 is a pure HTTP load generator with no browser/JS
 * engine, so it cannot complete an interactive Azure AD sign-in itself.
 *
 * Unlike a ROPC (Resource Owner Password Credentials) approach — sending a
 * username/password directly to Azure AD's token endpoint, which the
 * reference "PIL Auditing Tool" report used and which produced a ~5-6%
 * http_req_failed rate because the tenant partially blocks it — this reuses
 * the app's own already-established session cookie (gcc_session) and never
 * talks to Azure AD at all. That's both simpler and, since the cookie is
 * known-valid (it's the same one the browser is using), should not produce
 * auth-related errors of its own.
 *
 * Run with: node "Load and Performance test/extract-k6-session.js"
 * Requires a fresh captured session (npm run auth:login) — the session
 * cookie is short-lived (about a week), so re-run this after every fresh
 * login, before running the k6 scenarios.
 */
const STORAGE_STATE_PATH = path.resolve(__dirname, '..', 'testContexts', 'storageState.json');
const OUT_PATH = path.resolve(__dirname, 'k6', 'config', 'session.json');

function main() {
  if (!fs.existsSync(STORAGE_STATE_PATH)) {
    console.error(`No captured session found at ${STORAGE_STATE_PATH}. Run "npm run auth:login" first.`);
    process.exit(1);
  }

  const state = JSON.parse(fs.readFileSync(STORAGE_STATE_PATH, 'utf8'));
  const appDomain = 'gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io';
  const appCookies = state.cookies.filter((c) => c.domain === appDomain || c.domain === `.${appDomain}`);

  if (appCookies.length === 0) {
    console.error(`No cookies found for ${appDomain} in the captured session.`);
    process.exit(1);
  }

  const sessionCookie = appCookies.find((c) => c.name === 'gcc_session');
  if (!sessionCookie) {
    console.error(`No "gcc_session" cookie found — the captured session may be from a different/older app version.`);
    process.exit(1);
  }

  const now = Date.now() / 1000;
  const expiresIn = sessionCookie.expires > 0 ? sessionCookie.expires - now : null;
  if (expiresIn !== null && expiresIn < 0) {
    console.error(`"gcc_session" cookie already expired (${new Date(sessionCookie.expires * 1000).toISOString()}). Run "npm run auth:login" again.`);
    process.exit(1);
  }

  const cookieHeader = appCookies.map((c) => `${c.name}=${c.value}`).join('; ');

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(
    OUT_PATH,
    JSON.stringify(
      {
        cookieHeader,
        extractedAt: new Date().toISOString(),
        sessionCookieExpiresAt: sessionCookie.expires > 0 ? new Date(sessionCookie.expires * 1000).toISOString() : null,
        cookieCount: appCookies.length,
      },
      null,
      2
    )
  );

  console.log(`Extracted ${appCookies.length} cookie(s) for ${appDomain}.`);
  console.log(`"gcc_session" expires: ${sessionCookie.expires > 0 ? new Date(sessionCookie.expires * 1000).toISOString() : 'session-only'}`);
  if (expiresIn !== null) {
    console.log(`Valid for approximately ${(expiresIn / 3600).toFixed(1)} more hour(s).`);
  }
  console.log(`Written to ${OUT_PATH}`);
}

main();

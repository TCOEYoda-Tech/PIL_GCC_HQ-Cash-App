# PIL GCC Touchless — AR Cash Application Playwright Framework

JavaScript Playwright framework (Page Object Model) for the AR / Cash
Application desk of GCC Touchless:
`https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io/ar`

## Important: authentication

The app signs in exclusively via **"Sign in with your PIL Microsoft account"**
(Azure AD SSO) — there is no in-app username/password form, so the login step
(including any MFA challenge) cannot be driven headlessly by a script.

This framework uses Playwright's **reusable `storageState`** pattern instead:

1. Run the one-time interactive capture:
   ```
   npm run auth:login
   ```
   A real, headed browser opens at the sign-in page. Complete the Microsoft
   login by hand. As soon as the app redirects back to an authenticated page,
   your session (cookies + local storage) is saved to
   `testContexts/storageState.json`.
2. Run the suite normally — every spec except `tests/login.spec.js` reuses
   that saved session automatically via `playwright.config.js`.
3. Re-run `npm run auth:login` whenever the session expires (401s / redirects
   back to `/sign-in` are the signal).

`testContexts/storageState.json` contains live session cookies — it is
git-ignored and must never be committed or shared.

## Getting started

```bash
npm install
npx playwright install chromium   # one-time browser download
npm run auth:login                # one-time interactive sign-in capture
npm test                          # run the full suite
```

Useful scripts (see package.json):
- `npm run test:headed` / `npm run test:ui` / `npm run test:debug`
- `npm run test:dashboard`, `test:cashInflow`, `test:exceptions`, `test:gfs`, `test:auditLog`, `test:settings`, `test:e2e`
- `npm run report` — opens the last HTML report

## Folder structure

```
pages/          Page Object Model classes — one per screen, sharing BasePage
utils/          Generic helpers: config, logger, date/file/screenshot utils, auth capture
testData/       Static expected values/labels used by assertions (no secrets)
testContexts/   Playwright fixtures — TestContext bundles all page objects,
                baseTest wires storageState + failure screenshots,
                testCaseAnnotator maps specs back to QA test-case IDs
testcases/      QA test-case metadata extracted from the project's testcases
                spreadsheet (id, title, steps, expected result) — imported by
                tests/ for traceability annotations, not executed directly
tests/          Playwright specs, one per module, plus tests/e2e for
                cross-module happy-path flows
screenshots/    Full-page screenshots captured on test failure
```

## A note on selectors and scope

Two sources describe this module's UI, and they disagree:

- A static HTML mockup and a QA test-case spreadsheet in this repo describe a
  simpler design (username/password login, Dashboard/Cash Inflow
  Tracker/Exceptions/GFS Receipt File/Audit Log/Settings screens).
- The **live** app is a real Ant Design (React) app behind Azure AD SSO, whose
  internal AR screens could not be inspected without a real PIL Microsoft
  account.

The page objects in `pages/` are modeled on the QA spreadsheet's screen names,
labels and columns (the most specific, implementation-facing source
available) using resilient role/text-based locators. `pages/LoginPage.js` and
`tests/login.spec.js` were verified directly against the live app. Once you've
run `npm run auth:login`, run the module suites and adjust any locator that
doesn't match the real deployed markup — each page object keeps its selectors
in one place at the top of the class for that purpose.

## Negative scenarios (login)

`tests/login.spec.js` covers both the happy path and negative cases for the
sign-in flow, all verified directly against the live app:
- unauthenticated deep-link / non-existent `/ar` sub-routes 404 without
  leaking app content,
- a garbage/invalid session cookie is treated as unauthenticated rather than
  crashing,
- a foreign-domain `returnTo` is not honored by `/api/auth/sign-in` (the
  signed OAuth `state` safely defaults `returnTo` to `/`, and `redirect_uri`
  stays on the app's own origin) — open-redirect protection,
- a `javascript:` URI `returnTo` is likewise never reflected or executed.

These live in `testcases/loginNegative.testcases.js` since they were authored
against the real app rather than the QA spreadsheet.

## Traceability

Every automated test starts with the spreadsheet test-case ID it covers (e.g.
`TC_DASH_005`) and calls `annotateTestCase()` so the HTML/JSON report records
the mapping. `testcases/*.js` holds the full extracted list per module,
including cases not yet automated (they typically need seeded backend data —
specific exception types, multi-currency or partial-payment receipts — that a
UI-only suite can't fabricate).

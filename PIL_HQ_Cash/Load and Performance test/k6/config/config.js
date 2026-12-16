// ============================================================
//  HQ Cash Application — k6 Load Test — Shared Configuration
//  App: PIL HQ Cash Application (AR Cash Application Automation)
//  URL: https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io
//
//  Auth: reuses the app's own session cookie (gcc_session), extracted from
//  a real Playwright-captured login by extract-k6-session.js — NOT ROPC
//  against Azure AD. k6 has no browser/JS engine so it can't complete an
//  interactive AAD sign-in; this sidesteps AAD entirely by presenting the
//  already-established app session, which is both simpler and doesn't
//  produce the ROPC-related error rate the reference PowerApps report saw.
//  Re-run extract-k6-session.js after every fresh "npm run auth:login" —
//  the session cookie is short-lived (about a week).
// ============================================================

export const BASE_URL = 'https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io';
export const AR_URL = `${BASE_URL}/ar`;

const sessionRaw = open('./session.json');
const session = JSON.parse(sessionRaw);

export const SESSION = session;

export const HEADERS = {
  Cookie: session.cookieHeader,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent': 'Mozilla/5.0 (k6 load test; HQ-Cash-Application) k6/1.0',
};

// ── Thresholds (SLA targets) ─────────────────────────────────
// HQ Cash is a modern Next.js SPA (not a PowerApps canvas app loaded inside
// an iframe, which is what the reference report's much looser 45s/90s
// thresholds accounted for) — tighter, more realistic targets for a
// server-rendered Next.js app under load.
export const THRESHOLDS = {
  http_req_duration: ['p(95)<5000', 'p(99)<10000'],
  http_req_failed: ['rate<0.05'],
};

// ── Real HQ Cash Application routes (confirmed against the live app) ────
export const ROUTES = {
  dashboard: `${AR_URL}`,
  tracker: `${AR_URL}/tracker`,
  exceptions: `${AR_URL}/exceptions`,
  upload: `${AR_URL}/upload`,
  created: `${AR_URL}/created`,
  audit: `${AR_URL}/audit`,
  settings: `${AR_URL}/settings`,
};

// ── Think-time helpers (ms) ──────────────────────────────────
export const THINK_TIME = {
  short: { min: 500, max: 1500 },
  medium: { min: 1000, max: 2500 },
};

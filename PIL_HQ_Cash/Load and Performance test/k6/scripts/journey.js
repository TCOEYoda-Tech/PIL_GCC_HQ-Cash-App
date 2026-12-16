// ============================================================
//  HQ Cash Application — shared user journey
//  One simulated user session: Dashboard -> Cash Inflow Tracker ->
//  Exceptions -> GFS Receipt File (Upload) -> Created Receipts ->
//  Audit Log -> Settings, with realistic think-time between pages.
//  Imported by smoke/load/stress/soak.js so all four scenarios exercise
//  the exact same journey at different concurrency/duration.
// ============================================================
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';
import { HEADERS, ROUTES, THINK_TIME } from '../config/config.js';

// "login_duration" = time to load the Dashboard (the first request of each
// iteration) — kept as its own metric, analogous to the reference report's
// "Login p(95)" row, even though this reuses an existing session cookie
// rather than performing an interactive sign-in (see config.js/Notes).
export const loginTrend = new Trend('login_duration', true);
export const pageTrend = new Trend('page_duration', true);
export const successRate = new Rate('success_rate');

// Per-module breakdown — stands in for the reference report's "Persona"
// breakdown. HQ Cash's captured session is a single Administrator user, so
// there are no distinct personas to simulate; module-by-module p(95) is the
// honest equivalent breakdown for a single-role app.
export const moduleTrends = {
  dashboard: new Trend('module_dashboard_duration', true),
  tracker: new Trend('module_tracker_duration', true),
  exceptions: new Trend('module_exceptions_duration', true),
  upload: new Trend('module_upload_duration', true),
  created: new Trend('module_created_duration', true),
  audit: new Trend('module_audit_duration', true),
  settings: new Trend('module_settings_duration', true),
};

function randSleepSeconds(range) {
  sleep((range.min + Math.random() * (range.max - range.min)) / 1000);
}

function visit(name, url, isFirst) {
  const res = http.get(url, { headers: HEADERS, tags: { name } });
  const ok = check(res, {
    [`${name}: status 200`]: (r) => r.status === 200,
    [`${name}: not redirected to sign-in`]: (r) => !(r.url || '').includes('/sign-in'),
    [`${name}: body not empty`]: (r) => r.body && r.body.length > 0,
  });
  successRate.add(ok);
  if (isFirst) loginTrend.add(res.timings.duration);
  else pageTrend.add(res.timings.duration);
  if (moduleTrends[name]) moduleTrends[name].add(res.timings.duration);
  return { res, ok };
}

/** One full user journey through every HQ Cash module. */
export function runJourney() {
  visit('dashboard', ROUTES.dashboard, true);
  randSleepSeconds(THINK_TIME.short);

  visit('tracker', ROUTES.tracker, false);
  randSleepSeconds(THINK_TIME.medium);

  visit('exceptions', ROUTES.exceptions, false);
  randSleepSeconds(THINK_TIME.short);

  visit('upload', ROUTES.upload, false);
  randSleepSeconds(THINK_TIME.short);

  visit('created', ROUTES.created, false);
  randSleepSeconds(THINK_TIME.short);

  visit('audit', ROUTES.audit, false);
  randSleepSeconds(THINK_TIME.short);

  visit('settings', ROUTES.settings, false);
  randSleepSeconds(THINK_TIME.short);
}

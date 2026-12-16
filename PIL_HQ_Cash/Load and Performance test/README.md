# HQ Cash Application — k6 Load Test Suite

Consolidated load test report for the PIL HQ Cash Application, in the same
format as `AuditingTool_Consolidated_2026-07-17T07-45-23.html` (the
reference report for a different PIL app). See that report's Notes section
and this folder's own generated reports for what differs and why.

## How auth works here

The HQ Cash Application sits behind Azure AD SSO ("Sign in with your PIL
Microsoft account") — k6 has no browser/JS engine, so it cannot complete an
interactive sign-in (and unlike the reference report, this does **not**
attempt ROPC against Azure AD, which the reference report's own notes flag
as producing a real error-rate floor). Instead, these scenarios reuse the
app's own already-established session cookie, extracted from a real
Playwright login capture.

The session cookie (`gcc_session`) is short-lived — about a week — so
refresh it before every run:

```
npm run auth:login                                    # from the project root
node "Load and Performance test/extract-k6-session.js"
```

`extract-k6-session.js` writes `k6/config/session.json`, which
`k6/config/config.js` reads at k6 init time and turns into a `Cookie`
header sent on every request.

## Running the scenarios

From `Load and Performance test/k6/`:

```
k6 run scripts/smoke.js     # 1 VU, 30s        — run this first to sanity-check auth
k6 run scripts/load.js      # ramps to 20 VUs, ~6 min
k6 run scripts/stress.js    # ramps to 50 VUs, ~6 min
k6 run scripts/soak.js      # 20 VUs flat, ~30 min
```

Each writes its raw summary to `k6/results/json/<scenario>_results.json`.
Run smoke first — if the session cookie is stale, every request will 30x
redirect to `/sign-in` and the smoke test's checks will fail immediately,
before spending 6+ minutes finding that out in `load`/`stress`.

**This is real load against the shared dev environment** — the URL is the
same `gcc-app-dev` instance used by the manual Playwright test suite
elsewhere in this project and potentially by other people. Prefer running
Stress/Soak at a time nobody else needs the environment.

## Generating the report

After running whichever scenarios you want in the report:

```
node "Load and Performance test/generate-report.js"
```

Reads every `k6/results/json/*_results.json` present (a subset is fine —
the report only includes scenarios that were actually run) and writes to
`reports/`:

- `HQCash_<Scenario>_<timestamp>.html` — one detailed report per scenario
- `HQCash_Consolidated_<timestamp>.html` — the combined dashboard

Every number in these reports comes directly from an executed k6 run's JSON
summary — nothing is fabricated or estimated.

## What's measured vs. not

k6 measures server-rendered HTTP page-load timing for each HQ Cash route
(Dashboard, Cash Inflow Tracker, Exceptions, GFS Receipt File, Created
Receipts, Audit Log, Settings) — a direct, authenticated GET per page, one
full journey per iteration. It does **not** measure client-side React
hydration/interactivity, RSC prefetch requests, filter/search responsiveness,
file uploads, or dialog flows — those are covered by the Playwright suite
elsewhere in this project (`tests/`, and the standalone `NN-validate-*.js`
scripts), which is browser-based and exercises the actual UI.

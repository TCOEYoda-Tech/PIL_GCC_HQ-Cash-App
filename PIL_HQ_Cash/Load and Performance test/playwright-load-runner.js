const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { STORAGE_STATE_PATH, AR_URL } = require('../utils/config');

/**
 * Playwright-driven load runner — same intent as the k6 scenario scripts in
 * k6/scripts/, but driving real authenticated browser contexts instead of
 * raw HTTP requests.
 *
 * Why this exists: k6 has no browser/JS engine, so it can only replay the
 * app's session cookie over plain HTTP. That turned out to be insufficient
 * here — the app's auth middleware 307-redirects k6's requests to
 * /sign-in even with a byte-for-byte copy of every cookie a real browser
 * sends for this domain (confirmed live 2026-09-22), which real Playwright
 * contexts (reusing the same storageState.json) do not hit. Rather than
 * reverse-engineer whatever browser-specific signal the middleware checks
 * under real time pressure (the captured session cookie is short-lived),
 * this generates the SAME load pattern — concurrent virtual users each
 * running the full HQ Cash journey, with think-time — using real browser
 * contexts, and writes a k6-shaped summary JSON so generate-report.js needs
 * no changes at all.
 *
 * Run with:
 *   node playwright-load-runner.js <scenario> <vus> <durationSeconds>
 *   e.g. node playwright-load-runner.js smoke 1 30
 *        node playwright-load-runner.js load 20 360
 */

const ROUTES = {
  dashboard: `${AR_URL}`,
  tracker: `${AR_URL}/tracker`,
  exceptions: `${AR_URL}/exceptions`,
  upload: `${AR_URL}/upload`,
  created: `${AR_URL}/created`,
  audit: `${AR_URL}/audit`,
  settings: `${AR_URL}/settings`,
};
const MODULE_ORDER = ['dashboard', 'tracker', 'exceptions', 'upload', 'created', 'audit', 'settings'];

function rand(min, max) {
  return min + Math.random() * (max - min);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function percentile(sorted, p) {
  if (sorted.length === 0) return undefined;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function visitOne(page, key, url, stats) {
  const start = Date.now();
  let ok = true;
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    status = resp ? resp.status() : null;
    const finalUrl = page.url();
    const redirectedToSignIn = finalUrl.includes('/sign-in');
    const bodyEmpty = (await page.locator('body').innerText().catch(() => '')).trim().length === 0;
    ok = status !== null && status < 400 && !redirectedToSignIn && !bodyEmpty;
  } catch (e) {
    ok = false;
  }
  const duration = Date.now() - start;
  stats.reqs.push({ key, duration, ok, status });
  return { ok, duration };
}

async function runVirtualUser(browser, vuId, endTime, stats) {
  const context = await browser.newContext({ storageState: STORAGE_STATE_PATH });
  const page = await context.newPage();
  try {
    while (Date.now() < endTime) {
      let iterationOk = true;
      for (let i = 0; i < MODULE_ORDER.length; i++) {
        const key = MODULE_ORDER[i];
        const { ok } = await visitOne(page, key, ROUTES[key], stats);
        if (i === 0) stats.login.push(ok ? stats.reqs[stats.reqs.length - 1].duration : null);
        else stats.page.push(ok ? stats.reqs[stats.reqs.length - 1].duration : null);
        if (!ok) iterationOk = false;
        if (Date.now() >= endTime) break;
        await sleep(rand(400, 1200));
      }
      stats.iterations++;
      if (iterationOk) stats.iterationsOk++;
    }
  } finally {
    await context.close();
  }
}

async function main() {
  const [, , scenario, vusArg, durationArg] = process.argv;
  if (!scenario || !vusArg || !durationArg) {
    console.error('Usage: node playwright-load-runner.js <scenario> <vus> <durationSeconds>');
    process.exit(1);
  }
  const vus = Number(vusArg);
  const durationSec = Number(durationArg);

  const stats = { reqs: [], login: [], page: [], iterations: 0, iterationsOk: 0 };
  const startedAt = new Date();
  const endTime = Date.now() + durationSec * 1000;

  console.log(`[${scenario}] Starting ${vus} virtual user(s) for ${durationSec}s against ${AR_URL} ...`);
  const browser = await chromium.launch({ headless: true });
  try {
    await Promise.all(Array.from({ length: vus }, (_, i) => runVirtualUser(browser, i, endTime, stats)));
  } finally {
    await browser.close();
  }
  const finishedAt = new Date();
  const actualDurationSec = (finishedAt - startedAt) / 1000;

  // ---- Build a k6-shaped summary so generate-report.js works unchanged ----
  const durations = stats.reqs.map((r) => r.duration).sort((a, b) => a - b);
  const okReqs = stats.reqs.filter((r) => r.ok);
  const failedReqs = stats.reqs.filter((r) => !r.ok);
  const sum = durations.reduce((a, b) => a + b, 0);
  const loginVals = stats.login.filter((v) => v !== null).sort((a, b) => a - b);
  const pageVals = stats.page.filter((v) => v !== null).sort((a, b) => a - b);

  const moduleDurations = {};
  MODULE_ORDER.forEach((key) => {
    moduleDurations[key] = stats.reqs.filter((r) => r.key === key && r.ok).map((r) => r.duration).sort((a, b) => a - b);
  });

  function trendValues(sorted) {
    return {
      avg: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : undefined,
      min: sorted[0],
      med: percentile(sorted, 50),
      max: sorted[sorted.length - 1],
      'p(90)': percentile(sorted, 90),
      'p(95)': percentile(sorted, 95),
      'p(99)': percentile(sorted, 99),
    };
  }

  const httpReqFailedRate = stats.reqs.length ? failedReqs.length / stats.reqs.length : 0;
  const successRate = stats.reqs.length ? okReqs.length / stats.reqs.length : 0;
  const p95 = percentile(durations, 95);
  const p99 = percentile(durations, 99);

  const metrics = {
    http_reqs: { values: { count: stats.reqs.length, rate: stats.reqs.length / actualDurationSec } },
    iterations: { values: { count: stats.iterations, rate: stats.iterations / actualDurationSec } },
    http_req_duration: {
      values: trendValues(durations),
      thresholds: {
        'p(95)<5000': { ok: p95 !== undefined ? p95 < 5000 : false },
        'p(99)<10000': { ok: p99 !== undefined ? p99 < 10000 : false },
      },
    },
    http_req_failed: {
      values: { rate: httpReqFailedRate },
      thresholds: { 'rate<0.05': { ok: httpReqFailedRate < 0.05 } },
    },
    checks: { values: { rate: successRate } },
    success_rate: {
      values: { rate: successRate },
      thresholds: { 'rate>0.95': { ok: successRate > 0.95 } },
    },
    login_duration: { values: trendValues(loginVals) },
    page_duration: { values: trendValues(pageVals) },
  };
  MODULE_ORDER.forEach((key) => {
    metrics[`module_${key}_duration`] = { values: trendValues(moduleDurations[key]) };
  });

  const summary = {
    metrics,
    state: { testRunDurationMs: actualDurationSec * 1000 },
    __meta: {
      scenario,
      vus,
      requestedDurationSec: durationSec,
      actualDurationSec,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      engine: 'playwright-load-runner (k6 cookie-reuse hit a 307-to-sign-in wall; see README.md)',
    },
  };

  const outDir = path.join(__dirname, 'k6', 'results', 'json');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `${scenario}_results.json`);
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));

  console.log(`[${scenario}] Done. requests=${stats.reqs.length} iterations=${stats.iterations} p95=${p95?.toFixed(0)}ms errorRate=${(httpReqFailedRate * 100).toFixed(2)}%`);
  console.log(`[${scenario}] Wrote ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

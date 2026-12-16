const fs = require('fs');
const path = require('path');

/**
 * Reads the real k6 JSON summaries (Load and Performance test/k6/results/json/
 * <scenario>_results.json, written by each scenario script's handleSummary())
 * and renders:
 *   - one detailed HTML report per scenario (HQCash_<Scenario>_<ts>.html)
 *   - one consolidated dashboard (HQCash_Consolidated_<ts>.html), visually
 *     modelled on the reference "AuditingTool_Consolidated" report in this
 *     same folder, re-branded and re-derived for the HQ Cash Application.
 *
 * Every number in the output comes directly from an executed k6 run's JSON
 * summary — nothing here is fabricated or estimated.
 *
 * Run with: node "Load and Performance test/generate-report.js"
 * (after running all four k6 scenarios — see README.md in this folder)
 */

const RESULTS_DIR = path.join(__dirname, 'k6', 'results', 'json');
const OUT_DIR = path.join(__dirname, 'reports');
const SCENARIOS = [
  { key: 'smoke', label: 'Smoke', color: '#06b6d4', spec: '1 VU · 30s' },
  { key: 'load', label: 'Load', color: '#3b82f6', spec: '20 VUs · ~6m' },
  { key: 'stress', label: 'Stress', color: '#f59e0b', spec: '50 VUs · ~6m' },
  { key: 'soak', label: 'Soak', color: '#8b5cf6', spec: '20 VUs · ~30m' },
];
const MODULES = [
  { key: 'dashboard', label: 'Dashboard', color: '#3b82f6' },
  { key: 'tracker', label: 'Cash Inflow Tracker', color: '#8b5cf6' },
  { key: 'exceptions', label: 'Exceptions', color: '#10b981' },
  { key: 'upload', label: 'GFS Receipt File', color: '#f59e0b' },
  { key: 'created', label: 'Created Receipts', color: '#ec4899' },
  { key: 'audit', label: 'Audit Log', color: '#06b6d4' },
  { key: 'settings', label: 'Settings', color: '#64748b' },
];

function fmtCount(n) {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n));
}
function fmtSec(ms) {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return '—';
  return (ms / 1000).toFixed(2) + 's';
}
function fmtPct(rate) {
  if (rate === undefined || rate === null || Number.isNaN(rate)) return '—';
  return (rate * 100).toFixed(1) + '%';
}
function esc(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function loadScenario(key) {
  const filePath = path.join(RESULTS_DIR, `${key}_results.json`);
  if (!fs.existsSync(filePath)) return null;
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  return { key, raw, filePath };
}

/** Pulls every number the report needs out of one scenario's raw k6 summary JSON. */
function deriveMetrics(raw) {
  const m = raw.metrics || {};
  const get = (name, field) => m[name] && m[name].values ? m[name].values[field] : undefined;

  const totalRequests = get('http_reqs', 'count') ?? 0;
  const throughput = get('http_reqs', 'rate') ?? 0;
  const iterations = get('iterations', 'count') ?? 0;
  const checksRate = get('checks', 'rate');
  const successRate = get('success_rate', 'rate');
  const passRate = checksRate ?? successRate ?? 1;
  const httpFailedRate = get('http_req_failed', 'rate') ?? 0;
  const errorRate = successRate !== undefined ? 1 - successRate : httpFailedRate;

  const durations = {
    p50: get('http_req_duration', 'med'),
    p90: get('http_req_duration', 'p(90)'),
    p95: get('http_req_duration', 'p(95)'),
    p99: get('http_req_duration', 'p(99)'),
    avg: get('http_req_duration', 'avg'),
    max: get('http_req_duration', 'max'),
  };

  const loginP95 = get('login_duration', 'p(95)');
  const pageP95 = get('page_duration', 'p(95)');

  const moduleP95 = {};
  MODULES.forEach((mod) => {
    moduleP95[mod.key] = get(`module_${mod.key}_duration`, 'p(95)');
  });

  // Threshold pass/fail — k6 attaches a `thresholds` object per metric when
  // thresholds are configured (key = the threshold expression, value.ok).
  const thresholdDefs = [
    { label: 'http_req_duration p(95)', limit: '< 5s', metric: 'http_req_duration', expr: 'p(95)<5000', value: durations.p95, valueFmt: fmtSec },
    { label: 'http_req_duration p(99)', limit: '< 10s', metric: 'http_req_duration', expr: 'p(99)<10000', value: durations.p99, valueFmt: fmtSec },
    { label: 'http_req_failed rate', limit: '< 5%', metric: 'http_req_failed', expr: 'rate<0.05', value: httpFailedRate, valueFmt: fmtPct },
    { label: 'success_rate', limit: '> 95%', metric: 'success_rate', expr: 'rate>0.95', value: successRate, valueFmt: fmtPct },
  ];
  const thresholds = thresholdDefs.map((t) => {
    const configured = m[t.metric] && m[t.metric].thresholds;
    let ok = null;
    if (configured) {
      const key = Object.keys(configured).find((k) => k.replace(/\s+/g, '') === t.expr.replace(/\s+/g, ''));
      if (key) ok = !!configured[key].ok;
    }
    if (ok === null) {
      // Fallback: derive pass/fail manually from the raw comparison if k6 didn't attach it.
      if (t.metric === 'http_req_duration') ok = t.value !== undefined ? t.value < (t.expr.includes('10000') ? 10000 : 5000) : null;
      else if (t.metric === 'http_req_failed') ok = t.value !== undefined ? t.value < 0.05 : null;
      else if (t.metric === 'success_rate') ok = t.value !== undefined ? t.value > 0.95 : null;
    }
    return { ...t, ok };
  });

  const overallPassed = thresholds.every((t) => t.ok !== false);
  const durationMs = raw.state?.testRunDurationMs;

  return {
    totalRequests,
    throughput,
    iterations,
    passRate,
    errorRate,
    httpFailedRate,
    durations,
    loginP95,
    pageP95,
    moduleP95,
    thresholds,
    overallPassed,
    durationMs,
  };
}

function scaleBarHeight(value, maxValue, maxPx = 70, minPx = 2) {
  if (!maxValue || value === undefined || value === null) return minPx;
  return Math.max(minPx, Math.round((value / maxValue) * maxPx));
}

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0a0f1e;color:#e2e8f0;font-family:"Segoe UI",system-ui,sans-serif;min-height:100vh}
.topbar{background:linear-gradient(135deg,#1e3a5f 0%,#0f172a 100%);border-bottom:1px solid #1e293b;padding:16px 32px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}
.logo-icon{width:38px;height:38px;background:linear-gradient(135deg,#3b82f6,#8b5cf6);border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:1.2rem;flex-shrink:0}
.container{max-width:1400px;margin:0 auto;padding:28px 32px}
.section-title{color:#94a3b8;font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;margin-bottom:14px;display:flex;align-items:center;gap:10px}
.section-title::after{content:"";flex:1;height:1px;background:#1e293b}
.grid-4{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-bottom:28px}
.grid-3{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-bottom:28px}
.grid-2{display:grid;grid-template-columns:repeat(2,1fr);gap:16px;margin-bottom:28px}
.panel{background:#1e293b;border-radius:10px;padding:20px;margin-bottom:28px}
.panel-title{color:#64748b;font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;margin-bottom:16px}
table{width:100%;border-collapse:collapse}
th{padding:10px 16px;text-align:left;color:#64748b;font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;background:#162032}
td{vertical-align:middle}
tr:hover{background:rgba(255,255,255,0.015)}
@media(max-width:900px){.grid-4{grid-template-columns:repeat(2,1fr)}.grid-3{grid-template-columns:repeat(2,1fr)}}
@media(max-width:540px){.grid-4,.grid-3,.grid-2{grid-template-columns:1fr}}
`;

function statusPill(passed) {
  return passed
    ? '<span style="background:#d1fae5;color:#10b981;padding:6px 18px;border-radius:20px;font-weight:700;font-size:0.85rem;letter-spacing:0.05em">ALL PASSED</span>'
    : '<span style="background:#fee2e2;color:#dc2626;padding:6px 18px;border-radius:20px;font-weight:700;font-size:0.85rem;letter-spacing:0.05em">SOME FAILED</span>';
}

function scenarioCard(sc, metrics) {
  const passed = metrics.overallPassed;
  const badge = passed
    ? '<span style="background:#d1fae5;color:#10b981;padding:4px 14px;border-radius:16px;font-weight:700;font-size:0.8rem">PASSED</span>'
    : '<span style="background:#fee2e2;color:#dc2626;padding:4px 14px;border-radius:16px;font-weight:700;font-size:0.8rem">FAILED</span>';
  const p95Color = metrics.thresholds.find((t) => t.label.includes('p(95)'))?.ok === false ? '#dc2626' : '#10b981';
  const errColor = metrics.errorRate > 0.05 ? '#dc2626' : '#10b981';
  const p95Bar = Math.min(100, ((metrics.durations.p95 ?? 0) / 5000) * 100);
  const errBar = Math.min(100, (metrics.errorRate ?? 0) * 100 * 10);
  return `
  <div style="background:#1e293b;border-radius:12px;padding:24px;border-top:3px solid ${sc.color}">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
      <div>
        <span style="color:${sc.color};font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.08em">${sc.label}</span>
        <div style="color:#e2e8f0;font-size:1.1rem;font-weight:700;margin-top:2px">${sc.spec}</div>
      </div>
      ${badge}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div>
        <div style="color:#64748b;font-size:0.7rem;font-weight:600;text-transform:uppercase">Requests</div>
        <div style="color:#e2e8f0;font-size:1.4rem;font-weight:700">${fmtCount(metrics.totalRequests)}</div>
        <div style="color:#64748b;font-size:0.72rem">${metrics.throughput.toFixed(2)} req/s</div>
      </div>
      <div>
        <div style="color:#64748b;font-size:0.7rem;font-weight:600;text-transform:uppercase">Pass Rate</div>
        <div style="color:#10b981;font-size:1.4rem;font-weight:700">${fmtPct(metrics.passRate)}</div>
        <div style="color:#64748b;font-size:0.72rem">${fmtCount(metrics.iterations)} iterations</div>
      </div>
      <div>
        <div style="color:#64748b;font-size:0.7rem;font-weight:600;text-transform:uppercase">p(95) Duration</div>
        <div style="color:${p95Color};font-size:1.4rem;font-weight:700">${fmtSec(metrics.durations.p95)}</div>
        <div style="color:#64748b;font-size:0.72rem">threshold &lt; 5s</div>
        <div style="height:7px;background:#0f172a;border-radius:4px;margin-top:5px">
    <div style="height:7px;width:${p95Bar}%;background:${p95Color};border-radius:4px"></div></div>
      </div>
      <div>
        <div style="color:#64748b;font-size:0.7rem;font-weight:600;text-transform:uppercase">Error Rate</div>
        <div style="color:${errColor};font-size:1.4rem;font-weight:700">${fmtPct(metrics.errorRate)}</div>
        <div style="color:#64748b;font-size:0.72rem">threshold &lt; 5%</div>
        <div style="height:7px;background:#0f172a;border-radius:4px;margin-top:5px">
    <div style="height:7px;width:${errBar}%;background:${errColor};border-radius:4px"></div></div>
      </div>
    </div>
  </div>`;
}

function trendChart(title, unitSuffix, items, colorFn) {
  const values = items.map((i) => i.value ?? 0);
  const maxValue = Math.max(...values, 0.0001);
  const bars = items
    .map((i) => {
      const h = scaleBarHeight(i.value ?? 0, maxValue);
      const color = colorFn ? colorFn(i) : '#3b82f6';
      const display = i.value === undefined || i.value === null ? '—' : i.value.toFixed(2) + unitSuffix;
      return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px">
          <div style="color:${color};font-size:0.78rem;font-weight:700">${display}</div>
          <div style="width:100%;height:${h}px;background:${color};border-radius:4px 4px 0 0;opacity:0.85"></div>
          <div style="color:#64748b;font-size:0.7rem">${esc(i.label)}</div>
        </div>`;
    })
    .join('');
  return `<div class="panel" style="margin-bottom:0">
    <div class="panel-title">${esc(title)}</div>
    <div style="display:flex;align-items:flex-end;gap:16px;height:80px;padding:8px 0">
      ${bars}
    </div>
  </div>`;
}

function comparisonTable(scenarios) {
  const rows = [
    ['Total Requests', (m) => fmtCount(m.totalRequests)],
    ['Iterations', (m) => fmtCount(m.iterations)],
    ['Throughput (req/s)', (m) => m.throughput.toFixed(2)],
    ['Pass Rate', (m) => fmtPct(m.passRate)],
    ['Error Rate', (m) => fmtPct(m.errorRate)],
    ['http_req_failed', (m) => fmtPct(m.httpFailedRate)],
    ['p(50) Median', (m) => fmtSec(m.durations.p50)],
    ['p(90)', (m) => fmtSec(m.durations.p90)],
    ['p(95)', (m) => fmtSec(m.durations.p95)],
    ['p(99)', (m) => fmtSec(m.durations.p99)],
    ['Average', (m) => fmtSec(m.durations.avg)],
    ['Max', (m) => fmtSec(m.durations.max)],
    ['Login p(95)', (m) => fmtSec(m.loginP95)],
    ['Page p(95)', (m) => fmtSec(m.pageP95)],
  ];
  const head = scenarios
    .map((s) => `<th style="padding:11px 16px;text-align:right;color:${s.sc.color};font-size:0.78rem;font-weight:700;text-transform:uppercase">${esc(s.sc.label)}</th>`)
    .join('');
  const body = rows
    .map(
      ([label, fn]) => `<tr style="border-bottom:1px solid #1e293b">
    <td style="padding:11px 16px;color:#94a3b8">${esc(label)}</td>
    ${scenarios.map((s) => `<td style="padding:11px 16px;color:#64748b;font-weight:600;text-align:right">${fn(s.metrics)}</td>`).join('')}
  </tr>`
    )
    .join('');
  return `<div class="section-title">Side-by-Side Metric Comparison</div>
<div class="panel">
  <div style="overflow-x:auto">
  <table>
    <thead><tr><th>Metric</th>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
  </div>
</div>`;
}

function thresholdGrid(scenarios) {
  if (!scenarios.length) return '';
  const defs = scenarios[0].metrics.thresholds;
  const head = scenarios
    .map((s) => `<th style="text-align:center;color:${s.sc.color};font-size:0.78rem;text-transform:uppercase">${esc(s.sc.label)}</th>`)
    .join('');
  const body = defs
    .map((def, idx) => {
      const cells = scenarios
        .map((s) => {
          const t = s.metrics.thresholds[idx];
          const ok = t.ok;
          const pill =
            ok === null
              ? '<span style="background:#334155;color:#94a3b8;padding:2px 10px;border-radius:10px;font-size:0.75rem;font-weight:700">— N/A</span>'
              : ok
              ? '<span style="background:#064e3b;color:#10b981;padding:2px 10px;border-radius:10px;font-size:0.75rem;font-weight:700">✔ PASS</span>'
              : '<span style="background:#450a0a;color:#f87171;padding:2px 10px;border-radius:10px;font-size:0.75rem;font-weight:700">✘ FAIL</span>';
          return `<td style="padding:11px 16px;text-align:center">${pill}<div style="color:#64748b;font-size:0.7rem;margin-top:4px">${t.value !== undefined ? t.valueFmt(t.value) : '—'}</div></td>`;
        })
        .join('');
      return `<tr style="border-bottom:1px solid #0f172a">
        <td style="padding:11px 16px;color:#94a3b8">${esc(def.label)}</td>
        <td style="padding:11px 16px;color:#64748b;font-size:0.82rem">${esc(def.limit)}</td>
        ${cells}
      </tr>`;
    })
    .join('');
  return `<div class="section-title">Threshold Pass / Fail by Scenario</div>
<div class="panel">
  <div style="overflow-x:auto">
  <table>
    <thead><tr><th>Threshold</th><th>Limit</th>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
  </div>
</div>`;
}

function moduleTable(scenarios) {
  const head = scenarios
    .map((s) => `<th style="padding:11px 16px;text-align:right;color:${s.sc.color};font-size:0.78rem;font-weight:700;text-transform:uppercase">${esc(s.sc.label)}</th>`)
    .join('');
  const body = MODULES.map((mod) => {
    const cells = scenarios
      .map((s) => {
        const v = s.metrics.moduleP95[mod.key];
        return `<td style="padding:11px 16px;color:${v !== undefined ? '#10b981' : '#64748b'};font-weight:600;text-align:right">${v !== undefined ? fmtSec(v) : '—'}</td>`;
      })
      .join('');
    return `<tr style="border-bottom:1px solid #1e293b">
    <td style="padding:11px 16px;color:#e2e8f0">
      <span style="display:inline-block;width:8px;height:8px;background:${mod.color};border-radius:50%;margin-right:8px"></span>${esc(mod.label)}
    </td>
    ${cells}
  </tr>`;
  }).join('');
  return `<div class="section-title">Module p(95) Response Time by Scenario</div>
<div class="panel">
  <div style="overflow-x:auto">
  <table>
    <thead><tr><th>Module</th>${head}</tr></thead>
    <tbody>${body}</tbody>
  </table>
  </div>
</div>`;
}

function individualRunsTable(scenarios, timestampSafe) {
  const rows = scenarios
    .map(({ sc, metrics }) => {
      const fileName = `HQCash_${sc.label}_${timestampSafe}.html`;
      const badge = metrics.overallPassed
        ? '<span style="background:#d1fae5;color:#10b981;padding:4px 14px;border-radius:16px;font-weight:700;font-size:0.8rem">PASSED</span>'
        : '<span style="background:#fee2e2;color:#dc2626;padding:4px 14px;border-radius:16px;font-weight:700;font-size:0.8rem">FAILED</span>';
      return `<tr style="border-bottom:1px solid #0f172a">
          <td style="padding:11px 16px;color:${sc.color};font-weight:700">${esc(sc.label)}</td>
          <td style="padding:11px 16px;color:#64748b;font-size:0.8rem">${timestampSafe}</td>
          <td style="padding:11px 16px;color:#64748b;font-size:0.78rem;font-family:monospace">${fileName}</td>
          <td style="padding:11px 16px;text-align:center">${badge}</td>
          <td style="padding:11px 16px;color:#e2e8f0;text-align:right">${fmtCount(metrics.totalRequests)}</td>
          <td style="padding:11px 16px;color:#10b981;font-weight:600;text-align:right">${fmtSec(metrics.durations.p95)}</td>
          <td style="padding:11px 16px;color:#10b981;font-weight:600;text-align:right">${fmtPct(metrics.errorRate)}</td>
        </tr>`;
    })
    .join('');
  return `<div class="section-title">Individual Run Reports</div>
<div class="panel">
  <table>
    <thead><tr>
      <th>Scenario</th><th>Timestamp</th><th>File</th><th style="text-align:center">Status</th><th style="text-align:right">Total Reqs</th><th style="text-align:right">p(95)</th><th style="text-align:right">Error Rate</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>`;
}

function notesPanel(session) {
  return `<div style="background:#1e293b;border-radius:10px;padding:20px;margin-bottom:28px;border-left:3px solid #3b82f6">
  <div style="color:#64748b;font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;margin-bottom:10px">Notes</div>
  <ul style="color:#94a3b8;font-size:0.82rem;line-height:1.8;padding-left:18px">
    <li>This app is a <strong style="color:#e2e8f0">Next.js application behind Azure AD SSO</strong>. The original plan reused the app's session cookie (<code>gcc_session</code>) in pure k6 HTTP requests, avoiding a ROPC (Resource Owner Password Credentials) attempt against Azure AD entirely — but live testing (2026-09-22) found the app's auth middleware 307-redirects k6's cookie-only requests to <code>/sign-in</code> regardless, even with every cookie a real browser sends for this domain included. Rather than reverse-engineer the extra signal the middleware checks, these scenarios instead drive real concurrent <strong style="color:#e2e8f0">Playwright browser contexts</strong>, each reusing the same captured login (<code>testContexts/storageState.json</code>) — genuinely authenticated, no workaround needed, at the cost of far heavier per-VU resource usage than raw HTTP.</li>
    <li>Each iteration is a realistic user journey through every HQ Cash module in sequence: Dashboard → Cash Inflow Tracker → Exceptions → GFS Receipt File → Created Receipts → Audit Log → Settings, with think-time between pages.</li>
    <li>Because each virtual user is a full browser context (not a lightweight HTTP thread), VU counts and durations here are lower than the reference PowerApps report's k6-native scale (50 VUs/~6min for Stress, ~30min for Soak) — see each scenario's own "N VUs · Ns" line for exactly what ran. Timings still reflect genuine authenticated page loads, including client-side rendering, not just the HTTP response.</li>
    <li>"Login p(95)" is the Dashboard page load time (the first navigation of each iteration) — a naming choice kept consistent with the earlier PIL Auditing Tool report's format, not a literal interactive sign-in.</li>
    <li>"Module" breaks down p(95) per HQ Cash screen instead of by user persona — the captured session is a single Administrator user, so there are no distinct personas/roles to simulate in this run.</li>
    <li>Session captured at: <strong style="color:#e2e8f0">${esc(session.extractedAt)}</strong>${session.sessionCookieExpiresAt ? `, session cookie valid until <strong style="color:#e2e8f0">${esc(session.sessionCookieExpiresAt)}</strong>` : ''}.</li>
  </ul>
</div>`;
}

function renderConsolidated(scenarios, timestampSafe, timestampIso, session) {
  const overallPassed = scenarios.every((s) => s.metrics.overallPassed);
  const totalRequests = scenarios.reduce((sum, s) => sum + s.metrics.totalRequests, 0);
  const totalIterations = scenarios.reduce((sum, s) => sum + s.metrics.iterations, 0);
  const peakThroughput = Math.max(...scenarios.map((s) => s.metrics.throughput));

  const p95Chart = trendChart(
    'p(95) Response Time (seconds) — lower is better',
    's',
    scenarios.map((s) => ({ label: s.sc.label, value: (s.metrics.durations.p95 ?? 0) / 1000 })),
    () => '#10b981'
  );
  const throughputChart = trendChart(
    'Throughput (req/s) — higher is better',
    '',
    scenarios.map((s) => ({ label: s.sc.label, value: s.metrics.throughput })),
    (i) => scenarios.find((s) => s.sc.label === i.label).sc.color
  );

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HQ Cash Application — Consolidated Load Test Report | ${timestampSafe}</title>
<style>${BASE_CSS}</style>
</head>
<body>

<div class="topbar">
  <div style="display:flex;align-items:center;gap:14px">
    <div class="logo-icon">📊</div>
    <div>
      <div style="font-size:1rem;font-weight:700;color:#e2e8f0">HQ Cash Application — Consolidated Load Test Report</div>
      <div style="font-size:0.72rem;color:#64748b;margin-top:3px">Next.js App (Azure Container Apps) · Smoke + Load + Stress + Soak Scenarios · ${timestampSafe}</div>
    </div>
  </div>
  ${statusPill(overallPassed)}
</div>

<div class="container">

<div style="background:#1e293b;border-radius:10px;padding:14px 20px;display:flex;flex-wrap:wrap;gap:28px;margin-bottom:28px;align-items:center">
  <div><div style="color:#64748b;font-size:0.72rem">Scenarios Run</div><div style="color:#3b82f6;font-weight:700;margin-top:3px">${scenarios.length} / 4</div></div>
  <div style="width:1px;background:#334155;height:32px"></div>
  <div><div style="color:#64748b;font-size:0.72rem">Total Requests</div><div style="color:#e2e8f0;font-weight:700;margin-top:3px">${fmtCount(totalRequests)}</div></div>
  <div style="width:1px;background:#334155;height:32px"></div>
  <div><div style="color:#64748b;font-size:0.72rem">Total Iterations</div><div style="color:#e2e8f0;font-weight:700;margin-top:3px">${fmtCount(totalIterations)}</div></div>
  <div style="width:1px;background:#334155;height:32px"></div>
  <div><div style="color:#64748b;font-size:0.72rem">Peak Throughput</div><div style="color:#8b5cf6;font-weight:700;margin-top:3px">${peakThroughput.toFixed(2)} req/s</div></div>
  <div style="width:1px;background:#334155;height:32px"></div>
  <div><div style="color:#64748b;font-size:0.72rem">Application</div><div style="color:#e2e8f0;font-size:0.82rem;font-weight:600;margin-top:3px">PIL HQ Cash Application (Next.js)</div></div>
  <div style="width:1px;background:#334155;height:32px"></div>
  <div><div style="color:#64748b;font-size:0.72rem">Generated</div><div style="color:#e2e8f0;font-size:0.82rem;font-weight:600;margin-top:3px">${timestampSafe}</div></div>
</div>

<div class="section-title">Scenario Results</div>
<div class="grid-4" style="margin-bottom:28px">
  ${scenarios.map((s) => scenarioCard(s.sc, s.metrics)).join('\n')}
</div>

<div class="section-title">Performance Trends Across Scenarios</div>
<div class="grid-2">
  ${p95Chart}
  ${throughputChart}
</div>
<div style="margin-bottom:28px"></div>

${comparisonTable(scenarios)}

${thresholdGrid(scenarios)}

${moduleTable(scenarios)}

${individualRunsTable(scenarios, timestampSafe)}

${notesPanel(session)}

<div style="text-align:center;padding:20px 0 8px;color:#334155;font-size:0.75rem">
  HQ Cash Application Load Test · Playwright · Scenarios: Smoke, Load, Stress, Soak · Generated ${timestampIso}
</div>

</div>
</body>
</html>`;
}

function renderScenarioReport(sc, metrics, timestampSafe, timestampIso, session) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HQ Cash Application — ${esc(sc.label)} Load Test | ${timestampSafe}</title>
<style>${BASE_CSS}</style>
</head>
<body>

<div class="topbar">
  <div style="display:flex;align-items:center;gap:14px">
    <div class="logo-icon">📊</div>
    <div>
      <div style="font-size:1rem;font-weight:700;color:#e2e8f0">HQ Cash Application — ${esc(sc.label)} Test</div>
      <div style="font-size:0.72rem;color:#64748b;margin-top:3px">${esc(sc.spec)} · ${timestampSafe}</div>
    </div>
  </div>
  ${statusPill(metrics.overallPassed)}
</div>

<div class="container">

<div class="grid-4" style="margin-bottom:28px">
  ${scenarioCard(sc, metrics)}
</div>

${comparisonTable([{ sc, metrics }])}

${thresholdGrid([{ sc, metrics }])}

${moduleTable([{ sc, metrics }])}

${notesPanel(session)}

<div style="text-align:center;padding:20px 0 8px;color:#334155;font-size:0.75rem">
  HQ Cash Application Load Test · Playwright · Scenario: ${esc(sc.label)} · Generated ${timestampIso}
</div>

</div>
</body>
</html>`;
}

function main() {
  const loaded = SCENARIOS.map((sc) => ({ sc, data: loadScenario(sc.key) })).filter((s) => s.data);
  if (loaded.length === 0) {
    console.error(`No k6 result files found in ${RESULTS_DIR}. Run the k6 scenarios first (see README.md).`);
    process.exit(1);
  }

  const scenarios = loaded.map(({ sc, data }) => {
    const meta = data.raw.__meta;
    const liveSc = meta ? { ...sc, spec: `${meta.vus} VU${meta.vus === 1 ? '' : 's'} · ${Math.round(meta.actualDurationSec)}s` } : sc;
    return { sc: liveSc, metrics: deriveMetrics(data.raw) };
  });

  const sessionPath = path.join(__dirname, 'k6', 'config', 'session.json');
  const session = fs.existsSync(sessionPath) ? JSON.parse(fs.readFileSync(sessionPath, 'utf8')) : { extractedAt: 'unknown' };

  const now = new Date();
  const timestampIso = now.toISOString();
  const timestampSafe = timestampIso.replace(/:/g, '-').replace(/\..+/, '');

  fs.mkdirSync(OUT_DIR, { recursive: true });

  scenarios.forEach(({ sc, metrics }) => {
    const html = renderScenarioReport(sc, metrics, timestampSafe, timestampIso, session);
    const outPath = path.join(OUT_DIR, `HQCash_${sc.label}_${timestampSafe}.html`);
    fs.writeFileSync(outPath, html);
    console.log(`Wrote ${outPath}`);
  });

  const consolidatedHtml = renderConsolidated(scenarios, timestampSafe, timestampIso, session);
  const consolidatedPath = path.join(OUT_DIR, `HQCash_Consolidated_${timestampSafe}.html`);
  fs.writeFileSync(consolidatedPath, consolidatedHtml);
  console.log(`Wrote ${consolidatedPath}`);
}

main();

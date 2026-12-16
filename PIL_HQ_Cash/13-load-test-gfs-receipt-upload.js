const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { BASE_URL } = require('./utils/config');
const { getAuthenticatedContext } = require('./utils/sessionManager');
const { GfsReceiptUploadPage } = require('./pages/GfsReceiptUploadPage');
const { buildReceiptFile } = require('./utils/receiptFileBuilder');
const { validTemplates, malformedTemplates, noiseTemplates, VALID_HEADERS } = require('./testData/receiptLoadTestTemplates');
const { fileTimestamp } = require('./utils/dateUtils');

/**
 * Load/variety test for the real HQ Cash Application ingestion path — the
 * "Receipt Upload" screen (GFS Receipt File nav item, /ar/upload). Adapted
 * from an original spec written for a different desk's email-based (OWA)
 * ingestion; this app ingests via file upload instead, so the same intent
 * (generate volume + a mix of valid / malformed / irrelevant test cases,
 * with pacing controls and a correlatable log) is retargeted at that.
 *
 * Session handling reuses utils/sessionManager.js — no separate
 * "--login-setup" mode is needed; `npm run auth:login` already covers it.
 *
 * Every generated filename embeds a unique per-run test ID
 * (e.g. "LT-20260824-161055-0007-valid-multi-row.xlsx") so results can be
 * correlated later against whatever case/receipt records the app created —
 * cross-check the "Receipt" values logged here against the Cash Inflow
 * Tracker grid, and the filename itself against "Recent ingests".
 *
 * CLI options (all optional):
 *   --count=N          total files to upload (default 20)
 *   --ratio=v:m:n       valid:malformed:noise ratio (default 60:25:15)
 *   --rate=N            target uploads per minute (default 10)
 *   --pattern=drip|burst  pacing style (default drip)
 *   --out=<path>        CSV output path (default load-test-results/load-test-<runId>.csv)
 *
 * Run with: node load-test-gfs-receipt-upload.js --count=30 --ratio=50:30:20 --rate=15 --pattern=burst
 * Requires a captured session (npm run auth:login).
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;

function parseArgs(argv) {
  const opts = { count: 20, ratio: '60:25:15', rate: 10, pattern: 'drip', out: null };
  for (const arg of argv) {
    const m = arg.match(/^--([a-z]+)=(.+)$/i);
    if (m) opts[m[1]] = m[2];
  }
  opts.count = Number(opts.count);
  opts.rate = Number(opts.rate);
  const [v, m, n] = opts.ratio.split(':').map(Number);
  opts.ratio = { valid: v, malformed: m, noise: n };
  return opts;
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function nextDelayMs(pattern, rate) {
  const baseMs = 60000 / rate;
  if (pattern === 'burst') {
    return Math.random() < 0.7 ? randomBetween(200, 900) : randomBetween(baseMs * 2, baseMs * 4);
  }
  return randomBetween(baseMs * 0.6, baseMs * 1.4);
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Builds the ordered list of { category, template } assignments matching the requested ratio, cycling templates for variety when count exceeds the catalog size. */
function planUploads(count, ratio) {
  const catalogs = { valid: validTemplates, malformed: malformedTemplates, noise: noiseTemplates };
  const totalRatio = ratio.valid + ratio.malformed + ratio.noise;
  const targetCounts = {
    valid: Math.round((count * ratio.valid) / totalRatio),
    malformed: Math.round((count * ratio.malformed) / totalRatio),
  };
  targetCounts.noise = count - targetCounts.valid - targetCounts.malformed;

  const plan = [];
  for (const category of ['valid', 'malformed', 'noise']) {
    const templates = catalogs[category];
    for (let i = 0; i < targetCounts[category]; i++) {
      plan.push({ category, template: templates[i % templates.length] });
    }
  }
  return shuffle(plan);
}

function csvEscape(value) {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(filePath, rows) {
  const headers = ['timestamp', 'testId', 'category', 'variant', 'filename', 'httpStatus', 'ingestStatus', 'expectedFailure', 'receiptIds', 'amounts', 'currencies', 'rowCount', 'error'];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','));
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lines.join('\n') + '\n');
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  const runId = fileTimestamp();
  const filesDir = path.resolve(process.cwd(), 'load-test-files', runId);
  const outPath = opts.out ? path.resolve(process.cwd(), opts.out) : path.resolve(process.cwd(), 'load-test-results', `load-test-${runId}.csv`);
  fs.mkdirSync(filesDir, { recursive: true });

  const plan = planUploads(opts.count, opts.ratio);
  console.log(`Run ${runId}: ${plan.length} upload(s) planned — valid:${opts.ratio.valid} malformed:${opts.ratio.malformed} noise:${opts.ratio.noise} ratio, ${opts.pattern} pattern @ ~${opts.rate}/min.`);

  const browser = await chromium.launch({ headless: !(/^(1|true)$/i.test(process.env.HEADED || '') || process.argv.includes('--headed')), args: ['--start-maximized', '--window-size=1920,1080'] });
  const { page } = await getAuthenticatedContext(browser, { contextOptions: { viewport: null } });
  const upload = new GfsReceiptUploadPage(page);
  await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await upload.expectLoaded();

  const results = [];

  for (let i = 0; i < plan.length; i++) {
    const { category, template } = plan[i];
    const testId = `LT-${runId}-${String(i + 1).padStart(4, '0')}`;
    const built = template.build(testId);
    const filename = `${testId}-${template.variant}.${built.extension}`;
    const filePath = path.join(filesDir, filename);
    await buildReceiptFile(filePath, built.headers, built.rows, built.extension);

    const receiptIdx = built.headers.indexOf('Receipt');
    const amountIdx = built.headers.indexOf('Amount');
    const currencyIdx = built.headers.indexOf('Currency');
    const receiptIds = receiptIdx >= 0 ? built.rows.map((r) => r[receiptIdx]).join(';') : '';
    const amounts = amountIdx >= 0 ? built.rows.map((r) => r[amountIdx]).join(';') : '';
    const currencies = currencyIdx >= 0 ? built.rows.map((r) => r[currencyIdx]).join(';') : '';

    let httpStatus = null;
    let error = '';
    try {
      const [response] = await Promise.all([
        // The upload now POSTs to /ar/upload (or /created-receipts/ingest) and can take >20s.
        page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 45000 }),
        upload.browseAndUploadFile(filePath),
      ]);
      httpStatus = response.status();
    } catch (err) {
      error = err.message;
    }

    const logged = {
      timestamp: new Date().toISOString(),
      testId,
      category,
      variant: template.variant,
      filename,
      httpStatus,
      expectedFailure: built.expectFailure,
      receiptIds,
      amounts,
      currencies,
      rowCount: built.rows.length,
      error,
    };
    results.push(logged);
    console.log(
      `[${i + 1}/${plan.length}] ${category}/${template.variant} -> ${filename}: ` +
        (httpStatus !== null ? `HTTP ${httpStatus}` : `NO RESPONSE (${error})`)
    );

    if (i < plan.length - 1) {
      await page.waitForTimeout(nextDelayMs(opts.pattern, opts.rate));
    }
  }

  // Status per file from "Recent ingests" (newest first).
  await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await upload.expectLoaded();
  await page.waitForTimeout(3000);
  const ingestStatuses = await upload.getIngestStatuses();
  results.forEach((r) => (r.ingestStatus = ingestStatuses.get(r.filename) || '(not in Recent ingests)'));

  writeCsv(outPath, results);

  // Every "valid" upload must be ingested (HTTP 2xx and "Processed"); malformed
  // and noise files stay informational since they are deliberately bad input.
  let failures = 0;
  console.log('\n--- Checks ---');
  for (const r of results.filter((x) => x.category === 'valid')) {
    const label = `Valid upload "${r.filename}" ingested successfully (HTTP 2xx and "Processed" in Recent ingests)`;
    const why = !(r.httpStatus >= 200 && r.httpStatus < 300) ? (r.httpStatus !== null ? `got HTTP ${r.httpStatus}` : `no response (${r.error})`) : r.ingestStatus !== 'Processed' ? `Recent ingests shows "${r.ingestStatus}"` : '';
    if (why) { failures++; console.log(`FAIL: ${label}\n      ${why}`); } else console.log(`PASS: ${label}`);
  }

  console.log('\n--- Summary by category ---');
  for (const category of ['valid', 'malformed', 'noise']) {
    const rows = results.filter((r) => r.category === category);
    const byStatus = {};
    rows.forEach((r) => {
      const key = r.httpStatus ?? 'no-response';
      byStatus[key] = (byStatus[key] || 0) + 1;
    });
    console.log(`${category} (${rows.length}): ${JSON.stringify(byStatus)}`);
  }
  console.log(`\nGenerated files: ${filesDir}`);
  console.log(`CSV log: ${outPath}`);
  console.log('Cross-check "receiptIds" above against the Cash Inflow Tracker grid, and "filename" against Recent ingests, to see how many case records the app actually created.');

  await browser.close();
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error('Load test crashed unexpectedly:', err.message);
  process.exit(1);
});

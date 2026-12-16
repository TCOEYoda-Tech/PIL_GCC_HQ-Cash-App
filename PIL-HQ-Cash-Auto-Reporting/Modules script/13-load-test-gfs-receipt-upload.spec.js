const fs = require('fs');
const path = require('path');
const { test, expect } = require('../testContexts/baseTest');
const { BASE_URL } = require('../utils/config');
const { buildReceiptFile } = require('../utils/receiptFileBuilder');
const { validTemplates, malformedTemplates, noiseTemplates } = require('../testData/receiptLoadTestTemplates');
const { fileTimestamp } = require('../utils/dateUtils');
const logger = require('../utils/logger');
const { GfsReceiptUploadPage } = require('../pages/GfsReceiptUploadPage');

/**
 * Load/variety test for the real HQ Cash Application ingestion path — the
 * "Receipt Upload" screen (GFS Receipt File nav item, /ar/upload). Adapted
 * from an original spec written for a different desk's email-based (OWA)
 * ingestion; this app ingests via file upload instead, so the same intent
 * (generate volume + a mix of valid / malformed / irrelevant test cases,
 * with pacing controls and a correlatable log) is retargeted at that.
 *
 * This is NOT a correctness test in the usual sense — it's a traffic/load
 * generator. It logs every upload's HTTP status and writes a CSV, and
 * additionally asserts that every "valid" category upload (which is never
 * expected to fail) genuinely got a 2xx ingest response, so a regression in
 * the happy path still produces a real PASS/FAIL rather than always
 * passing. Malformed/noise category results remain informational only
 * (logged, not asserted), exactly as before.
 *
 * Every generated filename embeds a unique per-run test ID
 * (e.g. "LT-20260824-161055-0007-valid-multi-row.xlsx") so results can be
 * correlated later against whatever case/receipt records the app created —
 * cross-check the "receiptIds" logged here against the Cash Inflow Tracker
 * grid, and the filename itself against "Recent ingests".
 *
 * Ported from the standalone load-test-gfs-receipt-upload.js script into a
 * real test.describe()/test() so this module's PASS/FAIL and CSV output
 * show up in the scheduler's Excel report the same way every other module
 * does — the standalone version used its own chromium.launch()/session
 * management and CLI flags (bypassing the test runner entirely, which is
 * why Playwright always reported "No tests found" for it, and why
 * `npx playwright test` can't forward its old --count/--ratio/etc. flags
 * anyway). Those CLI options are now env vars instead:
 *
 * Env overrides:
 *   LOADTEST_COUNT     total files to upload (default 20)
 *   LOADTEST_RATIO      valid:malformed:noise ratio (default "60:25:15")
 *   LOADTEST_RATE       target uploads per minute (default 10)
 *   LOADTEST_PATTERN    pacing style: drip|burst (default "drip")
 *   LOADTEST_OUT        CSV output path (default load-test-results/load-test-<runId>.csv)
 */
const UPLOAD_URL = `${BASE_URL}/ar/upload`;

function parseRatio(ratioStr) {
  const [v, m, n] = ratioStr.split(':').map(Number);
  return { valid: v, malformed: m, noise: n };
}

const LOADTEST_OPTS = {
  count: Number(process.env.LOADTEST_COUNT) || 20,
  ratio: parseRatio(process.env.LOADTEST_RATIO || '60:25:15'),
  rate: Number(process.env.LOADTEST_RATE) || 10,
  pattern: process.env.LOADTEST_PATTERN || 'drip',
  out: process.env.LOADTEST_OUT || null,
};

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

test.describe('GFS Receipt File - Load Test', () => {
  const results = [];

  function check(label, fn) {
    try {
      fn();
      results.push({ label, status: 'PASS' });
      logger.info(`PASS: ${label}`);
      return true;
    } catch (error) {
      results.push({ label, status: 'FAIL', error: error.message });
      logger.error(`FAIL: ${label} -> ${error.message}`);
      expect.soft(error.message, label).toBe(undefined);
      return false;
    }
  }

  test('generates a mixed-ratio load test batch against the GFS Receipt File upload screen', async ({ pages }, testInfo) => {
    const opts = LOADTEST_OPTS;
    const runId = fileTimestamp();
    const filesDir = path.resolve(process.cwd(), 'load-test-files', runId);
    const outPath = opts.out ? path.resolve(process.cwd(), opts.out) : path.resolve(process.cwd(), 'load-test-results', `load-test-${runId}.csv`);
    fs.mkdirSync(filesDir, { recursive: true });

    const plan = planUploads(opts.count, opts.ratio);
    logger.step(`Run ${runId}: ${plan.length} upload(s) planned — valid:${opts.ratio.valid} malformed:${opts.ratio.malformed} noise:${opts.ratio.noise} ratio, ${opts.pattern} pattern @ ~${opts.rate}/min.`);

    await pages.page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await pages.gfsReceiptUpload.expectLoaded();

    const uploadResults = [];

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
          pages.page.waitForResponse((r) => GfsReceiptUploadPage.isIngestResponse(r), { timeout: 45000 }), // the /ar/upload POST can take >20s (seen live 2026-10-19)
          pages.gfsReceiptUpload.browseAndUploadFile(filePath),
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
      uploadResults.push(logged);
      logger.info(
        `[${i + 1}/${plan.length}] ${category}/${template.variant} -> ${filename}: ` +
          (httpStatus !== null ? `HTTP ${httpStatus}` : `NO RESPONSE (${error})`)
      );

      if (i < plan.length - 1) {
        await pages.page.waitForTimeout(nextDelayMs(opts.pattern, opts.rate));
      }
    }

    // An HTTP 2xx from the upload POST only means the request was accepted;
    // the "Recent ingests" grid's Status column is the app's own verdict on
    // whether the file was actually processed. Give the last upload a moment
    // to land, then read it back for every file.
    await pages.page.waitForTimeout(5000);
    await pages.page.reload({ waitUntil: 'domcontentloaded' });
    await pages.gfsReceiptUpload.expectLoaded();
    const ingestStatuses = await pages.gfsReceiptUpload.getIngestStatuses();
    uploadResults.forEach((r) => {
      r.ingestStatus = ingestStatuses.get(r.filename) || '(not in Recent ingests)';
    });

    writeCsv(outPath, uploadResults);

    logger.step('Summary by category');
    for (const category of ['valid', 'malformed', 'noise']) {
      const rows = uploadResults.filter((r) => r.category === category);
      const byStatus = {};
      rows.forEach((r) => {
        const key = r.httpStatus ?? 'no-response';
        byStatus[key] = (byStatus[key] || 0) + 1;
      });
      logger.info(`${category} (${rows.length}): ${JSON.stringify(byStatus)}`);
    }
    logger.info(`Generated files: ${filesDir}`);
    logger.info(`CSV log: ${outPath}`);
    logger.info('Cross-check "receiptIds" above against the Cash Inflow Tracker grid, and "filename" against Recent ingests, to see how many case records the app actually created.');

    await testInfo.attach('load-test-csv', { path: outPath });

    // Genuine assertion (the original script had none): every "valid"
    // category upload is never expected to fail, so it must have gotten a
    // real 2xx ingest response. Malformed/noise results stay informational
    // only (logged above, not asserted) since they're deliberately bad
    // input or irrelevant noise.
    const validResults = uploadResults.filter((r) => r.category === 'valid');
    validResults.forEach((r) => {
      check(`Valid upload "${r.filename}" ingested successfully (HTTP 2xx and "Processed" in Recent ingests)`, () => {
        if (!(r.httpStatus >= 200 && r.httpStatus < 300)) {
          throw new Error(r.httpStatus !== null ? `got HTTP ${r.httpStatus}` : `no response (${r.error})`);
        }
        if (r.ingestStatus !== 'Processed') throw new Error(`Recent ingests shows "${r.ingestStatus}"`);
      });
    });

    const failed = results.filter((r) => r.status === 'FAIL');
    logger.step(`Summary: ${results.length - failed.length}/${results.length} checks passed`);
    if (failed.length) {
      logger.error(`${failed.length} check(s) failed:`);
      failed.forEach((f) => logger.error(`  - ${f.label}: ${f.error}`));
    }
  });
});

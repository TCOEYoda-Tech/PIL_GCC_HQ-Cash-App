/**
 * Archives every artifact from a run into a unique, never-overwritten folder:
 *   execution-results/archive/<runId>/
 *     Playwright-Test-Report.xlsx
 *     results.json
 *     html-report/                 (full Playwright HTML report)
 *     artifacts/Pass/<test-slug>/  (trace.zip, video.webm if captured)
 *     artifacts/Fail/<test-slug>/  (trace.zip, video.webm, screenshot.png)
 *
 * Also mirrors the report into execution-results/Pass and/or Fail (whichever
 * apply) so those folders stay a quick "latest at a glance" view, while the
 * archive/ tree is the permanent, full-fidelity history.
 */
const fs = require('fs');
const path = require('path');

function slugify(title) {
  return title.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 80);
}

function copyIfExists(src, dest) {
  if (src && fs.existsSync(src)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    return true;
  }
  return false;
}

/**
 * @param {object} opts
 *   runId, archiveDir, passDir, failDir
 *   rawJsonPath        - the run's raw Playwright JSON results
 *   reportXlsxPath     - the generated Playwright-Test-Report.xlsx for this run
 *   rows               - flattened test rows from excelReportGenerator (for per-test attachment archival)
 *
 *   Note: the HTML report is NOT copied here — executionEngine.js points
 *   PLAYWRIGHT_HTML_REPORT directly at its final archive/<runId>/html-report
 *   location, so it's already in place; copying it again here would just
 *   duplicate it onto itself.
 */
function archiveRun(opts) {
  const { runId, archiveDir, passDir, failDir, rawJsonPath, reportXlsxPath, rows } = opts;
  const runDir = path.join(archiveDir, runId);
  fs.mkdirSync(runDir, { recursive: true });

  copyIfExists(rawJsonPath, path.join(runDir, 'results.json'));
  copyIfExists(reportXlsxPath, path.join(runDir, 'Playwright-Test-Report.xlsx'));

  // Per-test attachments (trace/video/screenshot), grouped by outcome.
  for (const row of rows) {
    if (!row.attachments || row.attachments.length === 0) continue;
    const bucket = row.status === 'Failed' ? 'Fail' : 'Pass';
    const testDir = path.join(runDir, 'artifacts', bucket, slugify(row.testName));
    for (const attachment of row.attachments) {
      if (attachment.path && fs.existsSync(attachment.path)) {
        const destName = path.basename(attachment.path);
        copyIfExists(attachment.path, path.join(testDir, destName));
      }
    }
  }

  const passed = rows.filter((r) => r.status === 'Passed').length;
  const failed = rows.filter((r) => r.status === 'Failed').length;

  const mirrored = [];
  if (passed > 0) {
    const dest = path.join(passDir, `Playwright-Test-Report_${runId}.xlsx`);
    if (copyIfExists(reportXlsxPath, dest)) mirrored.push(dest);
  }
  if (failed > 0) {
    const dest = path.join(failDir, `Playwright-Test-Report_${runId}.xlsx`);
    if (copyIfExists(reportXlsxPath, dest)) mirrored.push(dest);
  }

  return { runDir, mirrored };
}

module.exports = { archiveRun, slugify };

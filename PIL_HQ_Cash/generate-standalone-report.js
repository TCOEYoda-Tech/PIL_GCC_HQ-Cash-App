/**
 * Builds an Excel report from a standalone run folder (one <script>.log per
 * NN-*.js script, e.g. execution-results/run-all-01-21-<timestamp>).
 *
 *   node generate-standalone-report.js execution-results/run-all-01-21-20261022-130000
 *
 * Each script's log is parsed for its own "PASS: ..." / "FAIL: ..." /
 * "SKIP: ..." / "KNOWN DEFECT: ..." lines (every script prints one line per
 * check, optionally behind logger prefixes such as "[<time>] [INFO]"), plus
 * crashes ("Unexpected script error", "Script crashed", "Demo step failed").
 *
 * Script status:  Failed       - any FAIL line or crash
 *                 Known Defect - no FAIL, but a check hit a logged app defect
 *                 Pending      - no FAIL, at least one SKIP and no PASS
 *                 Passed       - otherwise
 *
 * Writes <run folder>/Standalone_Run_Report_<timestamp>.xlsx with sheets
 * Summary, Action Points, Scripts, Checks, Failed and Known Defects.
 *
 * Action Points rolls the "AP-NN ..." checks up per action point
 * (testData/actionPoints.js): Failed if any check failed, Known Defect if a
 * check hit a logged "not delivered yet" defect, Passed if all passed,
 * Pending if only skipped (no data), Not testable when it cannot be checked
 * in Dev. The roll-up also goes to email-summary.json as `actionPoints`.
 */
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { fileTimestamp } = require('./utils/dateUtils');
const ACTION_POINTS = require('./testData/actionPoints');

const runDir = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(runDir)) {
  console.error('Usage: node generate-standalone-report.js <run folder with NN-*.log files>');
  process.exit(1);
}

// Report title; REPORT_APP_NAME lets the same report cover suite runs too.
const APP_NAME = process.env.REPORT_APP_NAME || 'PIL HQ Cash - Standalone Scripts 01-21';
const COLORS = { Passed: 'FFC6EFCE', Failed: 'FFFFC7CE', Pending: 'FFFFEB9C', 'Known Defect': 'FFE8DAEF' };
const RESULT_STATUS = { PASS: 'Passed', FAIL: 'Failed', SKIP: 'Pending', 'KNOWN DEFECT': 'Known Defect' };
const CHECK_LINE = /^\s*(?:\[[^\]]*\]\s*)*(PASS|FAIL|SKIP|KNOWN DEFECT)\s*:\s*(.*)$/;
const CRASH = /Unexpected script error|Script crashed|Demo step failed/i;

function parseLog(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const checks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(CHECK_LINE);
    if (m) {
      // FAIL detail is on the indented line(s) that follow.
      let detail = '';
      for (let j = i + 1; j < lines.length && /^\s{4,}\S/.test(lines[j]) && !CHECK_LINE.test(lines[j]); j++) detail += (detail ? ' ' : '') + lines[j].trim();
      checks.push({ result: m[1], check: m[2].trim(), detail });
    } else if (CRASH.test(lines[i])) {
      checks.push({ result: 'FAIL', check: 'Script error', detail: lines[i].trim() + (lines[i + 1] ? ' ' + lines[i + 1].trim() : '') });
    }
  }
  return checks;
}

(async () => {
  const scripts = fs.readdirSync(runDir).filter((f) => /^\d\d-.*\.log$/.test(f)).sort();
  const rows = scripts.map((f) => {
    const checks = parseLog(path.join(runDir, f));
    const count = (r) => checks.filter((c) => c.result === r).length;
    const pass = count('PASS'), fail = count('FAIL'), skip = count('SKIP'), known = count('KNOWN DEFECT');
    const status = fail ? 'Failed' : known ? 'Known Defect' : skip && !pass ? 'Pending' : pass ? 'Passed' : 'Pending';
    return { script: f.replace(/\.log$/, '.js'), status, pass, fail, skip, known, checks, log: path.join(runDir, f) };
  });

  // ---- Action points roll-up ----
  const apIdsOf = (label) => { const m = label.match(/^AP-([\d/]+)\b/); return m ? m[1].split('/').map(Number) : []; };
  const apRows = ACTION_POINTS.map((ap) => {
    const hits = [];
    rows.forEach((r) => r.checks.forEach((c) => { if (apIdsOf(c.check).includes(ap.id)) hits.push({ ...c, script: r.script }); }));
    const has = (res) => hits.some((h) => h.result === res);
    const status = ap.testable === false ? 'Not testable' : has('FAIL') ? 'Failed' : has('KNOWN DEFECT') ? 'Known Defect' : has('PASS') ? 'Passed' : 'Pending';
    const n = (res) => hits.filter((h) => h.result === res).length;
    const remarks = ap.testable === false ? ap.note
      : !hits.length ? 'No check ran (no data for this point in the run)'
      : status === 'Known Defect' ? `Not delivered in this build - ${(hits.find((h) => h.result === 'KNOWN DEFECT').check.split(' -> ')[0]).replace(/^AP-[\d/]+:\s*/, '')}`
      : status === 'Failed' ? `${n('FAIL')} check(s) failed - ${(hits.find((h) => h.result === 'FAIL').check).replace(/^AP-[\d/]+:\s*/, '')}`
      : status === 'Pending' ? `Only skipped: ${hits[0].check.replace(/^AP-[\d/]+:\s*/, '')}`
      : `${n('PASS')} check(s) passed`;
    return { ...ap, status, hits, remarks, pass: n('PASS'), fail: n('FAIL'), known: n('KNOWN DEFECT'), skip: n('SKIP') };
  });

  const wb = new ExcelJS.Workbook();
  const header = (ws) => { ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }]; };
  const paint = (cell, status) => { if (COLORS[status]) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS[status] } }; };
  const total = (key) => rows.reduce((s, r) => s + r[key], 0);
  const by = (s) => rows.filter((r) => r.status === s).length;

  const sum = wb.addWorksheet('Summary');
  sum.columns = [{ header: 'Metric', width: 38 }, { header: 'Value', width: 60 }];
  [
    ['Application', APP_NAME],
    ['Run folder', runDir],
    ['Generated', new Date().toLocaleString()],
    ['Scripts run', rows.length],
    ['Scripts passed', by('Passed')],
    ['Scripts failed', by('Failed')],
    ['Scripts with known app defects only', by('Known Defect')],
    ['Scripts pending', by('Pending')],
    ['Checks passed', total('pass')],
    ['Checks failed', total('fail')],
    ['Checks on known app defects', total('known')],
    ['Checks skipped', total('skip')],
  ].forEach((r) => sum.addRow(r));
  header(sum);

  const apWs = wb.addWorksheet('Action Points');
  apWs.columns = [
    { header: 'AP #', width: 6 }, { header: 'Action point', width: 44 }, { header: 'Bug Tracker ID', width: 14 }, { header: 'Status', width: 14 },
    { header: 'Scripts', width: 10 }, { header: 'Passed', width: 8 }, { header: 'Failed', width: 8 }, { header: 'Known defect', width: 12 }, { header: 'Skipped', width: 9 },
    { header: 'Checks', width: 110 }, { header: 'Remarks', width: 80 },
  ];
  apRows.forEach((a) => {
    const row = apWs.addRow([a.id, a.title, a.trackerId, a.status, a.scripts.join(', '), a.pass, a.fail, a.known, a.skip,
      a.hits.map((h) => `[${h.result}] ${h.script.slice(0, 2)}: ${h.check.split(' -> ')[0]}`).join('\n'), a.remarks]);
    row.alignment = { vertical: 'top', wrapText: true };
    paint(row.getCell(4), a.status === 'Not testable' ? 'Pending' : a.status);
  });
  header(apWs);
  ['Passed', 'Failed', 'Known Defect', 'Pending', 'Not testable'].forEach((st) => sum.addRow([`Action points ${st.toLowerCase()}`, apRows.filter((a) => a.status === st).length]));

  const sc = wb.addWorksheet('Scripts');
  sc.columns = [
    { header: 'Script', width: 58 }, { header: 'Status', width: 13 }, { header: 'Checks passed', width: 14 },
    { header: 'Checks failed', width: 14 }, { header: 'Known defects', width: 14 }, { header: 'Checks skipped', width: 15 }, { header: 'Log', width: 90 },
  ];
  rows.forEach((r) => paint(sc.addRow([r.script, r.status, r.pass, r.fail, r.known, r.skip, r.log]).getCell(2), r.status));
  header(sc);

  const ck = wb.addWorksheet('Checks');
  ck.columns = [{ header: 'Script', width: 50 }, { header: 'Result', width: 14 }, { header: 'Check', width: 90 }, { header: 'Details', width: 90 }];
  rows.forEach((r) => r.checks.forEach((c) => paint(ck.addRow([r.script, c.result, c.check, c.detail]).getCell(2), RESULT_STATUS[c.result])));
  header(ck);

  for (const [name, result] of [['Failed', 'FAIL'], ['Known Defects', 'KNOWN DEFECT']]) {
    const ws = wb.addWorksheet(name);
    ws.columns = [{ header: 'Script', width: 50 }, { header: 'Check', width: 90 }, { header: 'Details', width: 110 }];
    rows.forEach((r) => r.checks.filter((c) => c.result === result).forEach((c) => ws.addRow([r.script, c.check, c.detail])));
    header(ws);
  }

  const out = path.join(runDir, `Standalone_Run_Report_${fileTimestamp()}.xlsx`);
  await wb.xlsx.writeFile(out);

  // email-summary.json for reporting/send-email.ps1 (suite project): one row
  // per individual check, so the email shows every test case and its result.
  // Plain ASCII remarks — PowerShell 5.1 misreads some UTF-8 punctuation.
  const ascii = (t) => String(t || '').replace(/[—–→]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const items = [];
  const counts = { passed: 0, failed: 0, pending: 0, aborted: 0, knownDefects: 0, total: 0 };
  for (const r of rows) {
    // Skipped setup steps (e.g. "not resending the statement" when the data was
    // already seeded) are not test cases — they stay in the workbook only.
    for (const c of r.checks.filter((x) => x.result !== 'SKIP')) {
      const status = RESULT_STATUS[c.result];
      counts[{ Passed: 'passed', Failed: 'failed', Pending: 'pending', 'Known Defect': 'knownDefects' }[status]]++;
      counts.total++;
      const remarks = status === 'Passed' ? 'Execution successful' : status === 'Known Defect' ? `Logged app defect - ${c.check.split(' -> ')[1] || c.detail}` : c.detail || 'See log';
      items.push({ name: ascii(`${r.script.replace(/\.js$/, '')} - ${c.check.split(' -> ')[0]}`), status, remarks: ascii(remarks).slice(0, 220) });
    }
  }
  const actionPoints = apRows.map((a) => ({
    name: ascii(`AP ${String(a.id).padStart(2, '0')} - ${a.title} (Tracker #${a.trackerId})`),
    status: a.status,
    remarks: ascii(a.remarks).slice(0, 220),
  }));
  fs.writeFileSync(path.join(runDir, 'email-summary.json'), JSON.stringify({ appName: APP_NAME, generated: new Date().toISOString(), counts, actionPoints, modules: items }, null, 2));
  console.log(`Scripts: ${rows.length} | Passed ${by('Passed')} | Failed ${by('Failed')} | Known Defect ${by('Known Defect')} | Pending ${by('Pending')}`);
  rows.forEach((r) => console.log(`  ${r.status.padEnd(12)} ${r.script}  (pass ${r.pass}, fail ${r.fail}, known ${r.known}, skip ${r.skip})`));
  console.log('Action points: ' + ['Passed', 'Failed', 'Known Defect', 'Pending', 'Not testable'].map((st) => `${st} ${apRows.filter((a) => a.status === st).length}`).join(' | '));
  apRows.forEach((a) => console.log(`  AP-${String(a.id).padStart(2, '0')} ${a.status.padEnd(13)} ${a.title} - ${a.remarks}`));
  console.log(`Report: ${out}`);
})().catch((e) => { console.error(e); process.exit(1); });

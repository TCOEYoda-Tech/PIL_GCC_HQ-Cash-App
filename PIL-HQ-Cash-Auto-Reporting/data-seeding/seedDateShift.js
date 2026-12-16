const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

/**
 * Prepares dated copies of the seed files so the ingestion bot processes them
 * on the day they are sent (it only extracts the current/previous day's
 * transactions). Rule (requested 2026-10-25):
 *   - DBS bank statement: its statement day becomes YESTERDAY
 *   - Interim bank statement: the same anchor day becomes TODAY (all its other
 *     dates move by the same number of days, keeping their spacing)
 *   - Pre-Declaration forms: every date (the Payment Date) becomes TODAY
 *   - Anything else (Agent file, AR Ageing): copied unchanged
 * The anchor is the DBS statement day (the most common transaction date in
 * the DBS file), so the files stay consistent with each other. Originals are
 * never modified.
 */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');

// Whole-cell date strings only — descriptions are left alone.
const PATTERNS = [
  { re: /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/, parse: (m) => Date.UTC(+m[3], MON.findIndex((x) => x.toLowerCase() === m[2].toLowerCase()), +m[1]), fmt: (d) => `${pad(d.getUTCDate())}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}` },
  { re: /^(\d{4})-(\d{2})-(\d{2})(T[\d:.]+Z?)?$/, parse: (m) => Date.UTC(+m[1], +m[2] - 1, +m[3]), fmt: (d, m) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${m[4] || ''}` },
  { re: /^(\d{2})\/(\d{2})\/(\d{4})$/, parse: (m) => Date.UTC(+m[3], +m[2] - 1, +m[1]), fmt: (d) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}` },
];

const utcDay = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

/** Most common transaction date (UTC day) in the DBS statement: rows from 7, Date in column 1. */
async function dbsStatementDay(filePath) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const counts = {};
  const sheet = wb.worksheets[0];
  for (let r = 7; r <= sheet.rowCount; r++) {
    const v = sheet.getRow(r).getCell(1).value;
    let day = null;
    if (v instanceof Date) day = utcDay(v);
    else if (typeof v === 'string') for (const p of PATTERNS) { const m = v.trim().match(p.re); if (m) { day = p.parse(m); break; } }
    if (day !== null) counts[day] = (counts[day] || 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (!best) throw new Error(`No transaction dates found in ${path.basename(filePath)}.`);
  return Number(best[0]);
}

/** Rewrites every date cell of a workbook through move(utcDayMs) -> utcDayMs. */
async function rewriteDates(src, dest, move) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(src);
  let changed = 0;
  const samples = [];
  wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => {
    const v = cell.value;
    if (v instanceof Date) {
      cell.value = new Date(move(utcDay(v)) + (v.getTime() - utcDay(v)));
      changed++;
      if (samples.length < 2) samples.push(`${v.toISOString().slice(0, 10)}→${cell.value.toISOString().slice(0, 10)}`);
    } else if (typeof v === 'string') {
      for (const p of PATTERNS) {
        const m = v.trim().match(p.re);
        if (!m) continue;
        cell.value = p.fmt(new Date(move(p.parse(m))), m);
        changed++;
        if (samples.length < 2) samples.push(`${v}→${cell.value}`);
        break;
      }
    }
  })));
  await wb.xlsx.writeFile(dest);
  return { changed, samples };
}

/**
 * @param {{ srcDir: string, outDir: string, dbs: string, interim: string, preDeclarations: string[], copy: string[], today?: Date }} opts
 * @returns {Promise<{ outDir: string, log: string[] }>}
 */
async function prepareDatedSeedFiles({ srcDir, outDir, dbs, interim, preDeclarations, copy, today = new Date() }) {
  fs.mkdirSync(outDir, { recursive: true });
  const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const yesterdayUtc = todayUtc - DAY;
  const anchor = await dbsStatementDay(path.join(srcDir, dbs));
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const log = [`Anchor (DBS statement day): ${iso(anchor)}; yesterday ${iso(yesterdayUtc)}; today ${iso(todayUtc)}`];

  const plan = [
    [dbs, (d) => d + (yesterdayUtc - anchor), `DBS -> yesterday (${iso(yesterdayUtc)})`],
    [interim, (d) => d + (todayUtc - anchor), `Interim -> today (${iso(todayUtc)})`],
    ...preDeclarations.map((f) => [f, () => todayUtc, `Pre-Declaration -> today (${iso(todayUtc)})`]),
  ];
  for (const [file, move, label] of plan) {
    const { changed, samples } = await rewriteDates(path.join(srcDir, file), path.join(outDir, file), move);
    log.push(`${file}: ${label}; ${changed} date cell(s), e.g. ${samples.join(', ')}`);
  }
  for (const file of copy) {
    fs.copyFileSync(path.join(srcDir, file), path.join(outDir, file));
    log.push(`${file}: copied unchanged`);
  }
  return { outDir, log };
}

module.exports = { prepareDatedSeedFiles, dbsStatementDay };

const path = require('path');
const ExcelJS = require('exceljs');
const { parseDbsStatement } = require('./positiveFlowSource');
const { parsePreDeclarationForm, parseInterimBankStatement, parseArAgeingDynamic, deriveExpectedAutoMatch } = require('./preDeclarationInterimSource');

/**
 * Loads the seed files the HQ Cash data is built from (HQ_Cash_E2E_Test_Runbook.md
 * section 1) and derives what each process step should have produced, so the
 * process-workflow cases (spec 35) can compare the app against the source data
 * instead of skipping as "bot-side". File names default to the seeding set and
 * can be overridden with the same env vars specs 19/21 use.
 */
const ROOT = path.resolve(__dirname, '..');
const FILES = {
  dbs: process.env.POSITIVE_FLOW_DBS_FILE || 'DBS USD 2026 Oct19 (1).xlsx',
  arAgeing: process.env.POSITIVE_FLOW_AR_AGEING_FILE || '7. AR ageing (12) (2) (6).xlsx',
  agent: process.env.AGENT_FILE || 'Agent Mapping - Ramya File 1 (10).xlsx',
  interim: process.env.PREDECL_INTERIM_FILE || 'Interim Bank Statement (1) (2) (1) (4).xlsx',
  preDeclarations: (process.env.PREDECL_FORM_FILES || 'Pre_Declaration_automatch (4) (1).xlsx;Pre_Declaration_automatch (11).xlsx;Pre_Declaration_automatch_p (1).xlsx')
    .split(';')
    .map((f) => f.trim())
    .filter(Boolean),
};

let cached = null;

/** Office Names from the Agent Mapping file (column "Office Name"). */
async function parseAgentOffices(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const sheet = workbook.worksheets[0];
  const header = sheet.getRow(1).values.map((v) => String(v || '').trim().toLowerCase());
  const col = header.indexOf('office name');
  if (col < 1) throw new Error(`No "Office Name" column in ${path.basename(filePath)}.`);
  const names = new Set();
  for (let r = 2; r <= sheet.rowCount; r++) {
    const name = String(sheet.getRow(r).getCell(col).text || '').trim();
    if (name.length >= 4) names.add(name.toUpperCase());
  }
  return [...names];
}

const isoDay = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10));
const closeEnough = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 0.01;

/** First token of the line text that is an AR Invoice Reference or BL Number. */
function arTokenFor(text, arIndex) {
  for (const token of String(text || '').split(/[\s,]+/).filter(Boolean)) {
    if (arIndex.invoiceRefIndex.has(token)) return { token, field: 'Invoice Reference', records: arIndex.invoiceRefIndex.get(token) };
    if (arIndex.blNumberIndex.has(token)) return { token, field: 'BL Number', records: arIndex.blNumberIndex.get(token) };
  }
  return null;
}

async function loadSeed() {
  if (cached) return cached;
  const file = (name) => path.resolve(ROOT, name); // absolute paths (e.g. dated seed copies) also work
  const dbs = await parseDbsStatement(file(FILES.dbs));
  const arIndex = await parseArAgeingDynamic(file(FILES.arAgeing));
  const agentOffices = await parseAgentOffices(file(FILES.agent));
  const interim = await parseInterimBankStatement(file(FILES.interim));

  // The statement day is the most common transaction date; lines dated other
  // days are carried-over history the bot must not extract (TC-HP-002).
  const dayCounts = {};
  dbs.rows.forEach((r) => (dayCounts[isoDay(r.date)] = (dayCounts[isoDay(r.date)] || 0) + 1));
  const statementDay = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0][0];
  const account = (dbs.preamble.accountName.match(/\b\d{10,}\b/) || [''])[0];
  const currency = (dbs.preamble.accountName.match(/\b(USD|SGD)\b/) || ['USD'])[0];

  const lines = dbs.rows.map((r) => {
    const text = `${r.description1} ${r.description2}`;
    const ar = arTokenFor(r.description2, arIndex);
    const agentOffice = agentOffices.find((o) => text.toUpperCase().includes(o)) || null;
    const arRecord = ar ? ar.records.find((rec) => closeEnough(rec.outstandingAmount, r.credit)) || ar.records[0] : null;
    return {
      ...r,
      day: isoDay(r.date),
      text,
      isCredit: Boolean(r.credit),
      ar,
      arRecord,
      agentOffice,
      // Direct match (TC-PW-005): reference + outstanding amount + currency.
      expectAutoMatch: Boolean(ar && arRecord && closeEnough(arRecord.outstandingAmount, r.credit) && (arRecord.invoiceCurrency || currency) === currency),
    };
  });

  const preDeclarations = [];
  for (const name of FILES.preDeclarations) {
    const form = await parsePreDeclarationForm(file(name));
    preDeclarations.push({ file: name, form, expected: deriveExpectedAutoMatch({ preDecl: form, interimRows: interim.rows, arIndex }) });
  }

  const statementLines = lines.filter((l) => l.day === statementDay);
  cached = {
    files: FILES,
    statementDay,
    account,
    currency,
    arIndex,
    agentOffices,
    interim,
    lines,
    statementLines,
    credits: statementLines.filter((l) => l.isCredit),
    debitsOnly: statementLines.filter((l) => !l.isCredit && l.debit),
    otherDayLines: lines.filter((l) => l.day !== statementDay),
    preDeclarations,
  };
  return cached;
}

module.exports = { loadSeed, closeEnough, isoDay };

/**
 * Row generator for the bank-statement-format Excel file that feeds the Cash
 * Inflow Tracker via email ingestion (mailbox gcc-touchless-ar-test@yoda-tech.com).
 * Schema confirmed live from the user-provided seed file "1. Cash inflow
 * tracker.xlsx": Entity, Bank Statement Date, Bank Name, Bank Acc No,
 * Currency, Receipt Amount, Entered Amount, Name of Customer, Invoice,
 * BL Number — this is a DIFFERENT schema from the GFS Receipt Upload
 * screen's ingest format (testData/receiptLoadTestTemplates.js), a separate
 * ingestion path.
 */
const BANK_NAMES = ['Citibank', 'DBS', 'HSBC', 'OCBC', 'SCB', 'BOC'];
const CURRENCIES = ['USD', 'SGD', 'MYR', 'CNY', 'THB'];
const CUSTOMERS = [
  'YBU-TROYBURG CP',
  'YWA-WEHR ALTONA CP',
  'Nexus Ltd',
  'Pearl Delta Manufacturing',
  'Acme Trading',
  'Orion Freight Co',
  'Vantage Logistics',
  'Meridian Shipping Pte Ltd',
  'Solstice Marine Agency',
  'Harborview Traders',
];

const HEADERS = ['Entity', 'Bank Statement Date', 'Bank Name', 'Bank Acc No', 'Currency', 'Receipt Amount', 'Entered Amount', 'Name of Customer', 'Invoice', 'BL Number'];

function pick(arr, i) {
  return arr[i % arr.length];
}

function pad(n, width = 2) {
  return String(n).padStart(width, '0');
}

/** DD-MM-YYYY, `daysAgo` days before today. */
function dateStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

/**
 * Builds `count` varied rows for this schema. `seedOffset` shifts the
 * generated Invoice/BL numbers/account suffixes so multiple runs (or a
 * unique test ID) don't collide with earlier generated data.
 */
function buildCashInflowRows(count, seedOffset = 0) {
  const rows = [];
  for (let i = 0; i < count; i++) {
    const n = seedOffset + i;
    // A small spread of amount mismatches (Receipt vs Entered) for realism/variety,
    // most rows matching exactly like the seed file's real row did.
    const receiptAmount = (100 + (n % 50) * 37.35).toFixed(2);
    const hasVariance = n % 7 === 0;
    const enteredAmount = hasVariance ? (Number(receiptAmount) - 25.5).toFixed(2) : receiptAmount;

    rows.push([
      'PIL',
      dateStr(n % 30),
      pick(BANK_NAMES, n),
      String(9000 + (n % 900)),
      pick(CURRENCIES, n),
      receiptAmount,
      enteredAmount,
      pick(CUSTOMERS, n),
      `PFY${String(100000000 + n)}`,
      String(5000 + n),
    ]);
  }
  return rows;
}

module.exports = { HEADERS, buildCashInflowRows };

/**
 * Row generator matching the raw DBS bank statement format — confirmed live
 * from the user-provided seed file "DBS bank statements_Sept2.xlsx": a
 * 6-row metadata preamble (Account Details / Statement period / Opening,
 * Ledger, Available Balance) followed by a "Date, Value Date, Transaction
 * Description 1, Transaction Description 2, Debit, Credit, Running Balance"
 * table. This REPLACES the earlier flat "Cash Inflow Tracker" schema
 * (testData/cashInflowLoadTestTemplates.js) as the load test's data format.
 */
const ACCOUNT_LINE = 'PACIFIC INTERNATIONAL LINES    PTE LTD 0001000079019022 USD';

const COUNTERPARTIES = [
  'BANLE ENERGY INTERNATIONAL LIMITED',
  'MAGNIFICENCE SHIPPING MARITIME LIMITED',
  'BRAVERY SHIPPING MARITIME LIMITED',
  'GLOBAL ENERGY TRADING PTE LTD',
  'TOTALENERGIES MARINE FUELS PTE. LTD',
  'ORIENTAL COMMERCIAL AND SHIPPING CO',
  'CONVERA SINGAPORE PTE. LTD.',
  'SEA CONSORTIUM PTE LTD',
  'MERIDIAN SHIPPING PTE LTD',
  'VANTAGE LOGISTICS PTE LTD',
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pick(arr, i) {
  return arr[i % arr.length];
}

/** DD-Mon-YYYY, `daysAgo` days before today — matches the seed file's Value Date format (e.g. "01-Jul-2026"). */
function valueDateStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
}

function hex(seed, len) {
  let s = '';
  for (let i = 0; i < len; i++) s += Math.floor(((seed + i + 1) * 2654435761) % 16).toString(16);
  return s;
}

/** Fake UETR-style reference (matches the seed's "UETR Ref:<uuid>" pattern) — not a real UUID, just uuid-shaped and varied per row. */
function fakeUetrRef(n) {
  const h = hex(n, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

const HEADERS = ['Date', 'Value Date', 'Transaction Description 1', 'Transaction Description 2', 'Debit', 'Credit', 'Running Balance'];

/**
 * The 6-row metadata block that precedes the real header row in the seed
 * file's sheet, e.g.:
 *   Account Details for : | PACIFIC INTERNATIONAL LINES ... USD
 *   Statement as at :     | <from date> | To : | <to date>
 *   Opening Balance :     | <amount>
 *   Ledger Balance :      | <amount>
 *   Available Balance :   | <amount>
 */
function buildPreamble({ fromDate, toDate, openingBalance }) {
  return [
    ['Account Details for :', ACCOUNT_LINE],
    ['Statement as at :', fromDate, 'To :', toDate],
    ['Opening Balance :', openingBalance.toFixed(2)],
    ['Ledger Balance :', openingBalance.toFixed(2)],
    ['Available Balance :', openingBalance.toFixed(2)],
  ];
}

/**
 * Builds `count` varied transaction rows in the DBS statement schema,
 * running the balance down/up from `openingBalance` like a real statement
 * would. `seedOffset` shifts generated amounts/references so multiple runs
 * don't produce identical data.
 */
function buildDbsBankStatementRows(count, openingBalance = 42405415.08, seedOffset = 0) {
  const rows = [];
  const nowStr = new Date().toString(); // seed file populates every row's "Date" column with one shared generation timestamp, not a per-row date
  let balance = openingBalance;

  for (let i = 0; i < count; i++) {
    const n = seedOffset + i;
    const isDeposit = n % 3 === 0; // ~1/3 deposits (credits), like the seed's mix
    const amount = Number((500 + (n % 200) * 3671.42).toFixed(2));
    const counterparty = pick(COUNTERPARTIES, n);
    const valueDate = valueDateStr(n % 60);

    let description1;
    let description2;
    let debit = '';
    let credit = '';

    if (isDeposit) {
      description1 = 'DEPOSIT';
      // "SG<digits>" / "LGE<date>"-style references mimic BL/invoice-like
      // codes the seed's deposit rows carry — plausible material for
      // downstream BL/Invoice matching against AR Cash transaction data.
      description2 = `STR${4000000 + n}R2/1 0016RF${7000000 + n} ${counterparty} USD ${amount} SG${5250000 + n}\tLGE${valueDate.split('-').reverse().join('')}`;
      credit = String(amount);
      balance += amount;
    } else {
      description1 = 'WITHDRAWAL';
      description2 = `000000  BUNKR${400000 + n} 0016OT${2960000 + n} ${counterparty}  USD ${amount}   UETR Ref:${fakeUetrRef(n)}`;
      debit = String(amount);
      balance -= amount;
    }

    rows.push([nowStr, valueDate, description1, description2, debit, credit, balance.toFixed(2)]);
  }
  return rows;
}

module.exports = { HEADERS, buildPreamble, buildDbsBankStatementRows };

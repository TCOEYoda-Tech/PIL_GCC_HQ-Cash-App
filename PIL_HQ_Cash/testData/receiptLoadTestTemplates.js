/**
 * Content templates for load-test-gfs-receipt-upload.js. Kept separate from
 * the upload/sending logic so more variants can be added without touching
 * the runner.
 *
 * The "valid" schema below is the app's OWN stated schema (the Receipt
 * Upload dropzone's hint text, confirmed live 2026-08-20/21): "Created
 * date, Receipt, Customer, Invoice, Currency, Amount, Doc number, Status".
 * This has NOT been confirmed against a known-successful upload (every
 * upload attempted so far in this project either used a different, already-
 * known-mismatched schema, or hit the /created-receipts/ingest endpoint's
 * confirmed live 500-on-bad-schema defect) — so whether the app truly
 * accepts its own stated schema, including this file's exact date format,
 * is itself one of the things this load test should surface, not assume.
 *
 * Each generator takes a unique `testId` (e.g. "LT-0001") and returns
 * { variant, headers, rows, extension, expectFailure, description }.
 * `rows` are arrays of cell values in `headers` order. `expectFailure` is
 * this template's own prediction (not a guarantee) of whether the ingest
 * should reasonably be expected to fail, purely to make the run summary
 * more readable — the script itself must not assume it's correct.
 */

const CURRENCIES = ['USD', 'SGD', 'MYR', 'CNY', 'THB'];
const STATUSES = ['Matched', 'Pending', 'Unmatched'];
const CUSTOMERS = ['Nexus Ltd', 'Pearl Delta Manufacturing', 'Acme Trading', 'Orion Freight Co', 'Vantage Logistics'];

function pick(arr, i) {
  return arr[i % arr.length];
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** DD-MM-YYYY, `daysAgo` days before today. */
function dateStr(daysAgo = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
}

const VALID_HEADERS = ['Created date', 'Receipt', 'Customer', 'Invoice', 'Currency', 'Amount', 'Doc number', 'Status'];

function validRow(testId, rowIndex) {
  return [
    dateStr(rowIndex),
    `${testId}-R${rowIndex + 1}`,
    pick(CUSTOMERS, rowIndex),
    `INV-${testId}-${rowIndex + 1}`,
    pick(CURRENCIES, rowIndex),
    (1000 + rowIndex * 137.5).toFixed(2),
    `DOC-${testId}-${rowIndex + 1}`,
    pick(STATUSES, rowIndex),
  ];
}

const validTemplates = [
  {
    variant: 'valid-single-row',
    description: 'One well-formed row, USD, Matched.',
    build: (testId) => ({ headers: VALID_HEADERS, rows: [validRow(testId, 0)], extension: 'xlsx', expectFailure: false }),
  },
  {
    variant: 'valid-multi-row',
    description: 'Five well-formed rows, mixed currencies and statuses.',
    build: (testId) => ({ headers: VALID_HEADERS, rows: Array.from({ length: 5 }, (_, i) => validRow(testId, i)), extension: 'xlsx', expectFailure: false }),
  },
  {
    variant: 'valid-large-batch',
    description: 'Twelve well-formed rows — volume/throughput case.',
    build: (testId) => ({ headers: VALID_HEADERS, rows: Array.from({ length: 12 }, (_, i) => validRow(testId, i)), extension: 'xlsx', expectFailure: false }),
  },
  {
    variant: 'valid-single-row-csv',
    description: 'Same as valid-single-row but saved as .csv, not .xlsx.',
    build: (testId) => ({ headers: VALID_HEADERS, rows: [validRow(testId, 0)], extension: 'csv', expectFailure: false }),
  },
];

const malformedTemplates = [
  {
    variant: 'missing-receipt-column',
    description: 'Mandatory "Receipt" column omitted entirely.',
    build: (testId) => {
      const headers = VALID_HEADERS.filter((h) => h !== 'Receipt');
      const row = validRow(testId, 0);
      row.splice(VALID_HEADERS.indexOf('Receipt'), 1);
      return { headers, rows: [row], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'missing-amount-column',
    description: 'Mandatory "Amount" column omitted entirely.',
    build: (testId) => {
      const headers = VALID_HEADERS.filter((h) => h !== 'Amount');
      const row = validRow(testId, 0);
      row.splice(VALID_HEADERS.indexOf('Amount'), 1);
      return { headers, rows: [row], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'non-numeric-amount',
    description: 'Amount column contains text instead of a number.',
    build: (testId) => {
      const row = validRow(testId, 0);
      row[VALID_HEADERS.indexOf('Amount')] = 'N/A';
      return { headers: VALID_HEADERS, rows: [row], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'garbled-currency-code',
    description: 'Currency column holds an invalid, non-ISO code.',
    build: (testId) => {
      const row = validRow(testId, 0);
      row[VALID_HEADERS.indexOf('Currency')] = '???';
      return { headers: VALID_HEADERS, rows: [row], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'duplicate-receipt-within-file',
    description: 'Two rows in the same file reuse the same Receipt ID.',
    build: (testId) => {
      const r1 = validRow(testId, 0);
      const r2 = validRow(testId, 1);
      r2[VALID_HEADERS.indexOf('Receipt')] = r1[VALID_HEADERS.indexOf('Receipt')];
      return { headers: VALID_HEADERS, rows: [r1, r2], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'scrambled-column-order',
    description: 'Same valid data, but header/column order shuffled.',
    build: (testId) => {
      const order = [5, 1, 0, 6, 2, 7, 3, 4]; // Amount, Receipt, Created date, Doc number, Customer, Status, Invoice, Currency
      const headers = order.map((i) => VALID_HEADERS[i]);
      const row = validRow(testId, 0);
      const scrambled = order.map((i) => row[i]);
      return { headers, rows: [scrambled], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'unexpected-extra-columns',
    description: 'Valid columns plus extra, unexpected ones interspersed.',
    build: (testId) => {
      const headers = ['Internal Ref', ...VALID_HEADERS, 'Notes'];
      const row = validRow(testId, 0);
      return { headers, rows: [[`REF-${testId}`, ...row, 'auto-generated by load test']], extension: 'xlsx', expectFailure: true };
    },
  },
  {
    variant: 'empty-file-headers-only',
    description: 'Correct headers, zero data rows.',
    build: () => ({ headers: VALID_HEADERS, rows: [], extension: 'xlsx', expectFailure: true }),
  },
];

const noiseTemplates = [
  {
    variant: 'unrelated-inventory-sheet',
    description: 'A completely unrelated spreadsheet (product inventory), not receipts at all.',
    build: (testId) => ({
      headers: ['SKU', 'Product', 'Warehouse', 'Quantity', 'Unit Price'],
      rows: [[`SKU-${testId}`, 'Widget Assembly Kit', 'WH-3', 42, 19.99]],
      extension: 'xlsx',
      expectFailure: true,
    }),
  },
  {
    variant: 'prose-paragraph-only',
    description: 'No header row at all — just a paragraph of prose in the first cell.',
    build: (testId) => ({
      headers: ['Notes'],
      rows: [[`This is an unrelated internal note (test id ${testId}) about a change of destination discussion, not a real receipt upload.`]],
      extension: 'xlsx',
      expectFailure: true,
    }),
  },
  {
    variant: 'blank-rows-only',
    description: 'Correct headers, but every row is blank/whitespace.',
    build: () => ({ headers: VALID_HEADERS, rows: [Array(VALID_HEADERS.length).fill('')], extension: 'xlsx', expectFailure: true }),
  },
];

module.exports = { validTemplates, malformedTemplates, noiseTemplates, VALID_HEADERS };

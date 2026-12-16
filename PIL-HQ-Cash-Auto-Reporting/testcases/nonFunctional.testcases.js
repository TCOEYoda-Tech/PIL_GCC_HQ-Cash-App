/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Happy Path & Use Cases (NFR section)).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_NFR_001",
    "title": "End-to-end cash application achievable within the 5-click efficiency target",
    "description": "Verify a straightforward receipt can move from Dashboard review to Oracle-ready status within the platform's 5-click efficiency target",
    "preconditions": "Click meter reset to 0/5 (via 'Restart demo')",
    "steps": "1. Click a receipt row (1).\n2. Click 'Approve match' (2).\n3. Navigate to Oracle GFS Upload & Audit (3).\n4. Click 'Upload now' (4).\n5. Open Audit Log to confirm (5).",
    "expected": "Click meter reaches '5 / 5 clicks' and shows the complete state with the toast 'Cash application completed in 5 clicks — right at the target.'"
  },
  {
    "id": "TC_NFR_002",
    "title": "Solution scales across all 6 supported banks and multiple currencies",
    "description": "Verify the solution processes receipts across all 6 supported banks and 5+ currencies (USD, SGD, MYR, CNY, THB) without errors",
    "preconditions": "Representative receipts across all banks/currencies are ingested",
    "steps": "1. Process a batch spanning DBS, HSBC, OCBC, SCB, Citibank, and BOC across USD/SGD/MYR/CNY/THB.\n2. Confirm all receipts process without error.",
    "expected": "All bank/currency combinations process successfully with correct currency and bank attribution"
  },
  {
    "id": "TC_NFR_003",
    "title": "Every automated and manual action is auditable end-to-end",
    "description": "Verify the platform maintains a complete, traceable audit history for every automated and manual action across the full lifecycle",
    "preconditions": "A batch has completed its full lifecycle",
    "steps": "1. Trace a single receipt from ingestion through Oracle upload using the Audit Log.",
    "expected": "A complete, unbroken audit trail exists for the receipt covering ingestion, matching/exception handling, and Oracle upload"
  },
  {
    "id": "TC_NFR_004",
    "title": "Restart Demo cleanly resets session state",
    "description": "Verify 'Restart demo' resets the click meter, date filter, and any approved-in-session receipts back to their original state",
    "preconditions": "Several receipts approved during the session; click meter and date filter altered from default",
    "steps": "1. Click 'Restart demo'.\n2. Review the click meter, date filter, and previously approved receipts.",
    "expected": "Click meter resets to '0 / 5 clicks', date filter resets to today (29 Jul 2026), and previously approved receipts revert to their original status; toast confirms 'Demo reset to the beginning of the flow.'"
  }
];

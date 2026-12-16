/**
 * Known app data defects that shift Dashboard / Exceptions counts, confirmed
 * live. The count checks in specs 02, 03 and 07 accept exactly this gap
 * (when the receipt is inside the window) and report it as a known defect;
 * any other mismatch still fails. When a check logs that the gap is gone,
 * delete the entry here so the checks go back to being exact.
 */
module.exports = {
  // Confirmed 2026-12-03: Receipt Status AR with a blank Sub-Category (USD 200,736.00,
  // variance 189,186.00). It is listed under both the UnIdentified and Over paid
  // Exceptions tabs (tabs sum to "All exceptions" + 1), and the Dashboard counts it
  // in the AR receipts tile but in no "AR receipts Categories" entry (AR categories
  // and the panel total are 1 short).
  arReceiptWithoutCategory: {
    receiptId: 'RCT-01a235a1-b7b9-769e-9198-eac6f6d9cd13',
    statementDate: '13/Nov/2026',
    gap: 1,
    description: 'RCT-…eac6f6d9cd13 (Receipt Status AR, blank Sub-Category) is in both the UnIdentified and Over paid tabs and in no Dashboard AR category.',
  },
};

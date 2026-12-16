module.exports = {
  pageTitle: 'Dashboard',
  // 18-Nov-2026 build (re-confirmed 2026-11-24): "HQ Receipts" -> "AR receipts",
  // "Auto Matched" -> "Identified receipts", UnIdentified split with / without reference.
  kpiCards: [
    'Total bank transactions',
    'Credit transactions',
    'Debits eliminated',
    'AR receipts',
    'Unapplied Receipts',
    'UnIdentified with reference',
    'UnIdentified without reference',
    'Non-AR receipts',
    'Identified receipts',
    'Exceptions Cleared',
    'Pending exceptions',
  ],
  charts: ['Daily Processing Trend', 'Receipt Status Split', 'Match Accuracy'],
  // Real column order confirmed live 2026-08-19 (see DashboardPage.js's getHqReceiptsAmounts) —
  // includes "Category" and uses the real sentence-case labels, not the mockup's title case.
  gridColumns: ['Receipt ID', 'Customer Name', 'Amount', 'Currency', 'Category', 'Match status', 'Exception', 'Next action'],
  actionButtons: ['Full Tracker', 'Review Exceptions', 'Upload to Oracle', 'Restart Demo'],
  workspaceMenu: ['Dashboard', 'Cash Inflow Tracker', 'Exceptions', 'GFS Receipt File'],
  governanceMenu: ['Audit Log', 'Settings'],
};

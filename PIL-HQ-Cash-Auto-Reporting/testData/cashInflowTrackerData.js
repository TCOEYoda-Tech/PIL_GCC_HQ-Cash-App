module.exports = {
  pageTitle: 'Cash Inflow Tracker',
  quickFilters: ['Credit Only', 'HQ Only', 'Needs Review', 'Matched', 'Multi Invoice', 'Unknown Customer'],
  gridColumns: [
    'Receipt ID',
    'Entity',
    'Bank',
    'Currency',
    'Credit Amount',
    'Invoice Extracted',
    'BL Number',
    'Customer',
    'Category',
    'Status',
    'Auto Match %',
  ],
  // Seen live 2026-12-03: a submitted post declaration with a Non-AR Payment Confirmation
  // turns the receipt to Receipt Status "Non-AR" and its Category to that confirmation.
  nonArCategories: ['Agency Control', 'GL', 'Treasury', 'Tax', 'AP Refund'],
  statusBadges: {
    autoMatched: { label: 'Auto Matched', color: 'green' },
    exception: { label: 'Exception', color: 'red' },
    filteredOut: { label: 'Filtered Out', color: 'neutral' },
  },
  searchSamples: {
    customerName: 'Acme',
    invoiceNumber: 'INV-0001',
    blNumber: 'BL-0001',
    invalid: 'zzz-does-not-exist-zzz',
  },
};

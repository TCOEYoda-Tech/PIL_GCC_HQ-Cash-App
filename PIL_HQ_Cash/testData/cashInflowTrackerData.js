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

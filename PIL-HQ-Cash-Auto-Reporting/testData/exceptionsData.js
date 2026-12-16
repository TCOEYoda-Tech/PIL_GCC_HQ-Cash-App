module.exports = {
  pageTitle: 'Exceptions & Collaboration',
  // Re-confirmed live 2026-10-19: "Currency Difference" and "Multiple
  // Matches" are no longer exception categories in the app. Build of
  // 2-Nov-2026: "No Customer" and "Unknown Receipt" were replaced by
  // "UnIdentified" (action point 5).
  // 19-Nov-2026 build (re-confirmed 2026-11-30): tabs All exceptions, UnIdentified, Bank charges,
  // WHT, Short paid, Over paid, Applied, Unapplied. "Applied" overlaps the variance tabs (an HQ
  // receipt with a variance), so the tabs that partition "All exceptions" are the ones below.
  categories: [
    'All Exceptions',
    'UnIdentified',
    'Bank charges',
    'WHT',
    'Short paid',
    'Over paid',
    'Unapplied',
  ],
  // "Move to" options (a row can be moved between these and back)
  moveToOptions: ['UnIdentified', 'Bank charges', 'WHT', 'Short paid', 'Over paid'],
  notifyOptions: ['Customer PIC', 'AP', 'Agency', 'GM'],
  declarationOptions: ['Send Post Declaration', 'Send Post Declaration and Create a Receipt'],
  sampleQuery: {
    to: 'customer.pic@example.com',
    cc: 'ar.team@pilship.com',
    description: 'Please confirm the invoice reference for this receipt at your earliest convenience.',
  },
};

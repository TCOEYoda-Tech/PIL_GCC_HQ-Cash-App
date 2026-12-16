module.exports = {
  pageTitle: 'Audit Log',
  // Confirmed live 2026-08-25: no "Entity" column exists on the real grid.
  gridColumns: ['Timestamp', 'Actor', 'Action', 'Details'],
  systemActions: ['Bank Feed Sync', 'Auto Match', 'Exception Routing', 'Oracle GFS Upload'],
  userActions: ['Approved Match', 'Sent Query', 'Resolved Exception'],
  searchSamples: {
    actor: 'System',
    action: 'Auto Match',
    receiptId: 'RCPT-0001',
    invalid: 'zzz-does-not-exist-zzz',
  },
};

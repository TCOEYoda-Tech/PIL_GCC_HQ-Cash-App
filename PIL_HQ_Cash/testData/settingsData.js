// Confirmed live 2026-08-25 against /ar/settings — real card headings are
// sentence case ("Matching rules", not "Matching Rules"), and thresholds
// carry their real ≥/± prefixes.
module.exports = {
  pageTitle: 'Settings',
  // Re-confirmed live 2026-10-19: the "Oracle GFS connection" card has been
  // removed; a "Danger Zone — Dev Only" (Clear Database) panel sits below
  // the three remaining cards. Never interact with that panel.
  cards: ['Matching rules', 'Entity scope', 'Notifications'],
  matchingRules: {
    priorityOrder: 'Invoice > BL > Customer',
    autoApplyThreshold: '≥ 90%',
    currencyVarianceTolerance: '± 2.0%',
    continueOnCurrencyVariance: 'Enabled',
  },
  entityScope: {
    hqPrincipal: 'Included',
    agencyReceipts: 'Auto-filtered',
    nonArReceipts: 'Auto-filtered',
  },
  oracleGfsConnection: {
    environment: 'Production',
    batchCadence: 'Twice daily',
    // "Last sync" itself is dynamic (a relative time, e.g. "06 min ago") —
    // validated against real GFS activity in the Audit Log, not hardcoded here.
  },
  notifications: {
    // Real read-only display is "Auto · Day 3" / "Daily · 08:00" — these
    // fields become live dropdowns/toggle in edit mode (see
    // validate-settings-notifications-edit.js), so only the safely-stable
    // substrings are asserted here rather than the exact separator glyph.
    customerPicReminders: 'Auto',
    gmExceptionDigest: 'Daily',
    agencyAlerts: 'Enabled',
  },
};

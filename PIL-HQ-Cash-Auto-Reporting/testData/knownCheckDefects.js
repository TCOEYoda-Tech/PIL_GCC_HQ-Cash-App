/**
 * Known app defects for the check()-based specs 01-25, confirmed live on
 * 2026-10-20. Keyed by spec file name; each entry matches a check label.
 *
 * A matching check that FAILS is recorded as "KNOWN DEFECT" (logged and
 * annotated, but it does not fail the test). A matching check that PASSES
 * is annotated "known defect appears fixed" — remove its entry so it goes
 * back to being a normal check. The screen-wise specs 26-36 use
 * testData/knownDefects.js instead.
 */
const registry = {
  '10-validate-export-excel-cash-inflow-tracker.spec.js': [
    { match: /^#6 GFS Receipt File header uses "Customer Code"/, reason: 'Change request #6 not in the build yet: the GFS export still has "Customer Account Number".' },
  ],
  '17-validate-exceptions-select-all-and-filters.spec.js': [
    // Confirmed 2026-10-25 (22–25 Oct): Pending 19 = 3 Exceptions-page items + the 16
    // eliminated debit lines. Business rule (same date): Pending should equal the Exceptions page.
    { match: /^Exceptions page "All exceptions" count matches Dashboard "Pending Exceptions" KPI/, reason: 'Dashboard "Pending exceptions" counts the eliminated debit lines as pending (e.g. 19 = 3 exceptions + 16 debits) instead of equalling the Exceptions page total.' },
  ],
  '19-validate-positive-flow-dbs-email-to-hq-receipts.spec.js': [
    // Business rule (confirmed 2026-10-25): Name of Customer = remitter from the bank statement.
    // Seen 2026-10-25: COM202610169 shows "GOLD STAR LINE LTD" (correct); other HQ receipts show "0".
    { match: /^Cash Inflow Tracker: Name of Customer is filled in for/, reason: 'HQ receipts show Name of Customer "0" instead of the remitter named in the bank statement (e.g. TECREAL CONTAINER SERVICE LIMITED for SG1234567).' },
  ],
  '22-validate-settings-admin-editable-rules.spec.js': [
    { match: /persists after (leaving edit mode and )?reloading$/, reason: 'Settings edits show "updated" but are not saved — no save request is sent and values revert on reload.' },
  ],
  '25-validate-dashboard-config-and-post-declaration-template.spec.js': [
    { match: /^#1 Dashboard offers a control to configure \/ remove sections$/, reason: 'Change request #1: no control to configure/remove Dashboard sections exists yet.' },
    // Change request #15 (post-declaration email / template configuration in Settings) passes since 04-Dec-2026 - entry removed.
    // Seen live 2026-12-04: every exception tab (UnIdentified included) offers only "Send post declaration".
    { match: /^#15 "Declaration Notification" menu offers both post-declaration options/, reason: '"Send post declaration and create a receipt" is no longer offered - the Declaration Notification menu has only "Send post declaration" (seen 04-Dec-2026 on every exception tab).' },
  ],
};

// Action points (AR Cash Application, 27-Oct-2026): every point is an open
// "New Requirement" in Bug Tracker Pro (testData/actionPoints.js). A failing
// "AP-NN" check means the point is not delivered in the build yet, so it is
// reported as a known defect naming its tracker item. A passing one is noted
// as "appears fixed" by the check runner.
const ACTION_POINT_SCRIPTS = {
  '02': '02-validate-dashboard-kpi-relationships.spec.js',
  '08': '08-validate-cit-search-and-filters.spec.js',
  '10': '10-validate-export-excel-cash-inflow-tracker.spec.js',
  '11': '11-validate-matching-workspace-navigation.spec.js',
  '14': '14-validate-audit-log-date-filter-and-search.spec.js',
  '16': '16-validate-settings-notifications-edit.spec.js',
  '17': '17-validate-exceptions-select-all-and-filters.spec.js',
  '18': '18-validate-exceptions-row-action-buttons.spec.js',
  '19': '19-validate-positive-flow-dbs-email-to-hq-receipts.spec.js',
  '21': '21-validate-predeclaration-interim-statement-auto-match-flow.spec.js',
};
for (const ap of require('./actionPoints')) {
  const id = String(ap.id).padStart(2, '0');
  for (const script of ap.scripts) {
    const key = ACTION_POINT_SCRIPTS[script];
    (registry[key] = registry[key] || []).push({
      match: new RegExp(`^AP-(?:\\d+/)*${id}(?:/\\d+)*:`),
      reason: `Action point ${ap.id} (${ap.title}) is not delivered in this build yet - open New Requirement #${ap.trackerId} in Bug Tracker Pro.`,
    });
  }
}

module.exports = registry;

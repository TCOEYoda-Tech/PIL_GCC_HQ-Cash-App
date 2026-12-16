/**
 * AR Cash Application – Consolidated Action Points (27-Oct-2026), each logged in
 * Bug Tracker Pro (AZSupportTickets) as a "New Requirement" for PIL GCC-HQ CASH.
 *
 * Checks for an action point are labelled "AP-NN ..." (or "AP-NN/MM ..." when a
 * fix point and its test point share a check) so generate-standalone-report.js
 * can roll them up per action point. `scripts` lists the standalone scripts
 * that carry those checks; `testable: false` marks points that cannot be
 * verified from the Dev UI.
 */
module.exports = [
  { id: 1, trackerId: 12249, title: 'Correct attachment count', scripts: ['14'] },
  { id: 2, trackerId: 12250, title: 'Fix bank statement date processing', scripts: ['19'] },
  { id: 3, trackerId: 12251, title: 'Correct AR / Non-AR classification', scripts: ['08'] },
  { id: 4, trackerId: 12252, title: 'Improve receipt matching logic', scripts: ['16', '19'] },
  { id: 5, trackerId: 12253, title: 'Add an Unidentified category', scripts: ['08', '17'] },
  { id: 6, trackerId: 12254, title: 'Support later identification of unidentified receipts', scripts: ['21'] },
  { id: 7, trackerId: 12255, title: 'Prevent duplicate transactions', scripts: ['08', '19'] },
  { id: 8, trackerId: 12256, title: 'Improve audit trail visibility', scripts: ['14'] },
  { id: 9, trackerId: 12257, title: 'Create an Interim Statement tracker', scripts: ['21'] },
  { id: 10, trackerId: 12258, title: 'Improve manual matching', scripts: ['18'] },
  { id: 11, trackerId: 12259, title: 'Validate invoice numbers', scripts: ['08'] },
  { id: 12, trackerId: 12260, title: 'Fix the Approve Match function', scripts: ['11'] },
  { id: 13, trackerId: 12261, title: 'Prevent incorrect approvals', scripts: ['11'] },
  { id: 14, trackerId: 12262, title: 'Improve query and response tracking', scripts: ['17'] },
  { id: 15, trackerId: 12263, title: 'Improve rejected-item handling', scripts: ['11'] },
  { id: 16, trackerId: 12264, title: 'Improve the dashboard', scripts: ['02'] },
  { id: 17, trackerId: 12265, title: 'Improve query email wording', scripts: ['18'] },
  { id: 18, trackerId: 12266, title: 'Update the email template', scripts: ['18'] },
  { id: 19, trackerId: 12267, title: 'Automate GFS receipt file fields', scripts: ['10'] },
  { id: 20, trackerId: 12268, title: 'Integrate GFS aging data for production', scripts: [], testable: false, note: 'Production API integration — cannot be verified in the Dev environment.' },
  { id: 21, trackerId: 12269, title: 'Test all required templates', scripts: ['14'] },
  { id: 22, trackerId: 12270, title: 'Test date processing', scripts: ['19'] },
  { id: 23, trackerId: 12271, title: 'Test all matching scenarios', scripts: ['19'] },
  { id: 24, trackerId: 12272, title: 'Test Non-AR classification', scripts: ['08'] },
  { id: 25, trackerId: 12273, title: 'Test unidentified and exception handling', scripts: ['08', '17'] },
  { id: 26, trackerId: 12274, title: 'Test duplicate prevention', scripts: ['08', '19'] },
  { id: 27, trackerId: 12275, title: 'Test validation and approval workflows', scripts: ['08', '11'] },
  { id: 28, trackerId: 12276, title: 'Test interim statements and query responses', scripts: ['17', '21'] },
  { id: 29, trackerId: 12277, title: 'Retest the dashboard and reports', scripts: ['02'] },
];

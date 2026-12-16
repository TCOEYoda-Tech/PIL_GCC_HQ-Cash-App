/**
 * Known app defects / gaps against "PIL_GCC_HQ_Cash_V1_15-10-2026.xlsx",
 * each confirmed on the live app (build of 2026-10-19).
 *
 * Every case listed here keeps its real check but is marked "expected to
 * fail" (Playwright test.fail) with this description attached — the suite
 * stays green while the defect is open. When the app is fixed, that test
 * reports "Expected to fail, but passed": delete its entry here so it goes
 * back to being a normal check.
 *
 * Key = "<sheet>|<Test Case ID>" (see testcases/hqCashSuite.testcases.js).
 */
module.exports = {
  // ---- Dashboard ----
  'Dashboard|TC-DASH-018': 'From > To date range is accepted without a validation error.',
  // Seen 2026-12-04: both debit tiles are still on the Dashboard.
  'Dashboard|CR-DASH-004': 'Debit tiles "Total bank transactions" and "Debits eliminated" are still shown (18-Nov #5: show credits only).',

  // ---- Cash Inflow Tracker ----
  'Cash Inflow Tracker|TC-EXC-011': 'Currency is not editable in the row edit (only Applied Amount, Invoice and BL Number - re-confirmed 04-Dec-2026).',
  'Cash Inflow Tracker|TC-EXC-013': 'Edit audit entries read only "<receipt> edited" — no field name, old or new value.',
  // Seen 2026-12-04 (all confirmed on the live tracker):
  'Cash Inflow Tracker|CR-CIT-002': 'Receipt Status tiles are single-select: AR (97 rows) then "Unidentified with reference" shows only the 23 Unidentified-with-reference rows.',
  'Cash Inflow Tracker|CR-CIT-007': 'GFS receipt export leaves out "Unidentified without reference" receipts (CR: all categories except Non-AR).',
  'Cash Inflow Tracker|CR-CIT-011': 'BL Number repeats the invoice number on some receipts (e.g. TF5275779, SG5274651, TF5276182, JED600291900 in both Invoice and BL Number).',

  // ---- Exceptions & Collaboration ----
  'Exceptions & Collaboration|TC-EXC-006': 'Raise query "To" is empty — not pre-filled with the stakeholder.',
  'Exceptions & Collaboration|TC-EXC-021': 'Sidebar "Exceptions" item has no count badge.',
  // Seen 2026-12-04 on every exception tab, UnIdentified included.
  'Exceptions & Collaboration|TC-EXC-011': 'Declaration Notification offers only "Send post declaration" — "Send post declaration and create a receipt" is no longer there.',
  // Seen 2026-12-01 and 2026-12-04 (trace: the menu item is clicked, no request is sent, no message is shown).
  'Exceptions & Collaboration|TC-EXC-017': '"Move to" does nothing: choosing a category sends no request and the receipt stays in its sub-category.',
  'Exceptions & Collaboration|TC-EXC-018': '"Move to" does nothing: choosing a category sends no request and the receipts stay in their sub-category.',

  // ---- Receipt Matching Workspace ----
  'Receipt Matching Workspace|TC-RMW-002': 'No extraction-confidence percentage / progress bar in the workspace.',
  'Receipt Matching Workspace|TC-RMW-008': 'Send query modal "To" is empty — not pre-filled with the stakeholder.',
  // Seen 2026-12-04 (Raw bank statement: Bank Name, Statement Date, Receipt Amount, Invoice No, BL, Customer Name,
  // DESCRIPTION, Invoice / BL number detected, Customer detected, Customer records, Customer Code; Audit Trail: Action, Name, Timestamp).
  'Receipt Matching Workspace|CR-RMW-002': 'The detail screen shows no Match source (pre-declaration / post-declaration / ageing).',
  'Receipt Matching Workspace|CR-RMW-012': 'The workspace Audit Trail has no remarks column (Action, Name, Timestamp only).',
  'Receipt Matching Workspace|CR-RMW-015': 'The screen does not show where the customer name was detected (Column A / Column N / undetected).',
  'Receipt Matching Workspace|CR-RMW-018': 'Raw bank statement has no Ordering Party Name / Remittance Name under Description.',
  'Receipt Matching Workspace|CR-RMW-020': 'Raw bank statement has no Customer Site under Customer detected.',
  // Seen 2026-12-04 once the AR aging matches cards were read (reference ageing: AR ageing_17Nov.xlsx / AR Aging report - MELL (1).xlsx).
  'Receipt Matching Workspace|CR-RMW-011': 'A PIL receipt (RCT-...457e41d1a0c5) is matched to SG0279503 / HUA6M0095800, which are in the MEL ageing, not the PIL one.',
  'Receipt Matching Workspace|CR-RMW-017': 'Exceptions with no AR ageing match have no notification in their Audit Trail (no audit entries at all).',

  // ---- GFS Receipt Upload ----
  'GFS Receipt Upload|TC-RU-007': 'Recent ingests has no Bank column (bank auto-detection not shown).',
  // Confirmed 2026-10-21: a text file named .xlsx is listed as "Processed" with no error.
  'GFS Receipt Upload|TC-RU-014': 'A corrupted upload shows no error: re-confirmed 04-Dec-2026 it is simply not listed in Recent ingests (earlier it ended as "Processed").',

  // ---- Audit Trails ----
  'Audit Trails|TC-AL-007': 'No per-receipt "Audit Trail" action on the receipt lists — only reachable by searching Audit Trails.',
  'Audit Trails|TC-AL-009': 'Edit audit entries carry no old/new values.',
  // Confirmed 2026-10-21: upload entries read only "1 File Uploaded".
  'Audit Trails|TC-AL-013': 'GFS upload audit entries carry no file name, batch ID or control total (only "1 File Uploaded").',

  // ---- Settings ----
  'Settings|TC-SET-008': 'Settings edits show "updated" but are not saved — values revert on reload (no save request is sent).',

  // ---- Happy Path / Use Cases / Process Workflow ----
  'Happy Path|TC-HP-004': 'Auto Matched receipts do not appear in Created Receipts File.',
  'Use Cases|TC-UC-002': 'No "Cross Currency" exception flag/category.',
  'Use Cases|TC-UC-005': 'No "Intercompany (IC)" flag anywhere.',
  'Use Cases|TC-UC-009': 'No "Mark as NON-AR" action in the workspace or Exceptions screen.',
  'Use Cases|TC-UC-012': 'No "Download Template" option on the upload screen.',
  'Process Workflow|TC-PW-015': 'No "Mark as NON-AR" action in the workspace or Exceptions screen.',
  // Confirmed live 2026-10-21: system auto-matches are logged only as a generic
  // "Pre Declaration match — 1 receipt created" with no receipt ID/source/confidence.
  'Use Cases|TC-UC-001': 'Auto-match is not audited per receipt — no audit entry names the Auto Matched receipt or its match source/confidence.',
  // TC-UC-003 / TC-PW-018 (Short Payment with no matched invoice/BL, no variance) removed
  // 2026-12-02: both passed in the full run, so the defect is fixed.

  // ---- UI/UX ----
  'UIUx|TC-AL-013': 'Receipt references in Audit Trails are plain text, not links.',
  'UIUx|TC-AL-011#2': 'Audit Trails empty state hides the table headers.',
  'UIUx|TC-RU-006': 'Recent ingests has no Bank column.',
  'UIUx|TC-RMW-008': '"Edit match" was removed from the workspace (edits moved to the tracker row).',
  'UIUx|TC-RMW-010': 'Send query modal "To" is empty — not pre-filled with the stakeholder.',
  // Confirmed 2026-10-21 on RCT-…7859c286b71d (DJ2233445,TF7777778; 120 USD vs 20.74 outstanding):
  // only DJ2233445 is listed and the suggestion is "AUTO APPLY — matches a single open invoice exactly".
  'UIUx|TC-RMW-007': 'Multi-invoice receipt gets no split suggestion — workspace lists one invoice and suggests AUTO APPLY despite a variance.',
  'UIUx|TC-RMW-013': '"Approve match" is enabled with no warning/confirmation when the receipt has an unresolved variance.',
  'UIUx|TC-EXC-010': 'Raise query "To" is empty — not pre-filled with the stakeholder.',
  'UIUx|TC-EXC-011': 'Exception rows have no "Send reminder" action.',
  'UIUx|TC-EXC-013': 'Notify offers Customer PIC / AP / Agency only — no GM option.',
  'UIUx|TC-EXC-016': 'Exception categories "Currency Difference" and "Multiple Matches" no longer exist.',
  // Confirmed 2026-12-06 (same as Exceptions TC-EXC-011): the menu has only "Send post declaration".
  'UIUx|TC-EXC-014': 'Declaration Notification offers only "Send post declaration" - the "Send post declaration and create a receipt" option is no longer there.',
  'UIUx|TC-CIT-006': 'No "Export PDF" option on the tracker.',
  'UIUx|TC-CIT-007': '"Credit only" and "Needs review" quick-filter chips no longer exist.',
  // TC-CIT-016 (From > To accepted) fixed in the 2026-10-21 build — removed.

  // ---- Pre Declaration (confirmed live 2026-12-06) ----
  'Pre Declaration|CR-PD-004': 'Columns not in the 18-Nov agreed order: Payment Date is shown right after Received Date, before Response Date / From / Entity / Bank Name.',
  'Pre Declaration|CR-PD-015': 'No Remarks column: force close remarks are not shown on the Pre Declaration screen (only a "Force closed by" column, which shows "-" even on force-closed rows).',
  'Pre Declaration|CR-PD-019': 'Only the Response Date is shown, not the message that was sent (no message column or expandable row).',
  'Pre Declaration Form|CR-PDF-001': 'The form page still says links expire: "If the link has expired, wait for the next month\'s letter."',
  'Pre Declaration|CR-PD-014': 'Force Close can be confirmed without a remark (the remark is not mandatory).',
  // ---- Post Declaration form (live run with HQ_ALLOW_IRREVERSIBLE=1, 06/07-Dec-2026) ----
  'Post Declaration Form|CR-POD-001': 'The form shows Category "HQ" while the email and receipt say "AR"; invoices totalling 293.70 against a 294.70 variance are accepted with no warning, and no Total Amount is shown for the invoice lines.',
  'Post Declaration Form|CR-POD-002': 'The form shows Category "HQ" while the email and receipt say "AR".',
  'Post Declaration Form|CR-POD-003': 'The form shows Category "HQ" while the email and receipt say "AR".',
  'Post Declaration Form|CR-POD-004': 'The form shows Category "HQ" while the email and receipt say "AR".',
  'Post Declaration Form|CR-POD-005': 'The Unidentified with reference form asks for "Payment Confirmation" instead of the Invoice Details grid (Submit says "Payment Confirmation is required.").',
  'Post Declaration Form|CR-POD-006': 'No Remarks field on the form (rules workbook: Remarks available).',
  'Post Declaration Form|CR-POD-007': 'No Remarks field on the form (rules workbook: Remarks available).',
  'Post Declaration Form|CR-POD-008': 'No Remarks field on the form (rules workbook: Remarks available).',
  'Post Declaration Form|CR-POD-009': 'No Remarks field on the form (rules workbook: Remarks available).',
  'Post Declaration Form|CR-POD-010': 'No Remarks field on the form (rules workbook: Remarks available).',
  'Post Declaration Form|CR-POD-011': 'Payment Confirmation "Customer" enables only Customer Name: no Customer Code, no Invoice Details grid and no Remarks field.',
  'Pre Declaration Form|CR-PDF-005': 'No Recipient\'s name field on the Pre Declaration form.',
  'Pre Declaration Form|CR-PDF-007': 'Form fields not in the agreed order: Supporting document is near the end (after Remitted Amount) instead of straight after Invoice/BLNumber, Currency and Amount, before Customer Name.',
};

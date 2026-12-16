/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Process work flow).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_HQCA_001",
    "title": "Verify bank statement download",
    "description": "Verify Consolidated Bank Statement Download via Email",
    "preconditions": "Bank statements available in the configured email inbox for all 3 banks (CITI, SCB, DBS) across 10 accounts.",
    "steps": "1. Trigger the daily bank statement download.\n2. Confirm statements are retrieved for CITI, SCB, and DBS across all 10 accounts.\n3. Confirm files are in PDF or Excel format.",
    "expected": "Consolidated bank statements for all 3 banks and 10 accounts are downloaded successfully in PDF/Excel format."
  },
  {
    "id": "TC_HQCA_002",
    "title": "Verify Ageing Report download",
    "description": "Verify Ageing Report Is Downloaded Alongside the Bank Statement",
    "preconditions": "Ageing Report source is accessible.",
    "steps": "1. Trigger the daily download.\n2. Confirm the Ageing Report is downloaded together with the bank statements.",
    "expected": "Ageing Report is downloaded successfully in the same run as the bank statements."
  },
  {
    "id": "TC_HQCA_003",
    "title": "Verify previous-day filter",
    "description": "Verify Filter & Extract Restricts Data to Previous Day Only",
    "preconditions": "Bank statement contains transactions spanning multiple days.",
    "steps": "1. Run the filter & extract step.\n2. Review the date range of extracted lines.",
    "expected": "Only transactions dated the previous day are extracted; older lines are excluded."
  },
  {
    "id": "TC_HQCA_004",
    "title": "Verify field extraction",
    "description": "Verify Extraction Captures BU, Bank Account, Currency and Credit Lines",
    "preconditions": "Previous-day transactions available for extraction.",
    "steps": "1. Run the extraction step.\n2. Review the extracted fields for a sample transaction.",
    "expected": "BU (PIL/MELL), Bank Account, Currency (SGD/USD), and Credit Lines are correctly extracted for every transaction."
  },
  {
    "id": "TC_HQCA_005",
    "title": "Verify duplicate removal",
    "description": "Verify Duplicate Lines Carried Over From Prior Days Are Removed",
    "preconditions": "Current day's cumulative statement contains lines already processed on a prior day.",
    "steps": "1. Run the extraction step on the overlapping statement.\n2. Review the resulting extracted line count.",
    "expected": "Lines already processed on a prior day are identified as duplicates and removed from the current extraction."
  },
  {
    "id": "TC_HQCA_006",
    "title": "Verify AR/NON-AR classification",
    "description": "Verify Classification Into AR and NON-AR Receipt Lists",
    "preconditions": "Extracted credit lines are available for classification.",
    "steps": "1. Run the classification step using Customer Name, Invoice No., and BL No.\n2. Review the two resulting lists.",
    "expected": "Separate AR Receipts and NON-AR Receipts lists are created, with every credit line assigned to exactly one list."
  },
  {
    "id": "TC_HQCA_007",
    "title": "Verify HQ receipt status",
    "description": "Verify HQ (AR) Receipts Are Marked Matched or Matched-With-Validation",
    "preconditions": "Classification step has produced the AR Receipts list.",
    "steps": "1. Review an AR-classified receipt.\n2. Confirm its status against the Ageing Report reference.",
    "expected": "Receipt is marked Matched or Matched with validation, with reference to the Ageing Report."
  },
  {
    "id": "TC_HQCA_008",
    "title": "Verify NON-AR flag",
    "description": "Verify NON-AR Receipts Are Flagged Where Details Are Not Provided",
    "preconditions": "A credit line has no Customer Name, Invoice No., or BL No.",
    "steps": "1. Run the classification step on this line.\n2. Review the resulting classification.",
    "expected": "Line is classified as a NON-AR receipt where the required identifying details are not provided."
  },
  {
    "id": "TC_HQCA_009",
    "title": "Verify Step 1 invoice/BL match",
    "description": "Verify AR Matching Step 1 - Open Customer Invoices by Invoice No./BL No.",
    "preconditions": "AR receipt has a usable invoice number or BL number.",
    "steps": "1. Run Step 1 matching against Open Customer Invoices in GFS.\n2. Where a direct reference is unavailable, confirm cross-reference to the Customer Master (Ageing Report).",
    "expected": "Receipt is matched to the correct open invoice using invoice number or BL number, with Customer Master cross-reference used as a fallback."
  },
  {
    "id": "TC_HQCA_010",
    "title": "Verify Step 2 bank-ref match",
    "description": "Verify AR Matching Step 2 - Bank Statement Reference / Invoice or BL No.",
    "preconditions": "Receipt not matched in Step 1.",
    "steps": "1. Run Step 2 matching using the bank statement reference field and invoice/BL number.",
    "expected": "Receipt unresolved in Step 1 is matched using the bank statement reference or invoice/BL number in Step 2."
  },
  {
    "id": "TC_HQCA_011",
    "title": "Verify Step 3 pre-declaration match",
    "description": "Verify AR Matching Step 3 - Pre-Declaration Data",
    "preconditions": "Receipt not matched in Steps 1-2; a pre-declaration (email/pre-declared) record exists.",
    "steps": "1. Run Step 3 matching against pre-declaration data.",
    "expected": "Receipt unresolved in Steps 1-2 is matched using pre-declaration (email/pre-declared) data in Step 3."
  },
  {
    "id": "TC_HQCA_012",
    "title": "Verify Step 4 interim-statement match",
    "description": "Verify AR Matching Step 4 - Interim Bank Statements Data",
    "preconditions": "Receipt not matched in Steps 1-3; a corresponding Interim Bank Statement entry exists.",
    "steps": "1. Run Step 4 matching against Interim Bank Statements data.",
    "expected": "Receipt unresolved in Steps 1-3 is matched using Interim Bank Statements data in Step 4."
  },
  {
    "id": "TC_HQCA_013",
    "title": "Verify Step 5 final validation",
    "description": "Verify AR Matching Step 5 - Final Validation Against Ageing Report",
    "preconditions": "Receipt matched in one of Steps 1-4.",
    "steps": "1. Run the final validation step.\n2. Confirm amount and currency are checked against the Ageing Report.",
    "expected": "Matched receipt's amount and currency are validated against the Ageing Report before receipt creation."
  },
  {
    "id": "TC_HQCA_014",
    "title": "Verify receipt creation on match",
    "description": "Verify Each Matched Step Creates a Receipt in the GFS System",
    "preconditions": "A match is found at any of Steps 1-4.",
    "steps": "1. Confirm a match is found at a given step.\n2. Review the resulting GFS action.",
    "expected": "A receipt is created in the GFS System immediately once a match is found, regardless of which of the 5 steps resolved it."
  },
  {
    "id": "TC_HQCA_015",
    "title": "Verify amount/currency validation",
    "description": "Verify Created Receipts Are Validated for Amount and Currency Against the Ageing Report",
    "preconditions": "A receipt has just been created in GFS following a match.",
    "steps": "1. Review the receipt's validation outcome.\n2. Compare the receipt amount and currency to the Ageing Report.",
    "expected": "Every created receipt is validated for amount and currency against the Ageing Report."
  },
  {
    "id": "TC_HQCA_016",
    "title": "Verify matching sequence order",
    "description": "Verify the 5 AR Matching Steps Run Strictly in Sequence and Stop at First Match",
    "preconditions": "A receipt would match successfully at more than one step if tested independently.",
    "steps": "1. Trigger matching for the receipt.\n2. Trace which step actually resolved it.",
    "expected": "Steps are attempted in order 1 to 5; matching stops at the first successful step and later steps are not attempted."
  },
  {
    "id": "TC_HQCA_017",
    "title": "Verify Sampoorna check",
    "description": "Verify Sampoorna's Files Dataset Check Marks Item NON-AR",
    "preconditions": "An unresolved credit line has a corresponding entry in Sampoorna's Files Dataset.",
    "steps": "1. Check the line against Sampoorna's Files Dataset.\n2. Review the resulting classification.",
    "expected": "Line is marked NON-AR when data is found in Sampoorna's Files Dataset."
  },
  {
    "id": "TC_HQCA_018",
    "title": "Verify Agency/AP/GL/Treasury check",
    "description": "Verify Agency Control Team / AP / GL / Treasury Check Marks Item NON-AR",
    "preconditions": "An unresolved credit line has a corresponding entry with the Agency Control Team, AP, GL, or Treasury.",
    "steps": "1. Check the line against Agency Control Team / AP / GL / Treasury data.\n2. Review the resulting classification.",
    "expected": "Line is marked NON-AR when data is found via any of these sources."
  },
  {
    "id": "TC_HQCA_019",
    "title": "Verify no-data escalation email",
    "description": "Verify No-Match Across All Sources Triggers Email to Internal Teams",
    "preconditions": "A credit line has no match in Email trail, Pre-declaration, Sampoorna's File Data, or Agency Control/AP/GL/Treasury.",
    "steps": "1. Confirm no source resolves the line.\n2. Review the resulting notification.",
    "expected": "An email is automatically sent to Internal Teams (SG Agency / WNS Agency Team) when no data is found across all sources."
  },
  {
    "id": "TC_HQCA_020",
    "title": "Verify unidentified queue",
    "description": "Verify Unidentified Receipts Are Placed in a Separate Queue",
    "preconditions": "A credit line remains unresolved after the internal-team notification step.",
    "steps": "1. Confirm the line's final status.\n2. Locate it in the unidentified-receipts queue.",
    "expected": "Line is placed in a separate queue for unidentified receipts, distinct from the standard AR/NON-AR lists."
  },
  {
    "id": "TC_HQCA_021",
    "title": "Verify manual validation path A",
    "description": "Verify Manual Validation Path A - Validate, Post-Declare, and Create Receipt",
    "preconditions": "An unidentified receipt is in the manual-validation queue.",
    "steps": "1. Select the receipt.\n2. Validate & submit it.\n3. Complete the Post Declaration Form.\n4. Confirm the receipt is created in GFS.",
    "expected": "Receipt is validated, a Post Declaration Form is completed, and a receipt is created in GFS."
  },
  {
    "id": "TC_HQCA_022",
    "title": "Verify manual validation path B",
    "description": "Verify Manual Validation Path B - Mark as NON-AR With No Receipt Action",
    "preconditions": "An unidentified receipt is in the manual-validation queue and is determined not to be an AR item.",
    "steps": "1. Select the receipt.\n2. Mark it as NON-AR.",
    "expected": "Receipt is marked NON-AR and no receipt-creation action is taken."
  },
  {
    "id": "TC_HQCA_023",
    "title": "Verify partial-payment post declaration",
    "description": "Verify Partial Payment Triggers Post Declaration",
    "preconditions": "A receipt's invoice details do not fully match the bank payment (partial payment).",
    "steps": "1. Identify the partial-payment receipt.\n2. Confirm a Post Declaration is sent.",
    "expected": "A Post Declaration is triggered for the partial payment where invoice details do not fully match the bank payment."
  },
  {
    "id": "TC_HQCA_024",
    "title": "Verify partial-payment receipt creation",
    "description": "Verify Partial-Payment Post Declaration Leads to Receipt Creation in GFS",
    "preconditions": "A Post Declaration has been submitted for a partial-payment receipt.",
    "steps": "1. Complete the Post Declaration.\n2. Confirm the resulting GFS action.",
    "expected": "A receipt is created in GFS following the partial-payment Post Declaration."
  },
  {
    "id": "TC_HQCA_025",
    "title": "Verify Rule 1 (no duplicate receipt)",
    "description": "Verify Business Rule 1 - Post Declaration Does Not Create a Duplicate Receipt",
    "preconditions": "A receipt already exists for the case and new Post Declaration data is received.",
    "steps": "1. Receive the Post Declaration data.\n2. Confirm whether a new receipt or an update to the existing receipt occurs.",
    "expected": "No duplicate receipt is created; the existing receipt is updated with the additional Post Declaration data."
  },
  {
    "id": "TC_HQCA_026",
    "title": "Verify Rule 2 (multi-currency receipts)",
    "description": "Verify Business Rule 2 - Multiple-Currency Payments Create Separate Receipts Per Currency",
    "preconditions": "The same customer pays through the same account in two different currencies.",
    "steps": "1. Ingest both currency payments for the same customer/account.\n2. Review the resulting receipts.",
    "expected": "A separate receipt is created for each currency rather than one combined receipt."
  },
  {
    "id": "TC_HQCA_027",
    "title": "Verify Rule 3 (forex difference)",
    "description": "Verify Business Rule 3 - Cross-Currency Application Calculates Forex Difference Automatically",
    "preconditions": "A receipt is applied across currencies (payment currency differs from invoice currency).",
    "steps": "1. Apply the cross-currency receipt.\n2. Review the forex difference calculation.",
    "expected": "Forex difference is calculated automatically as part of the cross-currency application."
  },
  {
    "id": "TC_HQCA_028",
    "title": "Verify Cross Currency flag",
    "description": "Verify Cross-Currency Variance Flag Closes After GFS Doc Upload",
    "preconditions": "Payment received in a different currency than the invoice.",
    "steps": "1. Identify the cross-currency variance.\n2. Upload the GFS Doc No.\n3. Review the closure condition.",
    "expected": "Case is flagged Cross Currency, the GFS Doc No. is uploaded, and the case closes after the GFS Doc upload."
  },
  {
    "id": "TC_HQCA_029",
    "title": "Verify Short Paid flag",
    "description": "Verify Short-Paid Variance Flag Closes After GFS Doc Upload With Auto Email Alert",
    "preconditions": "Amount paid is less than the invoice amount.",
    "steps": "1. Identify the short-paid variance.\n2. Upload the GFS Doc No.\n3. Review the closure condition and any alert sent.",
    "expected": "Case is flagged Short Paid, the GFS Doc No. is uploaded, an automatic email alert is sent, and the case closes after the GFS Doc upload."
  },
  {
    "id": "TC_HQCA_030",
    "title": "Verify Excess Paid flag",
    "description": "Verify Excess-Paid Variance Flag Remains Open for Manual Resolution",
    "preconditions": "Amount paid is more than the invoice amount.",
    "steps": "1. Identify the excess-paid variance.\n2. Upload the GFS Doc No.\n3. Review the case status.",
    "expected": "Case is flagged Excess Paid, the GFS Doc No. is uploaded, and the case remains open for manual resolution rather than auto-closing."
  },
  {
    "id": "TC_HQCA_031",
    "title": "Verify Intercompany flag",
    "description": "Verify Intercompany (IC) Variance Flag Remains Open Until Cash App Team Action",
    "preconditions": "A transaction is identified as intercompany.",
    "steps": "1. Identify the intercompany variance.\n2. Upload the GFS Doc No. and send the Post Declaration to the Cash Application Team.\n3. Review the case status.",
    "expected": "Case is flagged Intercompany (IC), the GFS Doc No. is uploaded and a Post Declaration is sent to the Cash Application Team, and the case remains open until the Cash App Team takes action."
  },
  {
    "id": "TC_HQCA_032",
    "title": "Verify GFS Doc No. generation/tracking",
    "description": "Verify GFS Document Number Is Generated and Tracked in the Internal Tracker",
    "preconditions": "A receipt has just been successfully created in GFS.",
    "steps": "1. Complete receipt creation.\n2. Confirm the GFS Document Number is generated.\n3. Confirm it is recorded in the Internal Tracker.",
    "expected": "GFS Document Number is generated on successful receipt creation and tracked in the Internal Tracker."
  },
  {
    "id": "TC_HQCA_033",
    "title": "Verify audit trail content",
    "description": "Verify Audit Trail Captures Matching Source, Validation, Interventions, Timestamp, and GFS Doc Number",
    "preconditions": "A case has completed matching, validation, and receipt creation.",
    "steps": "1. Open the audit trail for the case.\n2. Review its recorded fields.",
    "expected": "Audit trail records the matching source, validation actions, manual interventions, system/user timestamp, and GFS Document Number."
  },
  {
    "id": "TC_HQCA_034",
    "title": "Verify GFS receipt numbers upload",
    "description": "Verify Upload Option for GFS Receipt Numbers File Updates the Bot System",
    "preconditions": "A GFS Receipt Numbers file is available for upload.",
    "steps": "1. Use the upload option to submit the GFS Receipt Numbers file.\n2. Confirm the bot system is updated accordingly.",
    "expected": "Bot system is updated with the uploaded GFS Receipt Numbers file."
  },
  {
    "id": "TC_HQCA_035",
    "title": "Verify download template",
    "description": "Verify Download Template Option for Uploading Into GFS for Receipt Creation",
    "preconditions": "Matched receipts are ready for GFS upload.",
    "steps": "1. Use the download-template option from the bot.\n2. Confirm the template is suitable for uploading into GFS for receipt creation.",
    "expected": "Template downloaded from the bot is correctly formatted for uploading into GFS to create receipts."
  },
  {
    "id": "TC_HQCA_036",
    "title": "Verify out-of-scope boundary",
    "description": "Verify Cash Inflow Tracker Update Remains Out of Scope for the Automation",
    "preconditions": "A batch has completed processing through the automation.",
    "steps": "1. Review whether the Internal Cash Inflow Tracker is updated by the automation.\n2. Confirm this step is not performed by the bot.",
    "expected": "The automation does not update the Internal Cash Inflow Tracker; this remains explicitly out of scope, performed (if at all) outside the automated process."
  },
  {
    "id": "TC_HQCA_037",
    "title": "Verify end-to-end process",
    "description": "Verify End-to-End HQ Cash Application Process From Ingestion to Audit Trail",
    "preconditions": "A new consolidated bank statement and Ageing Report are available.",
    "steps": "1. Execute Data Ingestion & Preparation.\n2. Execute AR Receipts Matching (Steps 1-5) or NON-AR routing as applicable.\n3. Resolve any unidentified items via manual validation.\n4. Apply relevant variance flags and business rules.\n5. Confirm receipt creation, GFS Doc Number generation, and audit trail logging.",
    "expected": "The end-to-end process completes successfully from bank statement ingestion through to receipt creation, variance handling, and a fully populated audit trail."
  }
];

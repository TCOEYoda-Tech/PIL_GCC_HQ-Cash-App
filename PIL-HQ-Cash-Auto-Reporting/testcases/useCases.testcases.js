/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Happy path & usecases (Use Case section)).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_UC_001",
    "title": "Verify End-to-End AR Receipt Processing",
    "description": "Verify complete AR receipt processing workflow",
    "preconditions": "Consolidated bank statement and Aging Report are available",
    "steps": "1. Download the bank statement.\n2. Extract receipt data.\n3. Classify receipts.\n4. Match AR receipts.\n5. Create receipt in GFS.\n6. Validate against Aging Report.",
    "expected": "AR receipt is successfully matched, validated and created in GFS."
  },
  {
    "id": "TC_UC_002",
    "title": "Verify Data Ingestion Process",
    "description": "Verify receipt data ingestion from bank statements",
    "preconditions": "Bank statement file is available",
    "steps": "1. Upload/download bank statement.\n2. Execute data ingestion process.\n3. Verify imported records.",
    "expected": "Receipt data is successfully imported into the application."
  },
  {
    "id": "TC_UC_003",
    "title": "Verify Receipt Data Preparation",
    "description": "Verify receipt data is filtered and prepared",
    "preconditions": "Receipt data imported successfully",
    "steps": "1. Execute data preparation process.\n2. Apply filters.\n3. Remove duplicate records.",
    "expected": "Receipt data is prepared successfully for matching."
  },
  {
    "id": "TC_UC_004",
    "title": "Verify Receipt Classification",
    "description": "Verify receipts are classified into AR and Non-AR",
    "preconditions": "Receipt data is available",
    "steps": "1. Execute receipt classification.\n2. Review classified records.",
    "expected": "Receipts are correctly categorized into AR and Non-AR receipts."
  },
  {
    "id": "TC_UC_005",
    "title": "Verify AR Receipt Matching",
    "description": "Verify AR receipts are matched using available business references",
    "preconditions": "AR receipt data is available",
    "steps": "1. Match using Invoice Number.\n2. Match using BL Number.\n3. Match using Customer Name.",
    "expected": "Matching receipt is identified successfully."
  },
  {
    "id": "TC_UC_006",
    "title": "Verify Receipt Creation in GFS",
    "description": "Verify receipt creation after successful matching",
    "preconditions": "Receipt matched successfully",
    "steps": "1. Create receipt in GFS.\n2. Verify receipt status.",
    "expected": "Receipt is successfully created in GFS with a unique document number."
  },
  {
    "id": "TC_UC_007",
    "title": "Verify Receipt Validation",
    "description": "Verify receipt amount and currency validation",
    "preconditions": "Receipt created successfully",
    "steps": "1. Validate Amount.\n2. Validate Currency.\n3. Compare with Aging Report.",
    "expected": "Receipt details match the Aging Report successfully."
  },
  {
    "id": "TC_UC_008",
    "title": "Verify Bank Reference Matching",
    "description": "Verify unmatched receipts are processed using Bank Reference",
    "preconditions": "Receipt remains unmatched",
    "steps": "1. Execute Bank Reference matching.\n2. Verify result.",
    "expected": "Receipt is matched successfully using Bank Reference."
  },
  {
    "id": "TC_UC_009",
    "title": "Verify Invoice Reference Matching",
    "description": "Verify matching using Invoice Reference",
    "preconditions": "Invoice Reference available",
    "steps": "1. Execute Invoice Reference matching.\n2. Review matching result.",
    "expected": "Receipt is successfully matched with Invoice Reference."
  },
  {
    "id": "TC_UC_010",
    "title": "Verify Pre-Declaration Matching",
    "description": "Verify receipt matching using Pre-Declaration information",
    "preconditions": "Pre-Declaration data available",
    "steps": "1. Execute matching process.\n2. Verify matched receipt.",
    "expected": "Receipt is matched successfully using Pre-Declaration data."
  },
  {
    "id": "TC_UC_011",
    "title": "Verify Interim Bank Statement Matching",
    "description": "Verify matching using Interim Bank Statement",
    "preconditions": "Interim statement available",
    "steps": "1. Execute matching process.\n2. Verify results.",
    "expected": "Receipt is matched successfully using Interim Bank Statement."
  },
  {
    "id": "TC_UC_012",
    "title": "Verify Final Receipt Validation",
    "description": "Verify final validation before posting",
    "preconditions": "Receipt matched successfully",
    "steps": "1. Validate Amount.\n2. Validate Currency.\n3. Approve receipt.",
    "expected": "Receipt passes all validations and is ready for posting."
  },
  {
    "id": "TC_UC_013",
    "title": "Verify Non-AR Receipt Processing",
    "description": "Verify Non-AR receipt identification and processing",
    "preconditions": "Non-AR receipt available",
    "steps": "1. Execute Non-AR process.\n2. Review classification.",
    "expected": "Receipt is marked as Non-AR successfully."
  },
  {
    "id": "TC_UC_014",
    "title": "Verify No Data Found Scenario",
    "description": "Verify workflow when no matching information is found",
    "preconditions": "Receipt cannot be matched",
    "steps": "1. Execute receipt matching.\n2. Review unmatched receipts.\n3. Trigger escalation.",
    "expected": "Receipt is routed for manual investigation."
  },
  {
    "id": "TC_UC_015",
    "title": "Verify Manual Receipt Validation",
    "description": "Verify manual validation process",
    "preconditions": "Receipt assigned for manual review",
    "steps": "1. Review receipt details.\n2. Validate manually.\n3. Submit decision.",
    "expected": "Receipt is processed successfully through manual validation."
  },
  {
    "id": "TC_UC_016",
    "title": "Verify Partial Payment Processing",
    "description": "Verify partial payment use case",
    "preconditions": "Partial payment received",
    "steps": "1. Process partial payment.\n2. Complete post declaration.\n3. Create receipt.",
    "expected": "Partial payment is processed successfully."
  },
  {
    "id": "TC_UC_017",
    "title": "Verify Multiple Currency Receipt Processing",
    "description": "Verify multiple currency receipt processing",
    "preconditions": "Foreign currency receipt available",
    "steps": "1. Process receipt.\n2. Validate exchange currency.\n3. Create receipt.",
    "expected": "Receipt is processed successfully with correct currency details."
  },
  {
    "id": "TC_UC_018",
    "title": "Verify Cross Currency Application",
    "description": "Verify cross-currency calculation",
    "preconditions": "Cross-currency transaction exists",
    "steps": "1. Process transaction.\n2. Calculate FX difference.\n3. Validate results.",
    "expected": "Foreign exchange difference is calculated correctly."
  },
  {
    "id": "TC_UC_019",
    "title": "Verify Short Paid Receipt Processing",
    "description": "Verify short paid use case",
    "preconditions": "Receipt amount is less than invoice amount",
    "steps": "1. Process receipt.\n2. Upload GFS document.\n3. Review alert.",
    "expected": "Short paid receipt is processed and appropriate action is initiated."
  },
  {
    "id": "TC_UC_020",
    "title": "Verify Excess Paid Receipt Processing",
    "description": "Verify excess paid use case",
    "preconditions": "Receipt amount exceeds invoice amount",
    "steps": "1. Process receipt.\n2. Review excess payment.\n3. Complete workflow.",
    "expected": "Excess paid receipt is identified and routed for manual resolution."
  },
  {
    "id": "TC_UC_021",
    "title": "Verify Intercompany Receipt Processing",
    "description": "Verify Intercompany receipt use case",
    "preconditions": "Intercompany transaction available",
    "steps": "1. Process Intercompany receipt.\n2. Complete Post Declaration.\n3. Submit for processing.",
    "expected": "Intercompany receipt is processed according to business rules."
  },
  {
    "id": "TC_UC_022",
    "title": "Verify Business Rule Execution",
    "description": "Verify business rules are applied during processing",
    "preconditions": "Receipt processing started",
    "steps": "1. Execute receipt workflow.\n2. Verify rule execution.",
    "expected": "Applicable business rules are executed successfully."
  },
  {
    "id": "TC_UC_023",
    "title": "Verify Audit Trail Generation",
    "description": "Verify audit trail is generated",
    "preconditions": "Receipt processed successfully",
    "steps": "1. Complete receipt processing.\n2. Open Audit Log.\n3. Review audit details.",
    "expected": "Complete audit trail is generated with user actions and timestamps."
  },
  {
    "id": "TC_UC_024",
    "title": "Verify GFS Receipt Number Generation",
    "description": "Verify GFS Receipt Number generation",
    "preconditions": "Receipt created successfully",
    "steps": "1. Create receipt.2. Verify generated receipt number.",
    "expected": "Unique GFS Receipt Number is generated successfully."
  },
  {
    "id": "TC_UC_025",
    "title": "Verify End-to-End Cash Application Workflow",
    "description": "Verify complete AR Cash Application business workflow",
    "preconditions": "All required input files and master data are available",
    "steps": "1. Perform data ingestion.2. Prepare receipt data.3. Classify receipts.4. Match receipts.5. Create GFS receipt.6. Validate receipt.7. Generate audit log.",
    "expected": "Complete AR Cash Application workflow executes successfully from receipt ingestion to receipt creation and audit logging without business process failures."
  }
];

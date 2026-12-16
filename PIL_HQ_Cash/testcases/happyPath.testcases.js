/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Happy path & usecases (Happy Path section)).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_HP_001",
    "title": "Verify Consolidated Bank Statement Download",
    "description": "Verify the system downloads the consolidated bank statement successfully",
    "preconditions": "Consolidated bank statement email is available",
    "steps": "1. Access the configured mailbox.\n2. Download the latest consolidated bank statement.\n3. Verify the downloaded file.",
    "expected": "Bank statement is downloaded successfully in the supported format without corruption."
  },
  {
    "id": "TC_HP_002",
    "title": "Verify Aging Report Download",
    "description": "Verify Aging Report is downloaded successfully",
    "preconditions": "Aging Report is available",
    "steps": "1. Download the latest Aging Report.\n2. Verify the downloaded report.",
    "expected": "Aging Report is downloaded successfully and is available for validation."
  },
  {
    "id": "TC_HP_003",
    "title": "Verify Data Extraction from Bank Statement",
    "description": "Verify system extracts required receipt data",
    "preconditions": "Bank statement is downloaded",
    "steps": "1. Upload/import the bank statement.\n2. Execute data extraction.\n3. Verify extracted records.",
    "expected": "Customer Name, Invoice No., BL No., Currency, Amount and Bank Reference are extracted successfully."
  },
  {
    "id": "TC_HP_004",
    "title": "Verify Duplicate Receipt Removal",
    "description": "Verify duplicate transactions are removed during processing",
    "preconditions": "Receipt data is available",
    "steps": "1. Execute duplicate removal process.\n2. Review processed records.",
    "expected": "Duplicate receipt records are removed and only unique transactions remain."
  },
  {
    "id": "TC_HP_005",
    "title": "Verify AR and Non-AR Receipt Classification",
    "description": "Verify receipts are classified correctly",
    "preconditions": "Receipt data extracted successfully",
    "steps": "1. Execute receipt classification.\n2. Review categorized records.",
    "expected": "Receipts are classified correctly into AR Receipts and Non-AR Receipts."
  },
  {
    "id": "TC_HP_006",
    "title": "Verify AR Receipt Matching using Invoice Number",
    "description": "Verify AR receipt matches invoice number",
    "preconditions": "AR receipt and Invoice exist",
    "steps": "1. Start receipt matching.\n2. Match using Invoice Number.\n3. Review match result.",
    "expected": "Receipt is matched successfully with the corresponding invoice."
  },
  {
    "id": "TC_HP_007",
    "title": "Verify AR Receipt Matching using Customer Name",
    "description": "Verify AR receipt matches customer details",
    "preconditions": "Customer Master exists",
    "steps": "1. Execute Customer Name matching.\n2. Verify matched customer.",
    "expected": "Receipt is matched successfully with the correct customer."
  },
  {
    "id": "TC_HP_008",
    "title": "Verify AR Receipt Matching using BL Number",
    "description": "Verify receipt matching using BL Number",
    "preconditions": "BL Number is available",
    "steps": "1. Execute BL Number matching.\n2. Verify matched receipt.",
    "expected": "Receipt is matched successfully using BL Number."
  },
  {
    "id": "TC_HP_009",
    "title": "Verify Receipt Creation in GFS",
    "description": "Verify matched receipt is created in Oracle GFS",
    "preconditions": "Receipt matched successfully",
    "steps": "1. Create receipt in GFS.\n2. Verify receipt creation status.",
    "expected": "Receipt is successfully created in GFS with a generated Receipt Number."
  },
  {
    "id": "TC_HP_010",
    "title": "Verify Amount Validation with Aging Report",
    "description": "Verify receipt amount matches Aging Report",
    "preconditions": "Receipt created in GFS",
    "steps": "1. Compare receipt amount with Aging Report.\n2. Validate result.",
    "expected": "Receipt amount matches the Aging Report successfully."
  },
  {
    "id": "TC_HP_011",
    "title": "Verify Currency Validation",
    "description": "Verify receipt currency matches Aging Report",
    "preconditions": "Receipt available",
    "steps": "1. Compare receipt currency.\n2. Validate currency.",
    "expected": "Receipt currency matches the Aging Report currency."
  },
  {
    "id": "TC_HP_012",
    "title": "Verify Bank Reference Matching",
    "description": "Verify remaining receipts are matched using Bank Reference",
    "preconditions": "Unmatched AR receipts exist",
    "steps": "1. Execute Bank Reference matching.\n2. Verify matching result.",
    "expected": "Receipt is successfully matched using Bank Reference."
  },
  {
    "id": "TC_HP_013",
    "title": "Verify Invoice Reference Matching",
    "description": "Verify matching using Invoice Reference",
    "preconditions": "Invoice Reference available",
    "steps": "1. Execute Invoice Reference matching.\n2. Review matched receipt.",
    "expected": "Receipt is matched successfully using Invoice Reference."
  },
  {
    "id": "TC_HP_014",
    "title": "Verify Pre-Declaration Matching",
    "description": "Verify receipt matches pre-declaration data",
    "preconditions": "Pre-declaration data available",
    "steps": "1. Execute pre-declaration matching.\n2. Verify match result.",
    "expected": "Receipt is matched successfully using pre-declaration information."
  },
  {
    "id": "TC_HP_015",
    "title": "Verify Interim Bank Statement Matching",
    "description": "Verify receipt matching using Interim Bank Statement",
    "preconditions": "Interim Bank Statement available",
    "steps": "1. Execute Interim Statement matching.\n2. Verify result.",
    "expected": "Receipt is successfully matched using Interim Bank Statement."
  },
  {
    "id": "TC_HP_016",
    "title": "Verify Final Receipt Validation",
    "description": "Verify final validation before receipt posting",
    "preconditions": "Receipt successfully matched",
    "steps": "1. Validate Amount.\n2. Validate Currency.\n3. Confirm receipt.",
    "expected": "Receipt passes all validations and is ready for posting."
  },
  {
    "id": "TC_HP_017",
    "title": "Verify Non-AR Receipt Identification",
    "description": "Verify system identifies Non-AR receipts",
    "preconditions": "Receipt cannot be matched",
    "steps": "1. Execute Non-AR classification.\n2. Review result.",
    "expected": "Receipt is identified and marked as Non-AR."
  },
  {
    "id": "TC_HP_018",
    "title": "Verify No Data Found Workflow",
    "description": "Verify process when no matching data is found",
    "preconditions": "Receipt cannot be identified",
    "steps": "1. Execute matching process.\n2. Review unmatched receipt handling.",
    "expected": "Receipt is routed for further investigation and manual verification."
  },
  {
    "id": "TC_HP_019",
    "title": "Verify Manual Receipt Validation",
    "description": "Verify manual validation process for unidentified receipts",
    "preconditions": "Receipt assigned for manual validation",
    "steps": "1. Open receipt.\n2. Validate details.\n3. Submit validation.",
    "expected": "Receipt is validated manually and appropriate action is completed."
  },
  {
    "id": "TC_HP_020",
    "title": "Verify Partial Payment Processing",
    "description": "Verify processing of partial payment receipts",
    "preconditions": "Partial payment received",
    "steps": "1. Process partial payment.\n2. Perform post declaration.\n3. Create receipt.",
    "expected": "Partial payment is processed successfully and receipt is created correctly."
  },
  {
    "id": "TC_HP_021",
    "title": "Verify Multiple Currency Receipt Processing",
    "description": "Verify processing of multiple currency receipts",
    "preconditions": "Cross-currency receipt available",
    "steps": "1. Process receipt.\n2. Validate currency conversion.\n3. Create receipt.",
    "expected": "Receipt is processed successfully with correct currency handling."
  },
  {
    "id": "TC_HP_022",
    "title": "Verify Cross Currency Application",
    "description": "Verify foreign exchange difference calculation",
    "preconditions": "Cross-currency transaction available",
    "steps": "1. Process cross-currency receipt.\n2. Validate FX calculation.",
    "expected": "Foreign exchange difference is calculated accurately."
  },
  {
    "id": "TC_HP_023",
    "title": "Verify Short Paid Receipt Handling",
    "description": "Verify handling of short paid receipts",
    "preconditions": "Receipt amount less than invoice",
    "steps": "1. Process receipt.\n2. Upload GFS document.\n3. Verify alert.",
    "expected": "Short paid receipt is processed and appropriate alert is generated."
  },
  {
    "id": "TC_HP_024",
    "title": "Verify Excess Paid Receipt Handling",
    "description": "Verify handling of excess paid receipts",
    "preconditions": "Receipt amount exceeds invoice",
    "steps": "1. Process receipt.\n2. Upload GFS document.\n3. Review status.",
    "expected": "Excess paid receipt is identified and routed for manual resolution."
  },
  {
    "id": "TC_HP_025",
    "title": "Verify Intercompany Receipt Processing",
    "description": "Verify processing of intercompany transactions",
    "preconditions": "Intercompany receipt available",
    "steps": "1. Process Intercompany receipt.2. Perform Post Declaration.3. Submit to Cash Application Team.",
    "expected": "Intercompany receipt is processed successfully according to business rules."
  },
  {
    "id": "TC_HP_026",
    "title": "Verify Audit Trail Generation",
    "description": "Verify audit information is recorded",
    "preconditions": "Receipt processed successfully",
    "steps": "1. Complete receipt processing.2. Open Audit Log.",
    "expected": "Complete audit trail including matching source, validations, timestamps and user actions is recorded."
  },
  {
    "id": "TC_HP_027",
    "title": "Verify GFS Document Number Generation",
    "description": "Verify GFS document number generation",
    "preconditions": "Receipt successfully created",
    "steps": "1. Create receipt.2. Verify generated document number.",
    "expected": "Unique GFS Document Number is generated successfully."
  },
  {
    "id": "TC_HP_028",
    "title": "Verify Receipt Number Upload",
    "description": "Verify receipt number upload process",
    "preconditions": "GFS receipt file available",
    "steps": "1. Upload Receipt Number file.\n2. Verify upload status.",
    "expected": "Receipt numbers are uploaded successfully without errors."
  },
  {
    "id": "TC_HP_029",
    "title": "Verify Receipt Download Template",
    "description": "Verify download template functionality",
    "preconditions": "User logged into application",
    "steps": "1. Navigate to Download Template.\n2. Download template.",
    "expected": "Receipt upload template is downloaded successfully."
  },
  {
    "id": "TC_HP_030",
    "title": "Verify End-to-End AR Cash Application Process",
    "description": "Verify complete Happy Path business workflow",
    "preconditions": "All required input files are available",
    "steps": "1. Download bank statement.\n2. Extract data.\n3. Classify receipts.\n4. Match AR receipts.\n5. Create GFS receipt.\n6. Validate Aging Report.\n7. Generate audit trail.",
    "expected": "Entire AR Cash Application process completes successfully without manual intervention, and all receipts are processed accurately."
  }
];

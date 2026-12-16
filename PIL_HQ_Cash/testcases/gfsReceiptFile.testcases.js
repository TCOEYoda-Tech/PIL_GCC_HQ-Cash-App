/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Cash Inflow Tracker (Ready for Oracle GFS section)).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_GFS_001",
    "title": "Verify Oracle GFS Upload & Audit Page Loads Successfully",
    "description": "Verify Oracle GFS Upload & Audit page loads successfully",
    "preconditions": "User has valid credentials and is logged into the application",
    "steps": "1. Launch the application.\n2. Login with valid credentials.\n3. Navigate to GFS Receipt File from the left navigation.\n4. Wait for the page to load.",
    "expected": "Oracle GFS Upload & Audit page loads successfully without any errors and all UI components are displayed."
  },
  {
    "id": "TC_GFS_002",
    "title": "Verify Date Range Filter",
    "description": "Verify From Date and To Date filters",
    "preconditions": "Oracle GFS Upload page is loaded",
    "steps": "1. Verify From Date field.\n2. Verify To Date field.\n3. Select valid dates.\n4. Verify selected dates are displayed.",
    "expected": "User is able to select a valid date range successfully."
  },
  {
    "id": "TC_GFS_003",
    "title": "Verify Apply Button",
    "description": "Verify Apply button refreshes the upload batch",
    "preconditions": "Valid date range selected",
    "steps": "1. Select valid From and To dates.\n2. Click Apply.\n3. Wait for data refresh.",
    "expected": "Upload summary and template preview are refreshed based on the selected date range."
  },
  {
    "id": "TC_GFS_004",
    "title": "Verify Ready for Oracle GFS Banner",
    "description": "Verify Ready for Oracle GFS notification banner",
    "preconditions": "Validated receipts are available",
    "steps": "1. Observe the green notification banner.\n2. Verify banner title.\n3. Verify receipt validation message.",
    "expected": "Banner displays Ready for Oracle GFS with the correct validated receipt count."
  },
  {
    "id": "TC_GFS_005",
    "title": "Verify Upload Now Button",
    "description": "Verify Upload Now button functionality",
    "preconditions": "Validated upload batch available",
    "steps": "1. Click Upload Now.\n2. Confirm upload if prompted.\n3. Wait until upload completes.",
    "expected": "Upload process starts successfully and records are uploaded to Oracle GFS."
  },
  {
    "id": "TC_GFS_006",
    "title": "Verify Receipts Ready Summary Card",
    "description": "Verify Receipts Ready summary information",
    "preconditions": "Page loaded",
    "steps": "1. Observe Receipts Ready card.\n2. Verify receipt count.",
    "expected": "Correct number of validated receipts is displayed."
  },
  {
    "id": "TC_GFS_007",
    "title": "Verify Invoices Settled Summary Card",
    "description": "Verify Invoices Settled card",
    "preconditions": "Page loaded",
    "steps": "1. Observe Invoices Settled card.\n2. Verify invoice count.",
    "expected": "Correct number of settled invoices is displayed."
  },
  {
    "id": "TC_GFS_008",
    "title": "Verify Matched Percentage Card",
    "description": "Verify Matched % card",
    "preconditions": "Page loaded",
    "steps": "1. Observe Matched % card.\n2. Verify displayed percentage.",
    "expected": "Correct matched percentage is displayed."
  },
  {
    "id": "TC_GFS_009",
    "title": "Verify Currencies Card",
    "description": "Verify upload currencies",
    "preconditions": "Page loaded",
    "steps": "1. Observe Currencies card.\n2. Verify currencies listed.",
    "expected": "All currencies included in the upload batch are displayed correctly."
  },
  {
    "id": "TC_GFS_010",
    "title": "Verify Control Amount Card",
    "description": "Verify Control Amount (USD Eq.)",
    "preconditions": "Page loaded",
    "steps": "1. Observe Control Amount card.\n2. Verify amount value.\n3. Verify currency format.",
    "expected": "Total control amount is displayed correctly in USD equivalent."
  },
  {
    "id": "TC_GFS_011",
    "title": "Verify Batch Number Card",
    "description": "Verify generated Batch Number",
    "preconditions": "Page loaded",
    "steps": "1. Observe Batch Number card.\n2. Verify batch number format.",
    "expected": "Batch Number is displayed correctly and follows the configured format."
  },
  {
    "id": "TC_GFS_012",
    "title": "Verify Download Template Button",
    "description": "Verify template download",
    "preconditions": "Records available",
    "steps": "1. Click Download Template.\n2. Wait for download.",
    "expected": "Oracle upload template is downloaded successfully."
  },
  {
    "id": "TC_GFS_013",
    "title": "Verify Export Excel Button",
    "description": "Verify Export Excel functionality",
    "preconditions": "Records available",
    "steps": "1. Click Export Excel.\n2. Wait for download.",
    "expected": "Upload details are exported successfully into an Excel file."
  },
  {
    "id": "TC_GFS_014",
    "title": "Verify Export PDF Button",
    "description": "Verify Export PDF functionality",
    "preconditions": "Records available",
    "steps": "1. Click Export PDF.\n2. Wait for download.",
    "expected": "Upload details are exported successfully into a PDF document."
  },
  {
    "id": "TC_GFS_015",
    "title": "Verify View Audit Log Button",
    "description": "Verify Audit Log navigation",
    "preconditions": "Audit logs available",
    "steps": "1. Click View Audit Log.\n2. Observe page navigation.",
    "expected": "User is navigated successfully to the Audit Log page."
  },
  {
    "id": "TC_GFS_016",
    "title": "Verify Upload Template Preview Grid",
    "description": "Verify Upload Template Preview table",
    "preconditions": "Records available",
    "steps": "1. Observe the Upload Template Preview grid.\n2. Verify all columns.\n3. Verify displayed records.",
    "expected": "Upload Template Preview displays all validated records correctly."
  },
  {
    "id": "TC_GFS_017",
    "title": "Verify Batch Line Column",
    "description": "Verify Batch Line values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Batch Line column.\n2. Verify sequential numbering.",
    "expected": "Batch Line numbers are displayed correctly."
  },
  {
    "id": "TC_GFS_018",
    "title": "Verify Receipt Column",
    "description": "Verify Receipt IDs",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Receipt column.\n2. Verify receipt numbers.",
    "expected": "Receipt IDs are displayed correctly."
  },
  {
    "id": "TC_GFS_019",
    "title": "Verify Customer Column",
    "description": "Verify Customer information",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Customer column.\n2. Verify customer names.",
    "expected": "Customer names are displayed correctly."
  },
  {
    "id": "TC_GFS_020",
    "title": "Verify Invoice Column",
    "description": "Verify Invoice numbers",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Invoice column.\n2. Verify invoice numbers.",
    "expected": "Invoice numbers are displayed correctly."
  },
  {
    "id": "TC_GFS_021",
    "title": "Verify Currency Column",
    "description": "Verify Currency values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Currency column.\n2. Verify currency codes.",
    "expected": "Currency codes are displayed correctly."
  },
  {
    "id": "TC_GFS_022",
    "title": "Verify Amount Column",
    "description": "Verify Amount values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Amount column.\n2. Verify numeric format.\n3. Verify decimal precision.",
    "expected": "Amount values are displayed in the correct currency format."
  },
  {
    "id": "TC_GFS_023",
    "title": "Verify GL Segment Column",
    "description": "Verify GL Segment values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe GL Segment column.\n2. Verify GL codes.",
    "expected": "Correct GL Segment values are displayed."
  },
  {
    "id": "TC_GFS_024",
    "title": "Verify Validation Status",
    "description": "Verify Validation Status column",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Status column.\n2. Verify all validated records.",
    "expected": "Status displays Validated for successfully validated receipts."
  },
  {
    "id": "TC_GFS_025",
    "title": "Verify Upload Lifecycle Section",
    "description": "Verify Upload Lifecycle workflow",
    "preconditions": "Upload batch available",
    "steps": "1. Scroll to Upload Lifecycle section.\n2. Verify workflow stages.",
    "expected": "Workflow displays Bank Imported, Matched, Validated, Uploaded and Completed stages correctly."
  },
  {
    "id": "TC_GFS_026",
    "title": "Verify Current Workflow Stage",
    "description": "Verify highlighted upload stage",
    "preconditions": "Upload process in progress",
    "steps": "1. Observe Upload Lifecycle.\n2. Verify highlighted stage.",
    "expected": "Current workflow stage is highlighted correctly."
  },
  {
    "id": "TC_GFS_027",
    "title": "Verify Completed Upload Lifecycle",
    "description": "Verify workflow after upload completion",
    "preconditions": "Upload completed",
    "steps": "1. Complete upload process.\n2. Observe lifecycle status.",
    "expected": "Upload Lifecycle displays Completed successfully."
  },
  {
    "id": "TC_GFS_028",
    "title": "Verify Restart Demo Button",
    "description": "Verify Restart Demo functionality",
    "preconditions": "User logged in",
    "steps": "1. Click Restart Demo.\n2. Confirm restart.",
    "expected": "Demo data is reset successfully."
  },
  {
    "id": "TC_GFS_029",
    "title": "Verify User Profile Information",
    "description": "Verify logged-in user profile",
    "preconditions": "User logged in",
    "steps": "1. Click Profile icon.\n2. Observe profile details.",
    "expected": "Logged-in user's information is displayed correctly."
  },
  {
    "id": "TC_GFS_030",
    "title": "Verify Workspace Navigation Menu",
    "description": "Verify Workspace navigation menu",
    "preconditions": "User logged in",
    "steps": "1. Verify Dashboard.\n2. Verify Cash Inflow Tracker.\n3. Verify Exceptions.\n4. Verify GFS Receipt File.",
    "expected": "All Workspace navigation menu items are displayed correctly."
  },
  {
    "id": "TC_GFS_031",
    "title": "Verify Governance Menu",
    "description": "Verify Governance menu options",
    "preconditions": "User logged in",
    "steps": "1. Verify Audit Log.\n2. Verify Settings.",
    "expected": "Governance menu items are displayed correctly and are accessible."
  }
];

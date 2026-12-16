/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Cash Inflow Tracker).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_CIT_001",
    "title": "Verify Cash Inflow Tracker Page",
    "description": "Verify Cash Inflow Tracker page loads successfully",
    "preconditions": "User has valid credentials",
    "steps": "1. Launch the application.\n2. Enter valid Username and Password.\n3. Click Login.\n4. Click Cash Inflow Tracker from the left menu.\n5. Wait for the page to load.",
    "expected": "Cash Inflow Tracker page loads successfully without any errors and all UI components are displayed."
  },
  {
    "id": "TC_CIT_002",
    "title": "Verify Date Filter",
    "description": "Verify From and To Date fields",
    "preconditions": "User is logged in",
    "steps": "1. Open Cash Inflow Tracker.\n2. Verify From Date field.\n3. Verify To Date field.\n4. Select valid dates.",
    "expected": "From Date and To Date fields are displayed and allow valid date selection."
  },
  {
    "id": "TC_CIT_003",
    "title": "Verify Apply Button",
    "description": "Verify Apply button functionality",
    "preconditions": "Valid date range selected",
    "steps": "1. Select valid date range.\n2. Click Apply.\n3. Wait for data refresh.",
    "expected": "Grid refreshes and displays records for the selected date range."
  },
  {
    "id": "TC_CIT_004",
    "title": "Verify Search Box",
    "description": "Verify Search functionality",
    "preconditions": "Cash Inflow Tracker page loaded",
    "steps": "1. Verify Search textbox.\n2. Enter Customer Name/Invoice No./BL Number.\n3. Press Enter.",
    "expected": "Matching records are displayed based on the entered search criteria."
  },
  {
    "id": "TC_CIT_005",
    "title": "Verify Credit Only Filter",
    "description": "Verify Credit Only filter",
    "preconditions": "Records available",
    "steps": "1. Click Credit Only filter.\n2. Observe grid records.",
    "expected": "Only Credit transactions are displayed."
  },
  {
    "id": "TC_CIT_006",
    "title": "Verify HQ Only Filter",
    "description": "Verify HQ Only filter",
    "preconditions": "Records available",
    "steps": "1. Click HQ Only filter.\n2. Verify displayed records.",
    "expected": "Only HQ category transactions are displayed."
  },
  {
    "id": "TC_CIT_007",
    "title": "Verify Needs Review Filter",
    "description": "Verify Needs Review filter",
    "preconditions": "Records available",
    "steps": "1. Click Needs Review filter.\n2. Observe grid.",
    "expected": "Only records requiring review are displayed."
  },
  {
    "id": "TC_CIT_008",
    "title": "Verify Matched Filter",
    "description": "Verify Matched filter",
    "preconditions": "Records available",
    "steps": "1. Click Matched filter.\n2. Verify displayed records.",
    "expected": "Only Auto Matched transactions are displayed."
  },
  {
    "id": "TC_CIT_009",
    "title": "Verify Multi Invoice Filter",
    "description": "Verify Multi Invoice filter",
    "preconditions": "Records available",
    "steps": "1. Click Multi Invoice filter.\n2. Observe results.",
    "expected": "Only transactions having multiple invoices are displayed."
  },
  {
    "id": "TC_CIT_010",
    "title": "Verify Unknown Customer Filter",
    "description": "Verify Unknown Customer filter",
    "preconditions": "Records available",
    "steps": "1. Click Unknown Customer filter.\n2. Verify displayed records.",
    "expected": "Only Unknown Customer transactions are displayed."
  },
  {
    "id": "TC_CIT_011",
    "title": "Verify Export Excel Button",
    "description": "Verify Export Excel functionality",
    "preconditions": "Grid contains records",
    "steps": "1. Click Export Excel.\n2. Wait for download.",
    "expected": "Excel file is downloaded successfully."
  },
  {
    "id": "TC_CIT_012",
    "title": "Verify Export PDF Button",
    "description": "Verify Export PDF functionality",
    "preconditions": "Grid contains records",
    "steps": "1. Click Export PDF.\n2. Wait for download.",
    "expected": "PDF report is downloaded successfully."
  },
  {
    "id": "TC_CIT_013",
    "title": "Verify Send Matched to Oracle Button",
    "description": "Verify Send Matched to Oracle functionality",
    "preconditions": "Auto Matched records available",
    "steps": "1. Click Send Matched to Oracle.\n2. Confirm upload.",
    "expected": "Successfully matched records are sent to Oracle."
  },
  {
    "id": "TC_CIT_014",
    "title": "Verify Receipt ID Column",
    "description": "Verify Receipt ID values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Receipt ID column.\n2. Verify values.",
    "expected": "Receipt IDs are displayed correctly."
  },
  {
    "id": "TC_CIT_015",
    "title": "Verify Entity Column",
    "description": "Verify Entity values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Entity column.\n2. Verify values.",
    "expected": "Entity names are displayed correctly."
  },
  {
    "id": "TC_CIT_016",
    "title": "Verify Bank Column",
    "description": "Verify Bank values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Bank column.\n2. Verify bank names.",
    "expected": "Bank names are displayed correctly."
  },
  {
    "id": "TC_CIT_017",
    "title": "Verify Currency Column",
    "description": "Verify Currency values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Currency column.\n2. Verify currency codes.",
    "expected": "Currency codes are displayed correctly."
  },
  {
    "id": "TC_CIT_018",
    "title": "Verify Credit Amount Column",
    "description": "Verify Credit Amount values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Credit Amount column.\n2. Verify amount format.",
    "expected": "Credit Amount values are displayed in correct numeric format."
  },
  {
    "id": "TC_CIT_019",
    "title": "Verify Invoice Extracted Column",
    "description": "Verify Invoice Extracted values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Invoice Extracted column.\n2. Verify invoice numbers.",
    "expected": "Invoice numbers are displayed correctly or \"None\" when unavailable."
  },
  {
    "id": "TC_CIT_020",
    "title": "Verify BL Number Column",
    "description": "Verify BL Number values",
    "preconditions": "Grid loaded",
    "steps": "1. Observe BL Number column.\n2. Verify values.",
    "expected": "BL Numbers are displayed correctly."
  },
  {
    "id": "TC_CIT_021",
    "title": "Verify Customer Column",
    "description": "Verify Customer names",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Customer column.\n2. Verify customer names.",
    "expected": "Customer names are displayed correctly."
  },
  {
    "id": "TC_CIT_022",
    "title": "Verify Category Column",
    "description": "Verify Category labels",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Category column.\n2. Verify HQ/Agency labels.",
    "expected": "Correct Category labels are displayed."
  },
  {
    "id": "TC_CIT_023",
    "title": "Verify Status Column",
    "description": "Verify Status badges",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Status column.\n2. Verify Auto Matched, Exception and Filtered Out statuses.",
    "expected": "Status badges are displayed correctly."
  },
  {
    "id": "TC_CIT_024",
    "title": "Verify Auto Match Percentage",
    "description": "Verify Auto Match Percentage",
    "preconditions": "Grid loaded",
    "steps": "1. Observe Auto Match % column.\n2. Verify percentage values.",
    "expected": "Auto Match percentage is displayed correctly."
  },
  {
    "id": "TC_CIT_025",
    "title": "Verify Horizontal Scroll Bar",
    "description": "Verify horizontal scrolling",
    "preconditions": "Grid contains multiple columns",
    "steps": "1. Scroll horizontally.\n2. Verify remaining columns.",
    "expected": "User can view all hidden columns successfully."
  },
  {
    "id": "TC_CIT_026",
    "title": "Verify Vertical Scroll Bar",
    "description": "Verify vertical scrolling",
    "preconditions": "Multiple records available",
    "steps": "1. Scroll vertically.\n2. Verify records continue loading.",
    "expected": "All records are accessible through scrolling."
  },
  {
    "id": "TC_CIT_027",
    "title": "Verify Transaction Row Selection",
    "description": "Verify transaction row click",
    "preconditions": "Records available",
    "steps": "1. Click any transaction row.\n2. Observe navigation.",
    "expected": "Matching workspace opens for the selected transaction."
  },
  {
    "id": "TC_CIT_028",
    "title": "Verify Auto Matched Status Color",
    "description": "Verify Auto Matched badge color",
    "preconditions": "Auto Matched records available",
    "steps": "Observe Auto Matched status badge.",
    "expected": "Auto Matched status is displayed with Green badge."
  },
  {
    "id": "TC_CIT_029",
    "title": "Verify Exception Status Color",
    "description": "Verify Exception badge color",
    "preconditions": "Exception records available",
    "steps": "Observe Exception status badge.",
    "expected": "Exception status is displayed with Red badge."
  },
  {
    "id": "TC_CIT_030",
    "title": "Verify Filtered Out Status",
    "description": "Verify Filtered Out badge",
    "preconditions": "Filtered records available",
    "steps": "Observe Filtered Out records.",
    "expected": "Filtered Out badge is displayed correctly."
  },
  {
    "id": "TC_CIT_031",
    "title": "Verify Restart Demo Button",
    "description": "Verify Restart Demo functionality",
    "preconditions": "User logged in",
    "steps": "1. Click Restart Demo.\n2. Confirm action.",
    "expected": "Demo data resets successfully."
  },
  {
    "id": "TC_CIT_032",
    "title": "Verify User Profile",
    "description": "Verify logged-in user information",
    "preconditions": "User logged in",
    "steps": "1. Click Profile icon.\n2. Observe profile details.",
    "expected": "Logged-in user information is displayed correctly."
  },
  {
    "id": "TC_CIT_033",
    "title": "Verify Left Navigation Menu",
    "description": "Verify Workspace menu items",
    "preconditions": "User logged in",
    "steps": "1. Verify Dashboard.\n2. Verify Cash Inflow Tracker.\n3. Verify Exceptions.\n4. Verify GFS Receipt File.",
    "expected": "All Workspace menu items are displayed and accessible."
  },
  {
    "id": "TC_CIT_034",
    "title": "Verify Governance Menu",
    "description": "Verify Governance menu items",
    "preconditions": "User logged in",
    "steps": "1. Verify Audit Log.\n2. Verify Settings.",
    "expected": "Governance menu items are displayed correctly."
  }
];

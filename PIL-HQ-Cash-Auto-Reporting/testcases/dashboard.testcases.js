/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Dashboard).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_DASH_001",
    "title": "Verify Dashboard Loads Successfully",
    "description": "Verify Dashboard page loads successfully after login",
    "preconditions": "User has valid login credentials",
    "steps": "1. Launch the application.\n2. Enter valid Username and Password.\n3. Click Login.\n4. Wait for Dashboard to load.",
    "expected": "Dashboard loads successfully without any errors and all dashboard widgets are displayed."
  },
  {
    "id": "TC_DASH_002",
    "title": "Verify Dashboard Header",
    "description": "Verify Dashboard header and overview information",
    "preconditions": "User is logged in",
    "steps": "1. Navigate to Dashboard.\n2. Verify page title.\n3. Verify overview date is displayed.",
    "expected": "Dashboard title and overview date are displayed correctly."
  },
  {
    "id": "TC_DASH_003",
    "title": "Verify Date Filter",
    "description": "Verify From and To date fields",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify From Date field.\n2. Verify To Date field.\n3. Select valid dates.\n4. Click Apply.",
    "expected": "Selected date range is accepted and dashboard data refreshes."
  },
  {
    "id": "TC_DASH_004",
    "title": "Verify Apply Button",
    "description": "Verify Apply button functionality",
    "preconditions": "Date range selected",
    "steps": "1. Select valid date range.\n2. Click Apply.\n3. Wait for dashboard refresh.",
    "expected": "Dashboard refreshes and displays data for selected date range."
  },
  {
    "id": "TC_DASH_005",
    "title": "Verify Total Bank Transactions Card",
    "description": "Verify Total Bank Transactions summary card",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Total Bank Transactions card.\n2. Verify transaction count.\n3. Verify comparison percentage.",
    "expected": "Card displays transaction count and comparison percentage correctly."
  },
  {
    "id": "TC_DASH_006",
    "title": "Verify Credit Transactions Card",
    "description": "Verify Credit Transactions card",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Credit Transactions card.\n2. Verify count displayed.\n3. Verify description.",
    "expected": "Credit Transactions card displays correct count and description."
  },
  {
    "id": "TC_DASH_007",
    "title": "Verify Debit Eliminated Card",
    "description": "Verify Debit Eliminated card",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Debit Eliminated card.\n2. Verify count.\n3. Verify status text.",
    "expected": "Debit Eliminated count and Auto-filtered label are displayed correctly."
  },
  {
    "id": "TC_DASH_008",
    "title": "Verify HQ Receipts Card",
    "description": "Verify HQ Receipts summary",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe HQ Receipts card.\n2. Verify count.\n3. Verify label.",
    "expected": "HQ Receipts card displays correct count and Principal AR label."
  },
  {
    "id": "TC_DASH_009",
    "title": "Verify Agency Receipts Card",
    "description": "Verify Agency Receipts summary",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Agency Receipts card.\n2. Verify count.\n3. Verify Filtered Out label.",
    "expected": "Agency Receipts count is displayed correctly."
  },
  {
    "id": "TC_DASH_010",
    "title": "Verify Non-AR Receipts Card",
    "description": "Verify Non-AR Receipts summary",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Non-AR Receipts card.\n2. Verify count.\n3. Verify description.",
    "expected": "Non-AR Receipts card displays correct value."
  },
  {
    "id": "TC_DASH_011",
    "title": "Verify Auto Matched Card",
    "description": "Verify Auto Matched percentage",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Auto Matched card.\n2. Verify percentage displayed.\n3. Verify supporting text.",
    "expected": "Auto Matched percentage is displayed correctly."
  },
  {
    "id": "TC_DASH_012",
    "title": "Verify Pending Exceptions Card",
    "description": "Verify Pending Exceptions summary",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Pending Exceptions card.\n2. Verify count.\n3. Verify Needs Review label.",
    "expected": "Pending Exceptions count and status are displayed correctly."
  },
  {
    "id": "TC_DASH_013",
    "title": "Verify Ready for Oracle Upload Card",
    "description": "Verify Ready for Oracle Upload summary",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Ready for Oracle Upload card.\n2. Verify count.\n3. Verify validation status.",
    "expected": "Ready for Oracle Upload card displays correct batch count."
  },
  {
    "id": "TC_DASH_014",
    "title": "Verify Daily Processing Trend Chart",
    "description": "Verify Daily Processing Trend chart",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Daily Processing Trend chart.\n2. Verify chart loads.\n3. Verify chart data.",
    "expected": "Daily Processing Trend chart is displayed without errors."
  },
  {
    "id": "TC_DASH_015",
    "title": "Verify Receipt Status Split Chart",
    "description": "Verify Receipt Status Split chart",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Receipt Status Split chart.\n2. Verify visualization.\n3. Verify data labels.",
    "expected": "Receipt Status Split chart is displayed correctly."
  },
  {
    "id": "TC_DASH_016",
    "title": "Verify Match Accuracy Chart",
    "description": "Verify Match Accuracy donut chart",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Match Accuracy chart.\n2. Verify percentage displayed.\n3. Verify chart visualization.",
    "expected": "Match Accuracy chart displays correct percentage."
  },
  {
    "id": "TC_DASH_017",
    "title": "Verify Currency Exposure Section",
    "description": "Verify Currency Exposure widget",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Currency Exposure section.\n2. Verify graph loads.",
    "expected": "Currency Exposure graph is displayed successfully."
  },
  {
    "id": "TC_DASH_019",
    "title": "Verify HQ Receipts Grid",
    "description": "Verify HQ Receipts table",
    "preconditions": "Dashboard loaded",
    "steps": "1. Scroll to HQ Receipts table.\n2. Verify column headers.\n3. Verify records displayed.",
    "expected": "HQ Receipts grid displays records with correct columns."
  },
  {
    "id": "TC_DASH_020",
    "title": "Verify Receipt ID Column",
    "description": "Verify Receipt ID column values",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Receipt ID column.\n2. Compare with data source.",
    "expected": "Receipt IDs are displayed correctly."
  },
  {
    "id": "TC_DASH_021",
    "title": "Verify Customer Column",
    "description": "Verify Customer names",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Customer column.\n2. Check customer names.",
    "expected": "Customer names are displayed correctly."
  },
  {
    "id": "TC_DASH_022",
    "title": "Verify Amount Column",
    "description": "Verify transaction amount",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Amount column.\n2. Check currency format.",
    "expected": "Amounts are displayed in correct format."
  },
  {
    "id": "TC_DASH_023",
    "title": "Verify Currency Column",
    "description": "Verify Currency values",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Currency column.\n2. Check currency codes.",
    "expected": "Currency codes are displayed correctly."
  },
  {
    "id": "TC_DASH_024",
    "title": "Verify Match Status Column",
    "description": "Verify Match Status badges",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Match Status.\n2. Check Auto Matched and Exception badges.",
    "expected": "Match Status badges are displayed correctly."
  },
  {
    "id": "TC_DASH_025",
    "title": "Verify Exception Column",
    "description": "Verify Exception labels",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Exception column.\n2. Check exception type.",
    "expected": "Exception labels are displayed correctly."
  },
  {
    "id": "TC_DASH_026",
    "title": "Verify Next Action Column",
    "description": "Verify Next Action values",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Next Action column.\n2. Check displayed action.",
    "expected": "Next Action values are displayed correctly."
  },
  {
    "id": "TC_DASH_027",
    "title": "Verify Full Tracker Button",
    "description": "Verify Full Tracker button navigation",
    "preconditions": "Dashboard loaded",
    "steps": "1. Click Full Tracker.\n2. Wait for page navigation.",
    "expected": "User is navigated to Full Tracker page successfully."
  },
  {
    "id": "TC_DASH_028",
    "title": "Verify Review Exceptions Button",
    "description": "Verify Review Exceptions button",
    "preconditions": "Dashboard loaded",
    "steps": "1. Click Review Exceptions.\n2. Verify page navigation.",
    "expected": "Exceptions page opens successfully."
  },
  {
    "id": "TC_DASH_029",
    "title": "Verify Upload to Oracle Button",
    "description": "Verify Upload to Oracle functionality",
    "preconditions": "Dashboard loaded",
    "steps": "1. Click Upload to Oracle.\n2. Verify confirmation.",
    "expected": "Upload process is initiated successfully."
  },
  {
    "id": "TC_DASH_030",
    "title": "Verify Restart Demo Button",
    "description": "Verify Restart Demo functionality",
    "preconditions": "Dashboard loaded",
    "steps": "1. Click Restart Demo.\n2. Confirm restart.",
    "expected": "Demo data resets successfully."
  },
  {
    "id": "TC_DASH_031",
    "title": "Verify User Profile Icon",
    "description": "Verify logged-in user profile",
    "preconditions": "User logged in",
    "steps": "1. Click Profile icon.\n2. Verify user information.",
    "expected": "Logged-in user information is displayed correctly."
  },
  {
    "id": "TC_DASH_032",
    "title": "Verify Workspace Navigation",
    "description": "Verify left navigation menu",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Dashboard menu.\n2. Verify Cash Inflow Tracker.\n3. Verify Exceptions.\n4. Verify GFS Receipt File.",
    "expected": "All Workspace menu items are displayed correctly."
  },
  {
    "id": "TC_DASH_033",
    "title": "Verify Governance Menu",
    "description": "Verify Governance menu items",
    "preconditions": "Dashboard loaded",
    "steps": "1. Verify Audit Log.\n2. Verify Settings.",
    "expected": "Governance menu items are displayed correctly."
  },
  {
    "id": "TC_DASH_034",
    "title": "Verify Exception Notification Badge",
    "description": "Verify exception badge count",
    "preconditions": "Dashboard loaded",
    "steps": "1. Observe Exceptions menu.\n2. Verify badge count.",
    "expected": "Notification badge displays correct exception count."
  }
];

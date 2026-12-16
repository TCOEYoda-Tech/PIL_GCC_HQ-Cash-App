/**
 * Auto-extracted from "PIL_GCC_AR Cash Application_ testcases_V1 (3).xlsx" (sheet: Exceptions).
 * Each entry is QA-authored test case metadata used for traceability — tests/*.spec.js
 * reference these IDs via test.info().annotations so automated coverage maps back to
 * the source test case document. Not every case here has an automated spec: some
 * require seeded backend/business data (specific exception types, multi-currency
 * receipts, partial payments) that a UI-only Playwright suite cannot fabricate.
 */
module.exports = [
  {
    "id": "TC_EX_001",
    "title": "Verify Exceptions Page loads",
    "description": "Verify Exceptions & Collaboration page loads successfully",
    "preconditions": "User has valid login credentials",
    "steps": "1. Launch the application.\n2. Enter valid Username and Password.\n3. Click Login.\n4. Navigate to Exceptions module.\n5. Wait for the page to load.",
    "expected": "Exceptions & Collaboration page loads successfully without any errors and all UI components are displayed."
  },
  {
    "id": "TC_EX_002",
    "title": "Verify Exceptions Page Header",
    "description": "Verify page header and description",
    "preconditions": "User is logged in",
    "steps": "1. Open Exceptions module.\n2. Verify page title.\n3. Verify page subtitle.",
    "expected": "\"Exceptions & Collaboration\" title and description are displayed correctly."
  },
  {
    "id": "TC_EX_003",
    "title": "Verify Notification icon",
    "description": "Verify Notification icon on top for the page for notification received.",
    "preconditions": "Exceptions page loaded",
    "steps": "1. Open Exceptions module.\n2. Verify notifications icon.",
    "expected": "User to be notified when notification received."
  },
  {
    "id": "TC_EX_004",
    "title": "Verify Date Filter",
    "description": "Verify From Date and To Date filters",
    "preconditions": "Exceptions page loaded",
    "steps": "1. Verify From Date field.\n2. Verify To Date field.\n3. Select valid dates.",
    "expected": "User is able to select a valid date range successfully."
  },
  {
    "id": "TC_EX_005",
    "title": "Verify Apply Button",
    "description": "Verify Apply button functionality",
    "preconditions": "Valid date range selected",
    "steps": "1. Select valid date range.\n2. Click Apply.\n3. Wait for page refresh.",
    "expected": "Exception records are refreshed based on the selected date range."
  },
  {
    "id": "TC_EX_006",
    "title": "Verify Declaration Notification dropdown",
    "description": "Verify Declaration Notification dropdown",
    "preconditions": "Exception record available",
    "steps": "1. Click Declaration Notification dropdown.\n2. Select an option if required.i. Send Post declaration and ii. Send post declaration and create a receipt. \n3. Submit request.",
    "expected": "Declaration request is initiated successfully."
  },
  {
    "id": "TC_EX_007",
    "title": "Verify notify dropdown",
    "description": "Verify the  drop down for notify section which will include selection of different teams.",
    "preconditions": "Exception record available",
    "steps": "1. Open Exceptions module.\n2. Verify Notify dropdown has all different teams-options",
    "expected": "Notify dropdown should contain all different teams-options."
  },
  {
    "id": "TC_EX_008",
    "title": "Verify Notify Customer PIC Button",
    "description": "Verify Notify Customer PIC functionality",
    "preconditions": "Exception record available",
    "steps": "1.Click Notify dropdown\n2.Select Customer PIC.\n2. Enter required information.\n3. Send notification.",
    "expected": "Customer PIC notification is sent successfully."
  },
  {
    "id": "TC_EX_009",
    "title": "Verify Notify AP Button",
    "description": "Verify Notify AP functionality",
    "preconditions": "Exception record available",
    "steps": "1.Click Notify dropdown\n2. Select  AP.\n3. Submit notification.",
    "expected": "AP notification is sent successfully."
  },
  {
    "id": "TC_EX_010",
    "title": "Verify Notify Agency Button",
    "description": "Verify Notify Agency functionality",
    "preconditions": "Agency exception available",
    "steps": "1.Click Notify dropdown\n2. Select Agency.\n3. Submit notification.",
    "expected": "Agency notification is sent successfully."
  },
  {
    "id": "TC_EX_011",
    "title": "Verify Notify GM Button",
    "description": "Verify Notify GM functionality",
    "preconditions": "Exception record available",
    "steps": "1.Click Notify dropdown\n2. Select GM.\n3. Submit notification.",
    "expected": "GM notification is sent successfully."
  },
  {
    "id": "TC_EX_012",
    "title": "Verify Exception Categories Panel",
    "description": "Verify left panel displays all exception categories",
    "preconditions": "Exceptions page loaded",
    "steps": "1. Observe left panel.\n2. Verify all categories.\n3. Verify record counts.",
    "expected": "All exception categories and their counts are displayed correctly."
  },
  {
    "id": "TC_EX_013",
    "title": "Verify All Exceptions Category",
    "description": "Verify All Exceptions filter",
    "preconditions": "Exception records available",
    "steps": "1. Click All Exceptions.\n2. Observe displayed records.\nNote: There is a multi select checkbox option for select the specific receipt at a time to perform the action.",
    "expected": "All unresolved exception records are displayed."
  },
  {
    "id": "TC_EX_014",
    "title": "Verify Currency Difference Category",
    "description": "Verify Currency Difference filter",
    "preconditions": "Currency Difference records available",
    "steps": "1. Click Currency Difference.\n2. Observe records.",
    "expected": "Only Currency Difference exceptions are displayed."
  },
  {
    "id": "TC_EX_015",
    "title": "Verify Missing Invoice Category",
    "description": "Verify Missing Invoice filter",
    "preconditions": "Missing Invoice records available",
    "steps": "1. Click Missing Invoice.\n2. Observe records.",
    "expected": "Only Missing Invoice exceptions are displayed."
  },
  {
    "id": "TC_EX_016",
    "title": "Verify Multiple Matches Category",
    "description": "Verify Multiple Matches filter",
    "preconditions": "Multiple Match records available",
    "steps": "1. Click Multiple Matches.\n2. Observe records.",
    "expected": "Only Multiple Match exceptions are displayed."
  },
  {
    "id": "TC_EX_017",
    "title": "Verify No Customer Category",
    "description": "Verify No Customer filter",
    "preconditions": "No Customer records available",
    "steps": "1. Click No Customer\n2. Observe records.",
    "expected": "Only No Customer exceptions are displayed."
  },
  {
    "id": "TC_EX_018",
    "title": "Verify Bank Charges Category",
    "description": "Verify Bank Charges filter",
    "preconditions": "Bank Charge records available",
    "steps": "1. Click Bank Charges.\n2. Observe records.",
    "expected": "Only Bank Charge exceptions are displayed."
  },
  {
    "id": "TC_EX_019",
    "title": "Verify WHT Category",
    "description": "Verify WHT filter",
    "preconditions": "WHT records available",
    "steps": "1. Click WHT.\n2. Observe records.",
    "expected": "Only WHT exception records are displayed."
  },
  {
    "id": "TC_EX_020",
    "title": "Verify Short Payment Category",
    "description": "Verify Short Payment filter",
    "preconditions": "Short Payment records available",
    "steps": "1. Click Short Payment.\n2. Observe records.",
    "expected": "Only Short Payment exception records are displayed."
  },
  {
    "id": "TC_EX_021",
    "title": "Verify Over Payment Category",
    "description": "Verify Over Payment filter",
    "preconditions": "Over Payment records available",
    "steps": "1. Click Over Payment.\n2. Observe records.",
    "expected": "Only Over Payment exception records are displayed."
  },
  {
    "id": "TC_EX_022",
    "title": "Verify Unknown Receipt Category",
    "description": "Verify Unknown Receipt filter",
    "preconditions": "Unknown Receipt records available",
    "steps": "1. Click Unknown Receipt.\n2. Observe records.",
    "expected": "Only Unknown Receipt exception records are displayed."
  },
  {
    "id": "TC_EX_023",
    "title": "Verify Exception Card Details",
    "description": "Verify Exception information displayed",
    "preconditions": "Exception record available",
    "steps": "1. Observe exception card.\n2. Verify Receipt ID.\n3. Verify Customer.\n4. Verify Amount.",
    "expected": "Exception card displays correct receipt details."
  },
  {
    "id": "TC_EX_024",
    "title": "Verify Suggested Customer",
    "description": "Verify Suggested Customer information",
    "preconditions": "Suggested customer available",
    "steps": "1. Observe Suggested Customer field.\n2. Verify customer name.",
    "expected": "Suggested Customer is displayed correctly."
  },
  {
    "id": "TC_EX_025",
    "title": "Verify Suggested Invoice",
    "description": "Verify Suggested Invoice information",
    "preconditions": "Suggested invoice available",
    "steps": "1. Observe Suggested Invoice field.\n2. Verify invoice number.",
    "expected": "Suggested Invoice is displayed correctly."
  },
  {
    "id": "TC_EX_026",
    "title": "Verify Variance Field",
    "description": "Verify Variance amount",
    "preconditions": "Exception record available",
    "steps": "1. Observe Variance field.\n2. Verify amount displayed.",
    "expected": "Variance amount is displayed correctly."
  },
  {
    "id": "TC_EX_027",
    "title": "Verify Stakeholder Field",
    "description": "Verify Stakeholder information",
    "preconditions": "Exception record available",
    "steps": "1. Observe Stakeholder field.\n2. Verify stakeholder name.",
    "expected": "Stakeholder information is displayed correctly."
  },
  {
    "id": "TC_EX_028",
    "title": "Verify Send Query Button",
    "description": "Verify Send Query functionality",
    "preconditions": "Exception record selected",
    "steps": "1. Click Send Query.\n2. Confirm action.\nNote:Pop box for Send Reminder and Raise query like To, CC and description and Send option",
    "expected": "Confirmation Pop box for Send Reminder and Raise query like To, CC and description and Send option is displayed."
  },
  {
    "id": "TC_EX_029",
    "title": "Verify Raise Query Button",
    "description": "Verify Raise Query functionality",
    "preconditions": "Exception record selected",
    "steps": "1. Click Raise Query.\n2. Enter query details.\n3. Submit query.",
    "expected": "Query is raised successfully."
  },
  {
    "id": "TC_EX_030",
    "title": "Verify Resolve Button",
    "description": "Verify Resolve functionality",
    "preconditions": "Exception record selected",
    "steps": "1. Click Resolve.\n2. Confirm resolution.",
    "expected": "Exception is marked as resolved and removed from pending list."
  },
  {
    "id": "TC_EX_031",
    "title": "Verify Open Workspace Button",
    "description": "Verify Open Workspace functionality",
    "preconditions": "Exception record selected",
    "steps": "1. Click Open Workspace.\n2. Wait for navigation.",
    "expected": "Matching workspace opens for the selected exception."
  },
  {
    "id": "TC_EX_032",
    "title": "Verify Activity & Audit Trail Panel",
    "description": "Verify Activity & Audit Trail section",
    "preconditions": "Exception page loaded",
    "steps": "1. Observe Activity & Audit Trail panel.\n2. Verify timeline entries.",
    "expected": "Activity history is displayed in chronological order."
  },
  {
    "id": "TC_EX_033",
    "title": "Verify Timeline Entries",
    "description": "Verify audit timeline details",
    "preconditions": "Activity records available",
    "steps": "1. Observe timestamps.\n2. Verify activity descriptions.",
    "expected": "Timeline displays accurate timestamps and activity descriptions."
  },
  {
    "id": "TC_EX_034",
    "title": "Verify Current Activity Indicator",
    "description": "Verify current workflow indicator",
    "preconditions": "Exception available",
    "steps": "1. Observe current status indicator.\n2. Verify highlighted step.",
    "expected": "Current activity is highlighted correctly in the timeline."
  },
  {
    "id": "TC_EX_035",
    "title": "Verify Restart Demo Button",
    "description": "Verify Restart Demo functionality",
    "preconditions": "User logged in",
    "steps": "1. Click Restart Demo.\n2. Confirm action.",
    "expected": "Demo data resets successfully."
  },
  {
    "id": "TC_EX_036",
    "title": "Verify User Profile Information",
    "description": "Verify logged-in user profile",
    "preconditions": "User logged in",
    "steps": "1. Click Profile icon.\n2. Verify user details.",
    "expected": "Logged-in user information is displayed correctly."
  },
  {
    "id": "TC_EX_037",
    "title": "Verify Workspace Navigation Menu",
    "description": "Verify Workspace navigation menu",
    "preconditions": "User logged in",
    "steps": "1. Verify Dashboard.\n2. Verify Cash Inflow Tracker.\n3. Verify Exceptions.\n4. Verify GFS Receipt File.",
    "expected": "All Workspace navigation menu items are displayed and accessible."
  },
  {
    "id": "TC_EX_038",
    "title": "Verify Governance Menu",
    "description": "Verify Governance menu items",
    "preconditions": "User logged in",
    "steps": "1. Verify Audit Log.\n2. Verify Settings.",
    "expected": "Governance menu items are displayed correctly."
  },
  {
    "id": "TC_EX_039",
    "title": "Verify Exception Notification Badge",
    "description": "Verify exception notification count",
    "preconditions": "Exception records available",
    "steps": "1. Observe notification badge beside Exceptions menu.\n2. Compare with unresolved exception count.",
    "expected": "Notification badge displays the correct unresolved exception count."
  }
];

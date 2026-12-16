/**
 * Auto-extracted from "PIL_GCC_HQ_Cash_V1_15-10-2026.xlsx" (all 13 sheets,
 * 225 test cases) on 2026-10-19 for the screen-wise specs 26-35.
 *
 * key = "<sheet>|<Test Case ID>", suffixed "#2", "#3"… where the workbook
 * repeats an ID within a sheet (e.g. Dashboard has two TC-DASH-017 rows).
 * Specs reference cases by key through utils/testCase.js, which titles each
 * test "<ID>: <title>" and attaches the ID/expected result as annotations so
 * reports trace back to the workbook. Regenerate rather than hand-edit when
 * the workbook changes.
 */
module.exports = [
  {
    "key": "Happy Path|TC-HP-001",
    "sheet": "Happy Path",
    "id": "TC-HP-001",
    "type": "Positive",
    "title": "Verify consolidated bank statement is downloaded and ingested",
    "preconditions": "Daily bank statement email has been received from CITI, SCB, and DBS across all 10 accounts.",
    "steps": "1. Trigger/observe the scheduled email download job. 2. Confirm the consolidated statement (PDF/Excel) and Ageing Report are both retrieved.",
    "expected": "Bank statement files for all 3 banks/10 accounts and the Ageing Report are successfully downloaded and staged for processing."
  },
  {
    "key": "Happy Path|TC-HP-002",
    "sheet": "Happy Path",
    "id": "TC-HP-002",
    "type": "Positive",
    "title": "Verify filtering & extraction of previous day's data",
    "preconditions": "Raw consolidated statement has been downloaded (TC_HP_001 complete).",
    "steps": "1. Run the extraction routine on the downloaded statement. 2. Verify output is restricted to previous-day transactions. 3. Verify BU, Bank Account, Currency, and Credit-line filters are applied. 4. Verify duplicate lines from prior runs are excluded.",
    "expected": "Extracted dataset contains only previous day's credit transactions, correctly tagged by BU/Account/Currency, with no duplicate carry-over lines."
  },
  {
    "key": "Happy Path|TC-HP-003",
    "sheet": "Happy Path",
    "id": "TC-HP-003",
    "type": "Positive",
    "title": "Verify receipts are classified into HQ Receipts and NON-AR Receipts",
    "preconditions": "Filtered/extracted credit transactions are available (TC_HP_002 complete).",
    "steps": "1. Run the classification routine. 2. Review the two resulting lists: HQ Receipts and NON-AR Receipts.",
    "expected": "Every extracted credit transaction is placed into exactly one list; HQ Receipts feed the HQ matching workflow (Dashboard/Cash Inflow Tracker) and NON-AR Receipts are set aside per the NON-AR workflow."
  },
  {
    "key": "Happy Path|TC-HP-004",
    "sheet": "Happy Path",
    "id": "TC-HP-004",
    "type": "Positive",
    "title": "Verify a HQ receipt auto-matches to an open GFS invoice and posts successfully",
    "preconditions": "A classified HQ receipt exists with a clear Invoice No./BL No. match to an open GFS invoice.",
    "steps": "1. Open the receipt in the Receipt Matching Workspace. 2. Confirm the exact match against the open invoice. 3. Approve the match. 4. Confirm the receipt is created in GFS. 5. Confirm amount & currency are validated against the Ageing Report.",
    "expected": "Receipt is created in GFS with a document number, and amount/currency are confirmed consistent with the Ageing Report; the receipt appears in Created Receipts File and is logged in the Audit Log."
  },
  {
    "key": "Happy Path|TC-HP-005",
    "sheet": "Happy Path",
    "id": "TC-HP-005",
    "type": "Positive",
    "title": "Verify a HQ receipt with no direct invoice reference is matched via Customer Master / Ageing Report",
    "preconditions": "A HQ receipt exists where the remittance advice lacks a clear invoice/BL reference.",
    "steps": "1. Open the receipt in the workspace. 2. Confirm the system cross-references the Customer Master / Ageing Report to identify the correct open invoice. 3. Approve the resulting match.",
    "expected": "System successfully proposes a match sourced from Customer Master/Ageing Report data, and the receipt is created in GFS after approval."
  },
  {
    "key": "Happy Path|TC-HP-006",
    "sheet": "Happy Path",
    "id": "TC-HP-006",
    "type": "Positive",
    "title": "Verify remaining HQ receipts are matched using Interim Bank Statement data",
    "preconditions": "One or more HQ receipts remain unmatched after the primary GFS invoice matching pass.",
    "steps": "1. Confirm the receipt was not matched in Step 2.1. 2. Run the Interim Bank Statement matching pass. 3. Review the proposed match.",
    "expected": "Receipt is matched using Interim Bank Statement data, a GFS receipt is created, and amount/currency are validated against the Ageing Report."
  },
  {
    "key": "Happy Path|TC-HP-007",
    "sheet": "Happy Path",
    "id": "TC-HP-007",
    "type": "Positive",
    "title": "Verify remaining HQ receipts are matched using Pre-declared Forms (Email/Pre-declared)",
    "preconditions": "One or more HQ receipts remain unmatched after Steps 2.1 and 2.2.",
    "steps": "1. Confirm the receipt is still unmatched. 2. Run the Pre-declared Forms matching pass. 3. Review the proposed match.",
    "expected": "Receipt is matched using a Pre-declared Form, a GFS receipt is created, and amount/currency are validated against the Ageing Report."
  },
  {
    "key": "Happy Path|TC-HP-008",
    "sheet": "Happy Path",
    "id": "TC-HP-008",
    "type": "Positive",
    "title": "Verify final validation passes reconcile all remaining HQ receipts against the Ageing Report",
    "preconditions": "HQ receipts have been through Steps 2.1-2.3.",
    "steps": "1. Run the first final validation pass (Amount, Currency) against the Ageing Report. 2. Run the second final validation pass. 3. Review any remaining discrepancies.",
    "expected": "All resolvable receipts are confirmed matched and posted to GFS; any genuine mismatches are routed to Exceptions rather than silently closed."
  },
  {
    "key": "Happy Path|TC-HP-009",
    "sheet": "Happy Path",
    "id": "TC-HP-009",
    "type": "Positive",
    "title": "Verify a GFS document number is generated and tracked after successful receipt creation",
    "preconditions": "A receipt has just been successfully created in GFS.",
    "steps": "1. Confirm receipt creation completed successfully. 2. Check Created Receipts File for the new Doc number. 3. Check Cash Inflow Tracker for the same receipt's updated status.",
    "expected": "A unique GFS Document Number is generated, visible in Created Receipts File, and the Internal Tracker reflects the receipt as matched/closed."
  },
  {
    "key": "Happy Path|TC-HP-010",
    "sheet": "Happy Path",
    "id": "TC-HP-010",
    "type": "Positive",
    "title": "Verify a full audit trail is maintained end-to-end for a receipt",
    "preconditions": "A receipt has completed the full lifecycle from ingestion to GFS posting.",
    "steps": "1. Navigate to Audit Log. 2. Search for the receipt ID. 3. Review all logged entries for that receipt from ingestion through posting.",
    "expected": "Audit Log shows a complete, chronological trail including matching source, validation steps, any manual interventions, timestamps, and the final GFS Document Number."
  },
  {
    "key": "Use Cases|TC-UC-001",
    "sheet": "Use Cases",
    "id": "TC-UC-001",
    "type": "Positive",
    "title": "Full auto-match of a HQ receipt with an exact GFS invoice reference",
    "preconditions": "HQ receipt is ingested with a clean, parsable Invoice No. and BL No. matching a single open GFS invoice exactly.",
    "steps": "1. Bot ingests and classifies the receipt as HQ. 2. Bot matches it to the open invoice in GFS by Invoice No./BL No. 3. Bot creates the receipt in GFS. 4. Bot validates amount & currency against the Ageing Report.",
    "expected": "Receipt is auto-matched and posted to GFS end-to-end with no manual review required; confidence score and match source are recorded in the Audit Log."
  },
  {
    "key": "Use Cases|TC-UC-002",
    "sheet": "Use Cases",
    "id": "TC-UC-002",
    "type": "Positive",
    "title": "Receipt paid in a different currency than the invoice",
    "preconditions": "A HQ receipt's payment currency differs from the invoice's billed currency (Variance Flag: Cross Currency).",
    "steps": "1. Bot attempts to match the receipt to the open invoice. 2. Bot detects the payment currency differs from the invoice currency. 3. Bot flags the item with the 'Cross Currency' variance flag. 4. User reviews and resolves via Exceptions & Collaboration.",
    "expected": "Receipt is not auto-applied; it is flagged 'Cross Currency', routed to Exceptions, and requires explicit user approval/resolution before posting."
  },
  {
    "key": "Use Cases|TC-UC-003",
    "sheet": "Use Cases",
    "id": "TC-UC-003",
    "type": "Positive",
    "title": "Receipt amount is less than the invoice amount",
    "preconditions": "A HQ receipt's paid amount is less than the corresponding invoice's outstanding amount (Variance Flag: Short Paid).",
    "steps": "1. Bot matches the receipt to the invoice. 2. Bot compares Amount Paid vs Invoice amount. 3. Bot flags the item 'Short Paid' with the variance amount shown. 4. User raises a query or resolves via Exceptions & Collaboration.",
    "expected": "Item is flagged 'Short Paid' with the correct shortfall amount; receipt is not auto-posted until the shortfall is resolved or explicitly accepted."
  },
  {
    "key": "Use Cases|TC-UC-004",
    "sheet": "Use Cases",
    "id": "TC-UC-004",
    "type": "Positive",
    "title": "Receipt amount is more than the invoice amount",
    "preconditions": "A HQ receipt's paid amount exceeds the corresponding invoice's outstanding amount (Variance Flag: Excess Paid).",
    "steps": "1. Bot matches the receipt to the invoice. 2. Bot compares Amount Paid vs Invoice amount. 3. Bot flags the item 'Excess Paid' with the excess amount shown. 4. User decides how to apply/hold the excess via Exceptions & Collaboration.",
    "expected": "Item is flagged 'Excess Paid' with the correct excess amount; receipt requires user decision before the surplus is applied in GFS."
  },
  {
    "key": "Use Cases|TC-UC-005",
    "sheet": "Use Cases",
    "id": "TC-UC-005",
    "type": "Positive",
    "title": "Receipt identified as an intercompany (IC) transaction",
    "preconditions": "A HQ receipt's payer/customer is identified as an intercompany entity (Variance Flag: Intercompany (IC)).",
    "steps": "1. Bot matches the receipt and detects the customer/payer is flagged as an intercompany entity in Customer Master. 2. Bot flags the item 'Intercompany (IC)'. 3. User reviews and processes per intercompany policy.",
    "expected": "Item is flagged 'Intercompany (IC)' and handled distinctly from standard third-party receipts, per the correct posting/approval treatment."
  },
  {
    "key": "Use Cases|TC-UC-006",
    "sheet": "Use Cases",
    "id": "TC-UC-006",
    "type": "Positive",
    "title": "Unmatched HQ item resolved as NON-AR using Sampoorna's Files Dataset",
    "preconditions": "A receipt did not classify cleanly as HQ and requires a NON-AR check.",
    "steps": "1. Bot checks the receipt against Sampoorna's Files Dataset. 2. Data is found confirming it is not an AR receipt. 3. Bot marks the receipt as NON-AR.",
    "expected": "Receipt is correctly marked 'NON-AR' and removed from the HQ matching queue without manual intervention."
  },
  {
    "key": "Use Cases|TC-UC-007",
    "sheet": "Use Cases",
    "id": "TC-UC-007",
    "type": "Positive",
    "title": "Unmatched item resolved as NON-AR using Agency Control Team (AP/GL/Treasury) data",
    "preconditions": "A receipt was not found in Sampoorna's Files Dataset (UC_006 negative outcome).",
    "steps": "1. Bot checks the receipt against Agency Control Team (AP/GL/Treasury) data. 2. Data is found confirming it is not an AR receipt. 3. Bot marks the receipt as NON-AR.",
    "expected": "Receipt is correctly marked 'NON-AR' after the secondary data source check."
  },
  {
    "key": "Use Cases|TC-UC-008",
    "sheet": "Use Cases",
    "id": "TC-UC-008",
    "type": "Positive",
    "title": "User manually validates and submits an unidentified receipt",
    "preconditions": "An unidentified receipt is sitting in the manual-validation queue (from UC_008).",
    "steps": "1. User selects the receipt from the queue. 2. User validates the correct customer/invoice manually. 3. User submits a Post Declaration Form. 4. System creates the receipt in GFS.",
    "expected": "Receipt is validated and posted to GFS via the manual path, and the manual intervention is captured in the Audit Log per Step 9.2."
  },
  {
    "key": "Use Cases|TC-UC-009",
    "sheet": "Use Cases",
    "id": "TC-UC-009",
    "type": "Positive",
    "title": "User marks an unidentified receipt as NON-AR with no further action",
    "preconditions": "An unidentified receipt is sitting in the manual-validation queue and is confirmed not to be an AR receipt.",
    "steps": "1. User selects the receipt from the queue. 2. User chooses 'Mark as NON-AR (No action on receipt)'. 3. User confirms.",
    "expected": "Receipt is marked NON-AR, no GFS receipt is created, and the decision is logged in the Audit Log."
  },
  {
    "key": "Use Cases|TC-UC-010",
    "sheet": "Use Cases",
    "id": "TC-UC-010",
    "type": "Positive",
    "title": "Partial payment where invoice details don't fully match the bank payment",
    "preconditions": "A HQ receipt is a partial payment where the invoice details do not fully match the bank payment (amount/reference mismatch).",
    "steps": "1. Bot/user identifies the payment as a partial payment with mismatched invoice details. 2. User (or bot per configured rule) sends a Post Declaration. 3. System creates the receipt in GFS based on the declaration.",
    "expected": "A Post Declaration is generated/sent, and the receipt is created in GFS reflecting the actual partial amount received, with the shortfall tracked appropriately."
  },
  {
    "key": "Use Cases|TC-UC-011",
    "sheet": "Use Cases",
    "id": "TC-UC-011",
    "type": "Positive",
    "title": "User uploads a GFS Receipt Numbers file to sync the Internal Tracker",
    "preconditions": "GFS has generated receipt numbers for a batch that need to be reflected back in the Internal Tracker.",
    "steps": "1. Navigate to the upload option for GFS Receipt Numbers file. 2. Select and upload the file. 3. Confirm processing completion.",
    "expected": "Internal Tracker (Cash Inflow Tracker / Created Receipts File) is updated with the corresponding GFS Document Numbers for the uploaded receipts."
  },
  {
    "key": "Use Cases|TC-UC-012",
    "sheet": "Use Cases",
    "id": "TC-UC-012",
    "type": "Positive",
    "title": "User downloads the bot's template for manual GFS receipt creation",
    "preconditions": "User needs to prepare a manual batch for GFS receipt creation outside the automated flow.",
    "steps": "1. Navigate to the 'Download Template' option. 2. Download the file. 3. Verify template structure/columns.",
    "expected": "A correctly formatted template file downloads, matching the structure required for GFS receipt creation uploads."
  },
  {
    "key": "Use Cases|TC-UC-013",
    "sheet": "Use Cases",
    "id": "TC-UC-013",
    "type": "Critical Negative",
    "title": "Receipt with no data found across all sources is escalated to internal teams",
    "preconditions": "No matching data was found in Email trail, Pre-declaration, Sampoorna's File Data, or Agency Control Team (AP/GL/Treasury) sources.",
    "steps": "1. Bot exhausts all automated lookup sources with no match. 2. Bot sends an email to Internal Teams (SG Agency, WNS Agency Team). 3. Bot creates the item in a separate queue for unidentified receipts.",
    "expected": "Notification email is sent to the correct internal teams, and the item appears in a distinct 'unidentified receipts' queue for manual handling, rather than being lost or mis-posted."
  },
  {
    "key": "Login|TC-LOG-001",
    "sheet": "Login",
    "id": "TC-LOG-001",
    "type": "Positive",
    "title": "Verify the sign-in screen shows the PIL Cash app Workflow branding and a SSO action",
    "preconditions": "Application URL is accessible; SSO is configured for the environment.",
    "steps": "1. Navigate to the application URL. 2. Observe the card: PIL logo. 3. Confirm the single button reads 'Sign in with microsoft '. 4. Confirm no email or password input fields exist anywhere on the page.",
    "expected": "The login card shows the PIL Logo and Sign in button the single 'Sign in with your PIL account' SSO button and the internal-users helper text; no username/password fields are rendered."
  },
  {
    "key": "Login|TC-LOG-002",
    "sheet": "Login",
    "id": "TC-LOG-002",
    "type": "Positive",
    "title": "Verify successful SSO sign-in lands the user on My work",
    "preconditions": "User has valid PIL corporate SSO credentials and belongs to the security group maintained by IT.",
    "steps": "1. Click 'Sign in with your PIL account'. 2. Complete authentication (and MFA if prompted) at the identity provider. 3. Observe the landing screen. 4. Check the top-right profile chip.",
    "expected": "The user is redirected back into the app and lands on 'Dashboard', with their initials/name and role ('Cash application') shown top-right and the left navigation visible."
  },
  {
    "key": "Login|TC-LOG-003",
    "sheet": "Login",
    "id": "TC-LOG-003",
    "type": "Positive",
    "title": "Verify an already-active IdP session signs the user in silently",
    "preconditions": "User has an active PIL Microsoft SSO session in the browser.",
    "steps": "1. Navigate to the application URL. 2. Click 'Sign in with your PIL account' if the login screen is shown. 3. Observe whether a credential prompt appears.",
    "expected": "The user is authenticated silently using the existing IdP session and is taken directly to Dashboard without re-entering credentials."
  },
  {
    "key": "Login|TC-LOG-004",
    "sheet": "Login",
    "id": "TC-LOG-004",
    "type": "Positive",
    "title": "Verify that the user is automatically signed out or redirected to the Identity Provider (IdP) after a period of inactivity.",
    "preconditions": "User has successfully signed in via SSO and is active on any screen within the app. Session/idle timeout is configured (e.g., 15/30 minutes as per IT policy).",
    "steps": "1. Sign in with a valid PIL account and land on 'HQ Cash application'. 2. Leave the browser/app idle without any user interaction for the configured timeout duration. 3. After the timeout period elapses, attempt to interact with the app (e.g., click a menu item or refresh the page). 4. Observe the resulting screen.",
    "expected": "The user's session is automatically invalidated after the idle period. The user is signed out of the app and redirected to the PIL Microsoft sign-in page (IdP), and is required to re-authenticate (and complete MFA, if prompted) to regain access."
  },
  {
    "key": "Login|TC-LOG-005",
    "sheet": "Login",
    "id": "TC-LOG-005",
    "type": "Positive",
    "title": "Verify that the home page is displayed according to the role assigned to the user.",
    "preconditions": "User has valid PIL corporate SSO credentials and has been assigned a specific role (e.g.,Finance User') by IT/system admin.",
    "steps": "1. Sign in with a PIL account mapped to a specific role (e.g., 'Finance User'). 2. Observe the landing screen after successful authentication. 3. Check the top-right profile chip for the displayed role. 4. Check the left navigation panel for role-specific menu items/options.",
    "expected": "The home page ('Dashboard') loads with content, widgets, and left-navigation options relevant to the signed-in user's assigned role. The top-right profile chip correctly displays the user's initials/name and their specific role. Users with different roles see different sets of navigation options/permissions, confirming role-based access control is applied correctly."
  },
  {
    "key": "Login|TC-LOG-006",
    "sheet": "Login",
    "id": "TC-LOG-006",
    "type": "Positive",
    "title": "Verify sign-out returns the user to the login screen and clears the session",
    "preconditions": "User is signed in and on any screen of the app.",
    "steps": "1. Click the profile chip / 'Sign out' in the top-right corner. 2. Observe the resulting screen. 3. Use the browser Back button to try to return to a previously visited page.",
    "expected": "The session is terminated and the sign-in card is shown again; using Back does not render any authenticated screen, confirming the session is fully cleared."
  },
  {
    "key": "Login|TC-LOG-007",
    "sheet": "Login",
    "id": "TC-LOG-007",
    "type": "Positive",
    "title": "[Roles] Verify that user roles are mapped correctly and that each team has appropriate access permissions within the tool",
    "preconditions": "User roles and their associated permissions have been defined and configured in the tool as per the requirements/role matrix. At least one test user is available per role for validation.",
    "steps": "1. Navigate to the Reference data section of the tool. 2. Verify Finance user role is listed with its defined set of permissions as per the role matrix.",
    "expected": "Each user role is correctly mapped to the appropriate team/users, and access permissions strictly align with the defined role matrix. Users can access only the screens/actions permitted for their role."
  },
  {
    "key": "Login|TC-LOG-008",
    "sheet": "Login",
    "id": "TC-LOG-008",
    "type": "Critical Negative",
    "title": "Verify a failed SSO authentication returns the user to the login screen with a clear message",
    "preconditions": "SSO is configured; a way to force an IdP-side failure is available in test.",
    "steps": "1. Click 'Sign in with your PIL account'. 2. Enter invalid credentials at the identity provider so authentication fails. 3. Observe the screen the app returns to. 4. Inspect cookies/local storage for any partial session token.",
    "expected": "The user is returned to the login screen with a clear, specific 'sign-in unsuccessful' message; no application route is reachable and no session token is issued."
  },
  {
    "key": "Login|TC-LOG-009",
    "sheet": "Login",
    "id": "TC-LOG-009",
    "type": "Critical Negative",
    "title": "Verify a valid SSO login for a user outside the security group is denied access",
    "preconditions": "A test IdP account exists that is not a member of the app's security group.",
    "steps": "1. Click 'Sign in with your PIL account'. 2. Authenticate successfully using the unprovisioned account. 3. Observe the resulting screen.",
    "expected": "The user sees a clear 'access not provisioned / contact IT' message and is not granted access to My work or any other screen; no case data is fetched."
  },
  {
    "key": "Login|TC-LOG-010",
    "sheet": "Login",
    "id": "TC-LOG-010",
    "type": "Critical Negative",
    "title": "Verify a mid-session token expiry redirects the user to re-authenticate",
    "preconditions": "Session timeout is configured to a short duration for test purposes.",
    "steps": "1. Sign in and open a case. 2. Type a draft internal note but do not click Add. 3. Remain active until the session/token expires. 4. Attempt to navigate or refresh.",
    "expected": "The user is prompted to re-authenticate via SSO rather than seeing a broken page or stale case data; the unsaved draft note is not silently submitted or silently lost without warning."
  },
  {
    "key": "Dashboard|TC-DASH-001",
    "sheet": "Dashboard",
    "id": "TC-DASH-001",
    "type": "Positive",
    "title": "Verify Dashboard KPI summary loads correctly",
    "preconditions": "User is logged in as Finance user; HQ receipts have been processed for the day.",
    "steps": "1. Navigate to Dashboard. 2. Observe KPI cards: Total bank transactions, Credit transactions, Debits eliminated, HQ receipts, Agency receipts, Non-AR receipts, Auto matched, Pending exceptions Note: Please check for data added through email and validate each KPI data accordingly.",
    "expected": "All KPI cards display numeric values matching the underlying data set."
  },
  {
    "key": "Dashboard|TC-DASH-002",
    "sheet": "Dashboard",
    "id": "TC-DASH-002",
    "type": "Positive",
    "title": "Verify KPI totals reconcile with sub-components",
    "preconditions": "Dashboard is loaded with a batch containing both debit and credit lines (e.g., 1,248 total).",
    "steps": "1. Note 'Total bank transactions' value. 2. Note 'Credit transactions' and 'Debits eliminated' values. 3. Add Credit transactions + Debits eliminated.",
    "expected": "Sum of Credit transactions and Debits eliminated equals Total bank transactions (e.g., 636 + 612 = 1,248)."
  },
  {
    "key": "Dashboard|TC-DASH-003",
    "sheet": "Dashboard",
    "id": "TC-DASH-003",
    "type": "Positive",
    "title": "Credit transactions",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Credit transaction' value. Note: Only the Credit tansactions added via email will be reflecting here.",
    "expected": "Sum of Credit transactions with the date range applied"
  },
  {
    "key": "Dashboard|TC-DASH-004",
    "sheet": "Dashboard",
    "id": "TC-DASH-004",
    "type": "Positive",
    "title": "Debit eliminated",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Debit eliminated' value. Note: Only the Debit tansactions added via email will be reflecting here.",
    "expected": "Sum of debit eliminated transactions with the date range applied"
  },
  {
    "key": "Dashboard|TC-DASH-005",
    "sheet": "Dashboard",
    "id": "TC-DASH-005",
    "type": "Positive",
    "title": "HQ Receipts",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'HQ Receipts' value. Note:If Either BL number/Invoice Reference from Ageing file is matching, then the receipt will be a HQ Receipt",
    "expected": "Sum of HQ Receipts with in the date range-filters applied"
  },
  {
    "key": "Dashboard|TC-DASH-006",
    "sheet": "Dashboard",
    "id": "TC-DASH-006",
    "type": "Positive",
    "title": "Agency Receipts",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Agency Receipts' value. Note:If Office name from Agent master file is matching with the customer name in bank transactions data, then the receipt will be a Agency Receipt",
    "expected": "Sum of Agency Receipts with in the date range-filters applied"
  },
  {
    "key": "Dashboard|TC-DASH-007",
    "sheet": "Dashboard",
    "id": "TC-DASH-007",
    "type": "Positive",
    "title": "Non-AR Receipts",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Non-AR Receipts' value. Note:If Office name from Agent master file is not matching with the customer name in bank transactions data, then the receipt will be a Non-AR Receipt",
    "expected": "Sum of Non-AR Receipts with in the date range-filters applied"
  },
  {
    "key": "Dashboard|TC-DASH-008",
    "sheet": "Dashboard",
    "id": "TC-DASH-008",
    "type": "Positive",
    "title": "Auto-matched",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Auto Matched Receipts' value. Note:If BL number,Invoice Reference, Currency and Outstanding amount from AR Ageing file is matching with the Bank statement data, then the receipt will be Auto-matched Receipt",
    "expected": "Sum of Auto-matched Receipts with in the date range-filters applied"
  },
  {
    "key": "Dashboard|TC-DASH-009",
    "sheet": "Dashboard",
    "id": "TC-DASH-009",
    "type": "Positive",
    "title": "Pending exceptions",
    "preconditions": "Dashboard is loaded with KPI data",
    "steps": "1. Check 'Pending exceptions' value. Note:The Receipt with exception and not matching, will be in Pending exception",
    "expected": "Sum of all Pending exceptions with in the date range-filters applied"
  },
  {
    "key": "Dashboard|TC-DASH-010",
    "sheet": "Dashboard",
    "id": "TC-DASH-010",
    "type": "Positive",
    "title": "Verify Date range filter with Apply updates dashboard",
    "preconditions": "Dashboard has data spanning multiple dates.",
    "steps": "1. Click the 'Date' From field and select a start date. 2. Click the 'To' field and select an end date. 3. Click 'Apply'.",
    "expected": "KPI cards, charts, and HQ receipts table refresh to reflect only transactions within the selected date range."
  },
  {
    "key": "Dashboard|TC-DASH-011",
    "sheet": "Dashboard",
    "id": "TC-DASH-011",
    "type": "Positive",
    "title": "Verify 'Open full tracker' navigates to Cash Inflow Tracker",
    "preconditions": "Dashboard is loaded.",
    "steps": "1. Navigate to Dashboard. 2.Click 'Open full tracker' button.",
    "expected": "User is navigated to the Cash Inflow Tracker screen with the full transaction list visible."
  },
  {
    "key": "Dashboard|TC-DASH-012",
    "sheet": "Dashboard",
    "id": "TC-DASH-012",
    "type": "Positive",
    "title": "Verify 'Review exceptions' navigates to Exceptions & Collaboration",
    "preconditions": "Dashboard is loaded and Pending exceptions > 0.",
    "steps": "1. Navigate to Dashboard. 2.Click 'Review exceptions' button.",
    "expected": "User is navigated to the Exceptions & Collaboration screen showing the open exceptions."
  },
  {
    "key": "Dashboard|TC-DASH-013",
    "sheet": "Dashboard",
    "id": "TC-DASH-013",
    "type": "Positive",
    "title": "Verify clicking an HQ receipt row opens its matching workspace",
    "preconditions": "Dashboard HQ receipts table has at least one row.",
    "steps": "1. Navigate to Dashboard. 2. In the HQ receipts table, click a receipt row (e.g., RCT-1001).",
    "expected": "Receipt Matching Workspace opens pre-loaded with that receipt's bank statement and suggested match."
  },
  {
    "key": "Dashboard|TC-DASH-014",
    "sheet": "Dashboard",
    "id": "TC-DASH-014",
    "type": "Positive",
    "title": "Verify that based on Date filter display the correct data.",
    "preconditions": "User is signed in and has landed on the Dashboard screen. Data exists across multiple months spanning at least one full quarter and year.",
    "steps": "1. Navigate to the Dashboard. 2. Select the Date filter and check the data displayed in the Dashboard-KPI's. 3. Observe the data shown as per the filters applied.",
    "expected": "The dashboard correctly displays and aggregates data for each selected date filter."
  },
  {
    "key": "Dashboard|TC-DASH-015",
    "sheet": "Dashboard",
    "id": "TC-DASH-015",
    "type": "Positive",
    "title": "Verify Receipt status split donut totals",
    "preconditions": "Dashboard is loaded with receipts in mixed statuses.",
    "steps": "1. Navigate to Dashboard. 2.Observe the 'Receipt status split' donut chart legend values (Matched, Exception).",
    "expected": "Check the matched and the exceptions count breakdown in the receipts table."
  },
  {
    "key": "Dashboard|TC-DASH-016",
    "sheet": "Dashboard",
    "id": "TC-DASH-016",
    "type": "Positive",
    "title": "Verify match status badges render with correct color coding",
    "preconditions": "HQ receipts table contains rows with different match statuses.",
    "steps": "1. Navigate to Dashboard. 2.Review each row's 'Matched' and 'Exception' columns in the HQ receipts table.",
    "expected": "Matched' rows show a green badge and exception rows show a red/orange badge"
  },
  {
    "key": "Dashboard|TC-DASH-017",
    "sheet": "Dashboard",
    "id": "TC-DASH-017",
    "type": "Positive",
    "title": "Verify Currancy exposure donut chart",
    "preconditions": "Dashboard is loaded with HQ receipts contains currancy values",
    "steps": "1. Navigate to Dashboard. 2.Observe the 'Currancy exposure' donut chart legend values. Note:Currancy exposure should conatin only \"USD\" and \"SGD\" The Auto matched will have the matched receipt % The amount shown in the below table will be reflected in the currency exposure, based on the currancy(SGD/USD)",
    "expected": "Check the currancy exposure, auto-matched accuracy values in the receipts table."
  },
  {
    "key": "Dashboard|TC-DASH-017#2",
    "sheet": "Dashboard",
    "id": "TC-DASH-017",
    "type": "Positive",
    "title": "Verify HQ Receipts table data",
    "preconditions": "HQ receipts table contains rows with different match statuses.",
    "steps": "1. Navigate to Dashboard. 2.Review HQ Receipts table contains the columns-Receipt ID/Customer name,Amount,Currency, Category, Match Status, Exception, Next Action and the data accordingly.",
    "expected": "Review HQ Receipts table contains the columns-Receipt ID/Customer name,Amount,Currency, Category, Match Status, Exception, Next Action and the data accordingly."
  },
  {
    "key": "Dashboard|TC-DASH-018",
    "sheet": "Dashboard",
    "id": "TC-DASH-018",
    "type": "Critical Negative",
    "title": "Verify Date filter rejects an invalid range (From > To)",
    "preconditions": "Dashboard Date filter fields are visible and empty.",
    "steps": "1. Set 'From' date to a date later than today. 2. Set 'To' date to an earlier date than 'From'. 3. Click 'Apply'.",
    "expected": "System shows a validation error and does not apply an invalid date range; dashboard data remains unchanged."
  },
  {
    "key": "Dashboard|TC-DASH-019",
    "sheet": "Dashboard",
    "id": "TC-DASH-019",
    "type": "Critical Negative",
    "title": "Verify Dashboard handles a day with zero transactions",
    "preconditions": "Date filter is applied to a date range with no ingested transactions.",
    "steps": "1. Apply a date range known to have no data. 2. Observe KPI cards and receipts table.",
    "expected": "KPI cards show zero values (not errors/blank), charts show an empty/zero state, and the receipts table shows a 'no records' message."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-001",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-001",
    "type": "Positive",
    "title": "Verify tracker lists all imported bank statement records",
    "preconditions": "At least one bank statement file has been ingested via Receipt Upload.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Review the table columns: Receipt ID,Entity,Accounting date,Bank Statement date, Status, Category, etc.,",
    "expected": "All ingested credit transactions are listed with correctly populated columns."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-002",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-002",
    "type": "Positive",
    "title": "Verify that all master data configurations are correctly set up and reflected in the application",
    "preconditions": "Master data (Customer codes, Bank account details, Entity/BU list, Currency list, GL account codes, etc.) has been set up/loaded into the system as per the finalized master data specification.",
    "steps": "1.Navigate to Cash Inflow Tracker. 2. Cross-check each master data category (Customer, Bank Account, Entity/BU, Currency) against the approved master data reference file. 3. Verify that a sample of records in each category match exactly (codes, names, mappings) with no missing or incorrect entries. Note:Only the Credit transactions are shown in the list",
    "expected": "All master data configurations are set up accurately and completely, matching the approved reference file with no discrepancies. Master data is correctly and consistently reflected across all dependent screens/modules in the application."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-003",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-003",
    "type": "Positive",
    "title": "Verify search by customer/invoice/BL filters the table",
    "preconditions": "Tracker contains multiple receipts for different customers.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2.Enter a known customer name (e.g., 'Nexus Freight Pte Ltd') in the search box.",
    "expected": "Table refreshes to show only rows matching the entered customer/invoice/BL text."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-004",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-004",
    "type": "Positive",
    "title": "Verify Date range filter with Apply updates receipts in the below list",
    "preconditions": "Tracker has data spanning multiple dates.",
    "steps": "1. Click the 'Date' From field and select a start date. 2. Click the 'To' field and select an end date. 3. Click 'Apply'.",
    "expected": "Receipts table refresh to reflect only transactions within the selected date range."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-004#2",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-004",
    "type": "Positive",
    "title": "Verify Filter chip restricts to particular Category-HQ Only, Exception,Matched, Multi-invoice and Unknown customer",
    "preconditions": "Tracker contains only credit transactions in the source feed.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2.Click the required filter chip and review the data accordingly.",
    "expected": "The data related should only be displayed in the table, on selection of that particular filter chip."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-005",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-005",
    "type": "Positive",
    "title": "Verify 'Export Cash Inflow tracker' downloads the filtered tracker data",
    "preconditions": "Tracker is loaded, optionally with a filter applied.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Apply a filter(Dates) or search term (optional). 3. Click 'Export Cash Inflow tracker'.",
    "expected": "An .xlsx file downloads containing exactly the rows currently visible in the table."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-006",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-006",
    "type": "Positive",
    "title": "Verify 'Export GFS Receipt File' downloads the filtered tracker data",
    "preconditions": "Tracker is loaded.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Click 'Export GFS Receipt File'.",
    "expected": "A GFS Receipt File downloads containing a formatted report of the currently visible tracker rows."
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-008",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-008",
    "type": "Positive",
    "title": "Edit Invoice for an exception receipt",
    "preconditions": "Receipt status = Exception",
    "steps": "1. Open the exception receipt 2. Edit the Invoice Number 3. Save",
    "expected": "Invoice field is editable and the change is saved"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-009",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-009",
    "type": "Positive",
    "title": "Edit BL Number for an exception receipt",
    "preconditions": "Receipt status = Exception",
    "steps": "1. Open the exception receipt 2. Change the BL Number 3. Save",
    "expected": "BL Number is updated and saved"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-010",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-010",
    "type": "Positive",
    "title": "Edit Amount for an exception receipt",
    "preconditions": "Receipt status = Exception",
    "steps": "1. Open the exception receipt 2. Change the Amount 3. Save",
    "expected": "Amount is updated and saved"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-011",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-011",
    "type": "Positive",
    "title": "Edit Invoice, Currency and Amount together",
    "preconditions": "Receipt status = Exception",
    "steps": "1. Edit Invoice, Currency and Amount 2. Save",
    "expected": "All three changes are saved together"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-012",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-012",
    "type": "Positive",
    "title": "Verify that Auto-matched receipt is not editable",
    "preconditions": "Receipt status = Auto-Matched",
    "steps": "1. Open the auto-matched receipt 2. Try to edit Invoice, Currency and Amount",
    "expected": "Edit option is hidden or disabled. All fields are read-only"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-013",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-013",
    "type": "Positive",
    "title": "Verify that Edit is recorded in the audit trail",
    "preconditions": "Exception receipt edited and saved",
    "steps": "1. Edit Invoice,BL Number or Amount and save 2. Open the audit trail",
    "expected": "New entry shows the field name, old value, new value, user and timestamp"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-014",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-014",
    "type": "Positive",
    "title": "Verify that Failed or blocked edit attempt",
    "preconditions": "Auto-matched receipt exists",
    "steps": "1. Attempt an edit that gets blocked 2. Open the audit trail",
    "expected": "Attempt is logged or not logged as per the requirement (please confirm)"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-015",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-015",
    "type": "Positive",
    "title": "Verify the Cancel without saving",
    "preconditions": "Exception receipt is open in edit mode",
    "steps": "1. Change a field 2. Click Cancel",
    "expected": "Original values remain and no audit entry is created"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-016",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-016",
    "type": "Positive",
    "title": "Verify the Mandatory and invalid values",
    "preconditions": "Exception receipt is open",
    "steps": "1. Clear the Invoice Number or Amount 2. Enter a negative or non-numeric amount 3. Save",
    "expected": "Validation error is shown and the change is not saved"
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-017",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-017",
    "type": "Positive",
    "title": "Verify clicking a transaction row opens the Receipt Matching Workspace",
    "preconditions": "Tracker table has at least one row.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Click anywhere on a transaction row (e.g., RCT-1007).",
    "expected": "Receipt Matching Workspace opens, pre-loaded with that receipt's raw bank statement and suggested AR matches."
  },
  {
    "key": "Cash Inflow Tracker|TC-EXC-018",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-EXC-018",
    "type": "Positive",
    "title": "Verify variance is calculated and displayed",
    "preconditions": "Tracker contains at least one record where credit amount differs from invoice amount.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Compare 'Receipt amount' and 'Entered amount' for each row. 3. Review the 'Variance' value.",
    "expected": "The difference of Credit amount and invoice amount to be displayed in Variance"
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-019",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-019",
    "type": "Critical Negative",
    "title": "Verify search with no matches shows empty state",
    "preconditions": "Tracker is loaded with data.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Enter a random string not present in any record (e.g., 'ZZZ999').",
    "expected": "Table shows a 'no results found' message with no error or broken layout."
  },
  {
    "key": "Cash Inflow Tracker|TC-CIT-020",
    "sheet": "Cash Inflow Tracker",
    "id": "TC-CIT-020",
    "type": "Critical Negative",
    "title": "Verify a record with no invoice extracted displays placeholders correctly",
    "preconditions": "A receipt exists where the remittance advice had no parsable invoice reference.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Locate a row where 'Invoice extracted' shows 'none'. 3. Review the 'Invoice amount', 'Variance', and 'Customer Name' columns for that row.",
    "expected": "Row clearly shows 'none' for invoice extracted, dash '—' for invoice amount/variance, and 'unassigned' for customer where applicable — with no blank/broken cells."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-001",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-001",
    "type": "Positive",
    "title": "Verify search by Receipt/invoice/customer filters the table",
    "preconditions": "Tracker contains multiple receipts for different customers.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2.Enter a known customer name (e.g., 'Crossland Pte Ltd') in the search box.",
    "expected": "Table refreshes to show only rows matching the entered customer/invoice/BL text."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-002",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-002",
    "type": "Positive",
    "title": "Verify exceptions are listed and grouped by category with counts",
    "preconditions": "At least one exception of each relevant type exists.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Review the category list and its counts. 3. Click on any exception filter chip and check for the data in the list accordingly.",
    "expected": "All exceptions counts match the number of open exceptions of that type; clicking a category filters the main list to that type only."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-003",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-003",
    "type": "Positive",
    "title": "Verify Date range filter with Apply updates receipts in the below list",
    "preconditions": "Tracker has data spanning multiple dates.",
    "steps": "1. Click the 'Date' From field and select a start date. 2. Click the 'To' field and select an end date. 3. Click 'Apply'.",
    "expected": "Receipts table refresh to reflect only transactions within the selected date range."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-004",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-004",
    "type": "Positive",
    "title": "Verify 'Select all' selects every listed exception",
    "preconditions": "Exceptions list contains 2 or more open exceptions.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click the 'Select all' checkbox.",
    "expected": "All exception checkboxes become checked and the selection counter updates (e.g., '2 selected')."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-005",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-005",
    "type": "Positive",
    "title": "Verify 'None selected' clears all selections",
    "preconditions": "One or more exceptions are currently selected.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. With exceptions selected, click 'None selected' / deselect-all control.",
    "expected": "All checkboxes are cleared and bulk-action controls (Declaration Notification, Notify-Multiselect) become disabled."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-006",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-006",
    "type": "Positive",
    "title": "Verify 'Raise query' opens a modal with To/CC/Description fields",
    "preconditions": "An exception card is visible with a known stakeholder AP contact.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Raise query' on an exception card (e.g., Blue Anchor Trading Co AP).",
    "expected": "Modal opens titled 'Raise query' with 'To' pre-filled with the stakeholder, empty CC field, and an empty Description text box, plus Cancel/Send buttons."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-007",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-007",
    "type": "Positive",
    "title": "Verify that Initial email is sent manually",
    "preconditions": "User is logged in and has access to send emails",
    "steps": "1. Open the record or case 2. Add the recipient email IDs (To/CC) 3. Click Send manually",
    "expected": "Initial email is sent to the tagged email IDs and logged with the sent date and time"
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-008",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-008",
    "type": "Positive",
    "title": "Automatic reminder(3) goes to the same email IDs tagged in the initial email",
    "preconditions": "Initial email was sent with specific To and CC IDs",
    "steps": "1. Note the To and CC IDs in the initial email 2. Wait for the reminder 3. Compare the recipients",
    "expected": "Automatic reminders is sent to exactly the same To and CC IDs"
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-009",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-009",
    "type": "Positive",
    "title": "Verify 'Resolve' closes the exception from the active list",
    "preconditions": "An open exception card is visible with a 'Resolve' button.",
    "steps": "1. Click 'Resolve' on an exception card. 2. Confirm if prompted.",
    "expected": "Exception is removed from the active list, category count decrements, and the resolution is recorded in the Audit Log."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-010",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-010",
    "type": "Positive",
    "title": "Verify 'Notify' dropdown allows multi-select of recipient roles",
    "preconditions": "At least one exception is selected.",
    "steps": "1. Click 'Notify' dropdown. 2. Check multiple roles (e.g., Customer PIC and AP). 3. Click 'Send'.",
    "expected": "All checked roles receive the notification; the dropdown reflects the selected checkboxes before sending."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-011",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-011",
    "type": "Positive",
    "title": "Verify 'Declaration Notification' dropdown offers both declaration options",
    "preconditions": "At least one exception is selected.",
    "steps": "1. Click 'Declaration Notification' dropdown. 2. Review the listed options.",
    "expected": "Dropdown lists both 'i. Send post declaration' and 'ii. Send post declaration and create a receipt' as selectable options."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-012",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-012",
    "type": "Positive",
    "title": "Verify 'Send post declaration and create a receipt' creates a receipt after notification",
    "preconditions": "At least one WHT/short-payment exception is selected.",
    "steps": "1. Select an exception. 2. Click 'Declaration Notification' > 'Send post declaration and create a receipt'. 3. Confirm the action.",
    "expected": "Notification is sent AND a new receipt record is created, visible subsequently in Created Receipts File and logged in Audit Log."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-014",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-014",
    "type": "Positive",
    "title": "Verify Move to is disabled when nothing is selected",
    "preconditions": "Exceptions page has records; no row is ticked",
    "steps": "1. Open Exceptions & Collaboration. 2. Look at the Move to button without ticking any row.",
    "expected": "Move to is disabled, or shows no options. The selected counter shows 0 (or is hidden)."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-015",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-015",
    "type": "Positive",
    "title": "Verify Move to is enabled after selecting a row",
    "preconditions": "Exception records exist",
    "steps": "1. Tick one row checkbox. 2. Check Move to.",
    "expected": "The counter shows “1 selected” and Move to is enabled."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-016",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-016",
    "type": "Positive",
    "title": "Verify Move to dropdown lists all exception categories",
    "preconditions": "At least one row is selected",
    "steps": "1. Click Move to.",
    "expected": "The dropdown shows Missing Invoice, No Customer, Bank Charges, WHT, Short Payment, Over Payment and Unknown Receipt, in the same order as the tabs."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-017",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-017",
    "type": "Positive",
    "title": "Verify a single record is moved to another category",
    "preconditions": "A Missing Invoice record is selected",
    "steps": "1. Tick one Missing Invoice row. 2. Click Move to and choose “No Customer”.",
    "expected": "The record leaves Missing Invoice and appears under No Customer. Its type pill shows “No Customer”. A success message is shown."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-018",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-018",
    "type": "Positive",
    "title": "Verify multiple records are moved together",
    "preconditions": "Two Short Payment / Over Payment records are selected (as in the screenshot)",
    "steps": "1. Tick two rows (“2 selected”). 2. Click Move to and choose “Bank Charges”.",
    "expected": "Both records move to Bank Charges. The message states the number moved (2)."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-019",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-019",
    "type": "Positive",
    "title": "Verify a No customer exception receipts",
    "preconditions": "A receipt has no customer data from Master customer list.",
    "steps": "1. Open a 'No customer' exception card. 2. Review the Status accordingly. Note: Test all the other filter chips(Bank charges, Short payment, over payment,unknown receipts) based on the Conditios accordingly.",
    "expected": "Receipt exception status to be shown as \"No customer\" when the customer data is missing."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-020",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-020",
    "type": "Positive",
    "title": "Verify 'Open workspace' navigates to the Receipt Matching Workspace",
    "preconditions": "An exception card is visible.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Open workspace' on an exception card.",
    "expected": "Receipt Matching Workspace opens for that specific receipt, pre-loaded with its raw statement and match candidates."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-021",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-021",
    "type": "Positive",
    "title": "Verify the sidebar exception count decreases after resolving an exception",
    "preconditions": "Sidebar 'Exceptions' badge shows a count > 0.",
    "steps": "1. Note the current badge count next to 'Exceptions' in the sidebar. 2. Resolve one exception. 3. Observe the badge again.",
    "expected": "Badge count decreases by 1 immediately after the exception is resolved."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-022",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-022",
    "type": "Critical Negative",
    "title": "Verify 'Send' is blocked when the 'To' field is empty",
    "preconditions": "Raise query modal is open.",
    "steps": "1. Clear the 'To' field. 2. Enter a Description. 3. Click 'Send'.",
    "expected": "System shows a validation error and does not send the query while 'To' is empty."
  },
  {
    "key": "Exceptions & Collaboration|TC-EXC-023",
    "sheet": "Exceptions & Collaboration",
    "id": "TC-EXC-023",
    "type": "Critical Negative",
    "title": "Verify 'Notify > Send' is blocked when no role is checked",
    "preconditions": "Notify dropdown is open with no role checkboxes checked.",
    "steps": "1. Open 'Notify' dropdown without checking any role. 2. Click 'Send'.",
    "expected": "System blocks the send action and/or the Send button remains disabled until at least one role is checked."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-001",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-001",
    "type": "Positive",
    "title": "Verify raw bank statement panel displays OCR-extracted fields",
    "preconditions": "A receipt has been opened from Dashboard/Tracker into the Matching Workspace.",
    "steps": "1. Open a receipt's Matching Workspace. 2. Review the Raw bank statement panel: Value date, Amount, Ref, BL, Payer.",
    "expected": "All fields are populated from the OCR-extracted bank statement and labeled 'OCR extracted'."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-002",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-002",
    "type": "Positive",
    "title": "Verify extraction confidence score displays correctly",
    "preconditions": "Receipt Matching Workspace is open for a receipt.",
    "steps": "1. Open a receipt's Matching Workspace. 2. Observe the 'Extraction confidence' progress bar and percentage value beneath the raw statement panel.",
    "expected": "A percentage (e.g., 81%, 97%) is shown with a proportionally filled progress bar."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-003",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-003",
    "type": "Positive",
    "title": "Verify AR aging matches are sorted by confidence",
    "preconditions": "The receipt has more than one candidate invoice match.",
    "steps": "1. Open a multi-match receipt. 2. Review the order of invoices listed under 'AR aging matches (Sorted by confidence)'.",
    "expected": "Highest-confidence/exact matches appear first, followed by lower-confidence or variance matches."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-004",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-004",
    "type": "Positive",
    "title": "Verify an exact match is tagged and pre-selected",
    "preconditions": "Receipt has an invoice where outstanding amount equals applied/credit amount.",
    "steps": "1. Open a receipt with a 1:1 exact invoice match (e.g., RCT-1001). 2. Review the invoice card tag and pre-selection state.",
    "expected": "Invoice card is tagged 'Exact' and is pre-selected for approval with confidence score shown (e.g., 97%)."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-005",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-005",
    "type": "Positive",
    "title": "Verify a currency/amount variance is flagged on the matching invoice",
    "preconditions": "Receipt has an invoice where applied amount differs from outstanding amount.",
    "steps": "1. Open a receipt with a partial/variance match. 2. Review the invoice card for a variance label.",
    "expected": "Invoice card displays the variance amount (e.g., 'Variance USD 300.00') clearly distinct from an exact match."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-006",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-006",
    "type": "Positive",
    "title": "Verify 'Approve match' commits the suggested match",
    "preconditions": "A suggested match is displayed and ready for review.",
    "steps": "1. Review the pre-selected match. 2. Click 'Approve match'.",
    "expected": "Match is confirmed, receipt status updates to 'Matched'/'Ready for Oracle upload', and the action is recorded in the Audit Log."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-007",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-007",
    "type": "Positive",
    "title": "Verify 'Reject' commits the Rejection of that Receipt",
    "preconditions": "A suggested match is displayed and ready for review.",
    "steps": "1. Review the receipt details. 2. Click 'Reject'.",
    "expected": "Receipt status updates to 'Rejected', and the action is recorded in the Audit Log."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-008",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-008",
    "type": "Positive",
    "title": "Verify 'Send query' opens the Raise Query modal",
    "preconditions": "Receipt Matching Workspace is open.",
    "steps": "1. Click 'Send query'. 2. Confirm the query has sent.",
    "expected": "'Raise query' modal opens with To/CC/Description fields, pre-filled with the relevant stakeholder (e.g., Blue Anchor Trading Co AP)."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-009",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-009",
    "type": "Positive",
    "title": "Verify multi-invoice receipt requires split confirmation before approval",
    "preconditions": "Receipt amount matches the combined total of two or more open invoices.",
    "steps": "1. Open a multi-invoice receipt (e.g., RCT-1007 covering INV-88281 and INV-88283). 2. Review the 'Multi Invoice Matches' suggested action panel. 3. Click 'Approve match'.",
    "expected": "System shows the proposed split across invoices for confirmation before the match is finalized."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-010",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-010",
    "type": "Positive",
    "title": "Verify 'Back to tracker' returns to Cash Inflow Tracker",
    "preconditions": "Receipt Matching Workspace is open.",
    "steps": "1. Click 'Back to tracker'. 2.Review the navigation is correct.",
    "expected": "User is returned to the Cash Inflow Tracker list view."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-011",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-011",
    "type": "Critical Negative",
    "title": "Verify 'Reject' declines an incorrect suggested match",
    "preconditions": "A suggested match is displayed that the reviewer determines is incorrect.",
    "steps": "1. Review the suggested match. 2. Click 'Reject'.",
    "expected": "The suggested match is discarded, the receipt is routed to Exceptions for manual handling, and no posting occurs to Oracle GFS."
  },
  {
    "key": "Receipt Matching Workspace|TC-RMW-012",
    "sheet": "Receipt Matching Workspace",
    "id": "TC-RMW-012",
    "type": "Critical Negative",
    "title": "Verify a receipt with no invoice reference found is handled gracefully",
    "preconditions": "A receipt's remittance text contains no parsable invoice number (e.g., 'NO INVOICE REF FOUND').",
    "steps": "1. Open the Matching Workspace for such a receipt (e.g., RCT-1005). 2. Review the AR aging matches panel and confidence score.",
    "expected": "Confidence score is low (e.g., 52%), no invoice is pre-selected as exact, and the reviewer is prompted to search/select manually rather than auto-apply."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-001",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-001",
    "type": "Positive",
    "title": "Verify Date range filter with Apply updates receipts in the below list",
    "preconditions": "Tracker has data spanning multiple dates.",
    "steps": "1. Click the 'Date' From field and select a start date. 2. Click the 'To' field and select an end date. 3. Click 'Apply'.",
    "expected": "Receipts table refresh to reflect only transactions within the selected date range."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-002",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-002",
    "type": "Positive",
    "title": "Verify drag-and-drop upload accepts a supported file format",
    "preconditions": "User has a valid bank statement file (e.g., DBS_SGD_20260729.csv).",
    "steps": "1. Navigate to GFS Receipt File / Receipt Upload. 2. Drag and drop the CSV file onto the upload area.",
    "expected": "File begins uploading and appears in 'Recent ingests' with the correct bank auto-detected."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-003",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-003",
    "type": "Positive",
    "title": "Verify 'Browse files' opens the native file picker",
    "preconditions": "Receipt Upload screen is open.",
    "steps": "1. Click 'Browse files'. 2. Select a supported file from the file picker.",
    "expected": "Selected file is uploaded and appears in 'Recent ingests' the same as a drag-and-drop upload."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-004",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-004",
    "type": "Positive",
    "title": "Verify that the upload template with the correct data is uploaded as per the defined requirements.",
    "preconditions": "The GFS upload template format/layout is configured as per BRD specifications.",
    "steps": "1. Trigger generation of the GFS upload template for a matched receipt (or batch of receipts). 2.Check the uploaded receipts got added up to the GFS Receipt list properly 3Also,Check the same receipts in Created receipts file with the Status as \"Receipt created\"",
    "expected": "The uploaded data is generated with all the given fields correctly."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-005",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-005",
    "type": "Positive",
    "title": "Verify that the receipt file upload process completes successfully without errors.",
    "preconditions": "A correctly populated GFS upload template (as validated above) is available and ready for submission. User/bot has the necessary access/permissions to upload receipt files into Oracle GFS.",
    "steps": "1. Submit/upload the populated GFS receipt template file into the Oracle GFS system. 2. Check the system log/upload confirmation screen once processing finishes. 3. Verify no error, rejection, or exception messages are displayed for any line item in the file.",
    "expected": "The receipt file upload process completes successfully with a \"Success\"/\"Completed\" status. No system errors, validation failures, or exceptions are raised for any record in the file."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-006",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-006",
    "type": "Positive",
    "title": "Verify that the document number is correctly updated in the system after the receipt file upload.",
    "preconditions": "Receipt file upload has completed successfully (per the previous test case) for one or more receipt records.",
    "steps": "1. After successful upload, locate the corresponding receipt record(s) in Oracle GFS. 2. Note the document number generated/assigned by the system for each receipt.",
    "expected": "The document number generated by Oracle GFS after upload is correctly captured and updated against the corresponding receipt record in the system/tracker."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-007",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-007",
    "type": "Positive",
    "title": "Verify uploaded file's bank is auto-detected correctly",
    "preconditions": "A file named per a known bank convention (e.g., HSBC_MT940_20260729.txt) is uploaded.",
    "steps": "1. Upload the file. 2. Review the 'Bank' column for the new row in Recent ingests.",
    "expected": "Bank column correctly shows 'HSBC' (or the relevant bank) matching the file's source."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-008",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-008",
    "type": "Positive",
    "title": "Verify processing status transitions from Processing to Processed",
    "preconditions": "A file has just been uploaded and is being parsed.",
    "steps": "1. Upload a file. 2. Observe the 'Processing' progress bar and 'Status' column over time.",
    "expected": "Progress bar fills and Status changes from 'Processing' (orange) to 'Processed' (green) once parsing completes."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-009",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-009",
    "type": "Positive",
    "title": "Verify that the upload template is populated with the correct data as per the defined business requirements.",
    "preconditions": "A receipt has been identified, matched, and applied (via Pre-Declaration/Interim Bank Statement match as per the HQ Cash Application process). The GFS upload template format/layout is configured as per BRD specifications.",
    "steps": "1. Trigger generation of the GFS upload template for a matched receipt (or batch of receipts). 2. Open the generated template file. 3. Verify each column/field against the source receipt data. 4. Cross-check field formats (date format, currency format, numeric precision) against BRD specifications. 5. Repeat for a receipt involving cross-currency application (e.g., SGD receipt against USD invoice) to confirm forex-related fields populate correctly.",
    "expected": "The upload template is generated with all mandatory fields correctly and accurately populated, matching the source receipt data exactly. Field formats (dates, currency, amounts) conform to BRD specifications. No blank, mismatched, or incorrectly mapped fields are present, including for cross-currency scenarios."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-010",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-010",
    "type": "Positive",
    "title": "Verify that the receipt file upload process completes successfully without errors.",
    "preconditions": "A correctly populated GFS upload template (as validated above) is available and ready for submission. User/bot has the necessary access/permissions to upload receipt files into Oracle GFS.",
    "steps": "1. Submit/upload the populated GFS receipt template file into the Oracle GFS system. 2. Monitor the upload process/job status (e.g., in progress, completed, failed). 3. Check the system log/upload confirmation screen once processing finishes. 4. Verify no error, rejection, or exception messages are displayed for any line item in the file. 5. Repeat with a batch file containing multiple receipt lines to confirm bulk upload also completes without errors.",
    "expected": "The receipt file upload process completes successfully with a \"Success\"/\"Completed\" status. No system errors, validation failures, or exceptions are raised for any record in the file, including when uploading multiple receipt lines in a single batch."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-011",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-011",
    "type": "Positive",
    "title": "Verify that the document number is correctly updated in the system after the receipt file upload.",
    "preconditions": "Receipt file upload has completed successfully (per the previous test case) for one or more receipt records.",
    "steps": "1. After successful upload, locate the corresponding receipt record(s). 2. Note the document number generated/assigned by the system for each receipt. 3. Cross-check this document number against the tracking system/log (e.g., HQ Cash Application tracker or reconciliation sheet) to confirm it has been updated there as well. 4. Verify the document number is unique and correctly linked to the correct customer, invoice, and receipt amount. 5. Repeat for a batch upload to confirm each line item receives and reflects its own correct, distinct document number.",
    "expected": "The document number generated by Oracle GFS after upload is correctly captured and updated against the corresponding receipt record in the system/tracker. Each receipt (including within a batch) has a unique, correctly linked document number with no duplication, omission, or mismatch."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-012",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-012",
    "type": "Positive",
    "title": "Verify Records count matches the number of transactions parsed",
    "preconditions": "A file with a known number of transaction lines is uploaded.",
    "steps": "1. Upload a file with, e.g., 214 transaction records. 2. Review the 'Records' column after processing completes.",
    "expected": "Records column shows the added records, matching the actual number of transactions in the file."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-013",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-013",
    "type": "Critical Negative",
    "title": "Verify an unsupported file type is rejected",
    "preconditions": "User has a file with an unsupported extension (e.g., .xlsx or .docx).",
    "steps": "1. Navigate to GFS Receipt File / Receipt Upload. 2. Attempt to drag and drop or browse-select the unsupported file.",
    "expected": "System displays a clear error message stating the accepted formats and does not add the file to 'Recent ingests'."
  },
  {
    "key": "GFS Receipt Upload|TC-RU-014",
    "sheet": "GFS Receipt Upload",
    "id": "TC-RU-014",
    "type": "Critical Negative",
    "title": "Verify a corrupted or empty bank statement file fails gracefully",
    "preconditions": "User has a corrupted or empty CSV/MT940 file.",
    "steps": "1. Navigate to GFS Receipt File / Receipt Upload. 2. Upload the corrupted/empty file.",
    "expected": "Status column shows a 'Failed' state with a clear error reason, and no partial/garbage records are added to the Cash Inflow Tracker."
  },
  {
    "key": "Created Receipts File|TC-CR-001",
    "sheet": "Created Receipts File",
    "id": "TC-CR-001",
    "type": "Positive",
    "title": "Verify Receipts created count matches Document numbers generated",
    "preconditions": "At least one batch has been posted to Oracle GFS.",
    "steps": "1. Navigate to Created Receipts File. 2. Compare 'Receipts created' and 'Document numbers generated' tiles.",
    "expected": "Both values are equal (e.g., 8 and 8), confirming every created receipt received a document number."
  },
  {
    "key": "Created Receipts File|TC-CR-002",
    "sheet": "Created Receipts File",
    "id": "TC-CR-002",
    "type": "Positive",
    "title": "Verify Latest batch ID displays correctly",
    "preconditions": "A batch has recently been uploaded to Oracle GFS.",
    "steps": "1. Navigate to Created Receipts File. 2. Review the 'Latest batch' KPI tile.",
    "expected": "Tile shows the correct, most recent batch ID (e.g., GFS-2026-0729) matching the Audit Log's latest upload entry."
  },
  {
    "key": "Created Receipts File|TC-CR-003",
    "sheet": "Created Receipts File",
    "id": "TC-CR-003",
    "type": "Positive",
    "title": "Verify currency filter chips (USD/SGD) filter the table",
    "preconditions": "Created Receipts table contains receipts in multiple currencies.",
    "steps": "1. Navigate to Created Receipts File. 2. Click the 'USD' currency chip.",
    "expected": "Table refreshes to show only receipts with Currency = USD"
  },
  {
    "key": "Created Receipts File|TC-CR-004",
    "sheet": "Created Receipts File",
    "id": "TC-CR-004",
    "type": "Positive",
    "title": "Verify search by customer/invoice/doc number returns correct results",
    "preconditions": "Table contains multiple receipts.",
    "steps": "1. Navigate to Created Receipts File. 2. Enter a known document number (e.g., 'DOC-304821') into the search box.",
    "expected": "Only the matching row is displayed."
  },
  {
    "key": "Created Receipts File|TC-CR-005",
    "sheet": "Created Receipts File",
    "id": "TC-CR-005",
    "type": "Positive",
    "title": "Verify a row only shows status 'Receipt Created' after successful Oracle posting",
    "preconditions": "A receipt has been successfully posted to Oracle GFS.",
    "steps": "1. Navigate to Created Receipts File. 2. Locate the receipt's row. 3. Review the 'Status' column.",
    "expected": "Status shows 'Receipt Created' (green badge) only for successfully posted receipts; failed postings should not show this status."
  },
  {
    "key": "Created Receipts File|TC-CR-006",
    "sheet": "Created Receipts File",
    "id": "TC-CR-006",
    "type": "Positive",
    "title": "Verify Date range filter with Apply restricts results to the selected period",
    "preconditions": "Table contains receipts created across multiple dates.",
    "steps": "1. Navigate to Created Receipts File. 2. Set From/To dates spanning a subset of the data. 2. Click 'Apply'.",
    "expected": "Table shows only receipts whose Created date falls within the selected range."
  },
  {
    "key": "Audit Trails|TC-AL-001",
    "sheet": "Audit Trails",
    "id": "TC-AL-001",
    "type": "Positive",
    "title": "Verify Audit Trail displays full chronoTrailical activity history",
    "preconditions": "The application has processed at least one batch with several actions taken.",
    "steps": "1. Navigate to Audit Trail. 2. Review the Timestamp column ordering and entries.",
    "expected": "Entries are listed most-recent-first, covering system events (bank feed sync, auto-match) and user actions (approvals, queries, resolutions)."
  },
  {
    "key": "Audit Trails|TC-AL-002",
    "sheet": "Audit Trails",
    "id": "TC-AL-002",
    "type": "Positive",
    "title": "Verify search by actor/action/receipt filters Trail entries",
    "preconditions": "Audit Trail contains multiple entries from different actors.",
    "steps": "1. Navigate to Audit Trail. 2. Enter an actor name (e.g., 'Alex Rios') into the search box.",
    "expected": "Only entries where Actor = 'Alex Rios' remain visible."
  },
  {
    "key": "Audit Trails|TC-AL-003",
    "sheet": "Audit Trails",
    "id": "TC-AL-003",
    "type": "Positive",
    "title": "Verify 'Export audit Trail' downloads the filtered Trail",
    "preconditions": "Audit Trail is loaded, optionally filtered.",
    "steps": "1. Navigate to Audit Trail. 2. Apply a search or date filter (optional). 3. Click 'Export audit Trail'.",
    "expected": "A file downloads containing exactly the entries currently visible in the table."
  },
  {
    "key": "Audit Trails|TC-AL-004",
    "sheet": "Audit Trails",
    "id": "TC-AL-004",
    "type": "Positive",
    "title": "Verify system-generated actions are Trailged with Actor = 'System'",
    "preconditions": "A bank feed sync and auto-match run have recently occurred.",
    "steps": "1. Locate entries for 'Bank feed sync', 'Auto-match run', and 'Exception routing'. 2. Review the Actor column.",
    "expected": "All such automated entries show Actor = 'System' with accurate Details (e.g., transaction counts, confidence thresholds)."
  },
  {
    "key": "Audit Trails|TC-AL-005",
    "sheet": "Audit Trails",
    "id": "TC-AL-005",
    "type": "Positive",
    "title": "Verify user-initiated actions are Trailged with the correct user name",
    "preconditions": "A Trailged-in user has approved a match or resolved an exception.",
    "steps": "1. Perform an action, e.g., approve a match as 'Priya Nair'. 2. Navigate to Audit Trail and locate the corresponding entry.",
    "expected": "Entry shows Actor = 'Priya Nair' (the acting user), correct Action (e.g., 'Resolved exception'), Entity (receipt ID), and Details."
  },
  {
    "key": "Audit Trails|TC-AL-006",
    "sheet": "Audit Trails",
    "id": "TC-AL-006",
    "type": "Positive",
    "title": "Verify Date range filter restricts audit entries to the selected period",
    "preconditions": "Audit Trail spans multiple dates.",
    "steps": "1. Set From/To date range. 2. Click 'Apply'.",
    "expected": "Only entries with a Timestamp within the selected range are displayed."
  },
  {
    "key": "Audit Trails|TC-AL-007",
    "sheet": "Audit Trails",
    "id": "TC-AL-007",
    "type": "Positive",
    "title": "TC01 - View audit trail for a receipt",
    "preconditions": "User is logged in. Receipt exists with some activity",
    "steps": "1. Open the receipts list 2. Select a receipt 3. Click Audit Trail",
    "expected": "Audit trail opens and shows all actions for that receipt only"
  },
  {
    "key": "Audit Trails|TC-AL-008",
    "sheet": "Audit Trails",
    "id": "TC-AL-008",
    "type": "Positive",
    "title": "TC02 - Audit trail shows all action types",
    "preconditions": "Receipt has gone through creation, matching, edit, status change and email/reminder actions",
    "steps": "1. Open the audit trail of that receipt 2. Review the entries",
    "expected": "All actions are listed: create, auto-match, edit, status change, email and reminder, approval or rejection (as applicable)"
  },
  {
    "key": "Audit Trails|TC-AL-009",
    "sheet": "Audit Trails",
    "id": "TC-AL-009",
    "type": "Positive",
    "title": "TC03 - Audit trail details",
    "preconditions": "Audit trail has entries",
    "steps": "1. Open the audit trail 2. Check each entry",
    "expected": "Each entry shows action, user (or System), date and time, old value and new value (for edits), and remarks"
  },
  {
    "key": "Audit Trails|TC-AL-010",
    "sheet": "Audit Trails",
    "id": "TC-AL-010",
    "type": "Positive",
    "title": "TC04 - Chronological order",
    "preconditions": "Receipt has multiple actions",
    "steps": "1. Open the audit trail 2. Check the order",
    "expected": "Entries are in chronological order (latest first or as per the requirement)"
  },
  {
    "key": "Audit Trails|TC-AL-011",
    "sheet": "Audit Trails",
    "id": "TC-AL-011",
    "type": "Positive",
    "title": "TC05 - Audit trail is specific to the selected receipt",
    "preconditions": "Two or more receipts have activity",
    "steps": "1. Open the audit trail for Receipt A 2. Open the audit trail for Receipt B",
    "expected": "Each trail shows only its own receipt's actions"
  },
  {
    "key": "Audit Trails|TC-AL-012",
    "sheet": "Audit Trails",
    "id": "TC-AL-012",
    "type": "Positive",
    "title": "TC06 - Audit trail is read-only",
    "preconditions": "Audit trail is open",
    "steps": "1. Try to edit, delete or reorder an entry",
    "expected": "No edit or delete option is available"
  },
  {
    "key": "Audit Trails|TC-AL-013",
    "sheet": "Audit Trails",
    "id": "TC-AL-013",
    "type": "Positive",
    "title": "Verify Oracle GFS upload entry includes batch ID and control total",
    "preconditions": "A batch has been uploaded to Oracle GFS.",
    "steps": "1. Locate the 'Oracle GFS upload' entry. 2. Review the Details column.",
    "expected": "Details shows the Attachment/ File uploaded"
  },
  {
    "key": "Audit Trails|TC-AL-014",
    "sheet": "Audit Trails",
    "id": "TC-AL-014",
    "type": "Critical Negative",
    "title": "Verify audit Trail entries cannot be edited or deleted",
    "preconditions": "Audit Trail contains existing entries.",
    "steps": "1. Attempt to click/edit an existing Trail entry. 2. Attempt to locate any delete control on a row.",
    "expected": "No edit or delete controls are available on any audit entry; the Trail remains a read-only, append-only record."
  },
  {
    "key": "Settings|TC-SET-001",
    "sheet": "Settings",
    "id": "TC-SET-001",
    "type": "Positive",
    "title": "Verify Matching rules section displays configured values",
    "preconditions": "Matching rules have been previously configured.",
    "steps": "1. Navigate to Settings. 2. Review the 'Matching rules' card.",
    "expected": "Card shows Priority order (Invoice > BL > Customer), Auto-apply threshold (e.g., >=90%), Currency variance tolerance (e.g., ±2.0%), and Continue on currency variance = Enabled."
  },
  {
    "key": "Settings|TC-SET-002",
    "sheet": "Settings",
    "id": "TC-SET-002",
    "type": "Positive",
    "title": "Verify Entity scope section reflects HQ/Agency/Non-AR configuration",
    "preconditions": "Entity scope has been configured to include HQ and auto-filter Agency/Non-AR.",
    "steps": "1. Navigate to Settings. 2. Review the 'Entity scope' card.",
    "expected": "Card shows 'HQ (Principal)' = Included, 'Agency receipts' = Auto-filtered, 'Non-AR receipts' = Auto-filtered."
  },
  {
    "key": "Settings|TC-SET-003",
    "sheet": "Settings",
    "id": "TC-SET-003",
    "type": "Positive",
    "title": "Verify Oracle GFS connection panel shows live integration status",
    "preconditions": "Oracle GFS integration is active and connected.",
    "steps": "1. Navigate to Settings. 2. Review the 'Oracle GFS connection' card. 3. Note the 'Last sync' value. 4. Wait for the next scheduled sync or trigger one. 5. Refresh and re-check 'Last sync'.",
    "expected": "Environment shows 'Production', Batch cadence shows 'Twice daily', and 'Last sync' updates to reflect the most recent successful sync time."
  },
  {
    "key": "Settings|TC-SET-004",
    "sheet": "Settings",
    "id": "TC-SET-004",
    "type": "Positive",
    "title": "Verify toggling 'Agency alerts' ON persists after navigating away",
    "preconditions": "Agency alerts' toggle is currently ON",
    "steps": "1. Toggle 'Agency alerts' to ON. 2. Navigate to another screen (e.g., Dashboard). 3. Return to Settings.",
    "expected": "Agency alerts' toggle remains ON after navigating away and back, confirming the setting should be by default \"On\""
  },
  {
    "key": "Settings|TC-SET-005",
    "sheet": "Settings",
    "id": "TC-SET-005",
    "type": "Positive",
    "title": "Verify toggling 'Agency alerts' OFF stops agency notification emails",
    "preconditions": "'Agency alerts' toggle is currently ON and an agency-related exception exists.",
    "steps": "1. Toggle 'Agency alerts' to OFF. 2. Trigger an agency-receipt exception or digest event.",
    "expected": "No agency alert notification is sent while the toggle is OFF."
  },
  {
    "key": "Settings|TC-SET-006",
    "sheet": "Settings",
    "id": "TC-SET-006",
    "type": "Positive",
    "title": "Verify 'Customer PIC reminders' dropdown selections save correctly",
    "preconditions": "Customer PIC reminders dropdowns are currently unset/default.",
    "steps": "1. Set the first dropdown to 'Auto' and the second to 'day 3'. 2. Navigate away and back.",
    "expected": "Dropdowns retain 'Auto' and 'day 3' values on reload, matching the configured reminder cadence."
  },
  {
    "key": "Settings|TC-SET-007",
    "sheet": "Settings",
    "id": "TC-SET-007",
    "type": "Positive",
    "title": "Verify 'GM exception digest' dropdown selections save correctly",
    "preconditions": "GM exception digest dropdowns are currently unset/default.",
    "steps": "1. Set the dropdowns to 'Daily' and '8am'. 2. Save/navigate away and back.",
    "expected": "Dropdowns retain 'Daily' and '8am' values, and the digest is scheduled accordingly."
  },
  {
    "key": "Settings|TC-SET-008",
    "sheet": "Settings",
    "id": "TC-SET-008",
    "type": "Positive",
    "title": "Verify all fields can be edited and saved in a single action",
    "preconditions": "Settings screen should contain the data",
    "steps": "1. Edit every field on the page 2. Click Save",
    "expected": "All changes are saved together and show correctly afterwards"
  },
  {
    "key": "Settings|TC-SET-009",
    "sheet": "Settings",
    "id": "TC-SET-009",
    "type": "Positive",
    "title": "Verify Oracle GFS 'Last sync' timestamp updates after a new sync",
    "preconditions": "A scheduled or manual Oracle GFS sync is due or triggered.",
    "steps": "1. Note the current 'Last sync' value (e.g., '08 min ago'). 2. Wait for/trigger the next sync cycle. 3. Refresh Settings.",
    "expected": "'Last sync' value updates to reflect the newly completed sync (e.g., resets to '0 min ago' / new timestamp)."
  },
  {
    "key": "Settings|TC-SET-010",
    "sheet": "Settings",
    "id": "TC-SET-010",
    "type": "Critical Negative",
    "title": "Verify Currency variance tolerance rejects non-numeric or negative input",
    "preconditions": "User has edit access to Matching rules.",
    "steps": "1. Attempt to enter a non-numeric value (e.g., 'abc') or a negative percentage into Currency variance tolerance. 2. Attempt to save.",
    "expected": "System rejects the invalid input with a validation message and retains the previous valid value."
  },
  {
    "key": "UIUx|TC-SS-011",
    "sheet": "UIUx",
    "id": "TC-SS-011",
    "type": "Positive",
    "title": "Verify Notifications edit icon enables inline dropdown editing on Settings",
    "preconditions": "User is on Settings screen; Notifications panel is in read-only summary state (e.g., 'Auto, day 3', 'Daily 8am').",
    "steps": "1. Navigate to Settings. 2. Locate the Notifications card. 3. Click the edit (pencil) icon in the Notifications card header.",
    "expected": "Notifications card switches to edit mode showing two dropdown selectors for 'Customer PIC reminders' and 'GM exception digest', and a toggle for 'Agency alerts'."
  },
  {
    "key": "UIUx|TC-SS-012",
    "sheet": "UIUx",
    "id": "TC-SS-012",
    "type": "Positive",
    "title": "Verify Agency alerts toggle can be switched ON",
    "preconditions": "User is on Settings screen with Notifications in edit mode; Agency alerts toggle is currently OFF (grey).",
    "steps": "1. Navigate to Settings. 2. Click edit icon on Notifications. 3. Click the 'Agency alerts' toggle to turn it ON.",
    "expected": "Toggle switches to ON (blue/highlighted) state immediately, reflecting the change visually."
  },
  {
    "key": "UIUx|TC-SS-013",
    "sheet": "UIUx",
    "id": "TC-SS-013",
    "type": "Positive",
    "title": "Verify Notifications changes are saved and reflected in read-only summary",
    "preconditions": "Notifications card is in edit mode with new values selected (e.g., Auto/day 3, Daily 8am, Agency alerts Enabled).",
    "steps": "1. Set 'Customer PIC reminders' dropdowns to desired values. 2. Set 'GM exception digest' dropdowns to desired values. 3. Toggle 'Agency alerts' as desired. 4. Click outside the card / save.",
    "expected": "Notifications card reverts to read-only summary view displaying 'Customer PIC reminders: Auto, day 3', 'GM exception digest: Daily 8am', and 'Agency alerts: Enabled'."
  },
  {
    "key": "UIUx|TC-SS-014",
    "sheet": "UIUx",
    "id": "TC-SS-014",
    "type": "Positive",
    "title": "Verify Matching rules panel displays configured values correctly",
    "preconditions": "User is on Settings screen.",
    "steps": "1. Navigate to Settings. 2. Observe the Matching rules card.",
    "expected": "Matching rules card shows 'Priority order: Invoice > BL > Customer', 'Auto-apply threshold: ≥ 90%', 'Currency variance tolerance: ± 2.0%', and 'Continue on currency variance: Enabled'."
  },
  {
    "key": "UIUx|TC-SS-015",
    "sheet": "UIUx",
    "id": "TC-SS-015",
    "type": "Positive",
    "title": "Verify Entity scope panel displays configured values correctly",
    "preconditions": "User is on Settings screen.",
    "steps": "1. Navigate to Settings. 2. Observe the Entity scope card.",
    "expected": "Entity scope card shows 'HQ (Principal): Included', 'Agency receipts: Auto-filtered', and 'Non-AR receipts: Auto-filtered'."
  },
  {
    "key": "UIUx|TC-SS-016",
    "sheet": "UIUx",
    "id": "TC-SS-016",
    "type": "Positive",
    "title": "Verify Oracle GFS connection panel shows live sync status",
    "preconditions": "User is on Settings screen; Oracle GFS integration is connected.",
    "steps": "1. Navigate to Settings. 2. Observe the Oracle GFS connection card 'Last sync' value. 3. Wait a few minutes and refresh.",
    "expected": "Card shows 'Environment: Production', 'Batch cadence: Twice daily', and 'Last sync' value increases (e.g., from '06 min ago' to a later value) reflecting real-time sync status."
  },
  {
    "key": "UIUx|TC-AL-011",
    "sheet": "UIUx",
    "id": "TC-AL-011",
    "type": "Positive",
    "title": "Verify Audit Log Search box filters by actor, action, or receipt",
    "preconditions": "Audit Log screen is loaded with multiple entries from different actors (System, Alex Rios, Priya Nair).",
    "steps": "1. Navigate to Audit Log. 2. Click the search box. 3. Type an actor name, e.g., 'Priya Nair'.",
    "expected": "Audit log table filters to show only rows where Actor, Action, or Entity/Receipt matches the search text (e.g., only the 'Resolved exception' row by Priya Nair)."
  },
  {
    "key": "UIUx|TC-AL-012",
    "sheet": "UIUx",
    "id": "TC-AL-012",
    "type": "Positive",
    "title": "Verify 'Export audit log' button downloads the log",
    "preconditions": "Audit Log screen is loaded with data.",
    "steps": "1. Navigate to Audit Log. 2. Click 'Export audit log' button.",
    "expected": "A file (CSV/Excel) containing all visible audit log columns (Timestamp, Actor, Action, Entity, Details) is downloaded/generated successfully."
  },
  {
    "key": "UIUx|TC-AL-013",
    "sheet": "UIUx",
    "id": "TC-AL-013",
    "type": "Positive",
    "title": "Verify Audit Log entity links are clickable and navigable",
    "preconditions": "Audit Log contains entries referencing receipt IDs (RCT-0994, RCT-9988, RCT-9971).",
    "steps": "1. Navigate to Audit Log. 2. Click a receipt reference in the Entity/Details column, e.g., 'RCT-9971'.",
    "expected": "User is navigated to the corresponding Receipt Matching Workspace / Exceptions record for RCT-9971."
  },
  {
    "key": "UIUx|TC-AL-014",
    "sheet": "UIUx",
    "id": "TC-AL-014",
    "type": "Positive",
    "title": "Verify system-generated audit entries are read-only",
    "preconditions": "Audit Log contains rows with Actor = 'System'.",
    "steps": "1. Navigate to Audit Log. 2. Attempt to click/edit a 'System' actor row.",
    "expected": "No edit/delete controls are available for System-generated rows; the row remains static/read-only."
  },
  {
    "key": "UIUx|TC-CR-006",
    "sheet": "UIUx",
    "id": "TC-CR-006",
    "type": "Positive",
    "title": "Verify Created Receipts KPI summary matches table row count",
    "preconditions": "Created Receipts File screen is loaded with a completed batch (e.g., GFS-2026-0729).",
    "steps": "1. Navigate to Created Receipts. 2. Note 'Receipts created' and 'Document numbers generated' KPI values. 3. Count rows in the receipt table below.",
    "expected": "KPI values (e.g., 8 and 8) equal the number of rows displayed in the 'Receipt created — document numbers' table."
  },
  {
    "key": "UIUx|TC-CR-007",
    "sheet": "UIUx",
    "id": "TC-CR-007",
    "type": "Positive",
    "title": "Verify currency filter chips (USD/MYR/CNY/SGD) filter the Created Receipts table",
    "preconditions": "Created Receipts table has receipts in multiple currencies (USD, SGD).",
    "steps": "1. Navigate to Created Receipts. 2. Click the 'SGD' currency chip.",
    "expected": "Table refreshes to display only receipts with Currency = MYR (e.g., RCT-1003, RCT-1012); other currency rows are hidden."
  },
  {
    "key": "UIUx|TC-CR-008",
    "sheet": "UIUx",
    "id": "TC-CR-008",
    "type": "Positive",
    "title": "Verify Search box filters Created Receipts by customer, invoice, or doc number",
    "preconditions": "Created Receipts table is populated with multiple receipts.",
    "steps": "1. Navigate to Created Receipts. 2. Click the search box. 3. Type a customer name, e.g., 'Nexus Freight Pte Ltd'.",
    "expected": "Table filters to show only rows matching 'Nexus Freight Pte Ltd' (e.g., RCT-1901)."
  },
  {
    "key": "UIUx|TC-CR-009",
    "sheet": "UIUx",
    "id": "TC-CR-009",
    "type": "Positive",
    "title": "Verify each Created Receipts row shows a 'Receipt Created' status badge",
    "preconditions": "Latest batch (e.g., GFS-2026-0729) has been uploaded successfully.",
    "steps": "1. Navigate to Created Receipts. 2. Review the Status column for each row.",
    "expected": "All rows show a green 'Receipt Created' badge, and each row has a corresponding non-blank Doc number (e.g., DOC-304821)."
  },
  {
    "key": "UIUx|TC-RU-006",
    "sheet": "UIUx",
    "id": "TC-RU-006",
    "type": "Positive",
    "title": "Verify drag-and-drop file upload area accepts supported bank file formats",
    "preconditions": "User is on the Receipt Upload screen.",
    "steps": "1. Navigate to GFS Receipt File / Receipt Upload. 2. Drag a supported file (e.g., DBS CSV export) into the drop zone, or click 'Browse files' and select it.",
    "expected": "File is accepted and appears in the 'Recent ingests' table with filename, bank, record count, and initial 'Processing' status."
  },
  {
    "key": "UIUx|TC-RU-007",
    "sheet": "UIUx",
    "id": "TC-RU-007",
    "type": "Positive",
    "title": "Verify in-progress upload shows animated progress bar and 'Processing' status",
    "preconditions": "A file (e.g., SCB_statement_20260729.csv) has just been uploaded and is still parsing.",
    "steps": "1. Navigate to Receipt Upload. 2. Observe the 'Recent ingests' row for the in-progress file.",
    "expected": "Row shows an orange partial progress bar with 'Processing' status label until ingestion completes, then updates to green 'Processed'."
  },
  {
    "key": "UIUx|TC-RU-008",
    "sheet": "UIUx",
    "id": "TC-RU-008",
    "type": "Positive",
    "title": "Verify Recent ingests table records correct record counts per bank file",
    "preconditions": "Recent ingests table contains completed files from multiple banks (DBS, HSBC, OCBC, SCB, BOC).",
    "steps": "1. Navigate to Receipt Upload. 2. Compare the 'Records' column value for a file (e.g., HSBC_MT940_28260729.txt = 186) against the actual transaction count in that file.",
    "expected": "Records column value matches the number of transactions successfully parsed from the source file."
  },
  {
    "key": "UIUx|TC-RMW-006",
    "sheet": "UIUx",
    "id": "TC-RMW-006",
    "type": "Positive",
    "title": "Verify 'Approve match' posts an auto-suggested match with high confidence",
    "preconditions": "Receipt Matching Workspace is open for a receipt with a single exact AR match (e.g., RCT-1001, confidence 97%).",
    "steps": "1. Open Receipt Matching Workspace for RCT-1001. 2. Review the AR aging match marked 'Exact'. 3. Click 'Approve match'.",
    "expected": "Match is approved, receipt status updates to 'Matched'/'Ready for Oracle upload', and an audit log entry is created ('Approved match')."
  },
  {
    "key": "UIUx|TC-RMW-007",
    "sheet": "UIUx",
    "id": "TC-RMW-007",
    "type": "Positive",
    "title": "Verify multi-invoice split suggestion displays both invoices with confidence score",
    "preconditions": "Receipt Matching Workspace is open for a receipt matching two invoices (e.g., RCT-1007 against INV-88281 and INV-88283).",
    "steps": "1. Open Receipt Matching Workspace for RCT-1007. 2. Review the 'AR aging matches' panel and 'Suggested action' panel.",
    "expected": "Both INV-88281 (Exact) and INV-88283 (flagged 'WHT' variance USD 300.00) are listed; Suggested action shows 'Multi Invoice Matches' with confidence score 81% and a prompt to confirm the split shown below."
  },
  {
    "key": "UIUx|TC-RMW-008",
    "sheet": "UIUx",
    "id": "TC-RMW-008",
    "type": "Positive",
    "title": "Verify 'Edit match' allows overriding the AI-suggested invoice",
    "preconditions": "Receipt Matching Workspace is open with an AI-suggested match pre-selected.",
    "steps": "1. Open a Receipt Matching Workspace. 2. Click 'Edit match'. 3. Select a different invoice/customer from the AR aging list. 4. Confirm.",
    "expected": "The selected match updates to the manually chosen invoice/customer, and the Suggested action / confidence panel refreshes accordingly."
  },
  {
    "key": "UIUx|TC-RMW-009",
    "sheet": "UIUx",
    "id": "TC-RMW-009",
    "type": "Positive",
    "title": "Verify AUTO APPLY suggested action posts directly to Oracle GFS without manual review",
    "preconditions": "Receipt Matching Workspace is open for a receipt with a single exact match at high confidence (e.g., RCT-1001, 97%).",
    "steps": "1. Open Receipt Matching Workspace for RCT-1001. 2. Observe the 'Suggested action' panel. 3. Click 'Approve match'.",
    "expected": "Suggested action shows 'AUTO APPLY – Ready to auto-apply' with description 'This receipt matches a single open invoice exactly. It will post straight to Oracle GFS with no further review.' Receipt posts to GFS after approval."
  },
  {
    "key": "UIUx|TC-RMW-010",
    "sheet": "UIUx",
    "id": "TC-RMW-010",
    "type": "Positive",
    "title": "Verify Raise query modal from Matching Workspace pre-fills recipient and allows message entry",
    "preconditions": "Receipt Matching Workspace is open for a receipt with no invoice reference detected (e.g., RCT-1005, 'NO INVOICE REF FOUND').",
    "steps": "1. Open Receipt Matching Workspace for RCT-1005. 2. Click 'Send query'. 3. Verify the 'To' field, add a CC email, and type a description. 4. Click 'Send'.",
    "expected": "To' field is pre-filled with 'Apex Marine Supplies AP'; query is sent with entered CC/description, and the workspace returns to the Exceptions queue with a logged query."
  },
  {
    "key": "UIUx|TC-EXC-010",
    "sheet": "UIUx",
    "id": "TC-EXC-010",
    "type": "Positive",
    "title": "Verify 'Raise query' modal opens from Exceptions list with stakeholder pre-filled",
    "preconditions": "Exceptions & Collaboration screen has an open exception (e.g., RCT-1013, Nexus Freight Pte Ltd AP).",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Raise query' on the RCT-1013 exception card.",
    "expected": "Raise query' modal opens with 'To' pre-filled as 'Blue Anchor Trading Co AP' / relevant stakeholder, empty CC field, and an empty description textbox with Cancel/Send buttons."
  },
  {
    "key": "UIUx|TC-EXC-011",
    "sheet": "UIUx",
    "id": "TC-EXC-011",
    "type": "Positive",
    "title": "Verify 'Send reminder' modal sends and logs a reminder in the activity trail",
    "preconditions": "Exceptions & Collaboration screen has an open exception card with a 'Send reminder' button.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Send reminder' on an exception card. 3. Enter/verify recipient, add a message. 4. Click 'Send'.",
    "expected": "Reminder is sent to the specified AP contact and a new entry (e.g., 'Reminder sent to <Customer> AP') appears in the 'Activity & audit trail' panel."
  },
  {
    "key": "UIUx|TC-EXC-012",
    "sheet": "UIUx",
    "id": "TC-EXC-012",
    "type": "Positive",
    "title": "Verify multi-select checkboxes enable bulk 'Declaration Notification' and 'Notify' actions",
    "preconditions": "Exceptions & Collaboration list has 2+ WHT exceptions (e.g., RCT-1007, RCT-1013).",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Select all' or individually check RCT-1007 and RCT-1013. 3. Observe header count and enabled buttons.",
    "expected": "Header shows '2 selected', and 'Declaration Notification' and 'Notify' dropdown buttons become enabled/clickable for bulk action."
  },
  {
    "key": "UIUx|TC-EXC-013",
    "sheet": "UIUx",
    "id": "TC-EXC-013",
    "type": "Positive",
    "title": "Verify 'Notify' dropdown lists all stakeholder recipient options",
    "preconditions": "2 exceptions are selected in Exceptions & Collaboration; 'Notify' button is enabled.",
    "steps": "1. Select 2 exceptions. 2. Click the 'Notify' dropdown button.",
    "expected": "Dropdown opens showing checkboxes for 'Customer PIC', 'AP', 'Agency', 'GM', and a 'Send' button at the bottom."
  },
  {
    "key": "UIUx|TC-EXC-014",
    "sheet": "UIUx",
    "id": "TC-EXC-014",
    "type": "Positive",
    "title": "Verify 'Declaration Notification' dropdown offers 'Send' and 'Send + create receipt' options",
    "preconditions": "2 WHT exceptions are selected; 'Declaration Notification' dropdown button is enabled.",
    "steps": "1. Select 2 WHT exceptions. 2. Click 'Declaration Notification' dropdown.",
    "expected": "Dropdown shows two options: 'i. Send post declaration' and 'ii. Send post declaration and create a receipt'."
  },
  {
    "key": "UIUx|TC-EXC-015",
    "sheet": "UIUx",
    "id": "TC-EXC-015",
    "type": "Positive",
    "title": "Verify 'Resolve' clears an exception from the list and updates the exception count",
    "preconditions": "Exceptions & Collaboration shows 2 open exceptions (badge count = 2), e.g., RCT-1007 and RCT-1013.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click 'Resolve' on RCT-1013. 3. Confirm resolution if prompted.",
    "expected": "RCT-1013 is removed from the 'All exceptions' list, the sidebar/page exception badge count decreases (e.g., from 2 to 1), and WHT filter count updates accordingly."
  },
  {
    "key": "UIUx|TC-EXC-016",
    "sheet": "UIUx",
    "id": "TC-EXC-016",
    "type": "Positive",
    "title": "Verify exception category filter tabs (Currency Difference, Missing Invoice, Multiple Matches, No Customer, Bank Charges, WHT, Short Payment, Over Payment, Unknown Receipt) filter the list",
    "preconditions": "Exceptions list contains items across multiple categories with non-zero counts (e.g., Multiple Matches: 1, WHT: 2).",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Click the 'WHT' category filter.",
    "expected": "List refreshes to display only WHT-flagged exceptions (RCT-1007, RCT-1013); other category items are hidden, and 'WHT' tab is highlighted as active."
  },
  {
    "key": "UIUx|TC-CIT-006",
    "sheet": "UIUx",
    "id": "TC-CIT-006",
    "type": "Positive",
    "title": "Verify Export Excel and Export PDF buttons generate downloadable Cash Inflow Tracker reports",
    "preconditions": "Cash Inflow Tracker table is loaded with transaction rows.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Click 'Export Excel'. 3. Click 'Export PDF'.",
    "expected": "An Excel file downloads containing all visible columns/rows, and a PDF file downloads with the same data in a printable layout."
  },
  {
    "key": "UIUx|TC-CIT-007",
    "sheet": "UIUx",
    "id": "TC-CIT-007",
    "type": "Positive",
    "title": "Verify quick filter chips (Credit only, HQ only, Needs review, Matched, Multi invoice, Unknown customer) filter the tracker table",
    "preconditions": "Cash Inflow Tracker contains transactions covering multiple categories: matched, needs review, multi-invoice, and unassigned/unknown customer.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Click the 'Multi invoice' chip.",
    "expected": "Table filters to show only receipts with more than one invoice detected (e.g., RCT-1007 with 'INV-88281 / INV-88283'); other rows are hidden."
  },
  {
    "key": "UIUx|TC-CIT-008",
    "sheet": "UIUx",
    "id": "TC-CIT-008",
    "type": "Positive",
    "title": "Verify rows with 'none'/blank invoice extracted display as unmatched with an 'unassigned' customer where applicable",
    "preconditions": "Cash Inflow Tracker contains a transaction with no invoice detected (e.g., RCT-1005 or RCT-1016).",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Locate a row with Invoice extracted = 'none'. 3. Review the Variance, Invoice amount, and Customer Name columns.",
    "expected": "Row shows 'none' for Invoice extracted, blank/'–' for Invoice amount and Variance, and Customer Name shows 'unassigned' when no customer could be matched."
  },
  {
    "key": "UIUx|TC-CIT-009",
    "sheet": "UIUx",
    "id": "TC-CIT-009",
    "type": "Positive",
    "title": "Verify clicking a tracker row opens the correct Receipt Matching Workspace",
    "preconditions": "Cash Inflow Tracker table is populated with multiple receipts.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Click on row RCT-1007.",
    "expected": "Receipt Matching Workspace opens for RCT-1007 - PIL Singapore, pre-loaded with its raw bank statement and AR aging matches."
  },
  {
    "key": "UIUx|TC-SS-010",
    "sheet": "UIUx",
    "id": "TC-SS-010",
    "type": "Critical Negative",
    "title": "Verify Settings does not persist Notifications changes if user navigates away without saving",
    "preconditions": "Notifications card is in edit mode with unsaved changes to dropdown values.",
    "steps": "1. Navigate to Settings. 2. Click edit icon on Notifications. 3. Change a dropdown value. 4. Navigate away to Dashboard without saving. 5. Return to Settings.",
    "expected": "Notifications card reverts to the last saved values; unsaved changes are discarded and not shown as applied."
  },
  {
    "key": "UIUx|TC-AL-011#2",
    "sheet": "UIUx",
    "id": "TC-AL-011",
    "type": "Critical Negative",
    "title": "Verify Audit Log search with no matching results shows an empty state",
    "preconditions": "Audit Log screen is loaded with data.",
    "steps": "1. Navigate to Audit Log. 2. Type a random unmatched string, e.g., 'ZZZZ999', into the search box.",
    "expected": "Table displays a clear 'No matching records found' message; no error is thrown and table headers remain visible."
  },
  {
    "key": "UIUx|TC-RU-012",
    "sheet": "UIUx",
    "id": "TC-RU-012",
    "type": "Critical Negative",
    "title": "Verify unsupported file format is rejected on Receipt Upload",
    "preconditions": "User is on the Receipt Upload screen.",
    "steps": "1. Navigate to Receipt Upload. 2. Attempt to drag/drop or browse an unsupported file (e.g., .docx or .png).",
    "expected": "System rejects the file, displays an error message stating supported formats (MT940, CSV, bank portal export), and the file does not appear in 'Recent ingests'."
  },
  {
    "key": "UIUx|TC-RMW-013",
    "sheet": "UIUx",
    "id": "TC-RMW-013",
    "type": "Critical Negative",
    "title": "Verify 'Approve match' is blocked/warned when currency variance exceeds tolerance without override",
    "preconditions": "Receipt Matching Workspace is open for a receipt with a flagged variance exceeding tolerance (e.g., RCT-1007 / INV-88283, Variance USD 300.00).",
    "steps": "1. Open Receipt Matching Workspace for RCT-1007. 2. Attempt to click 'Approve match' directly on the flagged INV-88283 line without resolving the WHT/variance flag.",
    "expected": "System blocks direct approval or shows a confirmation prompt requiring the user to acknowledge the variance/WHT exception before the match can be approved."
  },
  {
    "key": "UIUx|TC-EXC-014#2",
    "sheet": "UIUx",
    "id": "TC-EXC-014",
    "type": "Critical Negative",
    "title": "Verify 'Send' is disabled in Raise query / Send reminder modal when required fields are empty",
    "preconditions": "Raise query' or 'Send reminder' modal is open for an exception.",
    "steps": "1. Open 'Raise query' modal. 2. Clear the pre-filled 'To' field. 3. Leave Description empty. 4. Click 'Send'.",
    "expected": "System prevents submission and shows a validation message indicating 'To' is required; modal remains open."
  },
  {
    "key": "UIUx|TC-EXC-015#2",
    "sheet": "UIUx",
    "id": "TC-EXC-015",
    "type": "Critical Negative",
    "title": "Verify bulk 'Notify'/'Declaration Notification' actions are disabled when no exceptions are selected",
    "preconditions": "Exceptions & Collaboration screen is loaded with 'None selected' state.",
    "steps": "1. Navigate to Exceptions & Collaboration. 2. Ensure no checkboxes are selected ('None selected'). 3. Attempt to click 'Declaration Notification' or 'Notify'.",
    "expected": "Both dropdown buttons appear disabled/greyed out and do not open when no exceptions are selected."
  },
  {
    "key": "UIUx|TC-CIT-016",
    "sheet": "UIUx",
    "id": "TC-CIT-016",
    "type": "Critical Negative",
    "title": "Verify invalid manual date range on Cash Inflow Tracker (From > To) is rejected",
    "preconditions": "Cash Inflow Tracker Date filter fields are visible and empty.",
    "steps": "1. Navigate to Cash Inflow Tracker. 2. Set 'From' date later than 'To' date. 3. Click 'Apply'.",
    "expected": "System shows a validation error and does not apply the invalid range; table data remains on the previous valid filter."
  },
  {
    "key": "Process Workflow|TC-PW-001",
    "sheet": "Process Workflow",
    "id": "TC-PW-001",
    "type": "Positive",
    "title": "Verify bank statement download covers all data",
    "preconditions": "Daily email with bank statements has arrived from al banks.",
    "steps": "1. Trigger the daily ingestion job. 2. Verify all accounts across CITI, SCB, and DBS are represented in the downloaded data. 3. Verify the Ageing Report is also downloaded. Note: On email ingest, the transaction date will be checked first, if the date is current date, then it will be categorised for Interim process flow which is given at below or if the Payment date is yesterday's then, it will check the AR Ageing Report for the Receipt validation.",
    "expected": "No account is missing from the ingested dataset; both statement files and Ageing Report and Agent file(Sampoorna's file) are present before extraction begins."
  },
  {
    "key": "Process Workflow|TC-PW-002",
    "sheet": "Process Workflow",
    "id": "TC-PW-002",
    "type": "Positive",
    "title": "Verify extraction of data through email",
    "preconditions": "Raw statement has been downloaded.",
    "steps": "1. Run the extraction step. 2. Confirm output rows are tagged with correct BU/MELL (PIL) 3. Confirm only SGD/USD currency rows are included. 4.Invoice amount are extracted",
    "expected": "Extracted data set is restricted precisely to previous-day, credit-only transactions correctly tagged by BU/MELL, account,invoice amount and currency."
  },
  {
    "key": "Process Workflow|TC-PW-003",
    "sheet": "Process Workflow",
    "id": "TC-PW-003",
    "type": "Positive",
    "title": "Verify receipts are classified into HQ Receipts and AR,NON-AR Receipts lists",
    "preconditions": "Extraction is complete.",
    "steps": "1. Run the classification step using Customer Name, Invoice No., and BL No. 2. Inspect the resulting 'HQ Receipts','AR' and 'NON-AR Receipts' lists.",
    "expected": "Every extracted credit line appears in exactly one of the two lists, with no receipt duplicated or omitted."
  },
  {
    "key": "Process Workflow|TC-PW-004",
    "sheet": "Process Workflow",
    "id": "TC-PW-004",
    "type": "Positive",
    "title": "Verify HQ Receipts route into the HQ matching workflow via the Ageing Report",
    "preconditions": "Classification has produced a non-empty HQ Receipts list.",
    "steps": "1. Confirm HQ Receipts list is populated. 2. Confirm these receipts are cross-referenced against the Ageing Report as they enter the matching workflow. Note: If either BL Number/Invoice number, matches, then the receipt is categorised as HQ Receipt.",
    "expected": "HQ Receipts are correctly carried into the HQ Receipts Matching process with Ageing Report data available for cross-reference."
  },
  {
    "key": "Process Workflow|TC-PW-005",
    "sheet": "Process Workflow",
    "id": "TC-PW-005",
    "type": "Positive",
    "title": "Verify Step 1 - match against open GFS invoices by Invoice No./BL No.",
    "preconditions": "A HQ receipt with an Invoice No./BL No. exists.",
    "steps": "1. Attempt to match the receipt directly against open GFS invoices using Invoice No./BL No. 2. On match, create the receipt in GFS. 3. Validate amount & currency against the Ageing Report.if the currancy and outstanding amount matches, then the Status of the receipt will be \"Auto-Matched\"",
    "expected": "Where a direct match exists, the receipt is created in GFS and validated against the Ageing Report without needing later steps."
  },
  {
    "key": "Process Workflow|TC-PW-006",
    "sheet": "Process Workflow",
    "id": "TC-PW-006",
    "type": "Positive",
    "title": "Verify Step 1 fallback - cross-reference Customer Master/Ageing Report when direct reference unavailable",
    "preconditions": "A HQ receipt lacks a direct Invoice No./BL No. reference.",
    "steps": "1. Confirm direct match fails. 2. Cross-reference Customer Master / Ageing Report to identify the likely invoice. 3. Proceed to create the receipt in GFS on confirmed match.",
    "expected": "System successfully resolves the match via Customer Master/Ageing Report data rather than failing outright."
  },
  {
    "key": "Process Workflow|TC-PW-008",
    "sheet": "Process Workflow",
    "id": "TC-PW-008",
    "type": "Positive",
    "title": "Verify Step 2- match remaining receipts using Pre-declared Forms (Email/Pre-declared)",
    "preconditions": "A HQ receipt remains unmatched after Steps 1.",
    "steps": "1. Run the Pre-declared Forms matching pass. 2. Validate amount & currency against the Ageing Report. 3. On match, create the receipt in GFS. Note: Payment date to be of current date",
    "expected": "Unmatched receipts from Steps 1-2 are correctly attempted against Pre-declared Forms data, and matches are posted to GFS."
  },
  {
    "key": "Process Workflow|TC-PW-007",
    "sheet": "Process Workflow",
    "id": "TC-PW-007",
    "type": "Positive",
    "title": "Verify Step 3 - match remaining receipts using Interim Bank Statements data(Only for Pre-declaration receipts)",
    "preconditions": "A Pre-declaration receipt remains unmatched after Step 1",
    "steps": "1. Run the Interim Bank Statements matching pass on remaining unmatched receipts. 2.Check the AR Ageing Master 3. On match, create the receipt in GFS.",
    "expected": "Unmatched receipts from Step 1 are correctly attempted against Interim Bank Statement data, and AR ageing master and matches are posted to GFS."
  },
  {
    "key": "Process Workflow|TC-PW-009",
    "sheet": "Process Workflow",
    "id": "TC-PW-009",
    "type": "Positive",
    "title": "Verify Steps 4 & 5 - final validation passes against the Ageing Report (Amount, Currency)",
    "preconditions": "Receipts have passed through Steps 1-3.",
    "steps": "1. Run final validation pass 1 (Amount, Currency vs Ageing Report). 2. Run final validation pass 2. 3. Review any items still failing validation and are categorised as Exceptions.",
    "expected": "Both validation passes execute correctly; matched items are confirmed and posted, and any genuine mismatch is routed to exceptions rather than force-closed."
  },
  {
    "key": "Process Workflow|TC-PW-010",
    "sheet": "Process Workflow",
    "id": "TC-PW-010",
    "type": "Positive",
    "title": "Verify Step 1 - check Sampoorna's Files(Agent file) Dataset for AR/NON-AR confirmation",
    "preconditions": "Items with in the AR and NON-AR Receipts list.",
    "steps": "1. Check Sampoorna's Files Dataset for this item. 2. If data is found confirming NON-AR status, mark the item as NON-AR. 3.If Customer name matches with Sampoorna's file, then the recipt will be in AR Receipts count",
    "expected": "Item is correctly confirmed and marked 'AR/NON-AR' based on Sampoorna's Files Dataset."
  },
  {
    "key": "Process Workflow|TC-PW-011",
    "sheet": "Process Workflow",
    "id": "TC-PW-011",
    "type": "Positive",
    "title": "Verify Step 2 - check Agency Control Team (AP/GL) data when Sampoorna's dataset has no match",
    "preconditions": "An item was not found in Sampoorna's Files Dataset.",
    "steps": "1. Check Agency Control Team (AP/GL) data for this item. 2. If data is found confirming non-AR status, mark the item as NON-AR.",
    "expected": "Item is correctly confirmed and marked 'NON-AR' when found in Agency Control Team data, having failed the first check."
  },
  {
    "key": "Process Workflow|TC-PW-012",
    "sheet": "Process Workflow",
    "id": "TC-PW-012",
    "type": "Positive",
    "title": "Verify remainder email is sent to Internal Teams when no data is found in any source",
    "preconditions": "An item has failed to match/resolve against all checked data sources (Email trail, Pre-declaration, Sampoorna's data, Agency Control Team AP,Agency, customer PIC).",
    "steps": "1. Confirm all data sources have been checked with no match. 2. Confirm the system sends an email to Internal Teams (AP,Agency, customer PIC ). Note: 3 Remainder emails are sent for the same email id's in which the intial email is sent.",
    "expected": "Remainder email is sent to the correct internal recipients with sufficient detail to act on the unidentified receipt."
  },
  {
    "key": "Process Workflow|TC-PW-013",
    "sheet": "Process Workflow",
    "id": "TC-PW-013",
    "type": "Positive",
    "title": "Verify a separate queue is created for unknown receipts",
    "preconditions": "An item has triggered the 'no data found' escalation.",
    "steps": "1. Confirm the email step up has completed. 2. Check the unknown-receipts queue for the new item.",
    "expected": "Item appears in the separate 'unknown receipts' queue, ready for manual validation, and is not silently lost from tracking."
  },
  {
    "key": "Process Workflow|TC-PW-014",
    "sheet": "Process Workflow",
    "id": "TC-PW-014",
    "type": "Positive",
    "title": "Verify Path A - manual validation, submission, and receipt creation",
    "preconditions": "An item exists in the unidentified-receipts queue.",
    "steps": "1. Select the receipt from the queue. 2. Validate the correct customer/invoice details. 3. Click \"Approve\" 4. Confirm the receipt is created in GFS.",
    "expected": "Receipt is created in GFS via the manual path, and the manual intervention is fully recorded in the Audit Log."
  },
  {
    "key": "Process Workflow|TC-PW-015",
    "sheet": "Process Workflow",
    "id": "TC-PW-015",
    "type": "Positive",
    "title": "Verify Path B - mark as NON-AR with no action on receipt",
    "preconditions": "An item exists in the unidentified-receipts queue and is determined to be non-AR.",
    "steps": "1. Select the receipt from the queue. 2. Choose 'Mark as NON-AR (No action on receipt)'. 3. Confirm.",
    "expected": "Item is marked NON-AR with no GFS receipt created; the decision is logged in the Audit Log."
  },
  {
    "key": "Process Workflow|TC-PW-016",
    "sheet": "Process Workflow",
    "id": "TC-PW-016",
    "type": "Positive",
    "title": "Verify a partial payment with mismatched invoice details triggers a Post Declaration",
    "preconditions": "A HQ receipt is a partial payment where invoice reference/amount does not cleanly match any single open invoice.",
    "steps": "1. System/user identifies the partial-payment mismatch. 2. A Post Declaration is generated and sent. 3. Receipt is created in GFS based on the declaration.",
    "expected": "Post Declaration correctly reflects the partial amount received, and the GFS receipt matches the declared, actual amount rather than the full invoice amount."
  },
  {
    "key": "Process Workflow|TC-PW-018",
    "sheet": "Process Workflow",
    "id": "TC-PW-018",
    "type": "Positive",
    "title": "Exception handling:Verify the 'Short Payment' flag is applied when amount paid is less than invoice amount",
    "preconditions": "A receipt's paid amount is less than the matched invoice's outstanding amount.",
    "steps": "1. Match the receipt to its invoice. 2. Compare Amount Paid vs Invoice amount. Note:Each exceptions are classified based on the Category and shown in the list accordingly.",
    "expected": "Item is flagged 'Short Payment' with the correct shortfall amount displayed."
  },
  {
    "key": "Process Workflow|TC-PW-019",
    "sheet": "Process Workflow",
    "id": "TC-PW-019",
    "type": "Positive",
    "title": "Verify the 'Over Payment' flag is applied when amount paid is more than invoice amount",
    "preconditions": "A receipt's paid amount exceeds the matched invoice's outstanding amount.",
    "steps": "1. Match the receipt to its invoice. 2. Compare Amount Paid vs Invoice amount.",
    "expected": "Item is flagged 'Excess Paid' with the correct excess amount displayed."
  },
  {
    "key": "Process Workflow|TC-PW-020",
    "sheet": "Process Workflow",
    "id": "TC-PW-020",
    "type": "Positive",
    "title": "Verify the 'Unknown Receipt' flag is applied for Unknown transactions",
    "preconditions": "A receipt's payer has a transaction with not relavant data",
    "steps": "1. Match the receipt. 2. Check the receipt details in data source.",
    "expected": "Item is flagged 'Unknown Receipt' and handled manually."
  },
  {
    "key": "Process Workflow|TC-PW-021",
    "sheet": "Process Workflow",
    "id": "TC-PW-021",
    "type": "Positive",
    "title": "Verify Receipt is created when \"Send Post Declaration and Create Receipt\" option is selected",
    "preconditions": "1. User is logged into the system with valid credentials. 2. A valid Declaration exists and is ready to be posted. 3. User has the necessary permissions to post declarations and create receipts.",
    "steps": "1. Navigate to the Exceptions screen. 2. Select the Declaration to be posted. 3. Select the \"Send Post Declaration and Create Receipt\" option. 4. Click Submit/Confirm. 5. Navigate to the Declaration/Receipt status view. 6. Verify the Status field.",
    "expected": "The Declaration is posted successfully, a Receipt is created, and the Status changes to \"Receipt created\"."
  },
  {
    "key": "Process Workflow|TC-PW-022",
    "sheet": "Process Workflow",
    "id": "TC-PW-022",
    "type": "Positive",
    "title": "Verify pre-declaration email is received and captured",
    "preconditions": "1. Bot has access to the designated email inbox. 2. A valid pre-declaration email (with customer name, invoice details, BL details, amount, currency, bank account) has been sent by a customer/agency.",
    "steps": "1. Bot monitors the inbox for incoming pre-declaration emails. 2. A new pre-declaration email arrives with BL number in the subject line. 3. Bot identifies and captures the email as a pre-declaration request.",
    "expected": "The email is correctly identified as a pre-declaration request and captured into the system with the BL number used for identification."
  },
  {
    "key": "Process Workflow|TC-PW-023",
    "sheet": "Process Workflow",
    "id": "TC-PW-023",
    "type": "Positive",
    "title": "Verify system validates against consolidated bank statement for previous day's payment date",
    "preconditions": "1. A pre-declaration with a payment date equal to the previous day exists. 2. Consolidated bank statement for the previous day is available in the system.",
    "steps": "1. Bot reads the payment date on the pre-declaration. 2. Bot identifies the payment date as the previous day. 3. Bot validates the pre-declaration against the consolidated bank statement.",
    "expected": "The pre-declaration is validated against the correct (consolidated) bank statement based on the previous day's payment date."
  },
  {
    "key": "Process Workflow|TC-PW-024",
    "sheet": "Process Workflow",
    "id": "TC-PW-024",
    "type": "Positive",
    "title": "Verify system validates against interim bank statement for current day's payment date",
    "preconditions": "1. A pre-declaration with a payment date equal to today exists. 2. Current day's interim bank statement has been loaded into the system.",
    "steps": "1. Bot reads the payment date on the pre-declaration. 2. Bot identifies the payment date as today. 3. Bot validates the pre-declaration against the current day's interim statement.",
    "expected": "The pre-declaration is validated against the correct (interim) bank statement based on today's payment date."
  },
  {
    "key": "Process Workflow|TC-PW-025",
    "sheet": "Process Workflow",
    "id": "TC-PW-025",
    "type": "Positive",
    "title": "Verify successful matching of pre-declaration with bank/interim data",
    "preconditions": "1. A pre-declaration exists with all required matching fields. 2. Corresponding bank/interim statement entry exists with matching details.",
    "steps": "1. Bot compares pre-declaration details (remitter/customer name, amount, payment date, reference, invoice/BL) against the bank/interim statement. 2. Bot identifies a matching transaction.",
    "expected": "The pre-declaration is successfully matched with the correct bank/interim transaction."
  },
  {
    "key": "Process Workflow|TC-PW-026",
    "sheet": "Process Workflow",
    "id": "TC-PW-026",
    "type": "Positive",
    "title": "Verify payment confirmation is sent once match is identified",
    "preconditions": "1. A matched transaction has been identified between the pre-declaration and the bank/interim statement.",
    "steps": "1. Bot confirms the match. 2. Bot sends a payment confirmation as a reply-all to the original request email, retaining original recipients/CCs.",
    "expected": "The payment confirmation email is sent correctly as a reply-all, retaining all original recipients and CCs, prior to receipt creation."
  },
  {
    "key": "Process Workflow|TC-PW-027",
    "sheet": "Process Workflow",
    "id": "TC-PW-027",
    "type": "Positive",
    "title": "Verify interim bank statement is received and loaded at scheduled times",
    "preconditions": "1. Interim bank statement feed/source is available and scheduled to run at defined times.",
    "steps": "1. Interim statement is received at a scheduled time (e.g., 1:30 PM). 2. Bot loads the interim statement into the application.(Only today's date transactions to be shown in Interim module)",
    "expected": "The interim statement is loaded successfully and contains the cumulative transactions accumulated up to that interim run."
  },
  {
    "key": "Process Workflow|TC-PW-028",
    "sheet": "Process Workflow",
    "id": "TC-PW-028",
    "type": "Positive",
    "title": "Verify pre-declaration is matched with today's interim statement",
    "preconditions": "1. A pre-declaration with today's payment date exists. 2. Current-day interim statement has been loaded.",
    "steps": "1. Bot checks the payment date on the incoming pre-declaration. 2. Bot searches the current-day interim statement. 3. Bot compares payment date, remitter/customer, and reference/details. Note:At first, payment date will be checked to validate whether its a Interim or Bank statement receipt In Interim: payment date, invoice no/BL, credit invoice amount and last currency and Customer name.",
    "expected": "The pre-declaration is correctly matched against the current-day interim statement transaction."
  },
  {
    "key": "Process Workflow|TC-PW-029",
    "sheet": "Process Workflow",
    "id": "TC-PW-029",
    "type": "Positive",
    "title": "Verify receipt creation is deferred after interim match",
    "preconditions": "1. A match has been found between the pre-declaration and the interim statement.",
    "steps": "1. Bot sends payment confirmation immediately upon match. 2. Bot defers receipt creation to the next scheduled Cash Application run.",
    "expected": "Payment confirmation is sent immediately; receipt creation occurs later as part of the scheduled Cash Application process, not immediately."
  },
  {
    "key": "Process Workflow|TC-PW-030",
    "sheet": "Process Workflow",
    "id": "TC-PW-030",
    "type": "Positive",
    "title": "Verify fallback to consolidated bank statement when interim match not found for previous day transactions",
    "preconditions": "1. A pre-declaration relating to the previous day exists. 2. No match is found in the interim statement.",
    "steps": "1. Bot searches the interim statement and finds no match. 2. Bot identifies the transaction relates to the previous day. 3. Bot checks the consolidated bank statement.",
    "expected": "The bot correctly falls back to checking the consolidated bank statement for previous day transactions when no interim match is found."
  },
  {
    "key": "Process Workflow|TC-PW-031",
    "sheet": "Process Workflow",
    "id": "TC-PW-031",
    "type": "Positive",
    "title": "Verify unmatched transaction is moved to exception queue",
    "preconditions": "1. A pre-declaration/payment exists that does not match any bank, interim, or pre-declaration data.",
    "steps": "1. Bot attempts to match against interim statement — no match. 2. Bot attempts to match against consolidated bank statement — no match. 3. Bot moves the transaction to the exception queue.",
    "expected": "The unmatched transaction is correctly routed to the exception queue for manual validation."
  },
  {
    "key": "Process Workflow|TC-PW-032",
    "sheet": "Process Workflow",
    "id": "TC-PW-032",
    "type": "Positive",
    "title": "Verify manual classification of exception queue items",
    "preconditions": "1. An unmatched transaction exists in the exception queue. 2. Manual team member has access to the exception queue with appropriate permissions.",
    "steps": "1. Manual team reviews the transaction in the exception queue. 2. Manual team determines the appropriate category (HQ, Non-HQ, Agency receipt, etc.). 3. Manual team moves the transaction to the corresponding category.",
    "expected": "The transaction is correctly classified and moved to the appropriate category (HQ/Non-HQ/Agency) for further processing."
  },
  {
    "key": "Process Workflow|TC-PW-033",
    "sheet": "Process Workflow",
    "id": "TC-PW-033",
    "type": "Positive",
    "title": "Verify GFS Document Number generation and Internal Tracker update on success",
    "preconditions": "A receipt has just been successfully created in GFS.",
    "steps": "1. Confirm successful GFS receipt creation. 2. Confirm a unique Document Number is generated. 3. Confirm the Internal Tracker (Cash Inflow Tracker/Created Receipts File) reflects it.",
    "expected": "GFS Document Number is generated and correctly synced to the Internal Tracker for that receipt."
  },
  {
    "key": "Process Workflow|TC-PW-034",
    "sheet": "Process Workflow",
    "id": "TC-PW-034",
    "type": "Positive",
    "title": "Verify audit trail captures Matching Source, Validation Actions, Manual Interventions, and Timestamps",
    "preconditions": "A receipt has completed processing (auto or manual path).",
    "steps": "1. Open Audit Log. 2. Locate all entries for the receipt. 3. Confirm Matching Source, Validation Actions, any Manual Interventions, System/User Timestamps, and GFS Document Number are all present.",
    "expected": "Audit trail is complete and accurate for the receipt, supporting full traceability from ingestion to posting."
  },
  {
    "key": "Process Workflow|TC-PW-035",
    "sheet": "Process Workflow",
    "id": "TC-PW-035",
    "type": "Positive",
    "title": "Verify Upload option for GFS Receipt Numbers file updates the bot/tracker",
    "preconditions": "A GFS Receipt Numbers file is available for a completed batch.",
    "steps": "1. Navigate to the upload option. 2. Upload the GFS Receipt Numbers file. 3. Confirm the Internal Tracker updates accordingly.",
    "expected": "Internal Tracker/bot state is updated with the confirmed GFS Receipt Numbers from the uploaded file."
  }
];

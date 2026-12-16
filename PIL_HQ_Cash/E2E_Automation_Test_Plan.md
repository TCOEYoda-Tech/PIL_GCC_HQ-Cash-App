# HQ Cash Application — End-to-End Automation Test Plan

Source documents used to build this plan:

- `BRD_HQ Cash Application_PIL_Yoda_V1.2 1.docx` — Business Requirements Document (v1.2, Jul 2026)
- `HQ_Cash_Application_TestCases.xlsx` — 134 QA test cases across 11 sheets
- `PIL-HQ_screenshots_figma/` — 17 prototype screens (verified pixel-for-pixel against the actual labels/fields)
- `Process workflow.png` — automation process diagram (9 boxes)
- The existing Playwright framework in this repo (`pages/`, `tests/`, `testData/`, `testContexts/`, `testcases/`, `screenshots/`)

This plan does three things: (1) traces BRD requirements down to test cases, (2) organizes every app component's coverage into **Functional / UI / Negative** buckets and calls out where the existing 134 cases fall short, and (3) states plainly where the current automation code does **not** yet match the real UI, so the next build phase fixes the right things.

---

## 1. Component Map — BRD vs. Prototype vs. Automation

The BRD's Appendix A names 6 screens. The actual prototype (and the test-case spreadsheet) splits this into 8 screens plus the sign-in flow. That's a deliberate refinement, not a contradiction — but it means anyone automating "from the BRD" alone would miss two screens entirely.

| # | BRD Appendix A screen | Actual prototype screen(s) | Automation status |
|---|---|---|---|
| — | *(not in BRD — SSO added later)* | **Sign-in (Microsoft SSO)** | **Implemented** — `pages/LoginPage.js`, `tests/login.spec.js` (8 tests, verified live) |
| 1 | Dashboard | **Dashboard** | Implemented, **but built from an earlier mockup** — `pages/DashboardPage.js` selectors need re-verification against the real Figma labels (see §6.1) |
| 2 | Cash Inflow Tracker | **Cash Inflow Tracker** + **Receipt Matching Workspace** (BRD groups these as one screen; the prototype splits the drill-down into its own workspace) | Cash Inflow Tracker: implemented (needs re-verification, §6.2). **Receipt Matching Workspace: not started — no page object, no spec.** |
| 3 | Exceptions | **Exceptions & Collaboration** | Implemented, needs re-verification against Figma (§6.4) |
| 4 | GFS Receipt File | **Receipt Upload** (bank-statement *ingestion*, drag-and-drop) + **Created Receipts File** (Oracle GFS posting *results*) | **Mismatch.** `pages/GfsReceiptFilePage.js` models an "Oracle GFS Upload & Audit" summary/banner screen that does not exist in the real prototype. The real "Receipt Upload" screen is a file drop-zone; "Created Receipts File" is a separate screen not yet built at all. See §6.5–§6.6. |
| 5 | Audit Log | **Audit Log** | Implemented, needs re-verification (§6.7) |
| 6 | Settings | **Settings** | Implemented, needs re-verification — one behavioural gap found: Notifications fields are only editable after clicking a pencil icon (§6.8) |

**Bottom line:** of the 8 real screens, 2 have zero automation (Receipt Matching Workspace, Created Receipts File), 1 has automation for the *wrong* screen (GFS Receipt File / Receipt Upload), and the remaining 5 need a re-verification pass against the Figma screens before they can be trusted. Section 9 turns this into an ordered build plan.

---

## 2. Requirements Traceability — BRD → Modules → Test Cases

| BRD Requirement | Description | Primary module(s) | Test case IDs |
|---|---|---|---|
| FR-01 | Automated ingestion of bank statements (Citibank, DBS, SCB; combined USD/SGD per file) | Receipt Upload | TC_RU_001–008, PW_001 |
| FR-02 | Auto-update of cash inflow tracker; duplicate-line detection between days | Cash Inflow Tracker | TC_CIT_001, PW_002, PW_003, TC_HP_002 |
| FR-03 | Intelligent parsing of narration fields (customer, invoice no., BL no.) | Receipt Matching Workspace | TC_RMW_001–002, TC_RMW_011 |
| FR-04 | Classification into AR vs. Non-AR (ASA / AP refund / Employee refund / Dividend / Others) | Dashboard, Cash Inflow Tracker | PW_004, TC_HP_003, UC_006, UC_007 |
| FR-05 | Entity/business-stream identification (PIL / MELL / other group entities) | Cash Inflow Tracker (Entity column) | TC_CIT_001, PW_002 |
| FR-06 | Third-party remitter resolution (freight forwarder → underlying customer) | Receipt Matching Workspace | *No direct test case — gap, see §7* |
| FR-07 | Automated matching (Invoice No./BL No. primary; partial/over/short pay, bank charges, multi-invoice, multi-remittance; must not rely primarily on unvalidated bank account number) | Receipt Matching Workspace, Exceptions | TC_RMW_003–010, PW_006–010, UC_002–005, UC_011 |
| NFR — Oracle GFS integration | Receipt creation/application posts into Oracle GFS with correct forex sequencing (apply before forex posting, never the reverse) | Receipt Matching Workspace → Created Receipts File | TC_HP_004, PW_023 — **sequencing itself is not directly asserted anywhere, see §7** |
| NFR — Role-based access (Preparer/Approver) | Segregation of duties | *No module currently exposes roles in the UI test cases* | **Gap — see §7** |
| NFR — Configurable rules engine | Business users can change classification/routing rules without code | Settings (Matching rules card) | TC_SET_001, TC_SET_008–009 |
| NFR — Resilience (bank portal downtime) | Graceful failure when a bank feed/portal is unavailable | Receipt Upload | TC_RU_008 (corrupted file) — portal-*unavailable* scenario is not covered, see §7 |
| NFR — Audit/compliance | Immutable, complete audit trail; no reliance on unvalidated bank account for matching | Audit Log | TC_AL_001, TC_AL_004, TC_AL_008, PW_024 |

---

## 3. Process-Flow Reconciliation

Three sources describe the same automation logic at different levels of detail, and reading only one will under-specify the test cases:

1. **BRD narrative process flow** (BRD body text, before §16) — the most detailed. It describes a **5-way** split at ingestion: HQ receipts / **Agency receipts (via "Sampoorna's File")** / Non-AR receipts (AP/GL/Treasury feeds) / Unapplied / Unidentified — and a cascading search order for HQ receipts: Pre-Declaration forms → Interim Bank Statement (Invoice#/BL#) → Interim Bank Statement (customer name only, parked as "unapplied", auto post-declaration to a **PIC list**) → Sampoorna's file / Agency control team / AP / GL (mark NON-AR) → a manual queue with **exactly 3 resolution scenarios** and a note that the UI needs **multi-select** and a **dropdown to create a receipt and send for post declaration**.
2. **`Process workflow.png`** — a 9-box visual summary. It treats the split as a simpler **HQ vs. NON-AR** binary, with Sampoorna's/Agency-control checks appearing later as NON-AR *confirmation* steps rather than an up-front third category.
3. **The test-case spreadsheet** (Happy Path, Use Cases, Process Workflow sheets) — closely follows the diagram (source #2), so it inherits the simplified binary split and does **not** currently test: the Sampoorna-as-Agency-category distinction, the PIC list, the "Payment confirmation = YES → auto email alert" rule, or the multi-select requirement on the manual-validation queue.

**Recommendation:** treat source #1 (BRD narrative) as authoritative when it conflicts with the diagram, and add the following test cases that exist in the BRD but not yet in the spreadsheet:

| Proposed ID | Scenario | BRD reference |
|---|---|---|
| UC_014 (new) | An item resolved via Sampoorna's File is categorized as **Agency**, not generically "NON-AR" | BRD process flow, step 3 |
| UC_015 (new) | A Pre-Declaration submitted with "Payment confirmation = YES" triggers an **automatic email alert to the PIC** once the payment is identified in the Interim Bank Statement | BRD process flow, "Process for HQ Receipts" |
| UC_016 (new) | An item resolved by customer-name-only match against the Interim Bank Statement is parked as **"unapplied"** (a distinct status from "unidentified") and an auto post-declaration is sent to the **PIC list** | BRD process flow |
| TC_EXC_018 (new) | The unidentified-receipts queue supports **multi-select** across rows before applying a bulk action | BRD process flow, note under step 4 |
| TC_EXC_019 (new) | A **dropdown** lets the user choose "create receipt" vs. "send for post declaration" for a multi-selected batch | BRD process flow, note under step 4 |

---

## 4. Per-Module Coverage Plan

For every module: what the spreadsheet already covers, what's missing, and the automation status of the code in this repo. Counts are exact, pulled from `HQ_Cash_Application_TestCases.xlsx`.

### 4.1 Sign-in (Microsoft SSO)
*Not a BRD/spreadsheet module — added because it gates every other screen.*

- **Automation status:** Implemented and verified live — `pages/LoginPage.js`, `tests/login.spec.js`.
- **Functional:** page loads, "Sign in with Microsoft" starts the Azure AD redirect.
- **UI:** logo, headings, footer copyright text.
- **Negative (already covered):** unauthenticated deep-link/404 handling, garbage session cookie, open-redirect protection on `returnTo` (foreign domain and `javascript:` URI) — 4 tests, all passing against the live app.
- **Additional negative to consider:** session-expiry mid-session (a previously-valid `storageState.json` that the server has since invalidated) — currently only testable manually since it requires waiting out a real session TTL.

### 4.2 Dashboard
Total 10 (8 Positive / 2 Negative).

- **Automation status:** `pages/DashboardPage.js`, `tests/dashboard.spec.js` exist but were written against an earlier mockup, not the verified Figma screen. Re-verify every locator before trusting a green run.
- **Functional (existing):** TC_DASH_001–003, 005–009 — KPI cards (Total bank transactions, Credit transactions, Debits eliminated, HQ receipts, Agency receipts, Non-AR receipts, Auto matched, Pending exceptions, Ready for Oracle upload), date filter, "Open full tracker" / "Review exceptions" navigation, row-click into Receipt Matching Workspace, Receipt status split donut, match-status badge colors.
- **UI (existing, folded into functional cases):** exact KPI captions ("Bank credits only", "Principal AR only", "Filtered out"), chart titles (Daily processing trend, Receipt status split, Match accuracy + Currency exposure sub-section).
- **Negative (existing):** TC_DASH_004 (From > To date range), TC_DASH_010 (zero-transaction day).
- **Additional recommended:**
  - UI: verify the "Currency exposure" bars (USD/MYR) render inside the Match Accuracy card, not as a separate card — this was misread as a standalone card in earlier automation and would produce a false-negative locator failure.
  - Negative: KPI cards' behavior when the backend classification service is down (should show a loading/error state, not stale zeros).
  - Negative: extremely large numbers (e.g. 999,999+) don't truncate/overflow the KPI card layout.

### 4.3 Cash Inflow Tracker
Total 11 (9 Positive / 2 Negative).

- **Automation status:** `pages/CashInflowTrackerPage.js`, `tests/cashInflowTracker.spec.js` exist, need re-verification.
- **Functional (existing):** TC_CIT_001, 002, 004–008, 010, 011 — column list (Receipt, Entity, Bank, Currency, Invoice extracted, Credit amount, Invoice amount, Variance, BL number, Customer Name), search, filter chips (Credit only, HQ only, Needs review, Matched, Multi invoice, Unknown customer — note "Matched" and "Multi invoice" and "Unknown customer" chips exist in the spreadsheet's title list but only a subset have explicit test cases below), Export Excel/PDF, row-click into Receipt Matching Workspace, variance highlighting.
- **Negative (existing):** TC_CIT_003 (search, no matches), TC_CIT_009 (no invoice extracted → placeholder rendering).
- **Additional recommended:**
  - Functional: dedicated cases for the **"Matched"**, **"Multi invoice"**, and **"Unknown customer"** chips individually (currently only "Credit only", "Needs review", and the HQ+Needs review combination have explicit steps).
  - Negative: Export Excel/PDF with zero rows visible (all filters applied down to nothing) — confirm it doesn't error or produce a corrupt file.
  - Negative: search input with special characters / SQL-metacharacters (`'`, `%`, `--`) — confirms the search is safely parameterized, not just "no results".

### 4.4 Receipt Matching Workspace
Total 13 (11 Positive / 2 Negative). **No automation exists for this screen.**

- **Functional (existing, needs a page object + spec):** TC_RMW_001–006, 008–010, 012–013 — Raw bank statement panel (OCR-extracted Value date/Amt/Ref/BL/Pyr), extraction-confidence bar, AR aging matches sorted by confidence, "Exact" tag pre-selection, variance tag, Approve match / Edit match / Send query / Back to tracker, multi-invoice split confirmation, auto-apply suggested-action state.
- **Negative (existing):** TC_RMW_007 (Reject an incorrect match), TC_RMW_011 (no invoice reference found → low confidence, no auto-apply).
- **Additional recommended:**
  - Functional: FR-06 (third-party remitter resolution) has **no test case anywhere in the spreadsheet** — add one where the bank statement's payer name is a freight forwarder, not the actual customer, and the workspace correctly resolves/suggests the underlying customer.
  - Negative: attempting to click "Approve match" with **no** invoice selected (should be disabled, not silently no-op).
  - Negative: "Edit match" applying an amount split that doesn't sum to the receipt total (should block or warn, per FR-07's multi-invoice handling).
  - Negative: opening a workspace for a receipt that was concurrently resolved by another user (stale-state handling).

### 4.5 GFS Receipt File → Receipt Upload
Total 8 (5 Positive / 3 Negative) — **but see the mismatch noted in §1.** All existing automation (`pages/GfsReceiptFilePage.js`, `tests/gfsReceiptFile.spec.js`) targets an "Oracle GFS Upload & Audit" screen (summary cards, banner, upload lifecycle) that is **not** what the Figma prototype shows. The real screen is a drag-and-drop bank-statement ingestion point.

- **Functional (existing, needs a corrected page object):** TC_RU_001–002, 004–006 — drag-and-drop upload, "Browse files", bank auto-detection from filename, Processing → Processed status transition, Records count accuracy.
- **Negative (existing):** TC_RU_003 (unsupported file type), TC_RU_007 (duplicate file re-upload), TC_RU_008 (corrupted/empty file).
- **Additional recommended:**
  - Negative: upload during a simulated bank-portal/network outage — this is the NFR "resilience" requirement (BRD §9) and has no dedicated test case today.
  - Negative: a file that mixes USD and SGD transactions in a single statement (explicitly called out in the BRD as a data-quality challenge for SCB/CITI) — confirm both currency segments ingest correctly rather than one silently dropping.
  - UI: confirm the accepted-format helper text ("Accepts MT940, CSV, or bank portal export - DBS, HSBC, OCBC, SCB, Citibank, BOC") is accurate and matches what's actually accepted (mismatched helper text is a common real-world bug).

### 4.6 Created Receipts File
Total 7 (7 Positive / **0 Negative**). **No automation exists for this screen; it's also entirely absent from `pages/`.**

- **Functional (existing, needs a page object + spec):** TC_CR_001–007 — Receipts created / Document numbers generated tiles staying in sync, Latest batch ID, currency chips (USD/MYR/CNY/SGD), search by customer/invoice/doc number, "Receipt Created" status badge, row drill-down, date filter.
- **Negative:** **none currently defined.** Recommended additions:
  - A receipt that fails Oracle GFS posting (e.g. due to a validation error) should **not** appear with status "Receipt Created", and should be traceable via Audit Log instead of silently vanishing.
  - Search with a document number that doesn't exist → clean empty state, not an error.
  - Currency chip clicked when zero receipts exist in that currency → empty state, not a broken layout.
  - Date range with no receipts created → empty state consistent with other modules.

### 4.7 Audit Log
Total 8 (7 Positive / 1 Negative).

- **Automation status:** `pages/AuditLogPage.js`, `tests/auditLog.spec.js` exist, need re-verification.
- **Functional (existing):** TC_AL_001–007 — chronological ordering, search by actor/action/receipt, export, System-actor entries (Bank feed sync, Auto-match run, Exception routing), user-actor entries, date filter, Oracle GFS upload entry detail (batch ID + control total).
- **Negative (existing):** TC_AL_008 — entries cannot be edited or deleted (immutability).
- **Additional recommended:**
  - Negative: attempting to access the Audit Log export while a search filter matches zero rows (should export an empty/valid file, not fail).
  - Functional: an entry for a **manually rejected** match (TC_RMW_007's downstream effect) should be traceable in the Audit Log with Actor = the reviewing user, not "System".

### 4.8 Settings
Total 11 (9 Positive / 2 Negative).

- **Automation status:** `pages/SettingsPage.js`, `tests/settings.spec.js` exist. One behavioural detail confirmed via Figma and already reflected in the updated test-steps: the Notifications card's dropdowns/toggle are **read-only until the pencil/edit icon is clicked** — any automation that tries to toggle "Agency alerts" without that click will silently fail against a disabled control.
- **Functional (existing):** TC_SET_001–007, 010–011 — Matching rules card (Priority order, Auto-apply threshold, Currency variance tolerance, Continue on currency variance), Entity scope card, Oracle GFS connection card (Environment/Batch cadence/Last sync), Notifications card edit flow, idempotent Apply.
- **Negative (existing):** TC_SET_008 (Auto-apply threshold out of 0–100% range), TC_SET_009 (non-numeric/negative variance tolerance).
- **Additional recommended:**
  - NFR — Role-based access (BRD §9): no test case anywhere confirms that a non-Approver role sees Settings as read-only or hidden entirely. This is a real gap against an explicit BRD non-functional requirement.
  - Negative: editing Matching Rules while another user has the same settings open (concurrent-edit conflict).

---

## 5. Cross-Cutting Negative & Security Testing

These aren't tied to one screen — they cut across the whole app and are currently under-represented:

| Area | Why it matters (BRD reference) | Current coverage | Recommended addition |
|---|---|---|---|
| Authentication | Only Microsoft SSO; no in-app credentials | `tests/login.spec.js` — strong (4 negative cases) | Session-expiry mid-use (see §4.1) |
| Role-based access control | BRD §9 NFR — Preparer/Approver segregation of duties | None | Add a role-matrix test: what an Approver can do that a Preparer cannot, per screen |
| Forex posting sequencing | BRD §5/§13 — forex difference must post **after** application, never before | TC_HP_004 confirms creation happens, but does not assert ordering | Add an explicit assertion: Audit Log timestamp for "Oracle GFS upload"/application precedes the forex-difference posting entry |
| Bank-account-number matching | BRD §5.2, §14 — explicitly flagged as a compliance risk; matching must not rely on unvalidated bank account numbers | No test case checks this negatively | Add a case: a receipt whose only reference is an unvalidated bank account number should **not** auto-apply; it should route to Exceptions/manual review |
| Resilience | BRD §9 NFR — bank portal/feed unavailability | TC_RU_008 covers a bad file, not a down portal | Add a case simulating a timed-out/unreachable bank feed during the scheduled ingestion job |
| Immutability & audit completeness | BRD §9 NFR — compliance/audit | TC_AL_008 | Extend to explicitly confirm every one of the 5 modules' write actions (approve, reject, resolve, notify, upload) produces exactly one corresponding Audit Log entry |

---

## 6. Automation Architecture

The existing Playwright framework (see `README.md`) already provides the right skeleton — this plan slots into it without changing the folder structure:

```
pages/          + ReceiptMatchingWorkspacePage.js, CreatedReceiptsFilePage.js (new)
                + corrected GfsReceiptFilePage.js (re-scoped to the real "Receipt Upload" screen)
utils/          unchanged
testData/       + receiptMatchingWorkspaceData.js, createdReceiptsFileData.js (new)
testContexts/   TestContext gains .receiptMatchingWorkspace and .createdReceiptsFile fixtures
testcases/      + receiptMatchingWorkspace.testcases.js, createdReceiptsFile.testcases.js
                (generated the same way as the other testcases/*.js files, from the xlsx sheets
                "3. Receipt Matching Workspace" and "6. Created Receipts File")
tests/          + receiptMatchingWorkspace.spec.js, createdReceiptsFile.spec.js (new)
                gfsReceiptFile.spec.js rewritten against the corrected page object
screenshots/    unchanged
```

Authentication continues to use the reusable `storageState` pattern already documented in `README.md` (`npm run auth:login` once, then `npm test`).

---

## 7. Known Gaps Carried Forward From the BRD

These are the BRD's own open items (§14) — they affect what can even be automated until resolved, and are repeated here so they aren't lost between documents:

1. Whether Oracle GFS's stored bank account matches the one on the actual bank statement — unresolved, blocks any test that would validate bank-account-based matching.
2. The remittance-advice template (Cheque vs. TT fields) is not finalized — Receipt Matching Workspace test data may need to change once it is.
3. Whether the new automation replaces or runs alongside the existing GFS receipt-upload template already in production.
4. Which additional group entities beyond PIL/MELL (e.g. MSPL) share the collection accounts — affects the Entity/BU test data set used across Cash Inflow Tracker and Dashboard tests.

---

## 8. Recommended Build Order

1. **Fix the mismatch first:** rebuild `pages/GfsReceiptFilePage.js` against the real "Receipt Upload" screen; retire or rewrite `tests/gfsReceiptFile.spec.js` accordingly. Shipping more tests on top of the wrong page object just compounds the rework later.
2. **Fill the two zero-coverage screens:** Receipt Matching Workspace (13 cases, highest test count of any single screen and the hub every other screen links into) and Created Receipts File (7 cases).
3. **Re-verify the 5 previously-built screens** (Dashboard, Cash Inflow Tracker, Exceptions, Audit Log, Settings) against the Figma-accurate labels now baked into the updated `HQ_Cash_Application_TestCases.xlsx` Test Steps — a locator-by-locator pass, not a rewrite.
4. **Add the cross-cutting negative/security cases** from §5, since none of them belong to a single screen and would otherwise keep falling through the cracks.
5. **Add the 5 BRD-only scenarios** from §3 (Sampoorna/Agency categorization, PIC list, auto email alert, multi-select, create-vs-post-declaration dropdown) once the underlying UI for the unidentified-receipts queue is confirmed to exist in the prototype.

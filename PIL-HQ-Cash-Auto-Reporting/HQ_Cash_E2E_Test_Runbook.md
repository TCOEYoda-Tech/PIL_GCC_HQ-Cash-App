# HQ Cash Application — End-to-End Test Runbook

Seed the data, check every KPI against the source files, then run all automated and
workbook test cases screen by screen and through the process workflow.

- **App:** `https://gcc-app-dev.ambitiouspond-569c49bf.southeastasia.azurecontainerapps.io/ar`
- **Automation project:** `C:\Playwright\PIL-HQ-Cash-Auto-Reporting`
- **Test case sources:**
  - `PIL_GCC_HQ_Cash_V1_15-10-2026.xlsx` — 225 QA cases, automated in specs 26–36
  - `PIL_GCC_HQ_Cash_Automation_TestCases.xlsx` — one case per automated check, specs 01–25
- **Expected values below** were worked out from the seed files and checked against the live
  Dashboard on 20-Oct-2026.

---

## 0. Before you start

| # | Check | How |
|---|---|---|
| 0.1 | App session is valid | `npx playwright test "Modules script/01-demo-open-app.spec.js"` passes |
| 0.2 | Outlook Web session is valid (needed for the email-seeding steps) | `testContexts\owaStorageState.json` exists; if not, run `npm run owa:login` |
| 0.3 | Nothing else is running | No scheduler (`run-all-modules-scheduler.bat`) and no other `npx playwright test`. Two runs share `test-results\` and break each other's evidence and report. |
| 0.4 | Note the baseline | Dashboard → set the window you will test (e.g. **18/Oct/2026 – 19/Oct/2026**) → Apply → note all 8 KPIs |

> **Never click Settings → "Danger Zone — Clear Database".** It deletes every bank statement,
> tracker row, receipt and match on the shared dev environment and cannot be undone. Use it
> only when the team has agreed to reset, and do it by hand.

---

## 1. Data seeding (in this order)

Ingestion inbox: **gcc-touchless-ar-test@yoda-tech.com**.

| Step | File | What it seeds | How it gets in |
|---|---|---|---|
| 1.1 | `Agent Mapping - Ramya File 1 (10).xlsx` | Agent master: 349 rows, 93 distinct **Office Names** (col F) | Load through the agent-master channel the bot reads ⚠ |
| 1.2 | `7. AR ageing (12) (2) (6).xlsx` | AR Ageing Master: 5,245 open items, keyed by **Invoice Reference** (col Q) and **BL Number** (col R) | Load through the AR-ageing channel ⚠ |
| 1.3 | `DBS USD 2026 Oct19 (1).xlsx` | Consolidated DBS statement, account `0001000079019022` (USD): 23 lines, 21 dated 19-Oct-2026 | Email to the ingestion inbox (spec 19 does this) |
| 1.4 | `Pre_Declaration_automatch (4) (1).xlsx` | Pre-Declaration: 1,449.58 USD on 01-Oct-2026, no invoice/BL | Email to the ingestion inbox (spec 21 does this) |
| 1.5 | `Pre_Declaration_automatch (11).xlsx` | Pre-Declaration: 2,500 USD on 19-Oct-2026, invoice `SG1234567` | Email to the ingestion inbox (spec 21 does this) |
| 1.6 | `Interim Bank Statement (1) (2) (1) (4).xlsx` | Interim (MT942) statement: 11 accounts, 76 transactions | Interim statement channel (scheduled interim load) ⚠ |

⚠ The automation suite only emails DBS statements and Pre-Declaration forms. Confirm with the
app team how the Agent Mapping, AR Ageing and Interim files reach the bot, and add that
command here.

**Wait for ingestion.** Allow up to 15 minutes per email. On 19-Oct the emails were only
processed the next day, so if nothing shows up, check the bot before treating it as a test
failure.

**To seed by email from the automation project:**

```powershell
cd "C:\Playwright\PIL-HQ-Cash-Auto-Reporting"
$env:POSITIVE_FLOW_DBS_FILE="DBS USD 2026 Oct19 (1).xlsx"; $env:POSITIVE_FLOW_AR_AGEING_FILE="7. AR ageing (12) (2) (6).xlsx"
npx playwright test "Modules script/19-validate-positive-flow-dbs-email-to-hq-receipts.spec.js"
```

Spec 21 is kept as `21-...spec.js.pending-data` so the scheduler does not email it every run.
To run it:

```powershell
Copy-Item "Modules script\21-validate-predeclaration-interim-statement-auto-match-flow.spec.js.pending-data" "Modules script\21-validate-predeclaration-interim-statement-auto-match-flow.spec.js"
$env:PREDECL_FORM_FILE="Pre_Declaration_automatch (11).xlsx"; $env:PREDECL_INTERIM_FILE="Interim Bank Statement (1) (2) (1) (4).xlsx"; $env:PREDECL_AR_AGEING_FILE="7. AR ageing (12) (2) (6).xlsx"
npx playwright test "Modules script/21-validate-predeclaration"
Remove-Item "Modules script\21-validate-predeclaration-interim-statement-auto-match-flow.spec.js"
```

Repeat with `PREDECL_FORM_FILE="Pre_Declaration_automatch (4) (1).xlsx"` for step 1.4.
Set `PREDECL_SKIP_EMAIL=1` / `POSITIVE_FLOW_SKIP_EMAIL=1` to re-check without sending again.

---

## 2. Classification rules (the order the bot applies them)

| Step | Rule | Result |
|---|---|---|
| **1 — Agency** | The **customer/remitter name** on the bank line matches an **Office Name** in the Agent Mapping file | **Agency receipt** |
| 2 — HQ | An **Invoice Reference or BL Number** on the bank line exists in the AR Ageing Master | **HQ receipt** |
| 3 — Non-AR | Neither of the above | **Non-AR receipt** |
| Auto matched | HQ receipt whose BL/Invoice, currency and outstanding amount all match the AR Ageing line | **Auto Matched** |
| Pending exceptions | Receipt that is not matched (Short/Over Payment, No Customer, Missing Invoice, WHT, Bank Charges, Unknown Receipt) | **Exception** |
| Currency | Only **SGD and USD** bank-statement lines are extracted (TC-PW-002) | Applies to bank statements, not to uploaded GFS receipt files |

---

## 3. Step 1 validation — Agency receipts

**Rule:** if the customer name on the bank transaction matches an Office Name in the Agent
Mapping file, the transaction counts as an **Agency receipt**.

**How to check it**
1. Normalise both sides: upper-case, punctuation removed, spaces collapsed.
2. For each DBS line dated in the window, look for any Agent Office Name inside the
   remitter/description text (Transaction Description 2).
3. Count the matches and compare with Dashboard → **Agency receipts** for the same window.

**Expected for window 18/Oct/2026 – 19/Oct/2026 (DBS Oct19 statement)**

| DBS row | Description (start) | Matched Agent Office Name | Amount | Line type |
|---|---|---|---|---|
| 10 | `000000 MANNG417331 0016OT5013453 Agencia Maritima Internacional S.A` | AGENCIA MARITIMA INTERNACIONAL S.A | 12.00 | Debit |
| 14 | `000000 BM CARGO S.R.L. SPARE417499 …` | BM CARGO S.R.L. | 8,110.00 | Debit |
| 17 | `000000 CHARLY'S TRADING (KABORE W CHARLES) CLASS417505 …` | CHARLY'S TRADING (KABORE W CHARLES) | 1,345.00 | Debit |

**Expected Agency receipts = 3.** Live Dashboard (20-Oct-2026): **3** — **PASS**.

> **Observation to raise:** all three Agency matches are **debit (withdrawal) lines**, not
> credits. The KPI is counting outgoing payments as Agency *receipts*. Confirm with the
> business whether Agency receipts should count credits only.

---

## 4. Expected Dashboard values after seeding (window 18/Oct – 19/Oct/2026)

| KPI | Expected | Worked out from | Live 20-Oct |
|---|---|---|---|
| Total bank transactions | **22** | 21 DBS lines dated 19-Oct + 1 Pre-Declaration/Interim receipt (`SG1234567`, SGD) | 22 ✓ |
| Credit transactions | **6** | DBS rows 7, 8, 9, 24, 26 (credit column filled) + the Pre-Declaration receipt | 6 ✓ |
| Debits eliminated | **16** | DBS rows 10–23, 25, 27 | 16 ✓ |
| HQ receipts | **6** | AR Ageing matches: row 7 (`SIN776655443`), 8 (`COM202610169`), 23 (BL `LGC261023888`), 24 (`SG1234567`), 26 (`DJ2233445`/`TF7777778`) + the Pre-Declaration receipt | 6 ✓ |
| Agency receipts | **3** | Section 3 | 3 ✓ |
| Non-AR receipts | **13** | 22 − 6 − 3 | 13 ✓ |
| Auto matched | **≤ HQ** | Rows whose AR amount = credit (row 8: 302.74 = 302.74) | 1 |
| Pending exceptions | **≤ (HQ − Auto) + Agency + Non-AR** | | 19 |
| Receipt status split | Matched + Exception = split total ≤ HQ receipts | | 2 + 3 = 5 ✓ |

Cross-checks that must hold for **any** window (specs 02–05):
- HQ + Agency + Non-AR = Total
- Credit + Debits eliminated = Total
- Auto matched ≤ HQ
- Every KPI is non-decreasing as the window widens

---

## 5. Expected process-workflow outcomes per seed file

| Seed | Expected outcome | Why | Automated by |
|---|---|---|---|
| DBS row 7 — 1,449.58 USD, `SIN776655443` | HQ receipt | Invoice in AR Ageing (AR outstanding 100.00, so **not** Auto Matched) | spec 19 |
| DBS row 8 — 302.74 USD, `COM202610169` | HQ, **Auto Matched** | Invoice and amount equal the AR line | spec 19 |
| DBS row 24 — 2,500 USD, `SG1234567` | HQ receipt | Invoice in AR Ageing (2,500.00) | spec 19 |
| DBS row 26 — 120 USD, `DJ2233445` | HQ receipt (variance vs AR 20.74) | Invoice in AR Ageing | spec 19 |
| DBS row 28 — 360.70 USD, `TF3333333`, 06-Oct | Not HQ | BL no longer in this AR Ageing file | spec 19 |
| Pre-Declaration (4)(1) — 1,449.58 USD, 01-Oct | **Not Auto Matched** | No Interim credit of 1,449.58 on 01-Oct | spec 21 |
| Pre-Declaration (11) — 2,500 USD, 19-Oct, `SG1234567` | **Not Auto Matched → Exception** | Interim row 45 has the same date/amount/invoice but is **SGD**; the form is **USD**, and currency must match (TC-PW-028) | spec 21 |
| GFS receipt file (5 rows: USD, SGD, MYR, CNY, THB) | All 5 rows appear in Created Receipts and move to Matched | Uploaded receipt files are not currency-filtered; the SGD/USD-only rule (TC-PW-002) is for bank-statement extraction. Rows carry back-dated Created dates, so widen the Created Receipts date window to find them. | spec 20 |

A form that *should* auto-match (same date, amount, invoice **and** currency as an Interim
credit) needs a **SGD** version of `Pre_Declaration_automatch (11).xlsx`.

---

## 6. Screen-wise test execution

Run from `C:\Playwright\PIL-HQ-Cash-Auto-Reporting`, one command per screen. Add `--headed` to
watch the browser.

| Screen | Automated checks (specs 01–25) | Workbook cases (specs 26–36) | Command |
|---|---|---|---|
| Login & Navigation | 01 | TC-LOG-001…010 (26) | `npx playwright test "Modules script/01-" "Modules script/26-"` |
| Dashboard | 02, 03, 04, 05 (status split), 06, 25 | TC-DASH-001…019 (27) | `npx playwright test "Modules script/0[2-4]-" "Modules script/05-validate-receipt" "Modules script/06-" "Modules script/25-" "Modules script/27-"` |
| Cash Inflow Tracker | 05 (full tracker), 08, 09, 10, 23 | TC-CIT-*, TC-EXC-008…018 (28) | `npx playwright test "Modules script/05-validate-full" "Modules script/0[89]-" "Modules script/10-" "Modules script/23-" "Modules script/28-"` |
| Receipt Matching Workspace | 11 | TC-RMW-001…012 (30) | `npx playwright test "Modules script/11-" "Modules script/30-"` |
| Exceptions & Collaboration | 07, 17, 18 | TC-EXC-001…023 (29) | `npx playwright test "Modules script/07-" "Modules script/1[78]-" "Modules script/29-"` |
| GFS Receipt Upload | 12, 13 | TC-RU-001…014 (31) | `npx playwright test "Modules script/1[23]-" "Modules script/31-"` |
| Created Receipts File | (20) | TC-CR-001…006 (32) | `npx playwright test "Modules script/32-"` |
| Audit Trails | 14, 15, 24 | TC-AL-001…014 (33) | `npx playwright test "Modules script/1[45]-" "Modules script/24-" "Modules script/33-"` |
| Settings | 16, 22 | TC-SET-001…010 (34) | `npx playwright test "Modules script/16-" "Modules script/22-" "Modules script/34-"` |
| UI/UX (all screens) | — | 40 UIUx cases (36) | `npx playwright test "Modules script/36-"` |

**Effects on shared data (by design)**
- **18** sends one Raise-query email and resolves one exception.
- **13 / 20 / 31 / 36** upload test receipt files.
- **22, 23, 28, 34** edit Settings or one receipt, then restore and verify.
- **29** moves exception rows and moves them back.
- Irreversible workbook cases (Approve, Reject, Resolve, sending notifications/declarations,
  sign-out) run only with `$env:HQ_ALLOW_IRREVERSIBLE="1"`.

---

## 7. Process-workflow execution

| Flow | Workbook cases | Command / check |
|---|---|---|
| Bank statement → classification → HQ / Agency / Non-AR | TC-HP-001…003, TC-PW-001…004 | Seed 1.1–1.3, then sections 3–4 above + spec 19 |
| HQ receipt → AR match → Auto Matched / Exception | TC-HP-004…005, TC-PW-005…006, TC-UC-001…004 | spec 19, specs 28 / 30 |
| Pre-Declaration → Interim / consolidated → match | TC-HP-006…007, TC-PW-007…008, TC-PW-022…031 | spec 21 with each Pre-Declaration form (section 1) |
| Exceptions → Move to / Raise query / Resolve / Post declaration | TC-PW-013…021, TC-PW-032 | specs 17, 18, 29 (`HQ_ALLOW_IRREVERSIBLE=1` for sends/resolve) |
| GFS receipt file → Created Receipts → document numbers | TC-HP-009, TC-PW-033, TC-PW-035, TC-UC-011 | specs 20, 31, 32 |
| Audit trail end to end | TC-HP-010, TC-PW-034, change request #14 | specs 24, 33 |
| Back-end only (email download, reminders, Sampoorna / Agency Control Team data) | TC-HP-001…002, TC-PW-010…012, TC-PW-026, TC-UC-006…007, TC-UC-013 | Not visible in the UI — verify in the bot logs / mailbox |

All process cases at once:

```powershell
npx playwright test "Modules script/35-"
```

---

## 8. Full run with emailed report

Runs every spec in `Modules script`, builds the Excel report and emails it to the addresses
set at the top of the batch file (`TO_EMAIL` / `CC_EMAIL`):

```powershell
.\run-all-modules-scheduler.bat
```

- **Report:** `automation-reports\PIL-HQ-Cash-Auto-Reporting_Automation_Report_<timestamp>.xlsx`.
  Screenshots are capped so it stays attachable. If it is still over 20 MB, the email goes
  out with the report's path instead of the attachment.
- **Do not run anything else at the same time** (see 0.3).

---

## 9. Known defects (expected failures)

Tests for these still run their checks but are marked "known defect", so they do not turn
the run red. When the app is fixed, the test reports *"expected to fail, but passed"*: delete
the entry from `testData/knownDefects.js` (specs 26–36) or `testData/knownCheckDefects.js`
(specs 01–25).

| Area | Defect / gap |
|---|---|
| Dashboard | From > To date range accepted without a validation error; no section configuration (CR #1) |
| Dashboard KPI | Pending exceptions counts the eliminated debit lines (e.g. 19 = 3 Exceptions-page items + 16 debits); it should equal the Exceptions page "All exceptions" (business rule, 25-Oct-2026). Agency receipts count debit lines (section 3) |
| Cash Inflow Tracker | Currency not editable in the row edit; Edit audit entries have no field / old / new values |
| Exceptions | Raise query "To" not pre-filled; no "Send reminder"; no GM option in Notify; no sidebar count badge; no Cross Currency / Intercompany flag; no "Mark as NON-AR" |
| Workspace | No extraction-confidence %; no "Edit match" |
| GFS Upload / export | No Bank column; no Download Template; GFS export still says "Customer Account Number" (CR #6) |
| Created Receipts | Some rows "Matched" / Doc number "0" instead of "Receipt Created" + a doc number; Auto Matched receipts not listed |
| Audit Trails | Receipt IDs are not links; empty state hides the headers; no per-receipt Audit Trail action |
| Settings | Edits show "updated" but are not saved (revert on reload); no post-declaration template (CR #15) |
| Receipts | Name of Customer should be the remitter from the bank statement text (business rule, 25-Oct-2026); most HQ receipts show "0" instead (COM202610169 correctly shows "GOLD STAR LINE LTD") |

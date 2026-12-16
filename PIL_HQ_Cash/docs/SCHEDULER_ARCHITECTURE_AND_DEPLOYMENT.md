# PIL HQ Cash Application — Playwright Task Scheduler

A configuration-driven system that runs the Playwright suite headlessly, in the
background, on a schedule, with zero manual intervention — self-healing,
archived, reported, and (optionally) notified. This document is the complete
reference: architecture, design, every module, and how to deploy it.

---

## 1. High-Level Architecture

```
                          ┌─────────────────────────────┐
                          │   Windows Task Scheduler     │
                          │  (daily/weekly/monthly/once) │
                          └───────────────┬──────────────┘
                                          │ triggers, whether logged on or not
                                          ▼
                          ┌─────────────────────────────┐
                          │   run-scheduler-job.bat       │  ← ONE generic entry point,
                          │   (parameterized: --schedule) │    parameterized per job
                          └───────────────┬──────────────┘
                                          ▼
                          ┌─────────────────────────────┐
                          │  scheduler/executionEngine.js │  ← the orchestrator
                          └───────────────┬──────────────┘
             ┌────────────────────────────┼────────────────────────────┐
             ▼                            ▼                            ▼
  ┌───────────────────┐      ┌──────────────────────┐      ┌───────────────────────┐
  │ configLoader.js     │      │  npx playwright test   │      │ machineInfo.js /       │
  │ (scheduler-config    │      │  (headless, --retries, │      │ runIdGenerator.js /    │
  │  .json, no hard-     │      │  per-run JSON/HTML     │      │ logger.js              │
  │  coded schedules)    │      │  output via env vars)  │      │                        │
  └───────────────────┘      └───────────┬───────────┘      └───────────────────────┘
                                          ▼
                          ┌─────────────────────────────┐
                          │ excelReportGenerator.js       │  → Playwright-Test-Report.xlsx
                          └───────────────┬──────────────┘
                                          ▼
                          ┌─────────────────────────────┐
                          │ artifactArchiver.js           │  → execution-results/archive/<runId>/
                          └───────────────┬──────────────┘      + mirrors into Pass/ and Fail/
                                          ▼
                          ┌─────────────────────────────┐
                          │ executionHistory.js           │  → execution-history.jsonl (append-only)
                          └───────────────┬──────────────┘
                                          ▼
                          ┌─────────────────────────────┐
                          │ notifier.js                    │  → Teams webhook / SMTP email
                          └─────────────────────────────┘
```

**Two scheduling paths, one engine.** Windows Task Scheduler is the primary,
recommended trigger mechanism — it natively supports daily/weekly/monthly/once,
survives reboots, and can run whether a user is logged on or not. It has no
concept of cron syntax, though, so a small optional long-running daemon
(`scheduler/cronDaemon.js`, using `node-cron`) exists purely for `trigger.type:
"cron"` entries. Both paths ultimately call the exact same
`scheduler/executionEngine.js` — there is no duplicated execution logic.

---

## 2. Low-Level Design

### 2.1 Job resolution

`executionEngine.js` accepts four mutually-exclusive invocation modes, covering
every requested granularity from a single test to a full suite:

| Mode | Example | Use case |
|---|---|---|
| `--schedule <id>` | `--schedule daily-smoke` | Looks up `scheduler-config.json`'s `schedules[]` by id, resolves its `group`. This is what Task Scheduler/cron actually invoke. |
| `--group <name>` | `--group regression` | Runs a named `testGroups` entry ad hoc, no schedule needed. |
| `--spec <path>` | `--spec tests/settings.spec.js` | Runs one spec file directly — "single tests" at file granularity. |
| `--grep <pattern>` | `--grep "TC_DASH_001"` | Runs tests whose title matches — "single tests" at individual-test-case granularity, since every test title in this suite starts with its Test Case ID. |

### 2.2 Headless enforcement

Nothing in the scheduler ever passes `--headed`. `playwright.config.js`
already defaults every project to headless with `screenshot: 'only-on-failure'`,
`trace: 'retain-on-failure'`, `video: 'retain-on-failure'` — the scheduler
inherits this untouched. No browser window can appear.

### 2.3 Per-run artifact isolation (the "never overwrite" mechanism)

Every run gets a unique `runId` (`RUN-<timestamp>-<6 hex chars>`,
`scheduler/runIdGenerator.js`). Before spawning Playwright, the engine sets:

```
PLAYWRIGHT_JSON_OUTPUT_FILE = execution-results/archive/<runId>/results.raw.json
PLAYWRIGHT_HTML_REPORT      = execution-results/archive/<runId>/html-report
```

These are real, documented Playwright environment-variable overrides (see
`node_modules/playwright/lib/runner/index.js`, `resolveOutputFile`) that
redirect the **built-in** json/html reporters already configured in
`playwright.config.js`, without editing that file or passing `--reporter` on
the CLI (which would *replace* the configured reporter array — including
disabling json/html — rather than add to it). This is also why manual
`npm test` runs are completely unaffected: they keep using the config's
default paths.

### 2.4 Retry strategy (two layers, deliberately not merged)

1. **Per-test retries** — `--retries <config.retries.default>` (default 2) is
   passed on the Playwright CLI. This is Playwright's own, correct mechanism
   for "a test flaked, try it again a couple more times within the same
   process."
2. **Process-crash retries** (`selfHealing.maxProcessCrashRetries`, default
   1) — after the child process exits, the engine checks whether
   `results.raw.json` exists at all. If it doesn't, the *entire spawn* is
   retried from scratch — this is the self-healing path for genuine Node/
   Playwright crashes (segfault, out-of-memory, browser binary corruption),
   not for tests that simply failed. Ordinary test failures always produce a
   results file (with `status: "failed"` entries) and are never treated as a
   crash.

### 2.5 Excel report schema

`scheduler/excelReportGenerator.js` walks the raw JSON's nested suite/spec
tree (recursively, since Playwright nests `describe` blocks) into one row per
test, with exactly the requested columns: Test Case ID, Test Name, Status,
Date, Start Time, End Time, Duration, Environment, Browser, Step Details,
Screenshot, Error Details, Execution Machine, Scheduler Run ID.

**On "hide Screenshot column for PASS, show for FAIL":** Excel has no concept
of hiding a cell conditionally per row — only whole-column visibility exists.
The correct, implemented reading is: the Screenshot cell is **populated**
(with an embedded thumbnail image, via `ExcelJS`'s `addImage`) only for failed
tests, and left blank for passed/skipped ones. A "Run Summary" sheet
(pass/fail/skip counts, pass rate, duration) is included alongside the main
"Test Report" sheet in the same workbook.

### 2.6 Artifact archival

`scheduler/artifactArchiver.js` builds, per run:

```
execution-results/archive/<runId>/
  results.json                    (copy of the raw JSON)
  Playwright-Test-Report.xlsx
  html-report/                    (full Playwright HTML report)
  artifacts/
    Pass/<test-name-slug>/        trace.zip, video.webm (if captured)
    Fail/<test-name-slug>/        trace.zip, video.webm, screenshot.png
```

Because `runId` is unique per run, nothing is ever overwritten. The report is
additionally copied into the existing `execution-results/Pass/` and/or
`execution-results/Fail/` folders (whichever apply) so those stay a
quick "latest at a glance" view without losing the full archive.

### 2.7 Execution history

`scheduler/executionHistory.js` appends one JSON object per run to
`execution-results/history/execution-history.jsonl` — JSON **Lines**, not a
single JSON array, specifically so an interrupted process can never corrupt
previously-recorded history (no read-modify-write of the whole file). Each
record: Run ID, Schedule/Group Name, Suite Name, start/end time, duration,
pass/fail/skip counts, Machine, User, Report Path. Render it as a spreadsheet
any time with `node scheduler/exportHistoryToExcel.js`.

### 2.8 Logging

`scheduler/logger.js` writes three append-only files under
`execution-results/logs/`, every line tagged with the run ID:

- `scheduler.log` — lifecycle events (job start, report generated, archived, notified, finished)
- `execution.log` — the full captured stdout/stderr of the Playwright child process
- `error.log` — engine-level errors only (also duplicated into execution.log for context)

### 2.9 Notifications

`scheduler/notifier.js` computes an overall status — `PASS` (0 failed),
`FAIL` (0 passed), or `PARTIAL_PASS` (some of each) — and, per channel:

- **Teams**: POSTs a MessageCard to a webhook URL (`TEAMS_WEBHOOK_URL` env var,
  or `scheduler-config.json`'s `notifications.teams.webhookUrl` as fallback).
- **Email**: sends via `nodemailer` SMTP (`SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`/
  `SMTP_TO`/`SMTP_FROM` env vars, or config fallback).

Both channels are **disabled by default** and no-op safely (logging why) if
disabled, unconfigured, or the resulting status isn't in that channel's
`notifyOn` list — a run is never failed by a missing webhook or SMTP
credential. See `.env.example` for the variable names; real secrets belong in
`.env` (git-ignored), never in the committed `scheduler-config.json`.

### 2.10 Configuration framework

Everything job-related lives in `scheduler-config.json` at the project root —
no schedule, retry count, or test-group membership is hard-coded in any `.js`
file. Adding a new scheduled job is a JSON edit plus regenerating the Task
Scheduler XML; it never requires touching `scheduler/*.js`.

---

## 3. Folder Structure

```
PIL_HQ_Cash/
├── scheduler-config.json              # ← edit this to add/change jobs
├── run-scheduler-job.bat              # generic entry point for Task Scheduler
├── run-scheduler-daemon.bat           # optional, cron-only, long-running
├── scheduler/
│   ├── executionEngine.js             # orchestrator (see §2.1–2.4)
│   ├── configLoader.js                # loads + validates scheduler-config.json
│   ├── playwrightArgsBuilder.js       # config → npx playwright test args
│   ├── excelReportGenerator.js        # → Playwright-Test-Report.xlsx (§2.5)
│   ├── artifactArchiver.js            # → execution-results/archive/<runId>/ (§2.6)
│   ├── executionHistory.js            # → execution-history.jsonl (§2.7)
│   ├── exportHistoryToExcel.js        # optional: history ledger → .xlsx view
│   ├── notifier.js                    # Teams + Email (§2.9)
│   ├── logger.js                      # scheduler/execution/error logs (§2.8)
│   ├── machineInfo.js                 # hostname/user/versions
│   ├── runIdGenerator.js              # unique Run ID
│   ├── cronDaemon.js                  # optional, cron-type schedules only
│   └── taskScheduler/
│       ├── generateTaskDefinitions.js # scheduler-config.json → XML (dry-run only)
│       ├── register-scheduled-tasks.bat  # you run this yourself (§5)
│       └── generated/                 # XML output — reviewable, not auto-registered
├── execution-results/
│   ├── Pass/                          # existing — now also gets per-run report copies
│   ├── Fail/                          # existing — now also gets per-run report copies
│   ├── archive/<runId>/               # new — full per-run artifact history
│   ├── history/execution-history.jsonl
│   └── logs/{scheduler,execution,error}.log
└── (tests/, pages/, testContexts/, testData/, testcases/ — UNCHANGED)
```

Nothing under `tests/`, `pages/`, `testContexts/`, `testData/`, `testcases/`,
or `playwright.config.js` was modified to build this system.

---

## 4. Test Group Management

`scheduler-config.json`'s `testGroups` maps a name to one or more Playwright
spec globs:

| Group | Maps to | Status |
|---|---|---|
| `smoke` | `tests/login.spec.js` | Live — runs without a captured session |
| `regression` | `tests/**/*.spec.js` | Live |
| `settings`, `dashboard`, `cashInflowTracker`, `exceptions`, `gfsReceiptFile`, `auditLog` | one spec file each | Live |
| `fullSuite` | everything incl. `tests/e2e/**` | Live |
| `client`, `knowledgeHub`, `reports`, `microbot`, `copilot`, `performance` | `specs: []` | **Reserved placeholders** — no such modules exist in PIL_HQ_Cash today; add spec globs here when they do. Running a reserved group throws a clear error rather than silently doing nothing. |

Adding a real future suite is a two-line JSON edit (fill in `specs`), never a
code change.

---

## 5. Windows Task Scheduler Integration

Per your instruction, **nothing has been registered on this machine.** The
flow is:

1. Edit `scheduler-config.json`'s `schedules[]` as needed.
2. Regenerate the XML: `node scheduler/taskScheduler/generateTaskDefinitions.js`
   — this only writes files under `scheduler/taskScheduler/generated/`.
3. **Review** the generated XML (each one is a standard Task Scheduler v1.2
   task definition — you can also double-click one to preview it in the Task
   Scheduler GUI's import dialog without registering it).
4. When ready, register them yourself:
   `scheduler\taskScheduler\register-scheduled-tasks.bat` (run from an
   elevated/Administrator prompt — it just loops the XML files calling
   `schtasks /create /xml ... /f`).

**Why `SYSTEM` account by default:** every generated task runs as `UserId:
SYSTEM` with `RunLevel: HighestAvailable`. This is what makes "work when the
user is not logged in" true without storing a password anywhere — the
alternative ("Run whether user is logged on or not" as a specific account)
requires `schtasks /RU <user> /RP <password>`, an interactive password prompt
or a stored secret, and was deliberately avoided. If this Node/npm/Playwright
install needs a specific user's environment (rare for a local project like
this), switch `<UserId>` in the XML template
(`scheduler/taskScheduler/generateTaskDefinitions.js`, `buildTaskXml`) before
registering.

**Trigger types generated natively:** `daily`, `weekly`, `monthly`, `once`.
**Trigger type `cron`:** not representable in Task Scheduler's XML schema —
these are skipped by the generator with a note, and are intended for the
optional `scheduler/cronDaemon.js` process instead (§6), which itself gets an
auto-generated "run at every boot" task (`cron-daemon-at-startup.xml`) so the
daemon comes back after a restart without anyone logging in.

**Resilience settings baked into every generated task:** `StartWhenAvailable`
(runs the missed occurrence as soon as the machine is back, if it was off at
the scheduled time) and `RestartOnFailure` (3 retries, 5 minutes apart, at the
Task Scheduler level — on top of the engine's own retry logic in §2.4).

---

## 6. Cron Scheduling (optional daemon)

For schedules needing true cron-string flexibility beyond what Task
Scheduler's daily/weekly/monthly triggers express, enable a `trigger.type:
"cron"` entry (see `knowledge-hub-automation` in the shipped config, disabled
by default since that group is a reserved placeholder) and either:

- Run `node scheduler/cronDaemon.js` manually to test, or
- Register `cron-daemon-at-startup.xml` (auto-generated whenever an enabled
  cron schedule exists) so it starts automatically on every boot.

The daemon uses `node-cron` purely as an in-process scheduler that shells out
to the exact same `run-scheduler-job.bat --schedule <id>` entry point every
other trigger type uses — there's no separate execution path to maintain.

---

## 7. Failure Handling — What Happens on a Failed Run

1. Playwright captures a screenshot (`only-on-failure`), trace
   (`retain-on-failure`), and video (`retain-on-failure`) automatically — no
   scheduler code needed for this, it's `playwright.config.js`'s existing
   `use` block.
2. The engine still generates the full Excel report — failed rows get their
   screenshot embedded, their Step Details, and their Error Details (first 6
   lines of the failure message).
3. `artifactArchiver.js` copies every failed test's trace/video/screenshot
   into `execution-results/archive/<runId>/artifacts/Fail/<test-name>/`, and
   mirrors the report into `execution-results/Fail/`.
4. `error.log` gets an entry only if the *engine itself* hit a problem
   (crash, archival failure, notification failure) — ordinary test failures
   are expected content in `execution.log`, not engine errors.
5. Execution continues to the next scheduled job normally; one job failing
   never blocks another job's future runs (they're independent Task Scheduler
   entries / independent `executionEngine.js` invocations).
6. If `notifications` are enabled and the resulting status
   (`FAIL`/`PARTIAL_PASS`) is in a channel's `notifyOn` list, that channel is
   notified with the run's pass/fail counts and report path.

---

## 8. Deployment Guide

### 8.1 Prerequisites (one-time, per machine)

```powershell
cd C:\Playwright\PIL_HQ_Cash
npm install
npx playwright install chromium
npm run auth:login   # interactive — completes the Microsoft SSO once, saves
                      # testContexts\storageState.json. Everything the
                      # scheduler runs later reuses this saved session.
```

Without a captured session, only the `smoke` group (login-flow tests) will
pass — every other group needs `storageState.json` to exist first. Re-run
`npm run auth:login` whenever that session expires.

### 8.2 Configure notifications (optional)

Copy `.env.example` to `.env` and fill in `TEAMS_WEBHOOK_URL` and/or the
`SMTP_*` values, then flip `notifications.teams.enabled` /
`notifications.email.enabled` to `true` in `scheduler-config.json`. Leave both
`false` (the shipped default) to run with no notifications at all.

### 8.3 Try it manually before scheduling anything

```powershell
node scheduler\executionEngine.js --group smoke
```

Check the output:
- `execution-results\archive\<runId>\Playwright-Test-Report.xlsx`
- `execution-results\logs\scheduler.log`
- `execution-results\history\execution-history.jsonl`

### 8.4 Review and register the Windows Scheduled Tasks

```powershell
node scheduler\taskScheduler\generateTaskDefinitions.js
rem review the .xml files under scheduler\taskScheduler\generated\
scheduler\taskScheduler\register-scheduled-tasks.bat    # run as Administrator
```

Verify:
```powershell
schtasks /query /fo LIST /tn "PIL_HQ_Cash"
```

### 8.5 Ongoing maintenance

- **Add a job:** edit `scheduler-config.json` → regenerate XML → re-run
  `register-scheduled-tasks.bat` (it uses `/f` to overwrite same-named tasks
  safely).
- **Remove a job:** `schtasks /delete /tn "PIL_HQ_Cash\<id>" /f`.
- **Rotate the session:** `npm run auth:login` again when auth-gated groups
  start failing with "No captured session found."
- **Browse history:** `node scheduler\exportHistoryToExcel.js`.

---

## 9. What Was Deliberately Not Changed

- `tests/`, `pages/`, `testContexts/`, `testData/`, `testcases/` — untouched.
- `playwright.config.js` — untouched (per-run reporter redirection is done via
  environment variables the engine sets at spawn time, not config edits).
- `package.json`'s existing scripts — untouched; new scheduler-related
  packages (`node-cron`, `nodemailer`) were added as new devDependencies only.
- No Windows Scheduled Task has been registered on this machine — §5 is a
  guide for you to run yourself.

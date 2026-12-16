# Playwright Auto-Reporting Template

## Purpose

This template provides a common automation reporting framework for the QA team.

The framework supports:

- Playwright module execution
- Sequential module execution
- PASS/FAIL execution status
- JSON execution results
- Execution logs
- Screenshot evidence
- Trace evidence
- Video evidence
- Excel execution report
- Automatic Outlook email
- Daily execution through Windows Task Scheduler

## Execution flow

```
Playwright scripts
        |
   Scheduler BAT
        |
  Module execution
        |
JSON + logs + evidence
        |
    Excel report
        |
 Latest report selected
        |
    Outlook email
        |
Daily scheduled execution
```

## Folder structure

```
C:\Playwright\<ApplicationName>\
|
|-- Modules script\
|   |-- module1.spec.js
|   |-- module2.spec.js
|   `-- module3.spec.js
|
|-- reporting\
|   |-- generate-report.js
|   `-- send-email.ps1
|
|-- automation-reports\
|
|-- scheduler-results\
|   `-- evidence\
|
|-- test-results\
|
|-- playwright-report\
|
|-- playwright.config.js
|-- package.json
|-- run-all-modules-scheduler.bat
`-- README.md
```

## Step 1 - Create application folder

Example:

```
C:\Playwright\GTC
```

or:

```
C:\Playwright\PIL_Declaration
```

## Step 2 - Add Playwright scripts

Place the Playwright Test `.spec.js` files inside:

```
Modules script\
```

Example:

```
Modules script\
    login.spec.js
    customer.spec.js
    reports.spec.js
```

The scheduler automatically executes every `.spec.js` file in this folder --
**one at a time, in the order they're found, never in parallel.** This is
guaranteed by the scheduler's loop (one `.spec.js` file per iteration) together
with `fullyParallel: false` and `workers: 1` in `playwright.config.js`. Adding
more scripts later never changes this -- 1 script or 50 scripts, they always
run sequentially, never at the same time as each other.

### If your scripts use shared helper files

Some test suites don't put everything inside the `.spec.js` file itself --
they share common code (a login helper, a defect-reporting helper, a custom
`test`/`page` fixture, etc.) from a separate file. **The exact import path
tells you exactly where that file needs to go** -- copy it there, matching
the path literally. Two patterns show up in practice:

**Pattern A -- a sibling folder, one level up:**

```js
const { test, expect, ensureSignedIn } = require('../Js script/fixtures');
```

This needs the supporting folder copied in as a sibling of `Modules script\`:

```
C:\Playwright\<ApplicationName>\
|-- Modules script\
|     `-- settings-page.spec.js
|-- Js script\                      <- your shared helpers, copied alongside
|     |-- fixtures.js
|     |-- defect-report.js
|     `-- test-case-report.js
```

**Pattern B -- directly alongside the script, same folder:**

```js
const { test, expect } = require('./fixtures');
```

This needs the helper file copied **directly inside** `Modules script\`,
next to the script itself -- not in a separate folder at all:

```
C:\Playwright\<ApplicationName>\
|-- Modules script\
|     |-- validate-all-functionalities.spec.js
|     `-- fixtures.js               <- copied directly next to the script
```

Either way, the rule is the same: `../something/file` means "one level up,
then into `something\`"; `./file` means "right here, same folder as the
script." Read the actual `require(...)` line in the script to know which one
applies -- don't assume.

A helper file living in a sibling folder (Pattern A) is **not** executed by
the scheduler -- only `.spec.js` files directly inside `Modules script\` are
ever run, so it's safe to copy over exactly the supporting files needed
without other unrelated test files in that folder accidentally running too.
A helper file copied directly into `Modules script\` (Pattern B) is also
safe -- the scheduler only runs files matching `*.spec.js`, so a plain
`fixtures.js` sitting alongside it is never picked up as its own module.

Also check whether your scripts need any **npm packages** beyond what this
template already includes (`@playwright/test`, `exceljs`, `dotenv`, `xlsx`) --
add them to `package.json` before running `npm install` in Step 3. A quick
way to check: run `npx playwright test --list` (Step 4) -- if a package is
missing, it fails with a clear "Cannot find module" error naming exactly
what's missing.

### Writing scripts so pass/fail and screenshots actually show up correctly

This is the single most common reason the Excel report's **PASS** and
**FAIL - DEFECTS** sheets end up empty even when your script is genuinely
checking something and finding real problems: **`console.log()` is not a
test assertion.** The scheduler and report generator can only see what
Playwright itself considers pass or fail -- they have no way to read your
own log lines. A script full of `console.log('... -> FAIL')` calls with no
`expect()` anywhere will *always* report as one single PASSED test, no
matter what those log lines say, because Playwright itself never saw a
failure.

To get real, reportable pass/fail per check:

- Use `expect()` (or `expect.soft()`, which keeps the test running instead
  of stopping at the first failed check -- useful when one script validates
  several independent things and you want to see all of their results, not
  just the first failure) for every condition you actually care about,
  instead of just logging it.
- If your script validates several distinct things (a status filter, a
  search box, a data table, ...), consider writing each as its **own**
  `test(...)` block rather than one giant test covering everything. Each
  `test()` gets its own row in the PASS/FAIL-DEFECTS sheets, by name, and
  its own screenshot -- exactly the granularity the report is built around.
  A single giant test can only ever produce one pass/fail result for
  everything it does combined.
- Splitting into multiple `test()` blocks does **not** require reloading
  the application and signing in again for every single one. Playwright's
  built-in `context`/`page` fixtures can't have their scope changed
  directly, but you can add your own **worker-scoped** fixture that does
  the real browser launch once, with `context`/`page` simply resolving to
  it:

  ```js
  // fixtures.js
  const test = base.test.extend({
    sharedContext: [async ({}, use, workerInfo) => {
      const context = await base.chromium.launchPersistentContext(userDataDir, { ... });
      await use(context);
      await context.close();
    }, { scope: 'worker' }],
    context: async ({ sharedContext }, use) => { await use(sharedContext); },
    page: async ({ context }, use) => {
      const page = context.pages()[0] || (await context.newPage());
      await use(page);
    },
  });
  ```

  With this in place, do the one-time navigation/sign-in in `test.beforeAll`
  (storing whatever the later tests need, e.g. an iframe reference, in a
  variable declared outside the tests), and use a plain `test.describe(...)`
  -- **not** `test.describe.serial(...)` -- around the tests themselves.
  `.serial()` looks like the right choice since the tests share state and
  must run in order, but it also **skips every remaining test the moment
  one fails**, which defeats the entire point of wanting each one's own
  result. Execution order is already guaranteed without it, because this
  template's `playwright.config.js` sets `fullyParallel: false` --
  Playwright runs a file's tests in declaration order, in one worker,
  regardless of describe mode.
- Screenshots follow automatically once tests are structured this way --
  `playwright.config.js`'s `screenshot: 'on'` (Step 5's config) captures one
  per test, pass or fail, with no extra code needed. A failing test also
  gets its trace and error context attached, same as always.

## Step 3 - Install dependencies

Open Command Prompt:

```
cd /d C:\Playwright\<ApplicationName>
```

Run:

```
npm install
```

Then:

```
npx playwright install
```

Verify:

```
npx playwright --version
```

## Step 4 - Verify the scripts

Before using the scheduler, check the available tests:

```
npx playwright test --list
```

Run an individual module:

```
npx playwright test "Modules script\\module1.spec.js"
```

**Use a double backslash in that path.** Playwright treats a path argument
as a regular expression matched against the resolved (backslash-separated,
on Windows) file path, and a single backslash is a regex escape character --
`Modules script\some...` can silently fail to match (confirmed: `\s` gets
read as the regex whitespace token), depending on what letter follows it. A
single forward slash avoids that specific problem, but was confirmed
unreliable in a different way: it works on newer Playwright (1.63.0), but
still reports "No tests found" on 1.60.0 -- exactly what a fresh copy of
this template falls back to if `npm install` (Step 3) gets skipped and
`playwright` resolves from a shared ancestor `node_modules` instead. A
**double** backslash (`\\`) is a regex-escaped backslash -- a literal single
backslash in the compiled pattern -- which is the actual character in the
path either way, and has been confirmed reliable on both versions. The
scheduler's own `.bat` file already uses this; match it in any command you
type by hand too.

Fix any application-specific automation failures before configuring the daily scheduler.

## Step 5 - Configure Playwright

Open `playwright.config.js`.

Change the single `APP_ROOT` line near the top of the file:

```
const APP_ROOT = 'C:/Playwright/YourApplication';
```

to the actual application path. Every path used further down (`testDir`, `outputDir`, the HTML report folder, and the JSON result file) is derived from this one constant, so this is the only line to edit.

Example (GTC):

```
const APP_ROOT = 'C:/Playwright/GTC';
```

Keep:

```
fullyParallel: false
workers: 1
```

when modules must execute sequentially.

## Step 6 - Configure email

Open `run-all-modules-scheduler.bat`.

`sreekanth@yoda-tech.com` (TO) and `vidya@yoda-tech.com` (CC) are the
**standing team reviewers** -- every application's daily report goes to both
of them, already set as the template's default. Add your own email to
`TO_EMAIL` as well, separated by `;`, so you also get a copy of your own
application's report:

```
cd /d "C:\Playwright\YourApplication"

set "TO_EMAIL=sreekanth@yoda-tech.com;your-email@yoda-tech.com"
set "CC_EMAIL=vidya@yoda-tech.com"
```

Example (JABIL, tester is Nandhini):

```
cd /d "C:\Playwright\JABIL Auto-Reporting"

set "TO_EMAIL=sreekanth@yoda-tech.com;Nandhini.p@yoda-tech.com"
set "CC_EMAIL=vidya@yoda-tech.com"
```

The only lines that change per application are the `cd /d` path and your own
address inside `TO_EMAIL` -- keep `sreekanth@yoda-tech.com` and
`vidya@yoda-tech.com` as they are, in every application's copy. The
report-lookup path used by the email step is built automatically from the
`cd /d` line above, so there is no second path to remember.

There's also a `TEAM_NAME` line right below the email addresses:

```
set "TEAM_NAME=Automation Team"
```

This is the signature at the bottom of the email body ("Best regards,
`<TEAM_NAME>`") -- change it to your own team's name (e.g. `"Worksoft TCOE
Team"`).

The email is sent using the Outlook profile configured on the Windows machine
running the scheduler. The latest Excel report is automatically attached, and
the email body itself is an HTML execution summary, not just a plain note --
see below.

### What the email body looks like

The body is generated automatically from the same data as the Excel report --
there's nothing to write by hand. It always has:

- A greeting, the report date, and the application name.
- An **Execution Summary** row of counts: Failed, Aborted, Pending, Passed,
  Total.
- An **Execution Details** table: one row per individual **test case**, with
  its Status and Remarks.
- A sign-off using `TEAM_NAME`.

**Rows are per test case, not per module.** A module that runs several
checks and has some pass and some fail shows up as that many separate rows
-- e.g. 2 passing checks and 1 failing check inside the same script becomes
2 Passed rows and 1 Failed row, never collapsed into a single misleading
"this module failed" row that would hide the 2 that actually passed. When a
module only has one test case, its row uses that test's own name; when it
has more than one, each row is prefixed with the module name (`module -
test case`) so it's clear which script each check came from.

"Aborted" and "Pending" are two categories beyond Playwright's own
Pass/Fail/Skip, decided by `reporting/generate-report.js`:

- **Aborted** -- the module's script itself never produced any real test
  cases at all (a crash, a syntax error, "No tests found") rather than
  running and finding a genuine failure. Since there's nothing to break down
  further, an aborted module gets exactly one row, for the whole module.
- **Failed** -- that specific test case ran and failed.
- **Pending** -- that specific test case was skipped.
- **Passed** -- that specific test case ran and passed.

## Step 7 - Run the scheduler manually

Run:

```
cd /d C:\Playwright\<ApplicationName>
run-all-modules-scheduler.bat
```

The scheduler will execute all modules sequentially, clearing each module's
temporary `test-results\` output before it runs so every module's evidence
folder only ever contains that module's own screenshots/traces/videos.

After execution it will generate a report under:

```
automation-reports\
```

The file name is generated automatically from the application folder name, e.g.:

```
GTC_Automation_Report_2026-09-10_18-30-00.xlsx
```

Execution evidence is stored under:

```
scheduler-results\evidence\
```

The report has six sheets:

- **Summary** -- Metric/Value totals across every module (tests, passed,
  failed, skipped, evidence counts).
- **PASS** -- one row per individual passed test case (by name), with a
  link to its module's console log.
- **FAIL - DEFECTS** -- one row per individual failed test case (by name),
  with its module's log plus the paths to that module's error context,
  trace, and screenshot evidence. (Evidence is captured per module, not
  per test case, so if a module has more than one failing test, each
  failing test's row shows that module's full evidence set.)
- **Execution Details** -- one row per module: tests, passed, failed,
  skipped.
- **Evidence** -- every non-screenshot evidence file (trace / video / error
  context), with its file name and full path.
- **Screenshots** -- every screenshot, and for `.png`/`.jpg`/`.jpeg` files,
  an actual embedded thumbnail preview right there in the sheet -- no need
  to open the file separately to see what it shows.

By default, `playwright.config.js` captures a screenshot for **every**
test (`screenshot: 'on'`), not just failures, so the Screenshots sheet has
something to show even on a fully-passing run.

## Step 8 - Verify email

At the end of the scheduler, check for:

```
[PASSED] Automatic email sent successfully.
```

Also verify the email in Outlook. The email contains the latest Excel report
as an attachment.

## Step 9 - Configure Windows Task Scheduler

Once the manual scheduler run is successful:

1. Open **Windows Task Scheduler**.
2. Select **Create Task**.
3. Enter a name such as: `GTC Daily Automation`
4. On the **General** tab, select **"Run only when user is logged on"** --
   not "Run whether user is logged on or not." Outlook's email COM
   automation only works inside an interactive desktop session; under the
   "whether logged on or not" option it fails with an
   `80080005 CO_E_SERVER_EXEC_FAILURE` error trying to start Outlook. The
   machine needs to be logged in (it can be locked) at the scheduled time.
5. Create a **Daily** trigger.
6. Select the required execution time.
7. Add an **Action**: *Start a program*
   - Program/script (**quoted**, matches Step 6's `cd /d` path):
     `"C:\Playwright\GTC\run-all-modules-scheduler.bat"`
   - Start in (optional) -- **do not quote this field**, even though the
     path has spaces. Task Scheduler does not strip quotes from "Start in"
     the way it does for "Program/script" -- typing quotes here makes it
     look for a folder whose name literally includes the quote characters,
     which fails with `0x8007010B` ("The directory name is invalid"):
     `C:\Playwright\GTC`
8. Save the task.
9. Right-click the task and select **Run** to test it. Check the "Last Run
   Result" column afterward -- it should read `The operation completed
   successfully (0x0)`.

The task can then execute the automation every day.

## Team standard

Every tester should use the same reporting framework.

Only these items should normally be application-specific:

- Application folder
- Playwright scripts
- Application configuration (`playwright.config.js` path)
- Your own email added to `TO_EMAIL`, and `TEAM_NAME` (see Step 6)

`sreekanth@yoda-tech.com` (TO) and `vidya@yoda-tech.com` (CC) stay the same
in every application's copy -- they're the standing team reviewers, not
something each tester reconfigures.

The scheduler and reporting structure should remain common across applications.

## Recommended daily process

The tester should not manually generate the Excel report. The expected daily
process is:

```
Windows Task Scheduler
        |
run-all-modules-scheduler.bat
        |
  Playwright modules
        |
  Execution results
        |
      Evidence
        |
    Excel report
        |
    Outlook email
```

## Frequently asked questions

### Do multiple scripts run one at a time, or all together?

**Always one at a time, in order.** The scheduler never runs two scripts
simultaneously, regardless of how many are placed in `Modules script\`. This
is fixed by design (see Step 2) and cannot be changed by adding more scripts.

### Why does the application seem to "log in and log out" for every script?

If your application uses a shared login fixture (see "If your scripts use
shared helper files" under Step 2) built on a **persistent browser profile**
with silent single sign-on, this is expected and is not a real, repeated
credential login. Because each script runs as its own separate process (that
is what gives you one Excel row per script), the *browser itself* opens and
closes once per script -- but if the profile folder is reused, the
underlying session/authentication is reused too, so re-signing in is fast and
silent, not a slow interactive login each time. This is normal overhead of
the "one script = one process = one report row" design, not a defect.

## Troubleshooting

### "Cannot find module ..." error

Your script depends on a shared helper file or an npm package that isn't
present yet. Check:

- Look at the exact `require(...)` line the error points to. `../Js script/fixtures`
  means a sibling folder one level up; `./fixtures` means a file copied
  directly into `Modules script\`, next to the script itself. See "If your
  scripts use shared helper files" under Step 2 for both patterns.
- Does the missing name match an npm package (e.g. `xlsx`, `dotenv`) rather
  than a local file? Add it to `package.json`'s `devDependencies` and re-run
  `npm install`.

Run `npx playwright test --list` after fixing this -- it will tell you
immediately whether the fix worked, without running anything.

### No tests found

Run:

```
npx playwright test --list
```

Two common causes:

- **`APP_ROOT` in `playwright.config.js` still says `YourApplication`** (Step
  5 was skipped, or was done on the wrong copy of the file -- double check
  you're editing `playwright.config.js` inside *this* application's folder,
  not an older/different project that happens to have a similar name).
- The `.spec.js` file isn't actually under `Modules script\`.

Run it directly to isolate the problem:

```
npx playwright test "Modules script\\your-file.spec.js"
```

Common command mistakes to watch for: the subcommand is `playwright test ...`
(the word "test" is required -- `npx playwright <file>` on its own is not a
valid command), use a **double** backslash in the path (see the note in Step
4 -- a single backslash or a single forward slash both fail in ways that
depend on the exact filename or Playwright version), and don't repeat the
application folder name in the path if you're already `cd`'d into it.

### Excel report not generated

Run:

```
node "reporting\generate-report.js"
```

Check the `automation-reports\` folder.

### Email not sent

Check:

- Outlook desktop is installed.
- Outlook is configured with the user's account.
- The Windows account running the scheduler has access to Outlook.
- The Excel report was generated.
- The scheduler console shows the email result.
- If the failure is specifically `80080005 CO_E_SERVER_EXEC_FAILURE` when run
  through Task Scheduler (but the same script sends email fine when run
  manually), the task's General tab is set to "Run whether user is logged on
  or not." Change it to **"Run only when user is logged on"** -- see Step 9.
  Outlook COM automation cannot start without an interactive desktop session.

### Task Scheduler run fails with 0x8007010B ("The directory name is invalid")

The **"Start in (optional)"** field has quotes around it. Unlike
"Program/script", Task Scheduler does not strip quotes from "Start in" --
remove them, even if the path has spaces in it. See Step 9.

### Task Scheduler shows "Running" and never updates the result

If the task appears stuck in the "Running" status long after the email has
actually gone out, an unconditional `pause` at the end of
`run-all-modules-scheduler.bat` is waiting for a keypress that a scheduled,
non-interactive run can never provide. The template's `.bat` does not include
`pause` -- if a copy of it does, remove that line so the script actually
exits when Task Scheduler runs it.

### Scheduler takes a long time

Do not repeatedly run the complete scheduler while debugging one module. Run
only the affected module:

```
npx playwright test "Modules script\\affected-module.spec.js"
```

After fixing the module, run the full scheduler once.

## Team objective

The goal is to provide one standard process for daily automation reporting
across the QA team:

**Automate -> Schedule -> Generate Report -> Email -> Review**

This avoids each tester creating a separate reporting mechanism.

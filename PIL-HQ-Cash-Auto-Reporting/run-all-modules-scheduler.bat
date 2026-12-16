@echo off
setlocal EnableDelayedExpansion

cd /d "C:\Playwright\PIL-HQ-Cash-Auto-Reporting"

echo ==========================================
echo       AUTOMATION REPORTING SCHEDULER
echo ==========================================
echo.

set "SCRIPT_FOLDER=Modules script"
set "RESULT_FOLDER=scheduler-results"
set "EVIDENCE_FOLDER=%RESULT_FOLDER%\evidence"
set "REPORT_FOLDER=automation-reports"

REM ==========================================
REM EMAIL CONFIGURATION
REM
REM sreekanth@yoda-tech.com (TO) and vidya@yoda-tech.com (CC) are the
REM standing team reviewers -- every application's report goes to them.
REM Add your own email to TO_EMAIL as well (separate addresses with ;),
REM so you get a copy of your own application's report too.
REM ==========================================

set "TO_EMAIL=anupreethi.kb@yoda-tech.com"
set "CC_EMAIL=anupreethi.kb@yoda-tech.com"

REM Signs off the email body ("Best regards, <TEAM_NAME>") -- change this to
REM your own team's name.
set "TEAM_NAME=Automation Team"

REM ==========================================
REM CREATE REQUIRED FOLDERS
REM ==========================================

if not exist "%RESULT_FOLDER%" mkdir "%RESULT_FOLDER%"
if not exist "%EVIDENCE_FOLDER%" mkdir "%EVIDENCE_FOLDER%"
if not exist "%REPORT_FOLDER%" mkdir "%REPORT_FOLDER%"

REM ==========================================
REM CLEAN PREVIOUS SCHEDULER RESULTS
REM ==========================================

echo Cleaning previous scheduler results...

del /Q "%RESULT_FOLDER%\*.json" 2>nul
del /Q "%RESULT_FOLDER%\*.log" 2>nul

echo Cleaning previous evidence...

if exist "%EVIDENCE_FOLDER%" (
    rmdir /S /Q "%EVIDENCE_FOLDER%"
)

mkdir "%EVIDENCE_FOLDER%"

REM NOTE: test-results is also cleared here (in addition to being cleared
REM before every module below) so the FIRST module of the day never
REM inherits leftover artifacts from yesterday's last run.
if exist "test-results" (
    rmdir /S /Q "test-results"
)

echo.
echo ==========================================
echo      STARTING MODULE EXECUTION
echo ==========================================
echo.

REM ==========================================
REM RUN ALL PLAYWRIGHT MODULES
REM ==========================================

for %%F in ("%SCRIPT_FOLDER%\*.spec.js") do (

    echo ==========================================
    echo Running Module: %%~nF
    echo ==========================================
    echo.

    REM Absolute path, captured before the pushd below ever changes the
    REM current directory -- see the note further down on why the test
    REM invocation itself runs from inside "Modules script".
    set "LOG_FILE=%CD%\%RESULT_FOLDER%\%%~nF.log"
    set "MODULE_EVIDENCE=%EVIDENCE_FOLDER%\%%~nF"

    if exist "!MODULE_EVIDENCE!" (
        rmdir /S /Q "!MODULE_EVIDENCE!"
    )

    mkdir "!MODULE_EVIDENCE!"

    REM ==========================================
    REM CLEAR test-results BEFORE THIS MODULE RUNS
    REM ==========================================
    REM Without this, test-results keeps accumulating across every module
    REM run in this same loop (Playwright's outputDir is one shared folder),
    REM so each module's "evidence" copy below would also contain every
    REM PREVIOUS module's screenshots/traces/videos from this same run --
    REM not just its own. Clearing it right before each module starts keeps
    REM every module's evidence folder scoped to that module alone.
    if exist "test-results" (
        rmdir /S /Q "test-results"
    )

    REM Playwright's CLI treats a bare path argument as a regular expression
    REM matched against the resolved (backslash-separated, on Windows) test
    REM file path. Three things were tried here and confirmed, via live
    REM reproduction, NOT to be reliable once "Modules script" (a folder name
    REM with a space) is part of that path:
    REM   - A single forward slash: works on Playwright 1.63.0, but reports
    REM     "No tests found" on 1.60.0 -- which is exactly what a fresh copy
    REM     of this template falls back to if a tester skips "npm install"
    REM     and inherits a shared ancestor node_modules instead.
    REM   - A single backslash: a backslash is a regex escape character, so
    REM     e.g. "Modules script\smoketest.spec.js" gets parsed as "...script"
    REM     + \s (the regex WHITESPACE token) + "moketest.spec.js", which
    REM     fails to match on EITHER version.
    REM   - Running from inside "Modules script" itself with just the bare
    REM     filename: this dodges the matching problem, but silently breaks
    REM     something else -- Playwright's JSON reporter stops writing
    REM     last-run.json at all when invoked from that working directory
    REM     (confirmed live: the file was left untouched, still showing the
    REM     PREVIOUS run's content, even though the test itself passed).
    REM
    REM What DOES work on both versions: a DOUBLE backslash. In a regex, "\\"
    REM is an escaped backslash -- a literal single backslash in the compiled
    REM pattern -- which is exactly the character Windows' resolved path
    REM actually contains at that position. No escaping ambiguity, no
    REM cross-version difference, and no working-directory side effect.
    call npx playwright test "%SCRIPT_FOLDER%\\%%~nxF" > "!LOG_FILE!" 2>&1

    set "MODULE_EXIT=!errorlevel!"

    echo.
    echo ==========================================
    echo Execution Output: %%~nF
    echo ==========================================
    echo.

    type "!LOG_FILE!"

    echo.
    echo ==========================================
    echo Module Result: %%~nF
    echo ==========================================

    if !MODULE_EXIT! neq 0 (
        echo [FAILED] %%~nF
    ) else (
        echo [PASSED] %%~nF
    )

    echo.

    REM ==========================================
    REM SAVE PLAYWRIGHT JSON RESULT
    REM ==========================================

    if exist "last-run.json" (

        copy /Y "last-run.json" "%RESULT_FOLDER%\%%~nF.json" >nul

        if exist "%RESULT_FOLDER%\%%~nF.json" (
            echo JSON result saved:
            echo %RESULT_FOLDER%\%%~nF.json
        ) else (
            echo WARNING: JSON result could not be copied.
        )

    ) else (

        echo WARNING: last-run.json was not found.

    )

    REM ==========================================
    REM PRESERVE EVIDENCE
    REM ==========================================

    echo.
    echo ==========================================
    echo Preserving Evidence: %%~nF
    echo ==========================================
    echo.

    if exist "test-results" (

        REM A file written right as the test process exits (e.g. a
        REM screenshot/trace captured during teardown) can still be mid-flush,
        REM or briefly locked by antivirus real-time scanning, for a moment
        REM after the process returns control here -- copying immediately can
        REM silently skip that one file. This pause, plus the copied-count
        REM check and one retry below, closes that gap instead of leaving
        REM evidence quietly incomplete.
        REM "timeout" needs a console/stdin to monitor, same as the pipe
        REM issue above -- confirmed via a live run to fail with the same
        REM "Input redirection is not supported" error, which a scheduled
        REM task (no console) would also hit. A loopback ping doesn't need
        REM a console at all: each of the 3 pings after the first takes
        REM about a second, so this sleeps roughly 2 seconds either way.
        ping -n 3 127.0.0.1 >nul

        xcopy "test-results\*" "!MODULE_EVIDENCE!\" /E /I /Y /C >nul

        REM Counted with a plain FOR /R loop rather than "dir | find" --
        REM piping between two processes needs a console/stdin handle to set
        REM up, which fails with "Input redirection is not supported" when
        REM this script runs with no console attached (confirmed via a live
        REM run in this exact non-interactive environment). A scheduled task
        REM can run the same way, so this avoids that failure mode entirely.
        set "SOURCE_COUNT=0"
        for /r "test-results" %%X in (*) do set /a SOURCE_COUNT+=1

        REM FOR /R's own root-path argument does not reliably resolve a
        REM delayed-expansion (!VAR!) value here -- confirmed via a live
        REM test: it silently found 0 files even though the exact same path,
        REM written as a literal or a plain %VAR%, found the real count.
        REM pushd-ing into the folder and scanning "." sidesteps needing to
        REM pass the path through a variable there at all.
        set "COPIED_COUNT=0"
        pushd "!MODULE_EVIDENCE!"
        for /r . %%X in (*) do set /a COPIED_COUNT+=1
        popd

        if !SOURCE_COUNT! gtr 0 if !COPIED_COUNT! lss !SOURCE_COUNT! (

            echo WARNING: Evidence copy incomplete ^(!COPIED_COUNT!/!SOURCE_COUNT! files^) -- retrying once...
            ping -n 4 127.0.0.1 >nul
            xcopy "test-results\*" "!MODULE_EVIDENCE!\" /E /I /Y /C >nul

            set "COPIED_COUNT=0"
            pushd "!MODULE_EVIDENCE!"
            for /r . %%X in (*) do set /a COPIED_COUNT+=1
            popd
        )

        echo Evidence preserved at:
        echo !MODULE_EVIDENCE! ^(!COPIED_COUNT!/!SOURCE_COUNT! files^)

    ) else (

        echo WARNING: test-results folder not found.

    )

    echo.
)

REM ==========================================
REM ALL MODULES COMPLETED
REM ==========================================

echo ==========================================
echo       ALL MODULES COMPLETED
echo ==========================================
echo.

REM ==========================================
REM GENERATE EXCEL REPORT
REM ==========================================

echo ==========================================
echo       GENERATING EXCEL REPORT
echo ==========================================
echo.

call node "reporting\generate-report.js"

set "REPORT_EXIT=!errorlevel!"

echo.

if !REPORT_EXIT! neq 0 (

    echo [FAILED] Excel report generation failed.

) else (

    echo [PASSED] Excel report generated successfully.

)

echo.

REM ==========================================
REM AUTOMATIC EMAIL
REM ==========================================

echo ==========================================
echo       AUTOMATIC EMAIL TRIGGER
echo ==========================================
echo.

REM Built from the CURRENT directory (set by "cd /d" at the top of this
REM script) rather than a second hardcoded path -- this is what lets email
REM keep working correctly with ONLY the cd line + TO_EMAIL/CC_EMAIL changed,
REM instead of needing a second, easy-to-miss path edit buried in the
REM PowerShell command below.
set "REPORT_GLOB=%CD%\%REPORT_FOLDER%\*_Automation_Report_*.xlsx"
set "SUMMARY_JSON=%CD%\%RESULT_FOLDER%\email-summary.json"

if !REPORT_EXIT! neq 0 (

    echo [SKIPPED] Email not sent because Excel report generation failed.

) else (

    REM The actual email logic lives in reporting\send-email.ps1, not inline
    REM here -- an inline multi-line "powershell -Command ^ ..." block was
    REM confirmed (via a live run) to intermittently fail with cmd.exe's own
    REM ") was unexpected at this time." error, because several of that
    REM PowerShell code's OWN closing parentheses (CreateItem(0), etc.) sit
    REM inside this outer "( ... )" cmd block, which confuses cmd's parser.
    REM Calling a real .ps1 file as one flat command line has no such issue.
    powershell -NoProfile -ExecutionPolicy Bypass -File "reporting\send-email.ps1" -ReportGlob "%REPORT_GLOB%" -ToEmail "%TO_EMAIL%" -CcEmail "%CC_EMAIL%" -SummaryJsonPath "%SUMMARY_JSON%" -TeamName "%TEAM_NAME%"

)

echo.
echo ==========================================
echo       AUTO REPORTING COMPLETED
echo ==========================================
echo.

echo Report folder:
echo %REPORT_FOLDER%

echo.

echo Evidence folder:
echo %EVIDENCE_FOLDER%

echo.

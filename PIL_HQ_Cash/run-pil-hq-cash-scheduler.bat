@echo off
setlocal enabledelayedexpansion

rem ============================================================
rem  PIL HQ Cash Application - Scheduled Test Run
rem
rem  Runs the full Playwright suite headlessly, then generates
rem  the Excel execution report (execution-results\Pass and
rem  execution-results\Fail). Designed to be triggered by
rem  Windows Task Scheduler; all output goes to a timestamped
rem  log file since no one is watching the console.
rem
rem  Requires a captured sign-in session (run "npm run auth:login"
rem  interactively once beforehand) - the app uses Microsoft SSO,
rem  which cannot be driven headlessly.
rem ============================================================

cd /d "%~dp0"

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set TIMESTAMP=%%i

if not exist "execution-results" mkdir "execution-results"
set LOG_FILE=execution-results\scheduler-run-%TIMESTAMP%.log

echo ============================================================ > "%LOG_FILE%"
echo PIL HQ Cash Application - Scheduled run started %DATE% %TIME% >> "%LOG_FILE%"
echo ============================================================ >> "%LOG_FILE%"

if not exist "testContexts\storageState.json" (
    echo WARNING: No captured session found at testContexts\storageState.json. >> "%LOG_FILE%"
    echo Authenticated test suites will fail until "npm run auth:login" is run once interactively. >> "%LOG_FILE%"
    echo. >> "%LOG_FILE%"
)

echo --- Running Playwright test suite --- >> "%LOG_FILE%"
call npm test >> "%LOG_FILE%" 2>&1
set TEST_EXIT_CODE=%ERRORLEVEL%
echo Playwright exit code: %TEST_EXIT_CODE% >> "%LOG_FILE%"
echo. >> "%LOG_FILE%"

echo --- Generating Excel report --- >> "%LOG_FILE%"
call npm run report:excel >> "%LOG_FILE%" 2>&1
set REPORT_EXIT_CODE=%ERRORLEVEL%
echo Report generation exit code: %REPORT_EXIT_CODE% >> "%LOG_FILE%"
echo. >> "%LOG_FILE%"

echo ============================================================ >> "%LOG_FILE%"
echo Scheduled run finished %DATE% %TIME% >> "%LOG_FILE%"
echo ============================================================ >> "%LOG_FILE%"

endlocal & exit /b %TEST_EXIT_CODE%

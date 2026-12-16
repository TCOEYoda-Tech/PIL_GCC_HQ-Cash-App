@echo off
rem ============================================================
rem  PIL HQ Cash Application - Generic Scheduler Entry Point
rem
rem  Every Windows Scheduled Task's Action calls THIS one file,
rem  parameterized by arguments — there is no per-job .bat file.
rem  All real logic lives in scheduler\executionEngine.js.
rem
rem  Usage:
rem    run-scheduler-job.bat --schedule daily-smoke
rem    run-scheduler-job.bat --group regression
rem    run-scheduler-job.bat --spec tests\settings.spec.js
rem    run-scheduler-job.bat --grep "TC_DASH_001"
rem ============================================================
setlocal

cd /d "%~dp0"
node "%~dp0scheduler\executionEngine.js" %*
set EXITCODE=%ERRORLEVEL%

endlocal & exit /b %EXITCODE%

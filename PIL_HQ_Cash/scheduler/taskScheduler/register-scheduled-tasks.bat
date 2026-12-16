@echo off
rem ============================================================
rem  Registers every generated Windows Scheduled Task.
rem
rem  NOT run automatically as part of building this project —
rem  review the XML files in scheduler\taskScheduler\generated\
rem  first (regenerate them with generateTaskDefinitions.js after
rem  any scheduler-config.json change), then run this yourself
rem  from an elevated (Administrator) command prompt.
rem ============================================================
setlocal enabledelayedexpansion

cd /d "%~dp0generated"

set FOUND=0
for %%f in (*.xml) do set FOUND=1

if "%FOUND%"=="0" (
    echo No generated task definitions found in %cd%.
    echo Run this first, from the project root:
    echo   node scheduler\taskScheduler\generateTaskDefinitions.js
    exit /b 1
)

for %%f in (*.xml) do (
    echo Registering task PIL_HQ_Cash\%%~nf from %%f ...
    schtasks /create /tn "PIL_HQ_Cash\%%~nf" /xml "%%f" /f
)

echo.
echo Done. View registered tasks with:
echo   schtasks /query /fo LIST /tn "PIL_HQ_Cash"
echo.
echo To remove a task later:
echo   schtasks /delete /tn "PIL_HQ_Cash\<task-name>" /f

endlocal

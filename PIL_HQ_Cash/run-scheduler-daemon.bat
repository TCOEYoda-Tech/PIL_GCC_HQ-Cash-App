@echo off
rem ============================================================
rem  Long-running daemon for cron-string schedules only. Daily/
rem  weekly/monthly/once schedules do NOT need this — they run as
rem  native Windows Scheduled Tasks (see run-scheduler-job.bat).
rem
rem  Intended to be launched by an "At startup" Windows Scheduled
rem  Task (scheduler\taskScheduler\generated\cron-daemon-at-startup.xml,
rem  generated only if a cron-type schedule is enabled) so it comes
rem  back up automatically after every reboot.
rem ============================================================
setlocal

cd /d "%~dp0"
node "%~dp0scheduler\cronDaemon.js"

endlocal & exit /b %ERRORLEVEL%

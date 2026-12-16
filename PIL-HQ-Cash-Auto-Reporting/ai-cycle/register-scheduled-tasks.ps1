<#
.SYNOPSIS
  Registers the two scheduled tasks the Manless Testing cycle still needs
  (the daily V1 run, "GCC-HQ-CASH", already exists and is untouched by
  this script):

    - "HQ Cash Hourly Teams Alert"  Mon-Fri 10:00-19:00, hourly
    - "HQ Cash End of Day V1 Merge" Mon-Fri 19:00

.NOTES
  Not run automatically by anything in this repo -- run it yourself, once,
  in a normal (non-admin) Windows PowerShell window, when you're ready.
  Safe to re-run: -Force replaces an existing task of the same name rather
  than erroring.

  AllowStartIfOnBatteries / DontStopIfGoingOnBatteries matter: confirmed
  live in the PIL Declaration rollout that, without them, scheduled tasks
  silently skip their run time whenever the laptop happens to be on
  battery at that moment.
#>

$e = 'C:\Playwright\PIL-HQ-Cash-Auto-Reporting'
$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)

# Hourly Teams alert, Mon-Fri 10:00-19:00
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$e\ai-cycle\teams-alert.ps1`"" -WorkingDirectory $e
$t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At 10:00
$t.Repetition = (New-ScheduledTaskTrigger -Once -At 10:00 -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 9 -Minutes 1)).Repetition
Register-ScheduledTask -TaskName 'HQ Cash Hourly Teams Alert' -Action $a -Trigger $t -Settings $s -Force

# End-of-day merge, Mon-Fri 19:00
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$e\ai-cycle\end-of-day.ps1`"" -WorkingDirectory $e
$t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At 19:00
Register-ScheduledTask -TaskName 'HQ Cash End of Day V1 Merge' -Action $a -Trigger $t -Settings $s -Force

Write-Host "Registered. Check with:"
Write-Host "  Get-ScheduledTask -TaskName 'HQ Cash Hourly Teams Alert', 'HQ Cash End of Day V1 Merge' | Select-Object TaskName, State"

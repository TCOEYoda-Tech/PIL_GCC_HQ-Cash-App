<#
.SYNOPSIS
  Hourly (10:00-19:00, Mon-Fri once scheduled): reads SharePoint Change
  Notes (synced locally via OneDrive) for the "DEV discussion-HQ Cash"
  Teams chat, and emails any messages not already alerted on -- or a
  short "no new Teams messages" email when there's nothing new.

.NOTES
  This script only READS Change Notes and SENDS an email -- it never
  posts to Teams, never touches SharePoint, and never runs any test.
  Deciding what to do about a new message (explore / verify / write V2
  checks) happens afterwards, interactively, when you tell Claude Code
  "check changes" -- see ai-cycle\README.md.

  Each Teams message becomes one timestamped .txt file in Change Notes
  (yyyy-MM-dd_HHmmss.txt), so lexical sort on the filename is chronological
  order -- no need to parse the "Time:" line inside each file just to order
  them.
#>
. (Join-Path $PSScriptRoot 'config.ps1')

function Get-ProcessedFileSet {
    # The leading "," on every return below is required, not decorative:
    # PowerShell unrolls an IEnumerable return value onto the pipeline, and
    # an EMPTY HashSet unrolls to nothing at all -- confirmed live (in the
    # AZ-RDU build of this same script) that `$processed = Get-ProcessedFileSet`
    # then silently became $null on the very first run (no state file yet),
    # crashing the next line's `$processed.Contains(...)` with "cannot call
    # a method on a null-valued expression". The comma forces it to stay
    # one object. This exact bug was latent here too (never triggered only
    # because this app's Change Notes folder was never found locally yet).
    if (Test-Path $TeamsAlertStateFile) {
        try {
            $raw = Get-Content $TeamsAlertStateFile -Raw -Encoding UTF8 | ConvertFrom-Json
            return ,[System.Collections.Generic.HashSet[string]]::new([string[]]$raw.processedFiles)
        } catch {
            Write-AiCycleLog 'teams-alert.log' "State file unreadable ($($_.Exception.Message)) -- treating as empty."
        }
    }
    return ,[System.Collections.Generic.HashSet[string]]::new()
}

function Save-ProcessedFileSet($set) {
    $json = @{ processedFiles = @($set) } | ConvertTo-Json
    Set-ContentNoBom -Path $TeamsAlertStateFile -Content $json
}

function Send-AlertEmail {
    param(
        [Parameter(Mandatory = $true)][string]$Subject,
        [Parameter(Mandatory = $true)][string]$HtmlBody
    )
    try {
        $outlook = New-Object -ComObject Outlook.Application
        $mail = $outlook.CreateItem(0)
        $mail.To = $ToEmail
        $mail.CC = $CcEmail
        $mail.Subject = $Subject
        $mail.HTMLBody = $HtmlBody
        $mail.Send()
        Write-AiCycleLog 'teams-alert.log' "Email sent: $Subject"
    } catch {
        Write-AiCycleLog 'teams-alert.log' "Email FAILED: $($_.Exception.Message)"
    }
}

function HtmlEncode($text) {
    return [System.Web.HttpUtility]::HtmlEncode($text)
}
Add-Type -AssemblyName System.Web

if (-not (Test-Path $ChangeNotesFolder)) {
    Write-AiCycleLog 'teams-alert.log' "Change Notes folder not found at: $ChangeNotesFolder"
    Write-AiCycleLog 'teams-alert.log' 'Power Automate flow and/or the OneDrive shortcut are not set up yet -- see ai-cycle\README.md.'
    exit 0
}

$processed = Get-ProcessedFileSet
$allFiles = Get-ChildItem -Path $ChangeNotesFolder -Filter '*.txt' | Sort-Object Name
$newFiles = $allFiles | Where-Object { -not $processed.Contains($_.Name) }

$subjectDate = Get-Date -Format 'dd-MMM HH:mm'

if ($newFiles.Count -eq 0) {
    $body = "<html><body style='font-family:Calibri,Arial,sans-serif; font-size:14px;'>" +
        "<p>Hi,</p><p>No new Teams messages in <b>DEV discussion-HQ Cash</b> since the last check ($subjectDate).</p>" +
        "<p style='color:#7f8c8d;'>Automatic alert (ai-cycle\teams-alert.ps1) -- no tests were run.</p></body></html>"
    Send-AlertEmail -Subject "HQ Cash - no new Teams messages ($subjectDate)" -HtmlBody $body
    Write-AiCycleLog 'teams-alert.log' 'No new Change Notes files.'
    exit 0
}

$rows = ''
foreach ($file in $newFiles) {
    $lines = Get-Content $file.FullName -Encoding UTF8
    $from = ($lines | Where-Object { $_ -like 'From: *' } | Select-Object -First 1) -replace '^From: ', ''
    $time = ($lines | Where-Object { $_ -like 'Time: *' } | Select-Object -First 1) -replace '^Time: ', ''
    $messageLineIndex = ($lines | Select-String -Pattern '^Message: ').LineNumber
    $messageText =
        if ($messageLineIndex) {
            ($lines[($messageLineIndex[0] - 1)..($lines.Count - 1)] -join "`n") -replace '^Message: ', ''
        } else {
            ($lines -join "`n")
        }

    $rows += "<tr>" +
        "<td style='padding:8px 10px; border-bottom:1px solid #eee; white-space:nowrap;'>$(HtmlEncode $time)</td>" +
        "<td style='padding:8px 10px; border-bottom:1px solid #eee; white-space:nowrap;'><b>$(HtmlEncode $from)</b></td>" +
        "<td style='padding:8px 10px; border-bottom:1px solid #eee;'>$(HtmlEncode $messageText)</td>" +
        "</tr>"
}

$htmlBody = @"
<html><body style="font-family:Calibri,Arial,sans-serif; font-size:14px; color:#1a1a1a;">
<p>Hi,</p>
<p><b>$($newFiles.Count) new message(s)</b> in the Teams group chat <b>DEV discussion-HQ Cash</b> since the last check.
Open VS Code and ask Claude Code to <b>"check changes"</b> -- it will apply the message rule (Hint / Exact change /
Bug fix / Bug list / No change), explore and verify against the live app, write V2 checks, and run them without
emailing first.</p>
<table style="border-collapse:collapse; width:100%; font-size:13px;">
<tr style="background:#1F3864; color:#fff;">
<th style="padding:8px 10px; text-align:left;">Time</th>
<th style="padding:8px 10px; text-align:left;">From</th>
<th style="padding:8px 10px; text-align:left;">Message</th>
</tr>
$rows
</table>
<p style="margin-top:16px; color:#7f8c8d;">Images/attachments in Teams are not saved by the flow -- if a message
refers to one (e.g. a bug list), ask for its text or Excel file.<br>
Automatic alert (ai-cycle\teams-alert.ps1) -- no tests were run.</p>
</body></html>
"@

Send-AlertEmail -Subject "HQ Cash - $($newFiles.Count) new Teams message(s) ($subjectDate)" -HtmlBody $htmlBody

foreach ($file in $newFiles) { $processed.Add($file.Name) | Out-Null }
Save-ProcessedFileSet $processed
Write-AiCycleLog 'teams-alert.log' "Alerted on $($newFiles.Count) new file(s): $($newFiles.Name -join ', ')"

<#
.SYNOPSIS
  Sends the latest automation Excel report via Outlook, with an HTML
  execution-summary body (not just a plain-text note).

.NOTES
  This logic used to live inline inside run-all-modules-scheduler.bat as a
  multi-line "powershell -Command ^ ..." block. cmd.exe's parser gets
  confused by literal ")" characters appearing anywhere inside an outer
  "( ... )" block -- even ones sitting inside a quoted string -- and this
  PowerShell code has several (CreateItem(0), (Get-Date -Format '...'),
  .Add($report.FullName), etc.). That produced an intermittent
  ") was unexpected at this time." error from cmd.exe itself (not
  PowerShell), confirmed via a live reproduction. Moving the logic into its
  own .ps1 file means cmd.exe only ever sees a single flat command line to
  invoke it -- no embedded parentheses for its parser to trip over.

  The HTML body's counts and per-row detail come from
  scheduler-results\email-summary.json, written by
  reporting\generate-report.js -- that is the one place deciding what
  Passed/Failed/Pending/Aborted mean (one row per individual test case,
  not per module -- a module with 10 passing and 2 failing checks must
  show as 10 Passed rows and 2 Failed rows, not one "failed" row that
  hides the 10 that actually passed), so this script only has to render
  what it's given, not re-derive it from raw Playwright JSON.
#>
param(
    [Parameter(Mandatory = $true)][string]$ReportGlob,
    [Parameter(Mandatory = $true)][string]$ToEmail,
    [Parameter(Mandatory = $true)][string]$CcEmail,
    [Parameter(Mandatory = $true)][string]$SummaryJsonPath,
    [string]$TeamName = "Automation Team"
)

$report = Get-ChildItem $ReportGlob | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if (-not $report) {
    Write-Host "[FAILED] Automation Excel report not found. Email was not sent."
    exit 1
}

if (-not (Test-Path $SummaryJsonPath)) {
    Write-Host "[FAILED] Email summary not found at $SummaryJsonPath. Email was not sent."
    exit 1
}

# -Encoding UTF8 is required here: PowerShell 5.1's Get-Content, without an
# explicit encoding, misreads UTF-8 multi-byte characters as separate
# Latin-1 bytes (confirmed live -- an em-dash in a module name came through
# as literal mangled garbage in the email instead of the actual character).
$summary = Get-Content $SummaryJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json

function HtmlEncode($text) {
    return [System.Web.HttpUtility]::HtmlEncode($text)
}
Add-Type -AssemblyName System.Web

$statusColors = @{
    Passed  = @{ bg = "#eafaf1"; fg = "#1e8449" }
    Failed  = @{ bg = "#fdecea"; fg = "#c0392b" }
    Pending = @{ bg = "#fef9e7"; fg = "#b7950b" }
    Aborted = @{ bg = "#f4f4f4"; fg = "#7f8c8d" }
    "Known Defect" = @{ bg = "#f5eef8"; fg = "#7d3c98" }
}

function SummaryPill($label, $count, $colors) {
    return "<td style=`"background:$($colors.bg); border-radius:6px; padding:12px 22px; text-align:center;`">" +
        "<div style=`"color:$($colors.fg); font-weight:bold; font-size:13px; letter-spacing:0.3px;`">$label</div>" +
        "<div style=`"color:#1a1a1a; font-size:22px; font-weight:bold; margin-top:4px;`">$count</div></td>"
}

$pills =
    (SummaryPill "Failed"  $summary.counts.failed  $statusColors.Failed) +
    (SummaryPill "Aborted" $summary.counts.aborted $statusColors.Aborted) +
    $(if ([int]$summary.counts.pending -gt 0) { SummaryPill "Pending" $summary.counts.pending $statusColors.Pending } else { "" }) +
    (SummaryPill "Known Defect" ([int]$summary.counts.knownDefects) $statusColors["Known Defect"]) +
    (SummaryPill "Passed"  $summary.counts.passed  $statusColors.Passed) +
    (SummaryPill "Total"   $summary.counts.total   @{ bg = "#f4f4f4"; fg = "#1a1a1a" })

$rows = ""
foreach ($module in $summary.modules) {
    $colors = $statusColors[$module.status]
    if (-not $colors) { $colors = @{ bg = "#f4f4f4"; fg = "#1a1a1a" } }
    $rows += "<tr>" +
        "<td style=`"padding:8px 10px; border-bottom:1px solid #eee;`">$(HtmlEncode $module.name)</td>" +
        "<td style=`"padding:8px 10px; border-bottom:1px solid #eee; color:$($colors.fg); font-weight:bold;`">$($module.status.ToLower())</td>" +
        "<td style=`"padding:8px 10px; border-bottom:1px solid #eee;`">$(HtmlEncode $module.remarks)</td>" +
        "</tr>"
}

# Optional per-action-point roll-up (generate-standalone-report.js writes
# "actionPoints" when the run carries AP-NN checks).
$apSection = ""
if ($summary.PSObject.Properties.Name -contains "actionPoints" -and $summary.actionPoints) {
    $apRows = ""
    foreach ($ap in $summary.actionPoints) {
        $c = $statusColors[$ap.status]
        if (-not $c) { $c = @{ bg = "#f4f4f4"; fg = "#1a1a1a" } }
        $label = if ($ap.status -eq "Known Defect") { "not delivered" } else { $ap.status.ToLower() }
        $apRows += "<tr>" +
            "<td style=`"padding:8px 10px; border-bottom:1px solid #eee;`">$(HtmlEncode $ap.name)</td>" +
            "<td style=`"padding:8px 10px; border-bottom:1px solid #eee; color:$($c.fg); font-weight:bold;`">$label</td>" +
            "<td style=`"padding:8px 10px; border-bottom:1px solid #eee;`">$(HtmlEncode $ap.remarks)</td>" +
            "</tr>"
    }
    $apSection = "<h3 style=`"margin-top:24px; margin-bottom:10px;`">Action Points (AR Cash Application, 27 Oct 2026)</h3>" +
        "<table style=`"border-collapse:collapse; width:100%; font-size:13px;`">" +
        "<tr style=`"background:#1F3864; color:#fff;`"><th style=`"padding:8px 10px; text-align:left;`">Action Point</th>" +
        "<th style=`"padding:8px 10px; text-align:left;`">Status</th><th style=`"padding:8px 10px; text-align:left;`">Remarks</th></tr>" +
        $apRows + "</table>"
}

$htmlBody = @"
<html><body style="font-family:Calibri,Arial,sans-serif; font-size:14px; color:#1a1a1a;">
<p>Dear Team,</p>
<p><b>Report Date:</b> $(Get-Date -Format "dd MMM yyyy")</p>
<p>Please find below the latest execution results for <b>$(HtmlEncode $summary.appName)</b>.</p>
<h3 style="margin-bottom:10px;">Execution Summary</h3>
<table style="border-collapse:separate; border-spacing:10px 0;"><tr>$pills</tr></table>
$apSection
<h3 style="margin-top:24px; margin-bottom:10px;">Execution Details</h3>
<table style="border-collapse:collapse; width:100%; font-size:13px;">
<tr style="background:#1F3864; color:#fff;">
<th style="padding:8px 10px; text-align:left;">Process Name</th>
<th style="padding:8px 10px; text-align:left;">Status</th>
<th style="padding:8px 10px; text-align:left;">Remarks</th>
</tr>
$rows
</table>
<p style="margin-top:22px;">Best regards,<br><b>$(HtmlEncode $TeamName)</b></p>
</body></html>
"@

try {
    $outlook = New-Object -ComObject Outlook.Application
    $mail = $outlook.CreateItem(0)
    $mail.To = $ToEmail
    $mail.CC = $CcEmail
    $mail.Subject = "Automation Execution Report - " + (Get-Date -Format "dd MMM yyyy")
    # Exchange rejects large attachments (the 2026-10-19 report was 351 MB and
    # the email never arrived). Above the limit, send the summary anyway and
    # point to the report on disk instead of attaching it.
    $maxAttachMB = 20
    $reportMB = [math]::Round($report.Length / 1MB, 1)
    if ($reportMB -gt $maxAttachMB) {
        $note = "<p style=`"color:#9a3412;`"><b>Report not attached</b> - it is $reportMB MB (limit $maxAttachMB MB). Open it at: $(HtmlEncode $report.FullName)</p>"
        $mail.HTMLBody = $htmlBody -replace '</body>', ($note + '</body>')
        Write-Host "[WARNING] Report is $reportMB MB - sending without the attachment."
    } else {
        $mail.HTMLBody = $htmlBody
        # $null = swallows Attachments.Add()'s own return value (the new Attachment
        # object) -- left unsuppressed, PowerShell auto-prints it as noisy default
        # object-dump output to the console (confirmed via a live run).
        $null = $mail.Attachments.Add($report.FullName)
    }

    # Capture these BEFORE Send() -- confirmed via a live run that reading
    # $mail.To / $mail.CC back off the COM object AFTER Send() returns empty
    # strings (the item appears to be reset/detached once handed off to
    # Outlook's send pipeline), which made a genuinely successful send look
    # like it had gone out with no recipients.
    $sentTo = $mail.To
    $sentCc = $mail.CC
    $mail.Send()
    Write-Host "[PASSED] Automatic email sent successfully."
    Write-Host ("To: " + $sentTo)
    Write-Host ("CC: " + $sentCc)
    Write-Host ("Attachment: " + $report.FullName)
} catch {
    Write-Host ("[FAILED] Automatic email sending failed: " + $_.Exception.Message)
    exit 1
}

<#
.SYNOPSIS
  Runs every spec under "PIL HQ Cash V2 Workspace\Js script V2", builds
  the Excel report, and -- unless -NoEmail is passed -- sends the V2
  verification email.

.NOTES
  Always run with -NoEmail first (the default here requires you to pass
  it explicitly -- there is no silent "send" path). Re-read Change Notes
  and confirm the results are right before running again without
  -NoEmail. This mirrors the PIL Declaration guide's rule: "Emails only
  after verification."

.EXAMPLE
  # Test run, no email, nothing copied to SharePoint
  powershell -ExecutionPolicy Bypass -File "ai-cycle\run-v2.ps1" -NoEmail

.EXAMPLE
  # Same, but actually sends the V2 email once you've checked the results
  powershell -ExecutionPolicy Bypass -File "ai-cycle\run-v2.ps1"
#>
param(
    [switch]$NoEmail,
    [string]$ToEmailOverride,
    [string]$CcEmailOverride
)
. (Join-Path $PSScriptRoot 'config.ps1')

if (-not (Test-Path $V2WorkspaceRoot)) {
    Write-AiCycleLog 'run-v2.log' "V2 workspace not found at $V2WorkspaceRoot -- run setup-v2-workspace.ps1 first."
    exit 1
}

$v2ScriptFolder = Join-Path $V2WorkspaceRoot 'Js script V2'
$specs = Get-ChildItem -Path $v2ScriptFolder -Filter '*.spec.js' -ErrorAction SilentlyContinue
if (-not $specs -or $specs.Count -eq 0) {
    Write-AiCycleLog 'run-v2.log' 'No V2 specs to run (Js script V2 is empty) -- nothing to do.'
    exit 0
}

Push-Location $V2WorkspaceRoot
try {
    Write-AiCycleLog 'run-v2.log' "Running $($specs.Count) V2 spec(s): $($specs.Name -join ', ')"

    if (Test-Path 'test-results') { Remove-Item 'test-results' -Recurse -Force }
    if (Test-Path 'last-run.json') { Remove-Item 'last-run.json' -Force }

    # generate-report.js reads every *.json already sitting in
    # scheduler-results\ (one per "module") -- the same convention
    # run-all-modules-scheduler.bat uses, copying each module's last-run.json
    # there right after it finishes (see that file's "SAVE PLAYWRIGHT JSON
    # RESULT" section). V2 runs every spec in one invocation rather than one
    # module at a time, so there is exactly one last-run.json to copy in,
    # not one per file.
    if (-not (Test-Path 'scheduler-results')) { New-Item -ItemType Directory -Path 'scheduler-results' -Force | Out-Null }
    Remove-Item 'scheduler-results\*.json' -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path 'automation-reports')) { New-Item -ItemType Directory -Path 'automation-reports' -Force | Out-Null }

    # No --reporter override: the config's own reporter array (list, html,
    # json) must all run, since the json one is what writes last-run.json --
    # confirmed live that passing --reporter=list here replaces the
    # configured reporters entirely instead of adding to them, silently
    # skipping the JSON output this script depends on next.
    npx playwright test 'Js script V2' 2>&1 | Where-Object { $_ } | ForEach-Object { Write-AiCycleLog 'run-v2.log' $_ }
    $testExitCode = $LASTEXITCODE

    if (Test-Path 'last-run.json') {
        Copy-Item 'last-run.json' 'scheduler-results\V2-enhancements.json' -Force
        Write-AiCycleLog 'run-v2.log' 'JSON result saved: scheduler-results\V2-enhancements.json'
    } else {
        Write-AiCycleLog 'run-v2.log' 'WARNING: last-run.json was not found -- generate-report.js will have nothing to read.'
    }

    # Same convention as run-all-modules-scheduler.bat's "PRESERVE EVIDENCE"
    # step: test-results\ (screenshots/traces/videos) must land under
    # scheduler-results\evidence\<name>\ for generate-report.js to count and
    # link them. One "module" bucket here since V2 runs every spec together.
    if (Test-Path 'test-results') {
        $evidenceFolder = 'scheduler-results\evidence\V2-enhancements'
        if (Test-Path $evidenceFolder) { Remove-Item $evidenceFolder -Recurse -Force }
        New-Item -ItemType Directory -Path $evidenceFolder -Force | Out-Null
        Start-Sleep -Seconds 2
        Copy-Item 'test-results\*' $evidenceFolder -Recurse -Force
        Write-AiCycleLog 'run-v2.log' "Evidence copied to $evidenceFolder"
    }

    Write-AiCycleLog 'run-v2.log' 'Generating V2 Excel report...'
    node reporting\generate-report.js 2>&1 | Where-Object { $_ } | ForEach-Object { Write-AiCycleLog 'run-v2.log' $_ }

    $summaryJsonPath = 'scheduler-results\email-summary.json'
    if (-not (Test-Path $summaryJsonPath)) {
        Write-AiCycleLog 'run-v2.log' 'email-summary.json was not produced -- check the generate-report.js output above.'
        exit 1
    }

    if ($NoEmail) {
        $summary = Get-Content $summaryJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $countsLine = "{0} passed, {1} failed, {2} pending, {3} aborted, {4} total." -f $summary.counts.passed, $summary.counts.failed, $summary.counts.pending, $summary.counts.aborted, $summary.counts.total
        Write-AiCycleLog 'run-v2.log' "TEST MODE (-NoEmail): $countsLine Review automation-reports\ and the screenshots, then re-run WITHOUT -NoEmail once correct."
    } else {
        $to = if ($ToEmailOverride) { $ToEmailOverride } else { $ToEmail }
        $cc = if ($CcEmailOverride) { $CcEmailOverride } else { $CcEmail }
        powershell -ExecutionPolicy Bypass -File 'reporting\send-email.ps1' `
            -ReportGlob 'automation-reports\*.xlsx' -ToEmail $to -CcEmail $cc `
            -SummaryJsonPath $summaryJsonPath -TeamName $TeamName
        Write-AiCycleLog 'run-v2.log' 'V2 email sent.'
    }

    exit $testExitCode
} finally {
    Pop-Location
}

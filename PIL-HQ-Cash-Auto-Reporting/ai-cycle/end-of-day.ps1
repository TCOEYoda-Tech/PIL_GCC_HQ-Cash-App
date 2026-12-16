<#
.SYNOPSIS
  19:00 Mon-Fri: V1 (today) = V1 (yesterday) + today's verified V2.
  Copies every spec from "PIL HQ Cash V2 Workspace\Js script V2" into this
  engine's "Modules script" (so tomorrow's 09:30 run includes it), logs
  what was added, snapshots the new V1 state, then clears "Js script V2"
  for the next cycle.

.NOTES
  Only ever ADDS files -- never overwrites an existing V1 spec. A V2
  script's filename must not collide with a V1 one; this script refuses
  the merge (logs it, copies nothing) rather than silently overwrite a
  real V1 test. Rename the V2 file and re-run if that happens.

  Sends no email (same as the guide) -- the V2 email already went out
  earlier via run-v2.ps1, once you confirmed the results.
#>
. (Join-Path $PSScriptRoot 'config.ps1')

$v2ScriptFolder = Join-Path $V2WorkspaceRoot 'Js script V2'
$v1ScriptFolder = Join-Path $EngineRoot 'Modules script'

if (-not (Test-Path $v2ScriptFolder)) {
    Write-AiCycleLog 'end-of-day.log' 'No V2 workspace / "Js script V2" folder -- nothing to merge.'
    exit 0
}

$v2Specs = Get-ChildItem -Path $v2ScriptFolder -Filter '*.spec.js' -ErrorAction SilentlyContinue
if (-not $v2Specs -or $v2Specs.Count -eq 0) {
    Write-AiCycleLog 'end-of-day.log' 'No verified V2 scripts waiting -- nothing to merge today.'
    exit 0
}

$merged = @()
$collisions = @()
foreach ($spec in $v2Specs) {
    $destination = Join-Path $v1ScriptFolder $spec.Name
    if (Test-Path $destination) {
        $collisions += $spec.Name
        continue
    }
    Copy-Item $spec.FullName $destination
    $merged += $spec.Name
}

if ($collisions.Count -gt 0) {
    Write-AiCycleLog 'end-of-day.log' "REFUSED to overwrite existing V1 file(s), copied nothing for: $($collisions -join ', ') -- rename the V2 file and re-run."
}

if ($merged.Count -eq 0) {
    Write-AiCycleLog 'end-of-day.log' 'Nothing merged this cycle.'
    exit 0
}

$logEntry = "## $(Get-Date -Format 'yyyy-MM-dd')`n" + (($merged | ForEach-Object { "- $_" }) -join "`n") + "`n`n"
Add-ContentNoBom -Path $V1MaintenanceLog -Content $logEntry

& (Join-Path $PSScriptRoot 'version-v1.ps1') -AddedFiles $merged

foreach ($name in $merged) {
    Remove-Item (Join-Path $v2ScriptFolder $name) -Force
}

Write-AiCycleLog 'end-of-day.log' "Merged $($merged.Count) script(s) into V1: $($merged -join ', ')"

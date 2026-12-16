<#
.SYNOPSIS
  Snapshots the current "Modules script" (V1) into
  "V1 Versions\Daily\V1_<date>\", with a VERSION.md noting what changed
  since the previous snapshot. Called by end-of-day.ps1 after a merge, but
  safe to run by hand any time you want a dated copy of V1 as it stands.

.NOTES
  Kept local (under this engine folder) rather than written to SharePoint,
  since no SharePoint "V1 Versions" path has been confirmed for HQ Cash
  yet (only Change Notes was). Once that SharePoint structure exists,
  point $V1VersionsFolder at the synced OneDrive path instead -- the rest
  of this script does not need to change.
#>
param(
    [string[]]$AddedFiles = @()
)
. (Join-Path $PSScriptRoot 'config.ps1')

$dateStamp = Get-Date -Format 'yyyy-MM-dd'
$versionFolder = Join-Path $V1VersionsFolder "V1_$dateStamp"

if (Test-Path $versionFolder) {
    Write-AiCycleLog 'version-v1.log' "V1_$dateStamp already exists -- overwriting with today's current state."
    Remove-Item $versionFolder -Recurse -Force
}
New-Item -ItemType Directory -Path $versionFolder -Force | Out-Null

$sourceScripts = Join-Path $EngineRoot 'Modules script'
Copy-Item (Join-Path $sourceScripts '*.spec.js') $versionFolder -Force

$previousVersions = Get-ChildItem $V1VersionsFolder -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -ne "V1_$dateStamp" } | Sort-Object Name -Descending
$previousVersionName = if ($previousVersions) { $previousVersions[0].Name } else { '(none -- first snapshot)' }

$addedList = if ($AddedFiles.Count -gt 0) { ($AddedFiles | ForEach-Object { "- $_" }) -join "`n" } else { '(no new files this cycle)' }

$versionMd = @"
# V1_$dateStamp

Previous version: $previousVersionName

## Added this cycle
$addedList

## Script count
$((Get-ChildItem $versionFolder -Filter '*.spec.js').Count) spec files.
"@
Set-ContentNoBom -Path (Join-Path $versionFolder 'VERSION.md') -Content $versionMd

Write-AiCycleLog 'version-v1.log' "Saved V1_$dateStamp ($((Get-ChildItem $versionFolder -Filter '*.spec.js').Count) files)."

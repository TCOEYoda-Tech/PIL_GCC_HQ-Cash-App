<#
.SYNOPSIS
  Shared settings for every ai-cycle script (teams-alert, run-v2,
  version-v1, end-of-day). Dot-source this at the top of each one instead
  of repeating these paths/addresses in every file.

.NOTES
  $ChangeNotesFolder is the one setting that depends on something outside
  this repo: it only exists once the Power Automate flow "Teams -> DEV
  discussion-HQ Cash -> SharePoint Change Notes" is built AND the
  PIL_HQ_Cash SharePoint folder is added as a OneDrive shortcut on this
  laptop (Settings 3 and 2 in the PIL Declaration Manless Testing guide,
  section 4-5). Until both exist, teams-alert.ps1 logs a clear warning
  instead of silently finding nothing.
#>

$Global:AiCycleRoot = $PSScriptRoot
$Global:EngineRoot = Split-Path -Parent $AiCycleRoot
$Global:V2WorkspaceRoot = 'C:\Playwright\PIL HQ Cash V2 Workspace'
$Global:LogsFolder = Join-Path $EngineRoot 'logs'

# Update this once the OneDrive shortcut (see note above) is in place --
# the real path will look like:
#   C:\Users\<you>\OneDrive - Yoda Technologies\Shortcuts\Yoda PowerApps Inventory - PIL_HQ_Cash\Change Notes
$Global:ChangeNotesFolder =
    "$env:USERPROFILE\OneDrive - Yoda Technologies\Shortcuts\Yoda PowerApps Inventory - PIL_HQ_Cash\Change Notes"

$Global:ToEmail = 'anupreethi.kb@yoda-tech.com'
$Global:CcEmail = 'anupreethi.kb@yoda-tech.com'
$Global:TeamName = 'Automation Team'

$Global:TeamsAlertStateFile = Join-Path $AiCycleRoot 'teams-alert-state.json'
$Global:V1MaintenanceLog = Join-Path $EngineRoot 'V1 Maintenance Log.md'
$Global:V1VersionsFolder = Join-Path $EngineRoot 'V1 Versions\Daily'

function Set-ContentNoBom {
    <#
    .SYNOPSIS
      Writes text as UTF-8 WITHOUT a byte-order mark. PowerShell 5.1's own
      -Encoding UTF8 always adds a BOM -- confirmed to make Node.js
      misread a JSON file's very first character (same problem the PIL
      Declaration guide's troubleshooting table already documents: "JSON
      unreadable by Node -> Write files as UTF-8 without BOM").
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    [System.IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding $false))
}

function Add-ContentNoBom {
    <# Same no-BOM rationale as Set-ContentNoBom, but appends. #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content
    )
    [System.IO.File]::AppendAllText($Path, $Content, (New-Object System.Text.UTF8Encoding $false))
}

function Write-AiCycleLog {
    param(
        [Parameter(Mandatory = $true)][string]$LogName,
        [Parameter(Mandatory = $true)][string]$Message
    )
    if (-not (Test-Path $LogsFolder)) {
        New-Item -ItemType Directory -Path $LogsFolder -Force | Out-Null
    }
    $line = "[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Add-Content -Path (Join-Path $LogsFolder $LogName) -Value $line -Encoding UTF8
    Write-Host $line
}

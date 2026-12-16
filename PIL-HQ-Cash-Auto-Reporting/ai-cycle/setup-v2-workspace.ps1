<#
.SYNOPSIS
  Creates (or refreshes) "PIL HQ Cash V2 Workspace" -- a separate copy of
  the login/helpers used for daytime V2 checks, so a V2 run never clashes
  with the 4-5 hour, once-daily V1 run's own test-results/scheduler-results
  (see run-all-modules-scheduler.bat in this folder).

.NOTES
  Safe to re-run any time V1's pages/testContexts/utils/testData change --
  it overwrites those folders in the workspace but never touches
  "Js script V2" (your in-progress V2 specs) or the workspace's own
  node_modules/test-results history.

  Never copies .env: it is created once per machine by hand (same
  convention as the engine folder) and must never reach SharePoint.
#>
. (Join-Path $PSScriptRoot 'config.ps1')

Write-AiCycleLog 'setup-v2-workspace.log' "Setting up V2 workspace at $V2WorkspaceRoot"

if (-not (Test-Path $V2WorkspaceRoot)) {
    New-Item -ItemType Directory -Path $V2WorkspaceRoot -Force | Out-Null
}

$foldersToSync = @('pages', 'testContexts', 'utils', 'testData', 'reporting')
foreach ($folder in $foldersToSync) {
    $source = Join-Path $EngineRoot $folder
    $dest = Join-Path $V2WorkspaceRoot $folder
    if (Test-Path $source) {
        if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
        Copy-Item $source $dest -Recurse
        Write-AiCycleLog 'setup-v2-workspace.log' "Synced $folder\"
    } else {
        Write-AiCycleLog 'setup-v2-workspace.log' "Skipped $folder\ (not found in $EngineRoot)"
    }
}

$filesToSync = @('playwright.config.js', 'package.json', 'package-lock.json', '.gitignore')
foreach ($file in $filesToSync) {
    $source = Join-Path $EngineRoot $file
    if (Test-Path $source) {
        Copy-Item $source (Join-Path $V2WorkspaceRoot $file) -Force
        Write-AiCycleLog 'setup-v2-workspace.log' "Synced $file"
    }
}

# playwright.config.js's one hardcoded absolute path (APP_ROOT) still points
# at the ENGINE folder right after a plain copy -- confirmed live: left
# unfixed, every V2 run's globalSetup, test-results, playwright-report and
# last-run.json silently write into the ENGINE folder instead of this
# workspace (defeating the entire point of a separate workspace), AND
# @playwright/test gets required from two different node_modules in the
# same process ("Requiring @playwright/test second time" crash). Rewriting
# it to the workspace's own path is required, not optional, after every copy.
$configPath = Join-Path $V2WorkspaceRoot 'playwright.config.js'
if (Test-Path $configPath) {
    $configText = Get-Content $configPath -Raw -Encoding UTF8
    $enginePathForward = $EngineRoot -replace '\\', '/'
    $workspacePathForward = $V2WorkspaceRoot -replace '\\', '/'
    $fixedConfigText = $configText -replace [regex]::Escape("const APP_ROOT = '$enginePathForward';"), "const APP_ROOT = '$workspacePathForward';"
    if ($fixedConfigText -eq $configText) {
        Write-AiCycleLog 'setup-v2-workspace.log' "WARNING: could not find APP_ROOT = '$enginePathForward' in playwright.config.js to rewrite -- check it by hand."
    } else {
        Set-Content -Path $configPath -Value $fixedConfigText -Encoding UTF8 -NoNewline
        Write-AiCycleLog 'setup-v2-workspace.log' "Rewrote APP_ROOT to point at the V2 workspace instead of the engine folder."
    }
}

$v2ScriptFolder = Join-Path $V2WorkspaceRoot 'Js script V2'
if (-not (Test-Path $v2ScriptFolder)) {
    New-Item -ItemType Directory -Path $v2ScriptFolder -Force | Out-Null
    Write-AiCycleLog 'setup-v2-workspace.log' 'Created empty "Js script V2" folder.'
}

$envTarget = Join-Path $V2WorkspaceRoot '.env'
if (-not (Test-Path $envTarget)) {
    $envSource = Join-Path $EngineRoot '.env'
    if (Test-Path $envSource) {
        Copy-Item $envSource $envTarget
        Write-AiCycleLog 'setup-v2-workspace.log' '.env copied once from the engine folder (local-only; edit the workspace copy separately if logins differ).'
    } else {
        Write-AiCycleLog 'setup-v2-workspace.log' 'No .env found in the engine folder either -- create one by hand in both places before running V2 checks.'
    }
}

Push-Location $V2WorkspaceRoot
try {
    Write-AiCycleLog 'setup-v2-workspace.log' 'Running npm install...'
    npm install 2>&1 | Where-Object { $_ } | ForEach-Object { Write-AiCycleLog 'setup-v2-workspace.log' $_ }
    Write-AiCycleLog 'setup-v2-workspace.log' 'Running npx playwright install chromium...'
    npx playwright install chromium 2>&1 | Where-Object { $_ } | ForEach-Object { Write-AiCycleLog 'setup-v2-workspace.log' $_ }
} finally {
    Pop-Location
}

Write-AiCycleLog 'setup-v2-workspace.log' 'V2 workspace ready.'

#Requires -Version 5.1
<#
.SYNOPSIS
    Sanity-checks a packaged Pi Studio build.

.DESCRIPTION
    Verifies that release/*.exe exist and are plausibly sized, then launches the portable
    build with a remote-debugging port, waits for the DevTools target list, prints the
    rendered URL and kills the app again.

    Dependency-free: Windows PowerShell 5.1 or PowerShell 7+ is enough.

.PARAMETER ReleaseDir
    Folder containing the built artifacts. Relative paths are resolved from the repo root.
    Default: release

.PARAMETER PortablePath
    Explicit path to Pi-Studio-Portable-*.exe. Default: newest portable build in ReleaseDir.

.PARAMETER Port
    Remote-debugging port. Default: 9445

.PARAMETER MinSizeMB
    Minimum plausible size for every release/*.exe. Default: 40

.PARAMETER TimeoutSeconds
    How long to wait for the DevTools endpoint. Default: 60

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts/verify-build.ps1

.EXAMPLE
    pwsh -File scripts/verify-build.ps1 -Port 9555 -TimeoutSeconds 90
#>
[CmdletBinding()]
param(
    [string]$ReleaseDir = "release",
    [string]$PortablePath,
    [int]$Port = 9445,
    [int]$MinSizeMB = 40,
    [int]$TimeoutSeconds = 60
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = "Stop"

$script:launchedProc = $null
$script:didLaunch = $false

function Write-Info {
    param([string]$Message)
    Write-Host "  $Message"
}

function Write-Ok {
    param([string]$Message)
    Write-Host "  OK  $Message" -ForegroundColor Green
}

function Stop-LaunchedApp {
    if (-not $script:didLaunch) {
        return
    }

    if ($null -ne $script:launchedProc -and -not $script:launchedProc.HasExited) {
        try {
            & taskkill.exe /PID $script:launchedProc.Id /T /F 2>$null | Out-Null
        } catch {
            # The process may already be gone.
        }
    }
    $script:launchedProc = $null

    # The portable stub may hand off to a child process; kill whatever owns the port.
    try {
        $owners = @(
            Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty OwningProcess -Unique
        )
        foreach ($ownerProcessId in $owners) {
            & taskkill.exe /PID $ownerProcessId /T /F 2>$null | Out-Null
        }
    } catch {
        # Get-NetTCPConnection is unavailable on very old systems; the taskkill above is enough.
    }

    $script:didLaunch = $false
}

function Fail {
    param([string]$Message)
    Write-Host ""
    Write-Host "FAIL  $Message" -ForegroundColor Red
    Stop-LaunchedApp
    exit 1
}

# --- Resolve and validate inputs -------------------------------------------------------

$repoRoot = Split-Path -Parent $PSScriptRoot

if (-not [System.IO.Path]::IsPathRooted($ReleaseDir)) {
    $ReleaseDir = Join-Path $repoRoot $ReleaseDir
}
if ($PortablePath -and -not [System.IO.Path]::IsPathRooted($PortablePath)) {
    $PortablePath = Join-Path $repoRoot $PortablePath
}

if ($MinSizeMB -lt 1) { Fail "-MinSizeMB must be at least 1." }
if ($TimeoutSeconds -lt 5) { Fail "-TimeoutSeconds must be at least 5." }
if ($Port -lt 1 -or $Port -gt 65535) { Fail "-Port must be between 1 and 65535." }

Write-Host ""
Write-Host "Pi Studio build verification" -ForegroundColor White
Write-Host ""

# --- 1. Artifacts ----------------------------------------------------------------------

Write-Host "[1/3] Release artifacts"
if (-not (Test-Path -LiteralPath $ReleaseDir -PathType Container)) {
    Fail "Release folder not found: $ReleaseDir. Run 'npm run dist' first."
}

$releaseFull = (Resolve-Path -LiteralPath $ReleaseDir).Path
Write-Info "Folder: $releaseFull"

$exes = @(Get-ChildItem -LiteralPath $releaseFull -Filter "*.exe" -File | Sort-Object Name)
if ($exes.Count -eq 0) {
    Fail "No .exe files in $releaseFull. Run 'npm run dist' first."
}

foreach ($exe in $exes) {
    $sizeMB = [math]::Round($exe.Length / 1MB, 1)
    if ($exe.Length -lt ($MinSizeMB * 1MB)) {
        Fail ("{0} is only {1} MB (expected at least {2} MB). The package is incomplete." -f $exe.Name, $sizeMB, $MinSizeMB)
    }
    Write-Ok ("{0}  ({1} MB)" -f $exe.Name, $sizeMB)
}

$setupCount = @($exes | Where-Object { $_.Name -like "Pi-Studio-Setup-*.exe" }).Count
if ($setupCount -eq 0) {
    Write-Host "  WARN  No NSIS installer (Pi-Studio-Setup-*.exe) found; checking the portable build only." -ForegroundColor Yellow
}

# --- 2. Pick the portable build --------------------------------------------------------

Write-Host ""
Write-Host "[2/3] Portable build"
if ($PortablePath) {
    if (-not (Test-Path -LiteralPath $PortablePath -PathType Leaf)) {
        Fail "Portable build not found: $PortablePath"
    }
    $portable = Get-Item -LiteralPath $PortablePath
} else {
    $portable = $exes |
        Where-Object { $_.Name -like "Pi-Studio-Portable-*.exe" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1

    if (-not $portable) {
        Fail "No Pi-Studio-Portable-*.exe in $releaseFull. Pass -PortablePath explicitly if it has another name."
    }
}
Write-Info $portable.FullName

# --- 3. Launch smoke test --------------------------------------------------------------

Write-Host ""
Write-Host "[3/3] Launch smoke test"
try {
    $portBusy = @(
        Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    )
} catch {
    $portBusy = @()
}
if ($portBusy.Count -gt 0) {
    Fail "TCP port $Port is already in use. Pass -Port with a free port."
}

$probeUrl = "http://127.0.0.1:$Port/json/list"
Write-Info "Starting with --remote-debugging-port=$Port"
Write-Info "Waiting up to $TimeoutSeconds s for $probeUrl"

$targets = $null
$script:launchedProc = Start-Process -FilePath $portable.FullName `
    -ArgumentList "--remote-debugging-port=$Port" -PassThru
$script:didLaunch = $true

try {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 750

        if ($script:launchedProc.HasExited) {
            Fail ("The portable app exited early (code {0}). Run it manually to see the error." -f $script:launchedProc.ExitCode)
        }

        try {
            $targets = Invoke-RestMethod -Uri $probeUrl -TimeoutSec 2
            if ($targets) {
                break
            }
        } catch {
            # The DevTools endpoint is not listening yet; keep waiting.
        }
    }

    if (-not $targets) {
        Fail "Timed out waiting for the DevTools endpoint. The app may be stuck behind SmartScreen, antivirus, or an error dialog."
    }

    $list = @($targets)
    Write-Ok "DevTools endpoint responded with $($list.Count) target(s)"

    foreach ($target in $list) {
        $targetType = "?"
        $targetUrl = "(no url)"
        if ($target.PSObject.Properties.Name -contains "type") { $targetType = $target.type }
        if ($target.PSObject.Properties.Name -contains "url") { $targetUrl = $target.url }
        Write-Info ("[{0}] {1}" -f $targetType, $targetUrl)
    }

    $pages = @($list | Where-Object { $_.PSObject.Properties.Name -contains "type" -and $_.type -eq "page" })
    if ($pages.Count -eq 0) {
        Fail "DevTools responded but exposed no page target. The window may not have loaded the renderer."
    }

    Write-Host ""
    Write-Ok "Target URL: $($pages[0].url)"
    Write-Host ""
    Write-Host "PASS  The portable build launches and serves a debugging target." -ForegroundColor Green
} finally {
    Stop-LaunchedApp
}

Write-Host ""
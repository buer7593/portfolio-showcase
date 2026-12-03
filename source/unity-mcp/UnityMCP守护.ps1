param(
    [switch]$Once,
    [int]$IntervalSeconds = 30,
    [string]$ProjectPath,
    [string]$UnityExe,
    [switch]$AutoStartUnity
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$WatchdogScript = Join-Path $Root "UnityMCP-watchdog.ps1"

if (-not (Test-Path -LiteralPath $WatchdogScript)) {
    throw "Watchdog script not found: $WatchdogScript"
}

& $WatchdogScript @PSBoundParameters

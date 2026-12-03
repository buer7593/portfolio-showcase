$ErrorActionPreference = "SilentlyContinue"

$Port = 8080
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$CachePath = Join-Path $Root "last-bridge-command.json"
$LocalConfigPath = Join-Path $Root "UnityMCP-watchdog.local.json"
$LegacyProjectPath = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("RDpc6aG555uu5paH5Lu25aS5XERpc25leVxDbGllbnQ="))
$LegacyUnityExe = "public-example/editor.exe"

function Test-UnityMcpProjectPath {
    param([string]$Path)
    if (-not $Path) { return $false }
    return (Test-Path -LiteralPath (Join-Path $Path "AddtionalPackages\unity-mcp-beta\Server"))
}

function Get-LocalConfig {
    if (-not (Test-Path -LiteralPath $LocalConfigPath)) { return $null }
    try { return Get-Content -LiteralPath $LocalConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { return $null }
}

function Get-CachedBridgeRecord {
    if (-not (Test-Path -LiteralPath $CachePath)) { return $null }
    try { return Get-Content -LiteralPath $CachePath -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { return $null }
}

function Get-UnityProcesses {
    Get-CimInstance Win32_Process -Filter "Name='Unity.exe'" |
        Where-Object {
            $_.CommandLine -notlike "*AssetImportWorker*" -and
            $_.CommandLine -notlike "*-batchMode*"
        }
}

function Get-ProjectPathFromCommandLine {
    param([string]$CommandLine)
    if (-not $CommandLine) { return $null }
    if ($CommandLine -match '-projectPath\s+"([^"]+)"') { return $Matches[1] }
    if ($CommandLine -match '-projectPath\s+([^\s]+)') { return $Matches[1] }
    return $null
}

function Resolve-ProjectPath {
    param($Config, $CacheRecord)

    $candidates = @(
        [pscustomobject]@{ Source = "UNITY_MCP_PROJECT_PATH"; Path = $env:UNITY_MCP_PROJECT_PATH },
        [pscustomobject]@{ Source = "local config"; Path = $(if ($Config) { $Config.ProjectPath } else { $null }) }
    )

    foreach ($process in @(Get-UnityProcesses)) {
        $runningProject = Get-ProjectPathFromCommandLine -CommandLine $process.CommandLine
        if ($runningProject) {
            $candidates += [pscustomobject]@{ Source = "running Unity process"; Path = $runningProject }
        }
    }

    $candidates += @(
        [pscustomobject]@{ Source = "last bridge cache"; Path = $(if ($CacheRecord) { $CacheRecord.ProjectPath } else { $null }) },
        [pscustomobject]@{ Source = "legacy default"; Path = $LegacyProjectPath }
    )

    foreach ($candidate in $candidates) {
        if (Test-UnityMcpProjectPath -Path $candidate.Path) { return $candidate }
    }

    $firstExisting = $candidates | Where-Object { $_.Path -and (Test-Path -LiteralPath $_.Path) } | Select-Object -First 1
    if ($firstExisting) { return $firstExisting }
    return [pscustomobject]@{ Source = "unresolved"; Path = $null }
}

function Get-UnityExeCandidates {
    $roots = @(
        "public-example/project",
        "public-example/project",
        "public-example/project",
        "public-example/project"
    )

    foreach ($rootPath in $roots) {
        if (Test-Path -LiteralPath $rootPath) {
            Get-ChildItem -LiteralPath $rootPath -Directory |
                ForEach-Object { Join-Path $_.FullName "Editor\Unity.exe" } |
                Where-Object { Test-Path -LiteralPath $_ }
        }
    }
}

function Resolve-UnityExe {
    param($Config)

    $candidates = @(
        [pscustomobject]@{ Source = "UNITY_MCP_UNITY_EXE"; Path = $env:UNITY_MCP_UNITY_EXE },
        [pscustomobject]@{ Source = "local config"; Path = $(if ($Config) { $Config.UnityExe } else { $null }) }
    )

    foreach ($process in @(Get-UnityProcesses)) {
        if ($process.ExecutablePath) {
            $candidates += [pscustomobject]@{ Source = "running Unity process"; Path = $process.ExecutablePath }
        }
    }

    foreach ($candidatePath in @(Get-UnityExeCandidates)) {
        $candidates += [pscustomobject]@{ Source = "Unity install scan"; Path = $candidatePath }
    }

    $candidates += [pscustomobject]@{ Source = "legacy default"; Path = $LegacyUnityExe }

    foreach ($candidate in $candidates) {
        if ($candidate.Path -and (Test-Path -LiteralPath $candidate.Path)) { return $candidate }
    }

    return [pscustomobject]@{ Source = "unresolved"; Path = $null }
}

$localConfig = Get-LocalConfig
$cachedBridgeRecord = Get-CachedBridgeRecord
$projectResolution = Resolve-ProjectPath -Config $localConfig -CacheRecord $cachedBridgeRecord
$unityExeResolution = Resolve-UnityExe -Config $localConfig
$ProjectPath = $projectResolution.Path
$UnityExe = $unityExeResolution.Path

function Get-UnityProjectProcess {
    if (-not $ProjectPath) { return @() }
    Get-UnityProcesses |
        Where-Object {
            $_.CommandLine -and $_.CommandLine.Contains($ProjectPath)
        }
}

function Get-BridgeProcess {
    Get-CimInstance Win32_Process |
        Where-Object {
            $_.CommandLine -like "*mcp-for-unity.exe*" -and
            $_.CommandLine -like "*127.0.0.1:$Port*"
        }
}

function Get-PortListener {
    Get-NetTCPConnection -LocalPort $Port -State Listen
}

function Get-UnityMcpSessionStatus {
    $status = [ordered]@{
        Reachable = $false
        InstanceCount = $null
        Error = $null
        Raw = $null
    }

    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/instances" -UseBasicParsing -TimeoutSec 5
        $status.Reachable = $true
        $status.Raw = $response.Content
        $payload = $response.Content | ConvertFrom-Json
        if ($payload -and $payload.instances -ne $null) {
            $status.InstanceCount = @($payload.instances).Count
        }
        else {
            $status.InstanceCount = 0
        }
    }
    catch {
        $status.Error = $_.Exception.Message
    }

    return [pscustomobject]$status
}

$unity = @(Get-UnityProjectProcess)
$bridge = @(Get-BridgeProcess)
$listener = @(Get-PortListener)
$session = Get-UnityMcpSessionStatus

Write-Host "Unity MCP status check"
Write-Host "Project: $ProjectPath ($($projectResolution.Source))"
Write-Host "Unity:   $UnityExe ($($unityExeResolution.Source))"
Write-Host "Port:    $Port"
Write-Host ""

if ($unity.Count -gt 0) {
    Write-Host "Unity project process: online ($($unity.ProcessId -join ', '))"
} else {
    Write-Host "Unity project process: not found"
}

if ($bridge.Count -gt 0) {
    Write-Host "MCP bridge process:    online ($($bridge.ProcessId -join ', '))"
} else {
    Write-Host "MCP bridge process:    not found"
}

if ($listener.Count -gt 0) {
    Write-Host "Port listener:         online (PID: $($listener.OwningProcess -join ', '))"
} else {
    Write-Host "Port listener:         not listening"
}

if ($session.Reachable) {
    Write-Host "HTTP server:           reachable (/api/instances)"
    Write-Host "Unity sessions:        $($session.InstanceCount)"
} else {
    Write-Host "HTTP server:           not reachable ($($session.Error))"
    Write-Host "Unity sessions:        unknown"
}

Write-Host ""
if ($bridge.Count -gt 0) {
    Write-Host "Bridge command line:"
    $bridge | Select-Object ProcessId, ExecutablePath, CommandLine | Format-List
}

if ($unity.Count -gt 0 -and $bridge.Count -gt 0 -and $listener.Count -gt 0 -and $session.InstanceCount -gt 0) {
    Write-Host "Result: Unity MCP is fully online. HTTP server and Unity session are both healthy."
    exit 0
}

if ($unity.Count -gt 0 -and $bridge.Count -gt 0 -and $listener.Count -gt 0 -and $session.Reachable -and $session.InstanceCount -eq 0) {
    Write-Host "Result: SessionMissing. HTTP server is online, but Unity has not registered a WebSocket session."
    exit 2
}

Write-Host "Result: Unity MCP is not fully online. Run UnityMCP watchdog or check Unity MCP Tools window."
exit 1

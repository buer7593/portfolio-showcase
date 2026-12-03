param(
    [switch]$Once,
    [int]$IntervalSeconds = 30,
    [string]$ProjectPath,
    [string]$UnityExe,
    [switch]$AutoStartUnity
)

$ErrorActionPreference = "Continue"

$Port = 8080
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogDir = Join-Path $Root "logs"
$CachePath = Join-Path $Root "last-bridge-command.json"
$LocalConfigPath = Join-Path $Root "UnityMCP-watchdog.local.json"
$LegacyProjectPath = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String("RDpc6aG555uu5paH5Lu25aS5XERpc25leVxDbGllbnQ="))
$LegacyUnityExe = "public-example/editor.exe"

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Write-Log {
    param([string]$Message)
    $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
    Add-Content -Path (Join-Path $LogDir "UnityMCP-watchdog.log") -Value $line -Encoding UTF8
    Write-Host $line
}

function Test-UnityMcpProjectPath {
    param([string]$Path)
    if (-not $Path) { return $false }
    return (Test-Path -LiteralPath (Join-Path $Path "AddtionalPackages\unity-mcp-beta\Server"))
}

function Get-LocalConfig {
    if (-not (Test-Path -LiteralPath $LocalConfigPath)) { return $null }
    try {
        return Get-Content -LiteralPath $LocalConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        Write-Log "Local config is unreadable: $($_.Exception.Message)"
        return $null
    }
}

function Get-CachedBridgeRecord {
    if (-not (Test-Path -LiteralPath $CachePath)) { return $null }
    try {
        return Get-Content -LiteralPath $CachePath -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    catch {
        Write-Log "Cached bridge command is unreadable: $($_.Exception.Message)"
        return $null
    }
}

function Get-UnityProcesses {
    Get-CimInstance Win32_Process -Filter "Name='Unity.exe'" -ErrorAction SilentlyContinue |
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
        [pscustomobject]@{ Source = "argument"; Path = $ProjectPath },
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
        if (Test-UnityMcpProjectPath -Path $candidate.Path) {
            Write-Log "Resolved Unity project from $($candidate.Source): $($candidate.Path)"
            return $candidate.Path
        }
    }

    $firstExisting = $candidates | Where-Object { $_.Path -and (Test-Path -LiteralPath $_.Path) } | Select-Object -First 1
    if ($firstExisting) {
        Write-Log "Resolved Unity project from $($firstExisting.Source), but local MCP Server package is missing: $($firstExisting.Path)"
        return $firstExisting.Path
    }

    Write-Log "Unity project path could not be resolved. Start Unity once with MCP, set UNITY_MCP_PROJECT_PATH, or create $LocalConfigPath."
    return $null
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
            Get-ChildItem -LiteralPath $rootPath -Directory -ErrorAction SilentlyContinue |
                ForEach-Object { Join-Path $_.FullName "Editor\Unity.exe" } |
                Where-Object { Test-Path -LiteralPath $_ }
        }
    }
}

function Resolve-UnityExe {
    param($Config)

    $candidates = @(
        [pscustomobject]@{ Source = "argument"; Path = $UnityExe },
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
        if ($candidate.Path -and (Test-Path -LiteralPath $candidate.Path)) {
            Write-Log "Resolved Unity editor from $($candidate.Source): $($candidate.Path)"
            return $candidate.Path
        }
    }

    Write-Log "Unity editor path could not be resolved. Set UNITY_MCP_UNITY_EXE or create $LocalConfigPath."
    return $null
}

$localConfig = Get-LocalConfig
$cachedBridgeRecord = Get-CachedBridgeRecord
$ProjectPath = Resolve-ProjectPath -Config $localConfig -CacheRecord $cachedBridgeRecord
$UnityExe = Resolve-UnityExe -Config $localConfig
$LocalServerPath = if ($ProjectPath) { Join-Path $ProjectPath "AddtionalPackages\unity-mcp-beta\Server" } else { $null }
$RunStateDir = if ($ProjectPath) { Join-Path $ProjectPath "Library\MCPForUnity\RunState" } else { $null }
$PidFilePath = if ($RunStateDir) { Join-Path $RunStateDir "mcp_http_8080.pid" } else { $null }

function Get-UnityProjectProcess {
    if (-not $ProjectPath) { return @() }
    Get-UnityProcesses |
        Where-Object {
            $_.CommandLine -and $_.CommandLine.Contains($ProjectPath)
        }
}

function Get-BridgeProcess {
    Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -like "*mcp-for-unity.exe*" -and
            $_.CommandLine -like "*127.0.0.1:$Port*"
        }
}

function Get-PortListener {
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
}

function Get-UnityMcpSessionStatus {
    $status = [ordered]@{
        Reachable = $false
        InstanceCount = $null
        Error = $null
    }

    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/instances" -UseBasicParsing -TimeoutSec 5
        $status.Reachable = $true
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

function Save-BridgeCommand {
    param($Bridge)
    if (-not $Bridge -or -not $ProjectPath) { return }
    $record = [ordered]@{
        CapturedAt = (Get-Date).ToString("o")
        CommandLine = $Bridge.CommandLine
        ExecutablePath = $Bridge.ExecutablePath
        ProjectPath = $ProjectPath
        Port = $Port
    }
    $record | ConvertTo-Json -Depth 4 | Set-Content -Path $CachePath -Encoding UTF8
}

function Start-UnityProject {
    if (-not $ProjectPath) {
        Write-Log "Cannot start Unity because project path is unresolved."
        return
    }
    if (-not $UnityExe) {
        Write-Log "Cannot start Unity because Unity editor path is unresolved."
        return
    }
    if (-not (Test-Path -LiteralPath $UnityExe)) {
        Write-Log "Unity.exe missing: $UnityExe"
        return
    }
    if (-not (Test-Path -LiteralPath $ProjectPath)) {
        Write-Log "Unity project missing: $ProjectPath"
        return
    }
    Write-Log "Unity project is not open. Starting project: $ProjectPath"
    Start-Process -FilePath $UnityExe -ArgumentList @("-projectPath", $ProjectPath)
}

function Start-BridgeFromCache {
    if (-not $ProjectPath) {
        Write-Log "Cannot start Unity MCP bridge because project path is unresolved."
        return
    }

    $token = $null

    if (-not (Test-Path -LiteralPath $CachePath)) {
        Write-Log "No cached bridge command yet. Starting bridge from local Unity MCP server package."
        Start-BridgeFromLocalServer
        return
    }

    try {
        $record = Get-Content -LiteralPath $CachePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($record.CommandLine -match "--unity-instance-token\s+([0-9a-fA-F]+)") {
            $token = $Matches[1]
        }

        if ($record.ExecutablePath -and -not (Test-Path -LiteralPath $record.ExecutablePath)) {
            Write-Log "Cached bridge executable no longer exists. Ignoring cached command and preserving token only: $($record.ExecutablePath)"
        }
        else {
            Write-Log "Ignoring cached raw command to avoid Windows codepage path corruption. Starting bridge from local Unity MCP server package."
        }
    }
    catch {
        Write-Log "Cached bridge command is unreadable: $($_.Exception.Message)"
    }

    Start-BridgeFromLocalServer -InstanceToken $token
}

function Get-UvxPath {
    $cmd = Get-Command uvx -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }

    $fallback = Join-Path $env:USERPROFILE ".local\bin\uvx.exe"
    if (Test-Path -LiteralPath $fallback) {
        return $fallback
    }

    return $null
}

function Start-BridgeFromLocalServer {
    param([string]$InstanceToken)

    $uvx = Get-UvxPath
    if (-not $uvx) {
        Write-Log "uvx.exe missing. Cannot start Unity MCP bridge."
        return
    }

    if (-not (Test-Path -LiteralPath $LocalServerPath)) {
        Write-Log "Unity MCP local Server path missing: $LocalServerPath"
        return
    }

    New-Item -ItemType Directory -Force -Path $RunStateDir | Out-Null
    $token = if ($InstanceToken) { $InstanceToken } else { [guid]::NewGuid().ToString("N") }
    $args = @(
        "--from", $LocalServerPath,
        "mcp-for-unity",
        "--transport", "http",
        "--http-url", "http://127.0.0.1:$Port",
        "--project-scoped-tools",
        "--pidfile", $PidFilePath,
        "--unity-instance-token", $token
    )

    Write-Log "Starting Unity MCP bridge from local server: $LocalServerPath"
    Start-Process -FilePath $uvx -ArgumentList $args -WorkingDirectory $ProjectPath -WindowStyle Hidden
}

Write-Log "Unity MCP watchdog started. Once=$Once IntervalSeconds=$IntervalSeconds AutoStartUnity=$AutoStartUnity"

while ($true) {
    try {
        $unity = @(Get-UnityProjectProcess)
        $bridge = @(Get-BridgeProcess)
        $listener = @(Get-PortListener)
        $session = Get-UnityMcpSessionStatus

        if ($unity.Count -gt 0 -and $bridge.Count -gt 0 -and $listener.Count -gt 0 -and $session.InstanceCount -gt 0) {
            Save-BridgeCommand -Bridge $bridge[0]
            Write-Log "Healthy: Unity=$($unity[0].ProcessId) Bridge=$($bridge[0].ProcessId) Port=$Port Sessions=$($session.InstanceCount)"
        }
        elseif ($unity.Count -gt 0 -and $bridge.Count -gt 0 -and $listener.Count -gt 0 -and $session.Reachable -and $session.InstanceCount -eq 0) {
            Save-BridgeCommand -Bridge $bridge[0]
            Write-Log "SessionMissing: Unity=$($unity[0].ProcessId) Bridge=$($bridge[0].ProcessId) Port=$Port Sessions=0. HTTP server is online, but Unity has no registered WebSocket session. Unity Editor auto-restarter should reconnect it."
        }
        elseif ($unity.Count -eq 0) {
            if ($AutoStartUnity) {
                Write-Log "Unity project process was not found. AutoStartUnity is enabled."
                Start-UnityProject
            }
            else {
                Write-Log "Unity project process was not found; auto-start disabled."
            }
        }
        elseif ($listener.Count -eq 0 -or $bridge.Count -eq 0) {
            Write-Log "Unity is online but MCP bridge is incomplete: BridgeCount=$($bridge.Count) ListenerCount=$($listener.Count) HttpReachable=$($session.Reachable) SessionError=$($session.Error)"
            Start-BridgeFromCache
        }
        else {
            Write-Log "Unknown state: UnityCount=$($unity.Count) BridgeCount=$($bridge.Count) ListenerCount=$($listener.Count) HttpReachable=$($session.Reachable) SessionCount=$($session.InstanceCount) SessionError=$($session.Error)"
        }
    }
    catch {
        Write-Log "Watchdog loop error: $($_.Exception.Message)"
    }

    if ($Once) { break }
    Start-Sleep -Seconds $IntervalSeconds
}

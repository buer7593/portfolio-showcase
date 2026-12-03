$ErrorActionPreference = "Stop"

$TaskName = "UnityMCP-Watchdog"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$GuardScript = Join-Path $Root "UnityMCP-watchdog.ps1"

if (-not (Test-Path -LiteralPath $GuardScript)) {
    throw "Watchdog script not found: $GuardScript"
}

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$GuardScript`""

$logonTrigger = New-ScheduledTaskTrigger -AtLogOn
$logonTrigger.Delay = "PT30S"
$triggers = @($logonTrigger)

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $action `
    -Trigger $triggers `
    -Settings $settings `
    -Description "Keep the Unity MCPForUnity HTTP bridge online for Codex." `
    -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName

Write-Host "Registered and started scheduled task: $TaskName"
Get-ScheduledTask -TaskName $TaskName | Format-List TaskName, State, TaskPath

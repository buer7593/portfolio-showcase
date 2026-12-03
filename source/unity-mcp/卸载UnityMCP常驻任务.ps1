$ErrorActionPreference = "SilentlyContinue"

$TaskName = "UnityMCP-Watchdog"

Stop-ScheduledTask -TaskName $TaskName
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false

Write-Host "Removed scheduled task: $TaskName"

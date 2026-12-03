param(
    [Parameter(Mandatory=$true)]
    [string]$Task,

    [string]$Params = "",
    [string]$ParamsJson = "",
    [string]$Blender = "",
    [string]$JobId = "",
    [switch]$ListTasks
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Runner = Join-Path $ProjectRoot "backend\run_blender_task.py"
$Python = "python"

if ([string]::IsNullOrWhiteSpace($Blender)) {
    $candidate = "T:\Program Files\Blender Foundation\Blender 4.0\blender.exe"
    if (Test-Path -LiteralPath $candidate) {
        $Blender = $candidate
    }
}

$runnerArgs = @("--project-root", $ProjectRoot)
if ($ListTasks) {
    $runnerArgs += "--list-tasks"
} else {
    $runnerArgs += @("--task", $Task)
}
if (-not [string]::IsNullOrWhiteSpace($JobId)) {
    $runnerArgs += @("--job-id", $JobId)
}
if (-not [string]::IsNullOrWhiteSpace($Params)) {
    $runnerArgs += @("--params", (Resolve-Path -LiteralPath $Params).Path)
}
if (-not [string]::IsNullOrWhiteSpace($ParamsJson)) {
    $runnerArgs += @("--params-json", $ParamsJson)
}

if (-not [string]::IsNullOrWhiteSpace($Blender) -and (Test-Path -LiteralPath $Blender)) {
    & $Blender --background --factory-startup --python $Runner -- @runnerArgs
    exit $LASTEXITCODE
}

Write-Warning "Blender was not found. Running the task skeleton with normal Python. Pass -Blender for real Blender processing."
& $Python $Runner @runnerArgs
exit $LASTEXITCODE

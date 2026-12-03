param(
    [string]$Root = "",
    [switch]$BuildCli
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if ([string]::IsNullOrWhiteSpace($Root)) {
    $Root = Split-Path -Parent $PSScriptRoot
}

function Decode-Utf8Base64 {
    param([string]$Value)
    return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($Value))
}

$Root = (Resolve-Path -LiteralPath $Root).Path
$GuiScriptFileName = Decode-Utf8Base64 "5bel5YW355uu5b2V5ZCM5q2l5ZmoX0dVSS5weQ=="
$CliScriptFileName = Decode-Utf8Base64 "5bel5YW355uu5b2V5ZCM5q2l5ZmoLnB5"
$GovernanceScriptFileName = Decode-Utf8Base64 "6aG555uu5rK755CGLnB5"
$GuiExeName = Decode-Utf8Base64 "5o+Q5pWI5bel5YW355uu5b2V5ZCM5q2l5Zmo"
$CliExeName = Decode-Utf8Base64 "5o+Q5pWI5bel5YW355uu5b2V5ZCM5q2l5ZmoX0NMSQ=="
$OutputFolderName = Decode-Utf8Base64 "5bel5YW355uu5b2V5ZCM5q2l5Zmo"
$ScriptFolderName = Decode-Utf8Base64 "5o+Q5pWI5bel5YW355uu5b2V5ZCM5q2l5Zmo"

$GuiScriptPath = Join-Path $Root (Join-Path $ScriptFolderName $GuiScriptFileName)
$CliScriptPath = Join-Path $Root (Join-Path $ScriptFolderName $CliScriptFileName)
$GovernanceScriptPath = Join-Path $Root (Join-Path $ScriptFolderName $GovernanceScriptFileName)
$RuntimeDir = Join-Path $Root ".tools_runtime"
$VenvDir = Join-Path $RuntimeDir "sync-tool-venv"
$PyInstallerConfigDir = Join-Path $RuntimeDir "pyinstaller-config"
$BinDir = Join-Path $Root (Join-Path $ScriptFolderName $OutputFolderName)
$BuildDir = Join-Path $Root (Join-Path $ScriptFolderName "build\sync-tool")
$SpecDir = Join-Path $Root $ScriptFolderName

if (-not (Test-Path -LiteralPath $GuiScriptPath)) {
    throw "GUI sync tool script not found: $GuiScriptPath"
}
if (-not (Test-Path -LiteralPath $CliScriptPath)) {
    throw "CLI sync tool script not found: $CliScriptPath"
}
if (-not (Test-Path -LiteralPath $GovernanceScriptPath)) {
    throw "Governance script not found: $GovernanceScriptPath"
}

New-Item -ItemType Directory -Force -Path $RuntimeDir, $BinDir, $BuildDir, $PyInstallerConfigDir | Out-Null
$env:PYINSTALLER_CONFIG_DIR = $PyInstallerConfigDir

if (-not (Test-Path -LiteralPath (Join-Path $VenvDir "Scripts\python.exe"))) {
    python -m venv $VenvDir
}

$Python = Join-Path $VenvDir "Scripts\python.exe"
& $Python -c "import PyInstaller" 2>$null
if ($LASTEXITCODE -ne 0) {
    & $Python -m pip install --no-cache-dir pyinstaller
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller installation failed with exit code $LASTEXITCODE"
    }
}

function Build-OneFile {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [switch]$Windowed
    )

    $args = @(
        "-m", "PyInstaller",
        "--clean",
        "--noconfirm",
        "--onefile",
        "--name", $Name,
        "--distpath", $BinDir,
        "--workpath", $BuildDir,
        "--specpath", $SpecDir
    )
    if ($Windowed) {
        $args += "--windowed"
        $args += "--add-data"
        $args += "$CliScriptPath;."
    }
    $args += "--add-data"
    $args += "$GovernanceScriptPath;."
    $args += "--hidden-import"
    $args += "configparser"
    $args += "--hidden-import"
    $args += "html"
    $args += $ScriptPath
    & $Python @args
    if ($LASTEXITCODE -ne 0) {
        throw "PyInstaller failed for $Name with exit code $LASTEXITCODE"
    }

    $exePath = Join-Path $BinDir "$Name.exe"
    if (-not (Test-Path -LiteralPath $exePath)) {
        throw "EXE build failed: $exePath"
    }
    Write-Host "Generated: $exePath"
}

Build-OneFile -Name $GuiExeName -ScriptPath $GuiScriptPath -Windowed

if ($BuildCli) {
    Build-OneFile -Name $CliExeName -ScriptPath $CliScriptPath
}

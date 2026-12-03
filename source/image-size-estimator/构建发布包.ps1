param(
    [switch]$SkipZip
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceDir = Join-Path $projectRoot 'src'
$releaseDir = Join-Path $projectRoot 'release'
$compiler = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$utf8 = [System.Text.Encoding]::UTF8
$exeName = $utf8.GetString([Convert]::FromBase64String('5Zu+54mH54mp5L2T5bC65a+45Lyw566X5bel5YW3LmV4ZQ=='))
$guideName = $utf8.GetString([Convert]::FromBase64String('5L2/55So6K+05piOLm1k'))
$zipName = $utf8.GetString([Convert]::FromBase64String('5Zu+54mH54mp5L2T5bC65a+45Lyw566X5bel5YW3X+mDqOe9suWMhV8yMDI2MDcyMS56aXA='))

if (-not (Test-Path -LiteralPath $compiler)) {
    throw "C# compiler not found: $compiler"
}

New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$exePath = Join-Path $releaseDir $exeName

& $compiler `
    /nologo `
    /target:winexe `
    /optimize+ `
    /codepage:65001 `
    /out:$exePath `
    /reference:System.dll `
    /reference:System.Core.dll `
    /reference:System.Drawing.dll `
    /reference:System.Windows.Forms.dll `
    /reference:System.Net.Http.dll `
    /reference:System.Security.dll `
    /reference:System.Web.Extensions.dll `
    (Join-Path $sourceDir 'Program.cs') `
    (Join-Path $sourceDir 'EstimateModels.cs') `
    (Join-Path $sourceDir 'MainForm.cs')

if ($LASTEXITCODE -ne 0) {
    throw "Compilation failed with exit code: $LASTEXITCODE"
}

Copy-Item -LiteralPath (Join-Path $projectRoot 'README.md') -Destination (Join-Path $releaseDir $guideName) -Force

if (-not $SkipZip) {
    $zipPath = Join-Path $releaseDir $zipName
    if (Test-Path -LiteralPath $zipPath) {
        Remove-Item -LiteralPath $zipPath -Force
    }

    Compress-Archive -LiteralPath $exePath, (Join-Path $releaseDir $guideName) -DestinationPath $zipPath -CompressionLevel Optimal
}

Write-Host "Build completed: $exePath"

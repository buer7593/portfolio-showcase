param(
    [string]$Root = ""
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if ([string]::IsNullOrWhiteSpace($Root)) {
    $Root = Split-Path -Parent $PSScriptRoot
}

if (-not (Test-Path -LiteralPath $Root)) {
    Write-Error "Tools directory does not exist: $Root"
    exit 1
}

$skip = @(".git", ".agents", ".codex", ".learnings", ".tools_runtime")
$submodulePaths = @{}
$gitmodules = Join-Path $Root ".gitmodules"
if (Test-Path -LiteralPath $gitmodules) {
    foreach ($line in Get-Content -LiteralPath $gitmodules -Encoding UTF8) {
        if ($line -match "^\s*path\s*=\s*(.+?)\s*$") {
            $submodulePaths[$Matches[1]] = $true
        }
    }
}

function Get-GitInfo {
    param([string]$Path)

    $branch = (& git -C $Path branch --show-current 2>$null | Select-Object -First 1)
    $upstream = (& git -C $Path rev-parse --abbrev-ref --symbolic-full-name "@{u}" 2>$null | Select-Object -First 1)
    $head = (& git -C $Path rev-parse --short HEAD 2>$null | Select-Object -First 1)
    $remoteLines = @(& git -C $Path remote -v 2>$null | Sort-Object -Unique)
    $statusLines = @(& git -C $Path -c core.quotepath=false status --short 2>$null)
    $ahead = 0
    $behind = 0

    if ($upstream) {
        $counts = (& git -C $Path rev-list --left-right --count "$upstream...HEAD" 2>$null | Select-Object -First 1)
        if ($counts) {
            $parts = $counts -split "\s+"
            if ($parts.Count -ge 2) {
                $behind = [int]$parts[0]
                $ahead = [int]$parts[1]
            }
        }
    }

    [pscustomobject]@{
        Branch = $branch
        Upstream = $upstream
        Head = $head
        Ahead = $ahead
        Behind = $behind
        Dirty = $statusLines.Count
        Remotes = ($remoteLines -join " | ")
    }
}

$dirs = Get-ChildItem -Force -LiteralPath $Root -Directory |
    Where-Object { $skip -notcontains $_.Name } |
    Sort-Object Name

$rows = foreach ($dir in $dirs) {
    $path = $dir.FullName
    $name = $dir.Name

    if ($submodulePaths.ContainsKey($name)) {
        $info = Get-GitInfo -Path $path
        [pscustomobject]@{
            Project = $name
            Mode = "Submodule"
            Branch = $info.Branch
            Upstream = $info.Upstream
            Head = $info.Head
            Ahead = $info.Ahead
            Behind = $info.Behind
            Dirty = $info.Dirty
            Remotes = $info.Remotes
        }
        continue
    }

    $relative = "$name/"
    & git -C $Root check-ignore -q -- $relative 2>$null
    $isIgnoredByRoot = ($LASTEXITCODE -eq 0)
    $mode = if ($isIgnoredByRoot) { "LocalIgnored" } else { "RootTracked" }

    [pscustomobject]@{
        Project = $name
        Mode = $mode
        Branch = ""
        Upstream = ""
        Head = ""
        Ahead = ""
        Behind = ""
        Dirty = ""
        Remotes = ""
    }
}

$rows | Format-Table -AutoSize

$summary = [pscustomobject]@{
    Root = $Root
    TopLevelProjectCount = $rows.Count
    SubmoduleCount = ($rows | Where-Object { $_.Mode -eq "Submodule" }).Count
    RootTrackedCount = ($rows | Where-Object { $_.Mode -eq "RootTracked" }).Count
    LocalIgnoredCount = ($rows | Where-Object { $_.Mode -eq "LocalIgnored" }).Count
    DirtyRepoCount = ($rows | Where-Object { $_.Mode -eq "Submodule" -and $_.Dirty -gt 0 }).Count
}

""
"SUMMARY"
$summary | Format-List

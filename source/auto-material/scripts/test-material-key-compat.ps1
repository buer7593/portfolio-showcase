$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $repoRoot 'Assets/Editor/AssetTools/UnityAutoMaterialTextureWindow.cs'
$source = Get-Content -LiteralPath $sourcePath -Raw -Encoding UTF8

function Assert-True {
    param(
        [bool]$Condition,
        [string]$Message
    )

    if (-not $Condition) {
        throw $Message
    }
}

Assert-True ($source -notmatch 'candidateMaterialKey\.Contains\(requiredMaterialKey\)\s*\|\|\s*requiredMaterialKey\.Contains\(candidateMaterialKey\)') `
    'Unsafe arbitrary Contains() material compatibility is still present.'

Assert-True ($source -match 'IsSafeMaterialVariant') `
    'Expected safe material variant helper is missing.'

Assert-True ($source -match 'requiredMaterialKey\.Length\s*>=\s*5') `
    'One-character fuzzy matching must require material keys of length at least 5.'

Assert-True ($source -match 'StartsWith\(candidateMaterialKey\.Substring\(0,\s*2\)') `
    'One-character fuzzy matching must require a shared two-character prefix.'

Assert-True ($source -match 'PrefabUtility\.RecordPrefabInstancePropertyModifications\(renderer\)') `
    'Renderer material assignment must record prefab instance property modifications.'

Assert-True ($source -match 'EditorSceneManager\.MarkSceneDirty\(renderer\.gameObject\.scene\)') `
    'Renderer material assignment must mark the owning scene dirty.'

function Get-EditDistance {
    param(
        [string]$A,
        [string]$B
    )

    if ($A -eq $B) {
        return 0
    }

    if ([string]::IsNullOrEmpty($A)) {
        return $B.Length
    }

    if ([string]::IsNullOrEmpty($B)) {
        return $A.Length
    }

    $previous = New-Object int[] ($B.Length + 1)
    $current = New-Object int[] ($B.Length + 1)
    for ($j = 0; $j -le $B.Length; $j++) {
        $previous[$j] = $j
    }

    for ($i = 1; $i -le $A.Length; $i++) {
        $current[0] = $i
        for ($j = 1; $j -le $B.Length; $j++) {
            $cost = if ($A[$i - 1] -eq $B[$j - 1]) { 0 } else { 1 }
            $current[$j] = [Math]::Min([Math]::Min($current[$j - 1] + 1, $previous[$j] + 1), $previous[$j - 1] + $cost)
        }

        $temp = $previous
        $previous = $current
        $current = $temp
    }

    return $previous[$B.Length]
}

function Test-SafeVariantOneWay {
    param(
        [string]$BaseKey,
        [string]$VariantKey
    )

    if ([string]::IsNullOrEmpty($BaseKey) -or [string]::IsNullOrEmpty($VariantKey)) {
        return $false
    }

    if ($BaseKey.Length -lt 3 -or $VariantKey.Length -le $BaseKey.Length) {
        return $false
    }

    if (-not $VariantKey.StartsWith($BaseKey, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $false
    }

    $suffix = $VariantKey.Substring($BaseKey.Length)
    if ($suffix.StartsWith('_', [System.StringComparison]::OrdinalIgnoreCase)) {
        $suffix = $suffix.Substring(1)
    }

    if ([string]::IsNullOrEmpty($suffix)) {
        return $false
    }

    for ($i = 0; $i -lt $suffix.Length; $i++) {
        if (-not [char]::IsDigit($suffix[$i])) {
            return $false
        }
    }

    return $true
}

function Test-Compatible {
    param(
        [string]$Required,
        [string]$Candidate
    )

    if ([string]::IsNullOrEmpty($Required) -or [string]::IsNullOrEmpty($Candidate)) {
        return $false
    }

    if ($Required -eq $Candidate) {
        return $true
    }

    if ((Test-SafeVariantOneWay $Required $Candidate) -or (Test-SafeVariantOneWay $Candidate $Required)) {
        return $true
    }

    return $Required.Length -ge 4 `
        -and $Candidate.Length -ge 4 `
        -and $Required.Length -ge 5 `
        -and $Candidate.Length -ge 5 `
        -and $Required.StartsWith($Candidate.Substring(0, 2), [System.StringComparison]::OrdinalIgnoreCase) `
        -and (Get-EditDistance $Required $Candidate) -le 1
}

Assert-True (-not (Test-Compatible 'qizi' 'bazi')) 'qizi must not be compatible with bazi.'
Assert-True (-not (Test-Compatible 'qizi2' 'bazi')) 'qizi2 must not be compatible with bazi.'
Assert-True (Test-Compatible 'wujian' 'wujuan') 'wujian should remain compatible with wujuan.'
Assert-True (Test-Compatible 'qizi' 'qizi2') 'qizi should remain compatible with qizi2.'
Assert-True (Test-Compatible 'qizi' 'qizi_01') 'qizi should remain compatible with qizi_01.'

Write-Output 'Material key compatibility source checks passed.'

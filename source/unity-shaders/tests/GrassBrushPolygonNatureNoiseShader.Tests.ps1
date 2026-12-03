$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$shaderPath = Join-Path $projectRoot 'Assets\Res\Shaders\Xxshader\Environment\GrassBrushPolygonNatureNoiseLit.shader'
$passPath = Join-Path $projectRoot 'Assets\Res\Shaders\Xx\Shader\Environment\GrassBrushPolygonNatureNoiseForwardPass.hlsl'

function Assert-True {
    param(
        [bool]$Condition,
        [string]$Message
    )

    if (-not $Condition) {
        throw $Message
    }
}

Assert-True (Test-Path -LiteralPath $shaderPath) "缺少独立 Shader：$shaderPath"
Assert-True (Test-Path -LiteralPath $passPath) "缺少独立 HLSL Pass：$passPath"

$shader = Get-Content -LiteralPath $shaderPath -Raw -Encoding UTF8
$pass = Get-Content -LiteralPath $passPath -Raw -Encoding UTF8

Assert-True ($shader.Contains('Shader "SampleProject/Env/GrassBrushPolygonNatureNoiseLit"')) 'ShaderLab 名称不正确。'
Assert-True ($shader.Contains('_NoiseColor')) '缺少小尺度噪声颜色。'
Assert-True ($shader.Contains('_BaseColor')) '缺少基础颜色。'
Assert-True ($shader.Contains('_LargeNoiseColor')) '缺少大尺度噪声颜色。'
Assert-True ($shader.Contains('_SmallNoiseScale')) '缺少小尺度世界噪声参数。'
Assert-True ($shader.Contains('_LargeNoiseScale')) '缺少大尺度世界噪声参数。'
Assert-True ($shader.Contains('_FlatColorSwitch')) '缺少贴图/纯噪声颜色切换参数。'
Assert-True ($shader.Contains('GrassBrushPolygonNatureNoiseForwardPass.hlsl')) 'Shader 未引用独立 HLSL Pass。'

$simplexCalls = [regex]::Matches($pass, 'SimplexNoise3D\s*\(').Count - 1
Assert-True ($simplexCalls -eq 2) "片元颜色链路必须恰好调用两次 3D Simplex，实际为 $simplexCalls 次。"
Assert-True ($pass.Contains('lerp(_NoiseColor.rgb, _BaseColor.rgb, smallNoise)')) '小尺度噪声没有按参考链路混合前两种颜色。'
Assert-True ($pass.Contains('lerp(smallNoiseColor, _LargeNoiseColor.rgb, largeNoise)')) '大尺度噪声没有按参考链路混合第三种颜色。'
Assert-True ($pass.Contains('max(baseMap.rgb, noiseColor)')) '贴图与噪声颜色没有按 Polygon Nature 参考方式做 max 合成。'
Assert-True (-not $pass.Contains('input.color.rgb')) 'Polygon Nature 颜色链路不得使用 Mesh 顶点 RGB，否则蓝色遮罩会覆盖世界噪声。'
Assert-True ($pass.Contains('half3 color = groundedTipMultiplier * polygonNatureColor;')) '世界噪声必须保留在根尖与贴地乘色后的最终颜色中。'
Assert-True ($pass.Contains('clip(baseMap.a - _AlphaClip)')) '没有保留 Alpha Clip。'
Assert-True ($pass.Contains('MainLightRealtimeShadow')) '没有保留实时阴影。'
Assert-True ($pass.Contains('MixFog')) '没有保留雾。'

$shaderBytes = [IO.File]::ReadAllBytes($shaderPath)
$passBytes = [IO.File]::ReadAllBytes($passPath)
$shaderText = [Text.Encoding]::UTF8.GetString($shaderBytes)
$passText = [Text.Encoding]::UTF8.GetString($passBytes)
Assert-True (-not [regex]::IsMatch($shaderText, '(?<!\r)\n')) 'Shader 存在非 CRLF 换行。'
Assert-True (-not [regex]::IsMatch($passText, '(?<!\r)\n')) 'HLSL 存在非 CRLF 换行。'
Assert-True (-not ($shaderText.Contains([char]0xFFFD) -or $passText.Contains([char]0xFFFD))) 'Shader/HLSL 存在替换字符。'

Write-Output 'PASS: Polygon Nature 双层 3D 世界噪声 Shader 契约全部满足。'

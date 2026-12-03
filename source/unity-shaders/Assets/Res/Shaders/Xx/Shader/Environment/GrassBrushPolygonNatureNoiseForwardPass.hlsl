#ifndef XX_GRASS_BRUSH_POLYGON_NATURE_NOISE_FORWARD_PASS_INCLUDED
#define XX_GRASS_BRUSH_POLYGON_NATURE_NOISE_FORWARD_PASS_INCLUDED

#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

TEXTURE2D(_BaseMap);
SAMPLER(sampler_BaseMap);

CBUFFER_START(UnityPerMaterial)
float4 _BaseMap_ST;
half4 _TipColor;
half4 _NoiseColor;
half4 _BaseColor;
half4 _LargeNoiseColor;
half4 _ShadowColor;
half _OutlineIntensity;
half _AlphaClip;
half _ColorStrength;
half _ColorSoftness;
half _SmallNoiseScale;
half _LargeNoiseScale;
half _FlatColorSwitch;
half _GroundMatchStrength;
half _ReceiveShadows;
half _ReceiveBakedShadowMask;
half _ShadowStrength;
half _WindIntensity;
half _WindFrequency;
half _WindScale;
CBUFFER_END

struct GrassPolygonNatureAttributes
{
    float4 positionOS : POSITION;
    half3 normalOS : NORMAL;
    float4 tangentOS : TANGENT;
    float2 uv : TEXCOORD0;
    float2 uv1 : TEXCOORD1;
    half4 color : COLOR;
};

struct GrassPolygonNatureVaryings
{
    float4 positionCS : SV_POSITION;
    float3 positionWS : TEXCOORD0;
    float2 uv : TEXCOORD1;
    half4 color : COLOR;
    half fogFactor : TEXCOORD2;
    float4 shadowCoord : TEXCOORD3;
    half bakedShadow : TEXCOORD4;
};

float4 Modulo289(float4 value)
{
    return value - floor(value / 289.0) * 289.0;
}

float3 Modulo289(float3 value)
{
    return value - floor(value / 289.0) * 289.0;
}

float4 PermuteSimplex(float4 value)
{
    return Modulo289((value * 34.0 + 1.0) * value);
}

float4 TaylorInverseSqrt(float4 value)
{
    return 1.79284291400159 - value * 0.85373472095314;
}

float SimplexNoise3D(float3 value)
{
    const float2 simplexConstants = float2(1.0 / 6.0, 1.0 / 3.0);
    float3 cell = floor(value + dot(value, simplexConstants.yyy));
    float3 offset0 = value - cell + dot(cell, simplexConstants.xxx);
    float3 greater = step(offset0.yzx, offset0.xyz);
    float3 lesser = 1.0 - greater;
    float3 corner1 = min(greater.xyz, lesser.zxy);
    float3 corner2 = max(greater.xyz, lesser.zxy);
    float3 offset1 = offset0 - corner1 + simplexConstants.xxx;
    float3 offset2 = offset0 - corner2 + simplexConstants.yyy;
    float3 offset3 = offset0 - 0.5;
    cell = Modulo289(cell);

    float4 permutation = PermuteSimplex(
        PermuteSimplex(
            PermuteSimplex(cell.z + float4(0.0, corner1.z, corner2.z, 1.0))
            + cell.y + float4(0.0, corner1.y, corner2.y, 1.0))
        + cell.x + float4(0.0, corner1.x, corner2.x, 1.0));
    float4 gradientIndex = permutation - 49.0 * floor(permutation / 49.0);
    float4 gradientXIndex = floor(gradientIndex / 7.0);
    float4 gradientYIndex = floor(gradientIndex - 7.0 * gradientXIndex);
    float4 gradientX = (gradientXIndex * 2.0 + 0.5) / 7.0 - 1.0;
    float4 gradientY = (gradientYIndex * 2.0 + 0.5) / 7.0 - 1.0;
    float4 gradientZ = 1.0 - abs(gradientX) - abs(gradientY);
    float4 gradientPair0 = float4(gradientX.xy, gradientY.xy);
    float4 gradientPair1 = float4(gradientX.zw, gradientY.zw);
    float4 sign0 = floor(gradientPair0) * 2.0 + 1.0;
    float4 sign1 = floor(gradientPair1) * 2.0 + 1.0;
    float4 zeroMask = -step(gradientZ, 0.0);
    float4 adjusted0 = gradientPair0.xzyw + sign0.xzyw * zeroMask.xxyy;
    float4 adjusted1 = gradientPair1.xzyw + sign1.xzyw * zeroMask.zzww;
    float3 gradient0 = float3(adjusted0.xy, gradientZ.x);
    float3 gradient1 = float3(adjusted0.zw, gradientZ.y);
    float3 gradient2 = float3(adjusted1.xy, gradientZ.z);
    float3 gradient3 = float3(adjusted1.zw, gradientZ.w);
    float4 normalization = TaylorInverseSqrt(float4(
        dot(gradient0, gradient0),
        dot(gradient1, gradient1),
        dot(gradient2, gradient2),
        dot(gradient3, gradient3)));
    gradient0 *= normalization.x;
    gradient1 *= normalization.y;
    gradient2 *= normalization.z;
    gradient3 *= normalization.w;
    float4 attenuation = max(
        0.6 - float4(
            dot(offset0, offset0),
            dot(offset1, offset1),
            dot(offset2, offset2),
            dot(offset3, offset3)),
        0.0);
    attenuation *= attenuation;
    attenuation *= attenuation;
    float4 contribution = float4(
        dot(offset0, gradient0),
        dot(offset1, gradient1),
        dot(offset2, gradient2),
        dot(offset3, gradient3));
    return 42.0 * dot(attenuation, contribution);
}

half3 EvaluatePolygonNatureColor(float3 positionWS, half3 baseMap)
{
    float3 halfWorldPosition = positionWS * 0.5;
    half smallNoise = saturate(SimplexNoise3D(halfWorldPosition * _SmallNoiseScale) * 0.5 + 0.5);
    half3 smallNoiseColor = lerp(_NoiseColor.rgb, _BaseColor.rgb, smallNoise);
    half largeNoise = saturate(SimplexNoise3D(halfWorldPosition * (_LargeNoiseScale * 0.2)) * 0.5 + 0.5);
    half3 noiseColor = lerp(smallNoiseColor, _LargeNoiseColor.rgb, largeNoise);
    half3 texturedNoiseColor = max(baseMap.rgb, noiseColor);
    half3 detailedNoiseColor = lerp(noiseColor, texturedNoiseColor, saturate(_OutlineIntensity));
    return lerp(detailedNoiseColor, noiseColor, saturate(_FlatColorSwitch));
}

half CalculateGrassTipWeight(half heightWeight)
{
    half colorRange = saturate(_ColorStrength);
    half tipWeight = saturate((heightWeight - colorRange) / max(half(1.0) - colorRange, half(0.0001)));
    tipWeight = colorRange >= half(1.0) ? half(0.0) : tipWeight;
    half hardWeight = tipWeight * tipWeight;
    half softness = saturate(_ColorSoftness);
    half inverseTipWeight = half(1.0) - tipWeight;
    half inverseTipWeight2 = inverseTipWeight * inverseTipWeight;
    half inverseTipWeight4 = inverseTipWeight2 * inverseTipWeight2;
    half verySoftWeight = half(1.0) - inverseTipWeight4 * inverseTipWeight4;
    half hardToLinear = lerp(hardWeight, tipWeight, saturate(softness * half(2.0)));
    half linearToSoft = lerp(tipWeight, verySoftWeight, saturate((softness - half(0.5)) * half(2.0)));
    return softness < half(0.5) ? hardToLinear : linearToSoft;
}

GrassPolygonNatureVaryings GrassPolygonNatureVert(GrassPolygonNatureAttributes input)
{
    GrassPolygonNatureVaryings output = (GrassPolygonNatureVaryings)0;
    half windWeight = saturate(input.color.a);
    float wave = sin((input.positionOS.x + input.positionOS.z) * _WindScale + _Time.y * _WindFrequency);
    input.positionOS.xz += float2(wave, cos(wave + _Time.y)) * _WindIntensity * windWeight;

    VertexPositionInputs vertexInput = GetVertexPositionInputs(input.positionOS.xyz);
    output.positionCS = vertexInput.positionCS;
    output.positionWS = vertexInput.positionWS;
    output.uv = TRANSFORM_TEX(input.uv, _BaseMap);
    output.color = input.color;
    output.fogFactor = ComputeFogFactor(vertexInput.positionCS.z);
    output.shadowCoord = GetShadowCoord(vertexInput);
    output.bakedShadow = input.uv1.x <= half(0.0001) ? half(1.0) : saturate(input.uv1.x);
    return output;
}

half4 GrassPolygonNatureFrag(GrassPolygonNatureVaryings input) : SV_Target
{
    half4 baseMap = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, input.uv);
    clip(baseMap.a - _AlphaClip);

    half tipWeight = CalculateGrassTipWeight(input.color.a);
    half3 tipColorMultiplier = lerp(half3(1.0, 1.0, 1.0), _TipColor.rgb, tipWeight);
    half3 polygonNatureColor = EvaluatePolygonNatureColor(input.positionWS, baseMap.rgb);
    half groundMatchWeight = saturate((half(1.0) - tipWeight) * _GroundMatchStrength);
    half3 groundedTipMultiplier = lerp(
        tipColorMultiplier,
        half3(1.0, 1.0, 1.0),
        groundMatchWeight);
    half3 color = groundedTipMultiplier * polygonNatureColor;

    half receiveRealtimeShadow = _ReceiveShadows > half(0.0) ? half(1.0) : half(0.0);
    half receiveBakedShadow = _ReceiveBakedShadowMask > half(0.0) ? half(1.0) : half(0.0);
    half realtimeShadowAmount = saturate(1.0h - MainLightRealtimeShadow(input.shadowCoord));
    half bakedShadowAmount = saturate(1.0h - input.bakedShadow);
    half shadowAmount = saturate(
        (realtimeShadowAmount * receiveRealtimeShadow + bakedShadowAmount * receiveBakedShadow)
        * _ShadowStrength);
    color = lerp(color, color * _ShadowColor.rgb, shadowAmount);
    color = MixFog(color, input.fogFactor);
    return half4(color, baseMap.a);
}

#endif

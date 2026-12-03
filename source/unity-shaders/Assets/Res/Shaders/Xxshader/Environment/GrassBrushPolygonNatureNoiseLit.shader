Shader "SampleProject/Env/GrassBrushPolygonNatureNoiseLit"
{
    Properties
    {
        [MainTexture] _BaseMap ("草贴图", 2D) = "white" {}
        _OutlineIntensity ("贴图细节强度", Range(0, 1)) = 1
        _AlphaClip ("透明裁剪", Range(0, 1)) = 0.5
        [HDR] _TipColor ("草尖颜色", Color) = (1,1,1,1)
        _ColorStrength ("根尖渐变范围", Range(0, 1)) = 1
        _ColorSoftness ("根尖渐变柔和度", Range(0, 1)) = 0.5

        [Header(Polygon Nature World Noise)]
        _NoiseColor ("小尺度噪声颜色", Color) = (0.56,0.63,0.08,1)
        _BaseColor ("基础颜色", Color) = (0.10,0.28,0.08,1)
        _LargeNoiseColor ("大尺度噪声颜色", Color) = (0.08,0.20,0.36,1)
        _SmallNoiseScale ("小尺度世界噪声", Range(0, 1)) = 0.748
        _LargeNoiseScale ("大尺度世界噪声", Range(0, 1)) = 0.368
        [Toggle] _FlatColorSwitch ("仅使用噪声颜色", Float) = 0

        _GroundMatchStrength ("根部贴地强度", Range(0, 1)) = 1
        [Toggle] _ZWrite ("深度写入", Float) = 1
        [Toggle] _ReceiveShadows ("接收投影阴影", Float) = 0
        [Toggle] _ReceiveBakedShadowMask ("接收烘焙ShadowMask", Float) = 1
        _ShadowColor ("投影阴影颜色", Color) = (0.45,0.5,0.6,1)
        _ShadowStrength ("投影阴影强度", Range(0, 1)) = 1
        _WindIntensity ("风动强度", Range(0, 1)) = 0.04
        _WindFrequency ("风动频率", Range(0.1, 10)) = 1.5
        _WindScale ("风动缩放", Range(0.1, 10)) = 1.1
    }

    SubShader
    {
        Tags
        {
            "RenderType" = "TransparentCutout"
            "Queue" = "Transparent"
            "RenderPipeline" = "UniversalPipeline"
            "IgnoreProjector" = "True"
        }

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            Cull Off
            ZWrite [_ZWrite]

            HLSLPROGRAM
            #pragma vertex GrassPolygonNatureVert
            #pragma fragment GrassPolygonNatureFrag
            #pragma multi_compile_fog
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile_fragment _ _SHADOWS_SOFT

            #include "../../Xx/Shader/Environment/GrassBrushPolygonNatureNoiseForwardPass.hlsl"
            ENDHLSL
        }
    }
}

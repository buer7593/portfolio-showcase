Shader "SampleProject/Env/TerrainMaskBlend"
{
    Properties
    {
        _TerrainMask ("RGBA 地表绘制 Mask", 2D) = "black" {}
        [MainTexture] _RoadTex ("R 草地底图", 2D) = "white" {}
        _GrassTex ("G 地面贴图", 2D) = "white" {}
        _RoadUvParams ("草地 UV 参数", Vector) = (1,1,0,0)
        _GrassUvParams ("地面 UV 参数", Vector) = (1,1,0,0)
        [HideInInspector] _RoadUvRotation ("草地 UV 旋转预计算", Vector) = (1,0,0,0)
        [HideInInspector] _GrassUvRotation ("地面 UV 旋转预计算", Vector) = (1,0,0,0)
        _RoadColor ("R 草地颜色", Color) = (1,1,1,1)
        _GrassColor ("G 地面颜色", Color) = (1,1,1,1)
        _RoadOverlayColor ("B 草地叠色", Color) = (1,1,1,1)
        _GrassOverlayColor ("A 地面叠色", Color) = (1,1,1,1)
        _RoadBrightness ("R 草地亮度", Range(0, 3)) = 1
        _GrassBrightness ("G 地面亮度", Range(0, 3)) = 1
        _RoadOverlayBrightness ("B 草地叠色亮度", Range(0, 3)) = 1
        _GrassOverlayBrightness ("A 地面叠色亮度", Range(0, 3)) = 1
        _GrassOutlineColor ("基底边缘描边颜色", Color) = (0,0,0,1)
        _GrassOutlineWidth ("基底边缘描边宽度", Range(0.1, 8)) = 1
        _GrassOutlineStrength ("基底边缘描边强度", Range(0, 3)) = 0
        _RoadOverlayOutlineColor ("B 草地叠色描边颜色", Color) = (0,0,0,1)
        _RoadOverlayOutlineWidth ("B 草地叠色描边宽度", Range(0.1, 8)) = 1
        _RoadOverlayOutlineStrength ("B 草地叠色描边强度", Range(0, 3)) = 0
        _GrassOverlayOutlineColor ("A 地面叠色描边颜色", Color) = (0,0,0,1)
        _GrassOverlayOutlineWidth ("A 地面叠色描边宽度", Range(0.1, 8)) = 1
        _GrassOverlayOutlineStrength ("A 地面叠色描边强度", Range(0, 3)) = 0
        _UseOutlineMask ("启用描边范围 Mask", Float) = 0
        _OutlineMask ("描边范围 Mask", 2D) = "white" {}
        _GrassOutlineThreshold ("描边阈值", Range(0, 1)) = 0.5
        _GrassOutlineSoftness ("描边柔和度", Range(0.001, 1)) = 0.15
        _GrassOutlineBoost ("描边增强", Range(1, 16)) = 4
    }

    SubShader
    {
        Tags
        {
            "RenderType" = "Opaque"
            "RenderPipeline" = "UniversalPipeline"
        }

        Pass
        {
            Name "ForwardLit"
            Tags { "LightMode" = "UniversalForward" }

            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_fog
            #pragma shader_feature_local _TERRAIN_MASK_BRUSH_OUTLINE_MASK

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"

            TEXTURE2D(_TerrainMask);
            SAMPLER(sampler_TerrainMask);
            TEXTURE2D(_RoadTex);
            SAMPLER(sampler_RoadTex);
            TEXTURE2D(_GrassTex);
            SAMPLER(sampler_GrassTex);
            TEXTURE2D(_OutlineMask);
            SAMPLER(sampler_OutlineMask);

            CBUFFER_START(UnityPerMaterial)
            float4 _TerrainMask_ST;
            float4 _RoadTex_ST;
            float4 _GrassTex_ST;
            float4 _RoadUvParams;
            float4 _GrassUvParams;
            float4 _RoadUvRotation;
            float4 _GrassUvRotation;
            half4 _RoadColor;
            half4 _GrassColor;
            half4 _RoadOverlayColor;
            half4 _GrassOverlayColor;
            half _RoadBrightness;
            half _GrassBrightness;
            half _RoadOverlayBrightness;
            half _GrassOverlayBrightness;
            half4 _GrassOutlineColor;
            half _GrassOutlineWidth;
            half _GrassOutlineStrength;
            half4 _RoadOverlayOutlineColor;
            half _RoadOverlayOutlineWidth;
            half _RoadOverlayOutlineStrength;
            half4 _GrassOverlayOutlineColor;
            half _GrassOverlayOutlineWidth;
            half _GrassOverlayOutlineStrength;
            half _UseOutlineMask;
            half _GrassOutlineThreshold;
            half _GrassOutlineSoftness;
            half _GrassOutlineBoost;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                float2 uv0 : TEXCOORD0;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float2 uv0 : TEXCOORD0;
                half fogFactor : TEXCOORD1;
            };

            Varyings vert(Attributes input)
            {
                Varyings output = (Varyings)0;
                VertexPositionInputs vertexInput = GetVertexPositionInputs(input.positionOS.xyz);
                output.positionCS = vertexInput.positionCS;
                output.uv0 = input.uv0;
                output.fogFactor = ComputeFogFactor(vertexInput.positionCS.z);
                return output;
            }

            float2 TransformLayerUv(float2 uv, float4 uvParams, float4 uvRotation)
            {
                float2 centered = uv - 0.5;
                float c = uvRotation.x;
                float s = uvRotation.y;
                float2 rotated = float2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
                return rotated * uvParams.xy + 0.5;
            }

            half3 ApplyColorOverlay(half3 color, half3 overlayColor, half weight, half brightness)
            {
                half3 overlay = color * overlayColor * brightness;
                return lerp(color, overlay, saturate(weight));
            }

            half CalculateFwidthOutline(half weight, half width)
            {
                half edgeBand = max(fwidth(weight) * width, 0.0001h);
                half distanceToEdge = abs(weight - _GrassOutlineThreshold);
                half edge = 1.0h - smoothstep(edgeBand, edgeBand + _GrassOutlineSoftness, distanceToEdge);
                return saturate(edge * _GrassOutlineBoost);
            }

            half3 ApplyOutline(half3 color, half3 outlineColor, half weight)
            {
                return lerp(color, color * outlineColor, saturate(weight));
            }

            half GetOutlineRange(float2 maskUv)
            {
                #if defined(_TERRAIN_MASK_BRUSH_OUTLINE_MASK)
                if (_UseOutlineMask < 0.5h)
                {
                    return 1.0h;
                }

                half4 outlineMask = SAMPLE_TEXTURE2D(_OutlineMask, sampler_OutlineMask, maskUv);
                return saturate(outlineMask.r);
                #else
                return 1.0h;
                #endif
            }

            half4 frag(Varyings input) : SV_Target
            {
                float2 maskUv = TRANSFORM_TEX(input.uv0, _TerrainMask);
                float2 grassUv = TransformLayerUv(input.uv0, _RoadUvParams, _RoadUvRotation);
                float2 groundUv = TransformLayerUv(input.uv0, _GrassUvParams, _GrassUvRotation);

                half4 mask = SAMPLE_TEXTURE2D(_TerrainMask, sampler_TerrainMask, maskUv);
                half groundWeight = saturate(mask.g * (1.0h - mask.r));
                half grassWeight = 1.0h - groundWeight;
                half grassOverlayWeight = saturate(mask.b * grassWeight);
                half groundOverlayWeight = saturate(mask.a * groundWeight);

                half3 grassTex = SAMPLE_TEXTURE2D(_RoadTex, sampler_RoadTex, grassUv).rgb * _RoadColor.rgb * _RoadBrightness;
                half3 groundTex = SAMPLE_TEXTURE2D(_GrassTex, sampler_GrassTex, groundUv).rgb * _GrassColor.rgb * _GrassBrightness;

                half3 color = lerp(grassTex, groundTex, groundWeight);
                color = ApplyColorOverlay(color, _RoadOverlayColor.rgb, grassOverlayWeight, _RoadOverlayBrightness);
                color = ApplyColorOverlay(color, _GrassOverlayColor.rgb, groundOverlayWeight, _GrassOverlayBrightness);

                bool useBaseOutline = _GrassOutlineStrength > 0.0001h;
                bool useGrassOverlayOutline = _RoadOverlayOutlineStrength > 0.0001h;
                bool useGroundOverlayOutline = _GrassOverlayOutlineStrength > 0.0001h;

                if (useBaseOutline || useGrassOverlayOutline || useGroundOverlayOutline)
                {
                    half outlineRange = GetOutlineRange(maskUv);
                    if (useBaseOutline)
                    {
                        half baseOutline = CalculateFwidthOutline(grassWeight, _GrassOutlineWidth);
                        color = ApplyOutline(color, _GrassOutlineColor.rgb, baseOutline * _GrassOutlineStrength * outlineRange);
                    }

                    if (useGrassOverlayOutline)
                    {
                        half grassOverlayOutline = CalculateFwidthOutline(grassOverlayWeight, _RoadOverlayOutlineWidth);
                        color = ApplyOutline(color, _RoadOverlayOutlineColor.rgb, grassOverlayOutline * _RoadOverlayOutlineStrength * outlineRange);
                    }

                    if (useGroundOverlayOutline)
                    {
                        half groundOverlayOutline = CalculateFwidthOutline(groundOverlayWeight, _GrassOverlayOutlineWidth);
                        color = ApplyOutline(color, _GrassOverlayOutlineColor.rgb, groundOverlayOutline * _GrassOverlayOutlineStrength * outlineRange);
                    }
                }

                color = MixFog(color, input.fogFactor);
                return half4(color, 1.0h);
            }
            ENDHLSL
        }
    }
    CustomEditor "SampleProject.EditorTools.TerrainMaskBrush.TerrainMaskBlendShaderGUI"
}

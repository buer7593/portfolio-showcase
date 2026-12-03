Shader "SampleProject/Env/GrassBrushWorldColorLit"
{
    Properties
    {
        [MainTexture] _BaseMap ("草贴图", 2D) = "white" {}
        _OutlineIntensity ("贴图细节强度", Range(0, 1)) = 0
        _AlphaClip ("透明裁剪", Range(0, 1)) = 0.5
        [HDR] _TipColor ("草尖颜色", Color) = (1,1,1,1)
        _ColorStrength ("根尖渐变范围", Range(0, 1)) = 1
        _ColorSoftness ("根尖渐变柔和度", Range(0, 1)) = 0.5
        [Header(World Color Variation)]
        _WorldColorA ("世界色调 A", Color) = (1,1,1,1)
        _WorldColorB ("世界色调 B", Color) = (1,1,1,1)
        _WorldColorBlockSize ("世界色块尺寸", Range(1, 50)) = 8
        _WorldColorStrength ("世界色差强度", Range(0, 1)) = 0
        _WorldColorOffset ("世界色块偏移", Vector) = (0,0,0,0)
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
            #pragma vertex vert
            #pragma fragment frag
            #pragma multi_compile_fog
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile_fragment _ _SHADOWS_SOFT

            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

            TEXTURE2D(_BaseMap);
            SAMPLER(sampler_BaseMap);

            CBUFFER_START(UnityPerMaterial)
            float4 _BaseMap_ST;
            half4 _TipColor;
            half4 _WorldColorA;
            half4 _WorldColorB;
            half4 _ShadowColor;
            float4 _WorldColorOffset;
            half _OutlineIntensity;
            half _AlphaClip;
            half _ColorStrength;
            half _ColorSoftness;
            half _WorldColorBlockSize;
            half _WorldColorStrength;
            half _GroundMatchStrength;
            half _ReceiveShadows;
            half _ReceiveBakedShadowMask;
            half _ShadowStrength;
            half _WindIntensity;
            half _WindFrequency;
            half _WindScale;
            CBUFFER_END

            struct Attributes
            {
                float4 positionOS : POSITION;
                half3 normalOS : NORMAL;
                float4 tangentOS : TANGENT;
                float2 uv : TEXCOORD0;
                float2 uv1 : TEXCOORD1;
                half4 color : COLOR;
            };

            struct Varyings
            {
                float4 positionCS : SV_POSITION;
                float3 positionWS : TEXCOORD0;
                half3 normalWS : TEXCOORD1;
                float2 uv : TEXCOORD2;
                half4 color : COLOR;
                half fogFactor : TEXCOORD3;
                float4 shadowCoord : TEXCOORD4;
                half bakedShadow : TEXCOORD5;
                half worldColorMask : TEXCOORD6;
            };

            half HashWorldColor(float2 cell)
            {
                return frac(sin(dot(cell, float2(127.1, 311.7))) * 43758.5453);
            }

            half ValueNoiseWorldColor(float2 position)
            {
                float2 cell = floor(position);
                float2 fraction = frac(position);
                fraction = fraction * fraction * (3.0 - 2.0 * fraction);
                half bottom = lerp(
                    HashWorldColor(cell),
                    HashWorldColor(cell + float2(1.0, 0.0)),
                    fraction.x
                );
                half top = lerp(
                    HashWorldColor(cell + float2(0.0, 1.0)),
                    HashWorldColor(cell + float2(1.0, 1.0)),
                    fraction.x
                );
                return lerp(bottom, top, fraction.y);
            }

            Varyings vert(Attributes input)
            {
                Varyings output = (Varyings)0;
                float3 unbentPositionWS = TransformObjectToWorld(input.positionOS.xyz);
                float2 worldColorPosition =
                    (unbentPositionWS.xz + _WorldColorOffset.xy)
                    / max(_WorldColorBlockSize, half(0.001));
                output.worldColorMask = ValueNoiseWorldColor(worldColorPosition);

                half windWeight = saturate(input.color.a);
                float wave = sin((input.positionOS.x + input.positionOS.z) * _WindScale + _Time.y * _WindFrequency);
                input.positionOS.xz += float2(wave, cos(wave + _Time.y)) * _WindIntensity * windWeight;

                VertexPositionInputs vertexInput = GetVertexPositionInputs(input.positionOS.xyz);
                VertexNormalInputs normalInput = GetVertexNormalInputs(input.normalOS, input.tangentOS);
                output.positionCS = vertexInput.positionCS;
                output.positionWS = vertexInput.positionWS;
                output.normalWS = normalInput.normalWS;
                output.uv = TRANSFORM_TEX(input.uv, _BaseMap);
                output.color = input.color;
                output.fogFactor = ComputeFogFactor(vertexInput.positionCS.z);
                output.shadowCoord = GetShadowCoord(vertexInput);
                output.bakedShadow = input.uv1.x <= half(0.0001) ? half(1.0) : saturate(input.uv1.x);
                return output;
            }

            half4 frag(Varyings input) : SV_Target
            {
                half4 baseMap = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, input.uv);
                clip(baseMap.a - _AlphaClip);

                half colorRange = saturate(_ColorStrength);
                half tipWeight = saturate((input.color.a - colorRange) / max(half(1.0) - colorRange, half(0.0001)));
                tipWeight = colorRange >= half(1.0) ? half(0.0) : tipWeight;
                half hardWeight = tipWeight * tipWeight;
                half softness = saturate(_ColorSoftness);
                half invTipWeight = half(1.0) - tipWeight;
                half invTipWeight2 = invTipWeight * invTipWeight;
                half invTipWeight4 = invTipWeight2 * invTipWeight2;
                half verySoftWeight = half(1.0) - invTipWeight4 * invTipWeight4;
                half hardToLinear = lerp(hardWeight, tipWeight, saturate(softness * half(2.0)));
                half linearToSoft = lerp(tipWeight, verySoftWeight, saturate((softness - half(0.5)) * half(2.0)));
                tipWeight = softness < half(0.5) ? hardToLinear : linearToSoft;
                half3 groundColor = input.color.rgb;
                half3 color = lerp(groundColor, groundColor * _TipColor.rgb, tipWeight);
                color = lerp(color, color * baseMap.rgb, _OutlineIntensity);

                half3 worldTint = lerp(_WorldColorA.rgb, _WorldColorB.rgb, input.worldColorMask);
                color = lerp(color, color * worldTint, saturate(_WorldColorStrength));

                half receiveRealtimeShadow = _ReceiveShadows > half(0.0) ? half(1.0) : half(0.0);
                half receiveBakedShadow = _ReceiveBakedShadowMask > half(0.0) ? half(1.0) : half(0.0);
                half realtimeShadowAmount = saturate(1.0h - MainLightRealtimeShadow(input.shadowCoord));
                half bakedShadowAmount = saturate(1.0h - input.bakedShadow);
                half shadowAmount = saturate((realtimeShadowAmount * receiveRealtimeShadow + bakedShadowAmount * receiveBakedShadow) * _ShadowStrength);
                half3 litColor = color;
                half3 visualGroundColor = groundColor;
                half groundMatchWeight = saturate((half(1.0) - tipWeight) * _GroundMatchStrength);
                litColor = lerp(litColor, visualGroundColor, groundMatchWeight);
                color = lerp(litColor, litColor * _ShadowColor.rgb, shadowAmount);
                color = MixFog(color, input.fogFactor);
                return half4(color, baseMap.a);
            }
            ENDHLSL
        }
    }
}

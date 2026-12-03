Shader "Hidden/XxTools/GlobalColorGradingPreview"
{
    SubShader
    {
        Tags { "RenderType" = "Opaque" }
        Cull Off
        ZWrite Off
        ZTest Always

        CGINCLUDE
        #include "UnityCG.cginc"

        sampler2D _SourceTex;
        sampler2D _SceneWithoutCharactersTex;
        float _HasAdjustments;
        float _Brightness;
        float _Contrast;
        float _Saturation;
        float _Hue;
        float _Temperature;
        float _Tint;
        float _Gamma;
        float _Shadows;
        float _Midtones;
        float _Highlights;
        float _CharacterMaskThreshold;
        float _CharacterMaskSoftness;

        float3 RgbToHsv(float3 c)
        {
            float4 k = float4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
            float4 p = lerp(float4(c.bg, k.wz), float4(c.gb, k.xy), step(c.b, c.g));
            float4 q = lerp(float4(p.xyw, c.r), float4(c.r, p.yzx), step(p.x, c.r));
            float d = q.x - min(q.w, q.y);
            float e = 1.0e-10;
            return float3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
        }

        float3 HsvToRgb(float3 c)
        {
            float4 k = float4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
            float3 p = abs(frac(c.xxx + k.xyz) * 6.0 - k.www);
            return c.z * lerp(k.xxx, saturate(p - k.xxx), c.y);
        }

        float3 ApplyHueSaturation(float3 color, float hueDegrees, float saturation)
        {
            float3 hsv = RgbToHsv(color);
            hsv.x = frac(hsv.x + hueDegrees / 360.0);
            hsv.y = saturate(hsv.y * (1.0 + saturation));
            return HsvToRgb(hsv);
        }

        float3 ApplyTemperatureTint(float3 color, float temperature, float tint)
        {
            color.r += temperature * 0.08;
            color.b -= temperature * 0.08;
            color.g += tint * 0.06;
            color.r -= tint * 0.03;
            color.b -= tint * 0.03;
            return color;
        }

        float3 ApplyContrastBrightnessGamma(float3 color, float contrast, float brightness, float gamma)
        {
            float contrastScale = contrast >= 0.0 ? 1.0 + contrast : 1.0 + contrast * 0.5;
            color = (color - 0.5) * contrastScale + 0.5 + brightness;

            float gammaValue = pow(2.0, -gamma);
            color.r = pow(saturate(color.r), gammaValue);
            color.g = pow(saturate(color.g), gammaValue);
            color.b = pow(saturate(color.b), gammaValue);
            return color;
        }

        float3 ApplyToneRanges(float3 color, float shadows, float midtones, float highlights)
        {
            float luminance = dot(color, float3(0.2126, 0.7152, 0.0722));
            float shadowWeight = saturate(1.0 - luminance * 2.0);
            float highlightWeight = saturate((luminance - 0.5) * 2.0);
            float midWeight = saturate(1.0 - abs(luminance - 0.5) * 2.0);
            float offset = shadows * shadowWeight + midtones * midWeight + highlights * highlightWeight;
            return color + offset;
        }

        float3 ApplyGlobalColorGrading(float3 color)
        {
            if (_HasAdjustments < 0.5)
            {
                return color;
            }

            color = ApplyHueSaturation(color, _Hue, _Saturation);
            color = ApplyTemperatureTint(color, _Temperature, _Tint);
            color = ApplyContrastBrightnessGamma(color, _Contrast, _Brightness, _Gamma);
            color = ApplyToneRanges(color, _Shadows, _Midtones, _Highlights);
            return saturate(color);
        }
        ENDCG

        Pass
        {
            Name "Passthrough"

            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag

            fixed4 frag(v2f_img input) : SV_Target
            {
                return tex2D(_SourceTex, input.uv);
            }
            ENDCG
        }

        Pass
        {
            Name "ColorGrading"

            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag

            fixed4 frag(v2f_img input) : SV_Target
            {
                fixed4 texel = tex2D(_SourceTex, input.uv);
                return fixed4(ApplyGlobalColorGrading(texel.rgb), texel.a);
            }
            ENDCG
        }

        Pass
        {
            Name "ColorGradingCharacterProtected"

            CGPROGRAM
            #pragma vertex vert_img
            #pragma fragment frag

            fixed4 frag(v2f_img input) : SV_Target
            {
                fixed4 fullSource = tex2D(_SourceTex, input.uv);
                fixed4 sceneOnly = tex2D(_SceneWithoutCharactersTex, input.uv);
                float diff = distance(fullSource.rgb, sceneOnly.rgb);
                float mask = smoothstep(_CharacterMaskThreshold, _CharacterMaskThreshold + _CharacterMaskSoftness, diff);
                float3 gradedScene = ApplyGlobalColorGrading(sceneOnly.rgb);
                return fixed4(lerp(gradedScene, fullSource.rgb, mask), fullSource.a);
            }
            ENDCG
        }
    }
}

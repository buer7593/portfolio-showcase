using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public static class TextureColorProcessor
    {
        public static Texture2D CreateAdjustedTexture(Texture2D source, GlobalColorGradingSettings settings)
        {
            return CreateAdjustedTexture(source, settings, 0);
        }

        public static Texture2D CreateAdjustedTexture(Texture2D source, GlobalColorGradingSettings settings, int maxTextureSize)
        {
            var readable = CreateReadableCopy(source, maxTextureSize);
            var pixels = readable.GetPixels();
            for (var i = 0; i < pixels.Length; i++)
            {
                pixels[i] = ApplyAdjustments(pixels[i], settings);
            }

            var output = new Texture2D(readable.width, readable.height, TextureFormat.RGBA32, false, false);
            output.name = source.name + "_GlobalColorPreview";
            output.SetPixels(pixels);
            output.Apply(false, false);
            Object.DestroyImmediate(readable);
            return output;
        }

        public static Color ApplyAdjustments(Color input, GlobalColorGradingSettings settings)
        {
            var alpha = input.a;
            var color = new Color(input.r, input.g, input.b, 1f);

            color = ApplyHueSaturation(color, settings.Hue, settings.Saturation);
            color = ApplyTemperatureTint(color, settings.Temperature, settings.Tint);
            color = ApplyContrastBrightnessGamma(color, settings.Contrast, settings.Brightness, settings.Gamma);
            color = ApplyToneRanges(color, settings.Shadows, settings.Midtones, settings.Highlights);

            color.r = Mathf.Clamp01(color.r);
            color.g = Mathf.Clamp01(color.g);
            color.b = Mathf.Clamp01(color.b);
            color.a = alpha;
            return color;
        }

        private static Color ApplyHueSaturation(Color color, float hueDegrees, float saturation)
        {
            Color.RGBToHSV(color, out var h, out var s, out var v);
            h = Mathf.Repeat(h + hueDegrees / 360f, 1f);
            s = Mathf.Clamp01(s * (1f + saturation));
            return Color.HSVToRGB(h, s, v);
        }

        private static Color ApplyTemperatureTint(Color color, float temperature, float tint)
        {
            color.r += temperature * 0.08f;
            color.b -= temperature * 0.08f;
            color.g += tint * 0.06f;
            color.r -= tint * 0.03f;
            color.b -= tint * 0.03f;
            return color;
        }

        private static Color ApplyContrastBrightnessGamma(Color color, float contrast, float brightness, float gamma)
        {
            var contrastScale = contrast >= 0f ? 1f + contrast : 1f + contrast * 0.5f;
            color.r = (color.r - 0.5f) * contrastScale + 0.5f + brightness;
            color.g = (color.g - 0.5f) * contrastScale + 0.5f + brightness;
            color.b = (color.b - 0.5f) * contrastScale + 0.5f + brightness;

            var gammaValue = Mathf.Pow(2f, -gamma);
            color.r = Mathf.Pow(Mathf.Clamp01(color.r), gammaValue);
            color.g = Mathf.Pow(Mathf.Clamp01(color.g), gammaValue);
            color.b = Mathf.Pow(Mathf.Clamp01(color.b), gammaValue);
            return color;
        }

        private static Color ApplyToneRanges(Color color, float shadows, float midtones, float highlights)
        {
            var luminance = color.r * 0.2126f + color.g * 0.7152f + color.b * 0.0722f;
            var shadowWeight = Mathf.Clamp01(1f - luminance * 2f);
            var highlightWeight = Mathf.Clamp01((luminance - 0.5f) * 2f);
            var midWeight = Mathf.Clamp01(1f - Mathf.Abs(luminance - 0.5f) * 2f);
            var offset = shadows * shadowWeight + midtones * midWeight + highlights * highlightWeight;
            color.r += offset;
            color.g += offset;
            color.b += offset;
            return color;
        }

        private static Texture2D CreateReadableCopy(Texture2D source, int maxTextureSize)
        {
            var size = GetPreviewSize(source.width, source.height, maxTextureSize);
            var active = RenderTexture.active;
            var temporary = RenderTexture.GetTemporary(size.x, size.y, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default);
            try
            {
                Graphics.Blit(source, temporary);
                RenderTexture.active = temporary;
                var readable = new Texture2D(size.x, size.y, TextureFormat.RGBA32, false, false);
                readable.ReadPixels(new Rect(0, 0, size.x, size.y), 0, 0);
                readable.Apply(false, false);
                return readable;
            }
            finally
            {
                RenderTexture.active = active;
                RenderTexture.ReleaseTemporary(temporary);
            }
        }

        public static Vector2Int GetPreviewSize(int width, int height, int maxTextureSize)
        {
            if (maxTextureSize <= 0 || Mathf.Max(width, height) <= maxTextureSize)
            {
                return new Vector2Int(width, height);
            }

            var scale = maxTextureSize / (float)Mathf.Max(width, height);
            return new Vector2Int(
                Mathf.Max(1, Mathf.RoundToInt(width * scale)),
                Mathf.Max(1, Mathf.RoundToInt(height * scale)));
        }
    }
}

#if UNITY_EDITOR
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public static class TerrainMaskBrushPainter
    {
        public static readonly Color DefaultGrassMaskColor = new Color(1f, 0f, 0f, 0f);

        public static Texture2D CreateEditableMask(int width, int height)
        {
            return CreateEditableMask(width, height, Color.clear);
        }

        public static Texture2D CreateEditableMask(int width, int height, Color fill)
        {
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false, true)
            {
                name = "TerrainBrushMask",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var pixels = new Color[width * height];
            for (var i = 0; i < pixels.Length; i++)
            {
                pixels[i] = fill;
            }

            texture.SetPixels(pixels);
            texture.Apply(false, false);
            return texture;
        }

        public static void Paint(Texture2D mask, Vector2 uv, TerrainMaskBrushChannel channel, float radius, float strength, float softness, bool erase)
        {
            Paint(mask, uv, channel, radius, strength, softness, erase, null);
        }

        public static void Paint(Texture2D mask, Vector2 uv, TerrainMaskBrushChannel channel, float radius, float strength, float softness, bool erase, TerrainMaskBrushPreset preset)
        {
            Paint(mask, uv, channel, radius, strength, softness, erase, preset, 0f);
        }

        public static void Paint(Texture2D mask, Vector2 uv, TerrainMaskBrushChannel channel, float radius, float strength, float softness, bool erase, TerrainMaskBrushPreset preset, float rotationDegrees)
        {
            if (mask == null || radius <= 0f || strength <= 0f || uv.x < 0f || uv.x > 1f || uv.y < 0f || uv.y > 1f)
            {
                return;
            }

            var centerX = Mathf.RoundToInt(uv.x * (mask.width - 1));
            var centerY = Mathf.RoundToInt(uv.y * (mask.height - 1));
            var radiusPixels = Mathf.Max(1f, radius * Mathf.Max(mask.width, mask.height) * (preset != null ? preset.radiusScale : 1f));
            var minX = Mathf.Max(0, Mathf.FloorToInt(centerX - radiusPixels));
            var maxX = Mathf.Min(mask.width - 1, Mathf.CeilToInt(centerX + radiusPixels));
            var minY = Mathf.Max(0, Mathf.FloorToInt(centerY - radiusPixels));
            var maxY = Mathf.Min(mask.height - 1, Mathf.CeilToInt(centerY + radiusPixels));
            var target = erase ? 0f : 1f;
            var usesPreset = preset != null && preset.readableMask != null;
            var softness01 = Mathf.Clamp01(softness);
            var innerRadius = radiusPixels * (1f - softness01);

            for (var y = minY; y <= maxY; y++)
            {
                for (var x = minX; x <= maxX; x++)
                {
                    var distance = Vector2.Distance(new Vector2(x, y), new Vector2(centerX, centerY));
                    if (!usesPreset && distance > radiusPixels)
                    {
                        continue;
                    }

                    var falloff = usesPreset ? 1f : CalculateFalloff(distance, innerRadius, radiusPixels);
                    var brushAlpha = SampleBrushAlpha(preset, x, y, centerX, centerY, radiusPixels, rotationDegrees, softness01);
                    var blend = Mathf.Clamp01(falloff * brushAlpha * strength);
                    if (blend <= 0f)
                    {
                        continue;
                    }

                    var color = mask.GetPixel(x, y);
                    ApplyChannel(ref color, channel, target, blend, erase);
                    mask.SetPixel(x, y, color);
                }
            }

            mask.Apply(false, false);
        }

        private static float SampleBrushAlpha(TerrainMaskBrushPreset preset, int x, int y, int centerX, int centerY, float radiusPixels, float rotationDegrees, float softness)
        {
            if (preset == null || preset.readableMask == null)
            {
                return 1f;
            }

            var delta = new Vector2(x - centerX, y - centerY);
            if (!Mathf.Approximately(rotationDegrees, 0f))
            {
                delta = Rotate(delta, -rotationDegrees);
            }

            var brushU = (delta.x / (radiusPixels * 2f)) + 0.5f;
            var brushV = (delta.y / (radiusPixels * 2f)) + 0.5f;
            if (brushU < 0f || brushU > 1f || brushV < 0f || brushV > 1f)
            {
                return 0f;
            }

            var sample = preset.readableMask.GetPixelBilinear(brushU, brushV);
            var alpha = sample.grayscale * sample.a;
            alpha = Mathf.InverseLerp(preset.remapMin, preset.remapMax, alpha);
            if (preset.invert)
            {
                alpha = 1f - alpha;
            }

            alpha = ApplyPresetSoftness(alpha, softness);
            return Mathf.Clamp01(alpha * preset.falloff.Evaluate(alpha));
        }

        private static float ApplyPresetSoftness(float alpha, float softness)
        {
            var softness01 = Mathf.Clamp01(softness);
            if (softness01 >= 0.999f)
            {
                return Mathf.Clamp01(alpha);
            }

            var sharpened = Mathf.SmoothStep(0f, 1f, alpha);
            return Mathf.Lerp(sharpened, Mathf.Clamp01(alpha), softness01);
        }

        private static Vector2 Rotate(Vector2 value, float degrees)
        {
            var radians = degrees * Mathf.Deg2Rad;
            var sin = Mathf.Sin(radians);
            var cos = Mathf.Cos(radians);
            return new Vector2(value.x * cos - value.y * sin, value.x * sin + value.y * cos);
        }

        private static float CalculateFalloff(float distance, float innerRadius, float outerRadius)
        {
            if (distance <= innerRadius)
            {
                return 1f;
            }

            if (outerRadius <= innerRadius)
            {
                return 0f;
            }

            var t = Mathf.InverseLerp(outerRadius, innerRadius, distance);
            return Mathf.SmoothStep(0f, 1f, t);
        }

        private static void ApplyChannel(ref Color color, TerrainMaskBrushChannel channel, float target, float blend, bool erase)
        {
            SetChannel(ref color, channel, Mathf.Lerp(GetChannel(color, channel), target, blend));
            if (erase)
            {
                return;
            }

            switch (channel)
            {
                case TerrainMaskBrushChannel.Road:
                    color.g = Mathf.Lerp(color.g, 0f, blend);
                    break;
                case TerrainMaskBrushChannel.GrassEdge:
                    color.r = Mathf.Lerp(color.r, 0f, blend);
                    break;
            }
        }

        private static float GetChannel(Color color, TerrainMaskBrushChannel channel)
        {
            switch (channel)
            {
                case TerrainMaskBrushChannel.Road:
                    return color.r;
                case TerrainMaskBrushChannel.GrassEdge:
                    return color.g;
                case TerrainMaskBrushChannel.DirtDark:
                    return color.b;
                case TerrainMaskBrushChannel.EdgeBreakup:
                    return color.a;
                default:
                    return 0f;
            }
        }

        private static void SetChannel(ref Color color, TerrainMaskBrushChannel channel, float value)
        {
            value = Mathf.Clamp01(value);
            switch (channel)
            {
                case TerrainMaskBrushChannel.Road:
                    color.r = value;
                    break;
                case TerrainMaskBrushChannel.GrassEdge:
                    color.g = value;
                    break;
                case TerrainMaskBrushChannel.DirtDark:
                    color.b = value;
                    break;
                case TerrainMaskBrushChannel.EdgeBreakup:
                    color.a = value;
                    break;
            }
        }
    }
}
#endif

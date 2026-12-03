#if UNITY_EDITOR
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public sealed class TerrainMaskBrushPreset
    {
        public readonly Object brushAsset;
        public readonly Texture2D maskTexture;
        public readonly Texture2D readableMask;
        public readonly AnimationCurve falloff;
        public readonly float radiusScale;
        public readonly float remapMin;
        public readonly float remapMax;
        public readonly bool invert;

        public TerrainMaskBrushPreset(
            Object brushAsset,
            Texture2D maskTexture,
            Texture2D readableMask,
            AnimationCurve falloff,
            float radiusScale,
            float remapMin,
            float remapMax,
            bool invert)
        {
            this.brushAsset = brushAsset;
            this.maskTexture = maskTexture;
            this.readableMask = readableMask;
            this.falloff = falloff != null ? new AnimationCurve(falloff.keys) : AnimationCurve.Linear(0f, 0f, 1f, 1f);
            this.radiusScale = Mathf.Max(0.01f, radiusScale);
            this.remapMin = remapMin;
            this.remapMax = remapMax;
            this.invert = invert;
        }

        public string displayName => brushAsset != null ? brushAsset.name : "默认圆形笔刷";
    }
}
#endif

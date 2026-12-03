#if UNITY_EDITOR
using System;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public enum TerrainMaskBrushChannel
    {
        Road = 0,
        GrassEdge = 1,
        DirtDark = 2,
        EdgeBreakup = 3
    }

    public enum TerrainMaskBrushDirectionMode
    {
        ManualAngle = 0,
        FollowDragDirection = 1,
        RandomOnStroke = 2
    }

    [Serializable]
    public sealed class TerrainMaskBrushProfile : ScriptableObject
    {
        public int maskSize = 1024;
        public float brushRadius = 0.04f;
        public float brushStrength = 0.65f;
        public float brushSoftness = 0.75f;
        public TerrainMaskBrushChannel channel = TerrainMaskBrushChannel.Road;
        public TerrainMaskBrushDirectionMode brushDirectionMode = TerrainMaskBrushDirectionMode.ManualAngle;
        public float manualBrushAngle;
        public Texture2D baseTexture;
        public Texture2D roadTexture;
        public Texture2D grassEdgeTexture;
        public Texture2D dirtDarkTexture;
        public Texture2D noiseTexture;
        public Vector2 baseTiling = Vector2.one;
        public float baseRotation;
        public Vector2 roadTiling = Vector2.one;
        public float roadRotation;
        public Vector2 grassEdgeTiling = Vector2.one;
        public float grassEdgeRotation;
        [Obsolete("B/A are color overlay channels in TerrainMaskBlend mobile mode.")]
        public Vector2 dirtDarkTiling = Vector2.one;
        [Obsolete("B/A are color overlay channels in TerrainMaskBlend mobile mode.")]
        public float dirtDarkRotation;
        [Obsolete("B/A are color overlay channels in TerrainMaskBlend mobile mode.")]
        public Vector2 roadOverlayTiling = Vector2.one;
        [Obsolete("B/A are color overlay channels in TerrainMaskBlend mobile mode.")]
        public float roadOverlayRotation;
        public Color roadColor = new Color(0.72f, 0.64f, 0.48f, 1f);
        public Color grassColor = new Color(0.26f, 0.62f, 0.48f, 1f);
        public Color roadOverlayColor = new Color(1f, 1f, 1f, 1f);
        public Color grassOverlayColor = Color.white;
        public float roadBrightness = 1f;
        public float grassBrightness = 1f;
        public float roadOverlayBrightness = 1f;
        public float grassOverlayBrightness = 1f;
        [Obsolete("Use grassColor instead.")]
        public Color grassEdgeColor = new Color(0.26f, 0.62f, 0.48f, 1f);
        [Obsolete("Use roadOverlayColor instead.")]
        public Color dirtDarkColor = new Color(0.35f, 0.30f, 0.24f, 1f);
        [Obsolete("Use grassBrightness instead.")]
        public float grassEdgeBrightness = 1f;
        [Obsolete("Use roadOverlayBrightness instead.")]
        public float dirtDarkBrightness = 1f;
        public float outlineThreshold = 0.05f;
        public float outlineSoftness = 0.15f;
        public float outlineBoost = 4f;
        public Color grassEdgeOutlineColor = Color.black;
        public float grassEdgeOutlineWidth = 1f;
        public float grassEdgeOutlineStrength;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public Color roadOutlineColor = Color.black;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public float roadOutlineWidth = 1f;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public float roadOutlineStrength;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public Color dirtDarkOutlineColor = Color.black;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public float dirtDarkOutlineWidth = 1f;
        [Obsolete("Only grass outline is used in TerrainMaskBlend mobile mode.")]
        public float dirtDarkOutlineStrength;
        public Color roadOverlayOutlineColor = Color.black;
        public float roadOverlayOutlineWidth = 1f;
        public float roadOverlayOutlineStrength;
        public Color grassOverlayOutlineColor = Color.black;
        public float grassOverlayOutlineWidth = 1f;
        public float grassOverlayOutlineStrength;
        public bool useOutlineMask;
        [Obsolete("A channel is grass color overlay in TerrainMaskBlend mobile mode.")]
        public float stoneDensity = 0.35f;
        [Obsolete("A channel is grass color overlay in TerrainMaskBlend mobile mode.")]
        public float stoneScale = 12f;
        [Obsolete("A channel is grass color overlay in TerrainMaskBlend mobile mode.")]
        public float stoneRandomness = 1f;
    }
}
#endif

#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    [Serializable]
    public class GrassBrushItem
    {
        public GameObject prefab;
        public Mesh mesh;
        public Material materialTemplate;
        public float weight = 1f;
        public Vector2 scaleRange = new Vector2(0.85f, 1.2f);
        public float maxSlope = 55f;

        public UnityEngine.Object SourceObject => prefab != null ? prefab : mesh;
        public string DisplayName => SourceObject != null ? SourceObject.name : "未指定草资源";
    }

    [Serializable]
    public struct GrassScatterPoint
    {
        public Vector3 position;
        public Vector3 normal;
        public Quaternion rotation;
        public Vector3 scale;
        public Color groundColor;
        public float bakedShadow;
        public bool hasBakedShadow;
        public int itemIndex;
    }

    public enum GroundColorSampleStatus
    {
        Texture,
        MaterialColor,
        DefaultColor,
        NoRenderer,
        NoReadableTexture
    }

    public struct GroundColorSample
    {
        public Color color;
        public GroundColorSampleStatus status;
        public string message;

        public static GroundColorSample From(Color color, GroundColorSampleStatus status, string message)
        {
            return new GroundColorSample
            {
                color = color,
                status = status,
                message = message
            };
        }
    }

    public sealed class GrassBrushState : ScriptableObject
    {
        public List<GrassScatterPoint> points = new List<GrassScatterPoint>();
    }
}
#endif

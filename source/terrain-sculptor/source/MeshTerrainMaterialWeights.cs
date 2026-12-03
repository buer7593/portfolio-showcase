using System;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainMaterialWeights
    {
        public static Vector4[] BuildWeights(float[] heights, Vector3[] normals, MeshTerrainMaterialSettings settings)
        {
            if (heights == null || normals == null || heights.Length != normals.Length) throw new ArgumentException("Height and normal arrays must have equal lengths.");
            if (settings == null) throw new ArgumentNullException(nameof(settings));
            var result = new Vector4[heights.Length];
            for (int i = 0; i < result.Length; i++)
            {
                float slope = Vector3.Angle(normals[i].normalized, Vector3.up);
                Vector4 weight;
                if (slope >= settings.RockSlopeDegrees) weight = new Vector4(0f, 0f, 1f, 0f);
                else if (heights[i] <= settings.WetSandHeight) weight = new Vector4(1f, 0f, 0f, 0f);
                else if (heights[i] >= settings.HighGroundHeight) weight = new Vector4(0f, 0f, 0f, 1f);
                else weight = new Vector4(0f, 1f, 0f, 0f);
                result[i] = Normalize(weight);
            }
            return result;
        }

        public static Color32[] BuildVertexColors(Vector4[] weights)
        {
            if (weights == null) throw new ArgumentNullException(nameof(weights));
            var colors = new Color32[weights.Length];
            for (int i = 0; i < colors.Length; i++)
            {
                Vector4 value = Normalize(weights[i]);
                colors[i] = new Color(value.x, value.y, value.z, value.w);
            }
            return colors;
        }

        public static Texture2D BuildControlMap(Vector4[] weights, int width, int height)
        {
            if (width <= 0 || height <= 0 || weights == null || weights.Length != width * height) throw new ArgumentException("Weights must match control-map dimensions.");
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false, true) { name = "MeshTerrainControlMap" };
            texture.SetPixels32(BuildVertexColors(weights));
            texture.Apply(false, false);
            return texture;
        }

        private static Vector4 Normalize(Vector4 value)
        {
            value.x = Mathf.Max(0f, value.x); value.y = Mathf.Max(0f, value.y); value.z = Mathf.Max(0f, value.z); value.w = Mathf.Max(0f, value.w);
            float sum = value.x + value.y + value.z + value.w;
            return sum > Mathf.Epsilon ? value / sum : new Vector4(1f, 0f, 0f, 0f);
        }
    }
}

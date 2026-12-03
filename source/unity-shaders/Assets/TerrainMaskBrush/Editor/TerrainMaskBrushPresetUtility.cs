#if UNITY_EDITOR
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public static class TerrainMaskBrushPresetUtility
    {
        public const string BrushFolder = "Assets/Res/Art/Maps/Common/TerrainBrush";

        public static List<TerrainMaskBrushPreset> LoadBrushPresets()
        {
            var presets = new List<TerrainMaskBrushPreset>();
            if (!AssetDatabase.IsValidFolder(BrushFolder))
            {
                return presets;
            }

            var guids = AssetDatabase.FindAssets(string.Empty, new[] { BrushFolder });
            foreach (var guid in guids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (!path.EndsWith(".brush"))
                {
                    continue;
                }

                var preset = LoadBrushPreset(path);
                if (preset != null)
                {
                    presets.Add(preset);
                }
            }

            presets.Sort((left, right) => string.Compare(left.displayName, right.displayName, System.StringComparison.OrdinalIgnoreCase));
            return presets;
        }

        public static TerrainMaskBrushPreset LoadBrushPreset(string assetPath)
        {
            var brushAsset = AssetDatabase.LoadMainAssetAtPath(assetPath);
            if (brushAsset == null)
            {
                return null;
            }

            var serializedBrush = new SerializedObject(brushAsset);
            var maskTexture = serializedBrush.FindProperty("m_Mask")?.objectReferenceValue as Texture2D;
            var readableMask = CreateReadableTexture(maskTexture);
            if (maskTexture == null || readableMask == null)
            {
                Object.DestroyImmediate(readableMask);
                return null;
            }

            var falloff = ReadCurve(serializedBrush.FindProperty("m_Falloff"));
            var radiusScale = ReadFloat(serializedBrush, "m_RadiusScale", 1f);
            var remapMin = ReadFloat(serializedBrush, "m_BlackWhiteRemapMin", 0f);
            var remapMax = ReadFloat(serializedBrush, "m_BlackWhiteRemapMax", 1f);
            var invert = ReadBool(serializedBrush, "m_InvertRemapRange", false);

            return new TerrainMaskBrushPreset(brushAsset, maskTexture, readableMask, falloff, radiusScale, remapMin, remapMax, invert);
        }

        private static Texture2D CreateReadableTexture(Texture2D source)
        {
            if (source == null)
            {
                return null;
            }

            var readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, true)
            {
                name = source.name + "_ReadableBrush",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var path = AssetDatabase.GetAssetPath(source);
            if (!string.IsNullOrEmpty(path) && File.Exists(path))
            {
                ImageConversion.LoadImage(readable, File.ReadAllBytes(path), false);
                readable.wrapMode = TextureWrapMode.Clamp;
                readable.filterMode = FilterMode.Bilinear;
                return readable;
            }

            Object.DestroyImmediate(readable);
            return TerrainMaskBrushAssetUtility.CreateEditableMaskCopy(source, 1024);
        }

        private static AnimationCurve ReadCurve(SerializedProperty property)
        {
            return property != null ? property.animationCurveValue : AnimationCurve.Linear(0f, 0f, 1f, 1f);
        }

        private static float ReadFloat(SerializedObject serializedObject, string propertyName, float fallback)
        {
            var property = serializedObject.FindProperty(propertyName);
            return property != null ? property.floatValue : fallback;
        }

        private static bool ReadBool(SerializedObject serializedObject, string propertyName, bool fallback)
        {
            var property = serializedObject.FindProperty(propertyName);
            if (property == null)
            {
                return fallback;
            }

            if (property.propertyType == SerializedPropertyType.Boolean)
            {
                return property.boolValue;
            }

            if (property.propertyType == SerializedPropertyType.Integer)
            {
                return property.intValue != 0;
            }

            return fallback;
        }
    }
}
#endif

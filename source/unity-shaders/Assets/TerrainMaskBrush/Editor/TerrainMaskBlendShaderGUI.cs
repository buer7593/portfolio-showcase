#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public class TerrainMaskBlendShaderGUI : ShaderGUI
    {
        private const string OutlineKeyword = "_TERRAIN_MASK_BRUSH_OUTLINE_MASK";
        private const float InlineSliderWidth = 68f;
        private const float FloatFieldWidth = 64f;

        public override void OnGUI(MaterialEditor materialEditor, MaterialProperty[] properties)
        {
            var material = materialEditor.target as Material;
            if (material == null)
            {
                return;
            }

            DrawTextureSection(materialEditor, properties);
            DrawTintSection(materialEditor, properties);
            DrawOutlineSection(materialEditor, properties, material);

            EditorGUILayout.Space();
            materialEditor.RenderQueueField();
            materialEditor.EnableInstancingField();
            materialEditor.DoubleSidedGIField();
        }

        private static void DrawTextureSection(MaterialEditor materialEditor, MaterialProperty[] properties)
        {
            EditorGUILayout.LabelField("Shader 贴图层", EditorStyles.boldLabel);
            DrawTexture(materialEditor, properties, "_TerrainMask", "RGBA Mask");
            DrawTextureLayer(materialEditor, properties, "R 草地贴图", "_RoadTex", "_RoadUvParams", "_RoadUvRotation");
            DrawTextureLayer(materialEditor, properties, "G 地面贴图", "_GrassTex", "_GrassUvParams", "_GrassUvRotation");
        }

        private static void DrawTintSection(MaterialEditor materialEditor, MaterialProperty[] properties)
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("Shader 颜色与边缘描边", EditorStyles.boldLabel);
            DrawColorAndSlider(materialEditor, properties, "R 草地 Tint", "_RoadColor", "R 提亮", "_RoadBrightness", 0f, 3f);
            DrawColorAndSlider(materialEditor, properties, "G 地面 Tint", "_GrassColor", "G 提亮", "_GrassBrightness", 0f, 3f);
            DrawColorAndSlider(materialEditor, properties, "B 草地叠色", "_RoadOverlayColor", "B 提亮", "_RoadOverlayBrightness", 0f, 3f);
            DrawColorAndSlider(materialEditor, properties, "A 地面叠色", "_GrassOverlayColor", "A 提亮", "_GrassOverlayBrightness", 0f, 3f);
        }

        private static void DrawOutlineSection(MaterialEditor materialEditor, MaterialProperty[] properties, Material material)
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("地表/叠色边缘描边", EditorStyles.miniBoldLabel);
            DrawOutlineLayer(materialEditor, properties, "基底边缘描边", "_GrassOutlineColor", "_GrassOutlineWidth", "_GrassOutlineStrength");
            DrawOutlineLayer(materialEditor, properties, "B 草地叠色描边", "_RoadOverlayOutlineColor", "_RoadOverlayOutlineWidth", "_RoadOverlayOutlineStrength");
            DrawOutlineLayer(materialEditor, properties, "A 地面叠色描边", "_GrassOverlayOutlineColor", "_GrassOverlayOutlineWidth", "_GrassOverlayOutlineStrength");

            EditorGUILayout.Space();
            EditorGUILayout.LabelField("描边范围控制", EditorStyles.miniBoldLabel);
            DrawOutlineMaskToggle(properties, material);
            DrawTexture(materialEditor, properties, "_OutlineMask", "描边 Mask");
            DrawInlinePair(properties, "阈值", "_GrassOutlineThreshold", 0f, 1f, "柔化", "_GrassOutlineSoftness", 0.001f, 1f);
            DrawSlider(properties, "增强", "_GrassOutlineBoost", 1f, 16f, 190f);
        }

        private static void DrawTexture(MaterialEditor materialEditor, MaterialProperty[] properties, string propertyName, string label)
        {
            var property = FindOptionalProperty(propertyName, properties);
            if (property == null)
            {
                return;
            }

            using (new CompactLabelScope(72f))
            {
                var rect = EditorGUILayout.GetControlRect(false, 64f);
                EditorGUI.BeginChangeCheck();
                var texture = (Texture)EditorGUI.ObjectField(rect, label, property.textureValue, typeof(Texture), false);
                if (EditorGUI.EndChangeCheck())
                {
                    property.textureValue = texture;
                }
            }
        }

        private static void DrawTextureLayer(MaterialEditor materialEditor, MaterialProperty[] properties, string label, string texturePropertyName, string uvPropertyName, string rotationPropertyName)
        {
            DrawTexture(materialEditor, properties, texturePropertyName, label);

            var uvProperty = FindOptionalProperty(uvPropertyName, properties);
            var rotationProperty = FindOptionalProperty(rotationPropertyName, properties);
            if (uvProperty == null)
            {
                return;
            }

            var uvParams = uvProperty.vectorValue;
            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                EditorGUILayout.LabelField("Tiling", GUILayout.Width(38f));
                uvParams.x = EditorGUILayout.FloatField(uvParams.x, GUILayout.Width(54f));
                EditorGUILayout.LabelField("Y", GUILayout.Width(12f));
                uvParams.y = EditorGUILayout.FloatField(uvParams.y, GUILayout.Width(54f));
                EditorGUILayout.LabelField("Rot", GUILayout.Width(24f));
                uvParams.z = EditorGUILayout.FloatField(uvParams.z, GUILayout.Width(54f));
                GUILayout.FlexibleSpace();
            }

            uvProperty.vectorValue = uvParams;
            if (rotationProperty != null)
            {
                rotationProperty.vectorValue = BuildUvRotation(uvParams.z);
            }
        }

        private static void DrawColorAndSlider(MaterialEditor materialEditor, MaterialProperty[] properties, string colorLabel, string colorPropertyName, string sliderLabel, string sliderPropertyName, float min, float max)
        {
            var colorProperty = FindOptionalProperty(colorPropertyName, properties);
            if (colorProperty != null)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.LabelField(colorLabel, GUILayout.Width(72f));
                    materialEditor.ColorProperty(colorProperty, string.Empty);
                }
            }

            DrawSlider(properties, sliderLabel, sliderPropertyName, min, max, 120f);
        }

        private static void DrawOutlineLayer(MaterialEditor materialEditor, MaterialProperty[] properties, string label, string colorPropertyName, string widthPropertyName, string strengthPropertyName)
        {
            EditorGUILayout.LabelField(label, EditorStyles.miniBoldLabel);
            var colorProperty = FindOptionalProperty(colorPropertyName, properties);
            if (colorProperty != null)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.LabelField("颜色", GUILayout.Width(32f));
                    materialEditor.ColorProperty(colorProperty, string.Empty);
                }
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                DrawSliderInline(properties, "宽度", widthPropertyName, 0.1f, 8f, InlineSliderWidth);
                DrawSliderInline(properties, "强度", strengthPropertyName, 0f, 3f, InlineSliderWidth);
            }
        }

        private static void DrawOutlineMaskToggle(MaterialProperty[] properties, Material material)
        {
            var useOutlineMask = FindOptionalProperty("_UseOutlineMask", properties);
            if (useOutlineMask == null)
            {
                return;
            }

            EditorGUI.BeginChangeCheck();
            var enabled = EditorGUILayout.Toggle("启用描边范围遮罩", useOutlineMask.floatValue > 0.5f);
            if (!EditorGUI.EndChangeCheck())
            {
                return;
            }

            useOutlineMask.floatValue = enabled ? 1f : 0f;
            if (enabled)
            {
                material.EnableKeyword(OutlineKeyword);
            }
            else
            {
                material.DisableKeyword(OutlineKeyword);
            }
        }

        private static void DrawInlinePair(MaterialProperty[] properties, string leftLabel, string leftPropertyName, float leftMin, float leftMax, string rightLabel, string rightPropertyName, float rightMin, float rightMax)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                DrawSliderInline(properties, leftLabel, leftPropertyName, leftMin, leftMax, InlineSliderWidth);
                DrawSliderInline(properties, rightLabel, rightPropertyName, rightMin, rightMax, InlineSliderWidth);
            }
        }

        private static void DrawSlider(MaterialProperty[] properties, string label, string propertyName, float min, float max, float sliderWidth)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField(label, GUILayout.Width(58f));
                DrawSliderField(properties, propertyName, min, max, sliderWidth);
            }
        }

        private static void DrawSliderInline(MaterialProperty[] properties, string label, string propertyName, float min, float max, float sliderWidth)
        {
            EditorGUILayout.LabelField(label, GUILayout.Width(32f));
            DrawSliderField(properties, propertyName, min, max, sliderWidth);
        }

        private static void DrawSliderField(MaterialProperty[] properties, string propertyName, float min, float max, float sliderWidth)
        {
            var property = FindOptionalProperty(propertyName, properties);
            if (property == null)
            {
                GUILayout.Space(sliderWidth + 44f);
                return;
            }

            var value = property.floatValue;
            value = GUILayout.HorizontalSlider(value, min, max, GUILayout.Width(sliderWidth));
            property.floatValue = EditorGUILayout.FloatField(value, GUILayout.Width(FloatFieldWidth));
        }

        private static MaterialProperty FindOptionalProperty(string propertyName, MaterialProperty[] properties)
        {
            return FindProperty(propertyName, properties, false);
        }

        private static Vector4 BuildUvRotation(float rotationDegrees)
        {
            var radians = rotationDegrees * Mathf.Deg2Rad;
            return new Vector4(Mathf.Cos(radians), Mathf.Sin(radians), 0f, 0f);
        }

        private readonly struct CompactLabelScope : System.IDisposable
        {
            private readonly float previousLabelWidth;

            public CompactLabelScope(float labelWidth)
            {
                previousLabelWidth = EditorGUIUtility.labelWidth;
                EditorGUIUtility.labelWidth = labelWidth;
            }

            public void Dispose()
            {
                EditorGUIUtility.labelWidth = previousLabelWidth;
            }
        }
    }
}
#endif

#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public class TerrainMaskBrushWindow : EditorWindow
    {
        private const string ProfilePath = "Assets/TerrainMaskBrush/Editor/DefaultTerrainMaskBrushProfile.asset";
        private const KeyCode ToggleEraseShortcut = KeyCode.X;
        private const KeyCode ManualAngleShortcut = KeyCode.R;
        private const float ManualAngleDragSensitivity = 0.5f;
        private const float PreviewSurfaceOffset = 0.01f;

        private TerrainMaskBrushProfile profile;
        private Renderer targetRenderer;
        private string patchName = "TerrainMaskPatch";
        private float patchWidth = 20f;
        private float patchLength = 20f;
        private float patchCenterY;
        private Texture2D maskTexture;
        private Texture2D editableMask;
        private Texture2D outlineMaskTexture;
        private Texture2D editableOutlineMask;
        private TerrainMaskBrushPaintTarget paintTarget = TerrainMaskBrushPaintTarget.RgbaMask;
        private bool brushEnabled;
        private bool eraseMode;
        private bool showPreview = true;
        private Vector2 scrollPosition;
        private Vector2 brushGridScrollPosition;
        private Vector2 lastMaskUv;
        private bool lastUvMapped;
        private Vector2 previousPaintUv;
        private bool hasPreviousPaintUv;
        private float activeBrushAngle;
        private bool manualAngleShortcutHeld;
        private bool adjustingManualAngle;
        private float manualAngleDragStartX;
        private float manualAngleDragStartValue;
        private Material previewMaterial;
        private Mesh previewMesh;
        private Texture2D previewAlphaTexture;
        private Texture2D previewAlphaSource;
        private List<TerrainMaskBrushPreset> brushPresets = new List<TerrainMaskBrushPreset>();
        private int selectedBrushIndex = -1;
        private string status = "请选择地面 Renderer，然后创建或绑定 Mask。";

        private enum TerrainMaskBrushPaintTarget
        {
            RgbaMask = 0,
            OutlineMask = 1
        }

        [MenuItem("Tools/Xx工具箱/地表纹理刷")]
        public static void Open()
        {
            var window = GetWindow<TerrainMaskBrushWindow>();
            window.titleContent = new GUIContent("地表纹理刷");
            window.minSize = new Vector2(420f, 680f);
            window.Show();
        }

        private void OnEnable()
        {
            profile = LoadOrCreateProfile();
            RefreshBrushPresets();
            SceneView.duringSceneGui -= OnSceneGUI;
            SceneView.duringSceneGui += OnSceneGUI;
        }

        private void OnDisable()
        {
            SceneView.duringSceneGui -= OnSceneGUI;
            DestroyPreviewResources();
        }

        private void OnGUI()
        {
            if (profile == null)
            {
                profile = LoadOrCreateProfile();
            }

            scrollPosition = EditorGUILayout.BeginScrollView(scrollPosition);
            DrawTargetSection();
            DrawPatchSection();
            DrawMaskSection();
            DrawBrushSection();
            DrawTextureSection();
            DrawTintSection();
            EditorGUILayout.Space();
            EditorGUILayout.HelpBox(status, MessageType.Info);
            EditorGUILayout.EndScrollView();

            if (GUI.changed)
            {
                EditorUtility.SetDirty(profile);
                ApplyProfileToTargetMaterial();
            }
        }

        private void DrawTargetSection()
        {
            EditorGUILayout.LabelField("地表纹理刷", EditorStyles.boldLabel);
            targetRenderer = (Renderer)EditorGUILayout.ObjectField("目标地面 Renderer", targetRenderer, typeof(Renderer), true);
            if (GUILayout.Button("使用当前选中 Renderer"))
            {
                targetRenderer = Selection.activeGameObject != null ? Selection.activeGameObject.GetComponent<Renderer>() : null;
                SyncPatchSettingsFromTarget();
                SyncTargetMeshCollider();
                status = targetRenderer != null ? "已绑定当前选中 Renderer。" : "当前选中对象没有 Renderer。";
            }
        }

        private void DrawPatchSection()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("创建地表绘制面片", EditorStyles.boldLabel);
            patchName = EditorGUILayout.TextField("面片名称", patchName);
            patchWidth = EditorGUILayout.FloatField("宽度 X", patchWidth);
            patchLength = EditorGUILayout.FloatField("长度 Z", patchLength);
            patchCenterY = EditorGUILayout.FloatField("中心高度 Y", patchCenterY);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("按目标范围填入宽高"))
                {
                    SyncPatchSettingsFromTarget();
                }

                if (GUILayout.Button("一键创建可绘制面片"))
                {
                    CreatePaintablePatch();
                }
            }
        }

        private void DrawMaskSection()
        {
            var selectedMask = (Texture2D)EditorGUILayout.ObjectField("RGBA Mask", maskTexture, typeof(Texture2D), false);
            if (selectedMask != maskTexture)
            {
                maskTexture = selectedMask;
                RebuildEditableMask();
            }

            var selectedOutlineMask = (Texture2D)EditorGUILayout.ObjectField("描边 Mask", outlineMaskTexture, typeof(Texture2D), false);
            if (selectedOutlineMask != outlineMaskTexture)
            {
                outlineMaskTexture = selectedOutlineMask;
                RebuildEditableOutlineMask();
            }

            profile.maskSize = EditorGUILayout.IntPopup("Mask 尺寸", profile.maskSize, new[] { "512", "1024", "2048", "4096" }, new[] { 512, 1024, 2048, 4096 });
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("创建 Mask"))
                {
                    CreateMask();
                }

                if (GUILayout.Button("创建材质实例"))
                {
                    CreateMaterialInstance();
                }

                if (GUILayout.Button("保存 Mask"))
                {
                    SaveMask();
                }
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("创建描边 Mask"))
                {
                    CreateOutlineMask();
                }

                if (GUILayout.Button("保存描边 Mask"))
                {
                    SaveOutlineMask();
                }
            }
        }

        private void DrawBrushSection()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("笔刷", EditorStyles.boldLabel);
            NormalizePaintChannel();
            brushEnabled = EditorGUILayout.Toggle("启用笔刷", brushEnabled);
            eraseMode = EditorGUILayout.Toggle("擦除模式", eraseMode);
            showPreview = EditorGUILayout.Toggle("显示笔刷范围", showPreview);
            DrawBrushPresetSelector();
            paintTarget = (TerrainMaskBrushPaintTarget)EditorGUILayout.IntPopup("绘制目标", (int)paintTarget,
                new[] { "RGBA Mask", "描边范围遮罩" },
                new[] { 0, 1 });
            using (new EditorGUI.DisabledScope(paintTarget == TerrainMaskBrushPaintTarget.OutlineMask))
            {
                profile.channel = (TerrainMaskBrushChannel)EditorGUILayout.IntPopup("目标通道", (int)profile.channel,
                new[] { "G 地面", "B 草地叠色", "A 地面叠色" },
                new[] { 1, 2, 3 });
            }
            profile.brushRadius = EditorGUILayout.Slider("半径（Mask UV）", profile.brushRadius, 0.002f, 0.2f);
            profile.brushStrength = EditorGUILayout.Slider("强度", profile.brushStrength, 0.01f, 1f);
            profile.brushSoftness = EditorGUILayout.Slider("柔边", profile.brushSoftness, 0f, 1f);
            profile.brushDirectionMode = (TerrainMaskBrushDirectionMode)EditorGUILayout.IntPopup("笔刷方向模式", (int)profile.brushDirectionMode,
                new[] { "手动角度", "跟随拖动方向", "随机旋转" },
                new[] { 0, 1, 2 });
            if (profile.brushDirectionMode == TerrainMaskBrushDirectionMode.ManualAngle)
            {
                profile.manualBrushAngle = EditorGUILayout.Slider("手动角度", Mathf.Repeat(profile.manualBrushAngle, 360f), 0f, 360f);
            }

            EditorGUILayout.LabelField("SceneView 快捷键", "X 切换擦除，按住 R 横向拖动调角度");
            EditorGUILayout.LabelField("当前笔刷角度", GetCurrentBrushAngle().ToString("F1") + "°");
            EditorGUILayout.LabelField("当前 Mask UV", lastUvMapped ? lastMaskUv.ToString("F3") : "未命中有效 UV");
        }

        private void DrawBrushPresetSelector()
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("刷新笔刷", GUILayout.Width(80f)))
                {
                    RefreshBrushPresets();
                }
            }

            var preset = GetSelectedBrushPreset();
            EditorGUILayout.LabelField("笔刷数量", brushPresets.Count.ToString());
            EditorGUILayout.LabelField("当前笔刷模式", preset != null ? preset.displayName : "默认圆形笔刷");
            DrawDefaultBrushButton();
            DrawBrushPresetGrid();
        }

        private void DrawDefaultBrushButton()
        {
            var oldColor = GUI.backgroundColor;
            GUI.backgroundColor = selectedBrushIndex == -1 ? new Color(0.45f, 0.75f, 1f, 1f) : oldColor;
            if (GUILayout.Button("使用默认圆形", GUILayout.Width(96f)))
            {
                selectedBrushIndex = -1;
                status = BuildBrushStatus();
                Repaint();
            }

            GUI.backgroundColor = oldColor;
        }

        private void DrawTextureSection()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("Shader 贴图层", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("混合顺序：R 草地底图 -> G 地面贴图，B 只叠加草地颜色，A 只叠加地面颜色。", MessageType.None);
            DrawTextureLayerControls("R 草地贴图", ref profile.roadTexture, ref profile.roadTiling, ref profile.roadRotation);
            DrawTextureLayerControls("G 地面贴图", ref profile.grassEdgeTexture, ref profile.grassEdgeTiling, ref profile.grassEdgeRotation);
        }

        private static void DrawTextureLayerControls(string layerName, ref Texture2D texture, ref Vector2 tiling, ref float rotation)
        {
            using (new CompactLabelScope(72f))
            {
                texture = (Texture2D)EditorGUILayout.ObjectField(layerName, texture, typeof(Texture2D), false);
            }

            DrawTextureTransformControls(ref tiling, ref rotation);
        }

        private static void DrawTextureTransformControls(ref Vector2 tiling, ref float rotation)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                EditorGUILayout.LabelField("Tiling", GUILayout.Width(38f));
                tiling.x = EditorGUILayout.FloatField(tiling.x, GUILayout.Width(54f));
                EditorGUILayout.LabelField("Y", GUILayout.Width(12f));
                tiling.y = EditorGUILayout.FloatField(tiling.y, GUILayout.Width(54f));
                EditorGUILayout.LabelField("Rot", GUILayout.Width(24f));
                rotation = EditorGUILayout.FloatField(rotation, GUILayout.Width(54f));
                GUILayout.FlexibleSpace();
            }
        }

        private void DrawTintSection()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("Shader 颜色与边缘描边", EditorStyles.boldLabel);
            DrawCompactColor("R 草地 Tint", ref profile.roadColor);
            profile.roadBrightness = DrawCompactSlider("R 提亮", profile.roadBrightness, 0f, 3f);
            DrawCompactColor("G 地面 Tint", ref profile.grassColor);
            profile.grassBrightness = DrawCompactSlider("G 提亮", profile.grassBrightness, 0f, 3f);
            DrawCompactColor("B 草地叠色", ref profile.roadOverlayColor);
            profile.roadOverlayBrightness = DrawCompactSlider("B 提亮", profile.roadOverlayBrightness, 0f, 3f);
            DrawCompactColor("A 地面叠色", ref profile.grassOverlayColor);
            profile.grassOverlayBrightness = DrawCompactSlider("A 提亮", profile.grassOverlayBrightness, 0f, 3f);
            DrawOutlineControls();
        }

        private static void DrawCompactColor(string label, ref Color value)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField(label, GUILayout.Width(72f));
                value = EditorGUILayout.ColorField(GUIContent.none, value, true, false, false, GUILayout.MinWidth(90f));
            }
        }

        private void DrawOutlineControls()
        {
            EditorGUILayout.LabelField("地表/叠色边缘描边", EditorStyles.miniBoldLabel);
            DrawOutlineLayerControls("基底边缘描边", ref profile.grassEdgeOutlineColor, ref profile.grassEdgeOutlineWidth, ref profile.grassEdgeOutlineStrength);
            DrawOutlineLayerControls("B 草地叠色描边", ref profile.roadOverlayOutlineColor, ref profile.roadOverlayOutlineWidth, ref profile.roadOverlayOutlineStrength);
            DrawOutlineLayerControls("A 地面叠色描边", ref profile.grassOverlayOutlineColor, ref profile.grassOverlayOutlineWidth, ref profile.grassOverlayOutlineStrength);

            profile.useOutlineMask = EditorGUILayout.Toggle("启用描边范围遮罩", profile.useOutlineMask);

            DrawSharedOutlineShapeControls();
        }

        private static void DrawOutlineLayerControls(string label, ref Color color, ref float width, ref float strength)
        {
            EditorGUILayout.LabelField(label, EditorStyles.miniBoldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField("颜色", GUILayout.Width(32f));
                color = EditorGUILayout.ColorField(GUIContent.none, color, true, false, false, GUILayout.MinWidth(90f));
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                width = DrawCompactSliderInline("宽度", width, 0.1f, 8f, 86f);
                strength = DrawCompactSliderInline("强度", strength, 0f, 3f, 86f);
            }
        }

        private void DrawSharedOutlineShapeControls()
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                profile.outlineThreshold = DrawCompactSliderInline("阈值", profile.outlineThreshold, 0f, 1f, 86f);
                profile.outlineSoftness = DrawCompactSliderInline("柔化", profile.outlineSoftness, 0.001f, 1f, 86f);
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                GUILayout.Space(12f);
                profile.outlineBoost = DrawCompactSliderInline("增强", profile.outlineBoost, 1f, 16f, 190f);
                GUILayout.FlexibleSpace();
            }
        }
        private static float DrawCompactSlider(string label, float value, float min, float max)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField(label, GUILayout.Width(58f));
                value = GUILayout.HorizontalSlider(value, min, max, GUILayout.MinWidth(120f));
                value = EditorGUILayout.FloatField(value, GUILayout.Width(48f));
            }

            return value;
        }

        private static float DrawCompactSliderInline(string label, float value, float min, float max, float sliderWidth)
        {
            EditorGUILayout.LabelField(label, GUILayout.Width(32f));
            value = GUILayout.HorizontalSlider(value, min, max, GUILayout.Width(sliderWidth));
            return EditorGUILayout.FloatField(value, GUILayout.Width(44f));
        }

        private readonly struct CompactLabelScope : IDisposable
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

        private void OnSceneGUI(SceneView sceneView)
        {
            if (!brushEnabled || targetRenderer == null || editableMask == null)
            {
                return;
            }

            var currentEvent = Event.current;
            if (HandleSceneShortcuts(currentEvent, sceneView))
            {
                return;
            }

            if (currentEvent.type == EventType.Layout)
            {
                HandleUtility.AddDefaultControl(GUIUtility.GetControlID(FocusType.Passive));
            }

            var ray = HandleUtility.GUIPointToWorldRay(currentEvent.mousePosition);
            if (!Physics.Raycast(ray, out var hit, Mathf.Infinity) || !IsTargetHit(hit.collider))
            {
                return;
            }

            lastMaskUv = hit.textureCoord;
            lastUvMapped = lastMaskUv.x >= 0f && lastMaskUv.x <= 1f && lastMaskUv.y >= 0f && lastMaskUv.y <= 1f;

            if (showPreview)
            {
                Handles.color = lastUvMapped ? GetChannelColor(profile.channel, eraseMode) : new Color(1f, 0.2f, 0.2f, 0.9f);
                var preset = GetSelectedBrushPreset();
                if (preset != null)
                {
                    DrawBrushPresetPreview(currentEvent, hit, preset, GetCurrentBrushAngle());
                }
                else
                {
                    Handles.DrawWireDisc(hit.point, hit.normal, GetWorldPreviewRadius(hit, 1f));
                }

                sceneView.Repaint();
            }

            if ((currentEvent.type == EventType.MouseDown || currentEvent.type == EventType.MouseDrag)
                && currentEvent.button == 0
                && !currentEvent.alt)
            {
                if (!lastUvMapped)
                {
                    status = "当前命中 UV 不在 0-1 范围内，已跳过本次刷写。";
                    currentEvent.Use();
                    Repaint();
                    return;
                }

                UpdateBrushAngleForEvent(currentEvent, lastMaskUv);
                var activePaintMask = GetActivePaintMask();
                if (activePaintMask == null)
                {
                    status = "当前绘制目标没有可编辑 Mask。";
                    currentEvent.Use();
                    Repaint();
                    return;
                }

                Undo.RegisterCompleteObjectUndo(activePaintMask, paintTarget == TerrainMaskBrushPaintTarget.OutlineMask ? "Paint Terrain Outline Mask" : "Paint Terrain Mask");
                if (paintTarget == TerrainMaskBrushPaintTarget.OutlineMask)
                {
                    PaintOutlineMask(activePaintMask, lastMaskUv);
                }
                else
                {
                    TerrainMaskBrushPainter.Paint(activePaintMask, lastMaskUv, profile.channel, profile.brushRadius, profile.brushStrength, profile.brushSoftness, eraseMode, GetSelectedBrushPreset(), GetCurrentBrushAngle());
                    TerrainMaskBrushAssetUtility.RebindMask(targetRenderer, editableMask);
                }

                EditorUtility.SetDirty(activePaintMask);
                ApplyProfileToTargetMaterial();
                previousPaintUv = lastMaskUv;
                hasPreviousPaintUv = true;
                currentEvent.Use();
            }
        }

        private bool IsTargetHit(Collider collider)
        {
            return collider != null && targetRenderer != null && collider.GetComponentInParent<Renderer>() == targetRenderer;
        }

        private void CreateMask()
        {
            if (targetRenderer == null)
            {
                status = "请先指定目标 Renderer。";
                return;
            }

            maskTexture = TerrainMaskBrushAssetUtility.CreateMaskAsset(targetRenderer, profile.maskSize);
            RebuildEditableMask();
            status = maskTexture != null ? "已创建地表 Mask。" : "创建地表 Mask 失败。";
        }

        private void CreateOutlineMask()
        {
            if (targetRenderer == null)
            {
                status = "请先指定目标 Renderer。";
                return;
            }

            outlineMaskTexture = TerrainMaskBrushAssetUtility.CreateOutlineMaskAsset(targetRenderer);
            RebuildEditableOutlineMask();
            ApplyProfileToTargetMaterial();
            status = outlineMaskTexture != null ? "已创建描边 Mask。" : "创建描边 Mask 失败。";
        }

        private void CreatePaintablePatch()
        {
            var contextRenderer = targetRenderer != null
                ? targetRenderer
                : Selection.activeGameObject != null
                    ? Selection.activeGameObject.GetComponent<Renderer>()
                    : null;
            var center = contextRenderer != null ? contextRenderer.bounds.center : Vector3.zero;
            center.y = patchCenterY;

            var parent = contextRenderer != null ? contextRenderer.transform.parent : null;
            var patch = TerrainMaskBrushPatchBuilder.CreatePatchObject(patchName, center, patchWidth, patchLength, parent);
            var meshFilter = patch.GetComponent<MeshFilter>();
            var savedMesh = TerrainMaskBrushAssetUtility.SavePatchMesh(contextRenderer, meshFilter.sharedMesh, patch.name);
            if (savedMesh != null)
            {
                meshFilter.sharedMesh = savedMesh;
                patch.GetComponent<MeshCollider>().sharedMesh = savedMesh;
            }

            targetRenderer = patch.GetComponent<Renderer>();
            TerrainMaskBrushPatchBuilder.ResetProfileForPatch(profile);
            maskTexture = TerrainMaskBrushAssetUtility.CreateMaskAsset(targetRenderer, profile.maskSize);
            RebuildEditableMask();
            outlineMaskTexture = TerrainMaskBrushAssetUtility.CreateOutlineMaskAsset(targetRenderer);
            RebuildEditableOutlineMask();
            CreateMaterialInstance();
            Selection.activeGameObject = patch;
            status = "已创建可绘制地表面片，并自动绑定 Mask 与材质。";
        }

        private void CreateMaterialInstance()
        {
            if (targetRenderer == null)
            {
                status = "请先指定目标 Renderer。";
                return;
            }

            if (maskTexture == null)
            {
                CreateMask();
            }

            var material = TerrainMaskBrushAssetUtility.CreateMaterialInstance(targetRenderer, maskTexture, profile);
            TerrainMaskBrushAssetUtility.RebindMask(targetRenderer, editableMask != null ? editableMask : maskTexture);
            ApplyProfileToTargetMaterial();
            status = material != null ? "已创建地表材质实例并绑定 Mask。" : "创建材质实例失败。";
        }

        private void SaveMask()
        {
            if (targetRenderer == null || editableMask == null)
            {
                status = "请先指定 Renderer 和 Mask。";
                return;
            }

            maskTexture = TerrainMaskBrushAssetUtility.SaveMask(editableMask, TerrainMaskBrushAssetUtility.BuildMaskPath(targetRenderer));
            TerrainMaskBrushAssetUtility.RebindMask(targetRenderer, maskTexture);
            ApplyProfileToTargetMaterial();
            status = "Mask 已保存。";
        }

        private void SaveOutlineMask()
        {
            if (targetRenderer == null || editableOutlineMask == null)
            {
                status = "请先指定 Renderer 和描边 Mask。";
                return;
            }

            outlineMaskTexture = TerrainMaskBrushAssetUtility.SaveOutlineMask(editableOutlineMask, TerrainMaskBrushAssetUtility.BuildOutlineMaskPath(targetRenderer));
            RebuildEditableOutlineMask();
            ApplyProfileToTargetMaterial();
            status = "描边 Mask 已保存。";
        }

        private void RebuildEditableMask()
        {
            if (editableMask != null)
            {
                DestroyImmediate(editableMask);
                editableMask = null;
            }

            editableMask = TerrainMaskBrushAssetUtility.LoadEditableMask(targetRenderer, maskTexture, profile != null ? profile.maskSize : 1024);
            if (targetRenderer != null)
            {
                SyncTargetMeshCollider();
                TerrainMaskBrushAssetUtility.RebindMask(targetRenderer, editableMask);
                ApplyProfileToTargetMaterial();
            }
        }

        private void RebuildEditableOutlineMask()
        {
            if (editableOutlineMask != null)
            {
                DestroyImmediate(editableOutlineMask);
                editableOutlineMask = null;
            }

            editableOutlineMask = TerrainMaskBrushAssetUtility.LoadEditableOutlineMask(outlineMaskTexture, TerrainMaskBrushAssetUtility.OutlineMaskSize);
            ApplyProfileToTargetMaterial();
        }

        private void NormalizePaintChannel()
        {
            if (profile != null && profile.channel == TerrainMaskBrushChannel.Road)
            {
                profile.channel = TerrainMaskBrushChannel.GrassEdge;
            }
        }

        private Texture2D GetActivePaintMask()
        {
            return paintTarget == TerrainMaskBrushPaintTarget.OutlineMask ? editableOutlineMask : editableMask;
        }

        private void PaintOutlineMask(Texture2D targetMask, Vector2 uv)
        {
            TerrainMaskBrushPainter.Paint(targetMask, uv, TerrainMaskBrushChannel.Road, profile.brushRadius, profile.brushStrength, profile.brushSoftness, eraseMode, GetSelectedBrushPreset(), GetCurrentBrushAngle());
            var pixels = targetMask.GetPixels();
            for (var i = 0; i < pixels.Length; i++)
            {
                var value = Mathf.Clamp01(pixels[i].r);
                pixels[i] = new Color(value, value, value, 1f);
            }

            targetMask.SetPixels(pixels);
            targetMask.Apply(false, false);
        }

        private void SyncTargetMeshCollider()
        {
            if (targetRenderer == null)
            {
                return;
            }

            var meshFilter = targetRenderer.GetComponent<MeshFilter>();
            var meshCollider = targetRenderer.GetComponent<MeshCollider>();
            if (meshFilter == null || meshCollider == null || meshFilter.sharedMesh == null)
            {
                return;
            }

            meshCollider.sharedMesh = null;
            meshCollider.sharedMesh = meshFilter.sharedMesh;
            EditorUtility.SetDirty(meshCollider);
        }

        private void SyncPatchSettingsFromTarget()
        {
            if (targetRenderer == null)
            {
                return;
            }

            var bounds = targetRenderer.bounds;
            patchWidth = Mathf.Max(0.01f, bounds.size.x);
            patchLength = Mathf.Max(0.01f, bounds.size.z);
            patchCenterY = bounds.center.y;
            if (string.IsNullOrWhiteSpace(patchName) || patchName == "TerrainMaskPatch")
            {
                patchName = targetRenderer.gameObject.name + "_TerrainMaskPatch";
            }
        }

        private TerrainMaskBrushPreset GetSelectedBrushPreset()
        {
            return selectedBrushIndex >= 0 && selectedBrushIndex < brushPresets.Count ? brushPresets[selectedBrushIndex] : null;
        }

        private void RefreshBrushPresets()
        {
            var selectedName = GetSelectedBrushPreset()?.displayName;
            brushPresets = TerrainMaskBrushPresetUtility.LoadBrushPresets();
            selectedBrushIndex = ResolveBrushIndex(selectedName, selectedBrushIndex, brushPresets.Count);
            status = BuildBrushStatus();
        }

        private string BuildBrushStatus()
        {
            var preset = GetSelectedBrushPreset();
            if (preset == null)
            {
                return brushPresets.Count > 0
                    ? $"已加载 {brushPresets.Count} 个笔刷配置。当前笔刷无效，正在使用第一个可读笔刷"
                    : "未找到可用笔刷配置。当前：默认圆形笔刷";
            }

            var targetName = paintTarget == TerrainMaskBrushPaintTarget.OutlineMask ? "描边范围遮罩" : "RGBA Mask";
            return preset.readableMask != null
                ? $"已加载 {brushPresets.Count} 个笔刷配置。当前：{preset.displayName}，readable Mask：已加载，目标：{targetName}"
                : $"已加载 {brushPresets.Count} 个笔刷配置。当前：{preset.displayName}，readable Mask：未加载，目标：{targetName}";
        }

        private void ApplyProfileToTargetMaterial()
        {
            if (targetRenderer == null || targetRenderer.sharedMaterial == null || profile == null)
            {
                return;
            }

            TerrainMaskBrushAssetUtility.ApplyProfileToMaterial(targetRenderer.sharedMaterial, profile);
            if (editableOutlineMask != null && targetRenderer.sharedMaterial.HasProperty("_OutlineMask"))
            {
                targetRenderer.sharedMaterial.SetTexture("_OutlineMask", editableOutlineMask);
            }

            EditorUtility.SetDirty(targetRenderer.sharedMaterial);
        }

        private void DrawBrushPresetGrid()
        {
            const float cellWidth = 82f;
            const float cellHeight = 98f;
            const float previewSize = 58f;
            var columns = Mathf.Max(1, Mathf.FloorToInt((position.width - 36f) / cellWidth));
            var itemCount = Mathf.Max(1, brushPresets.Count);
            var rows = Mathf.CeilToInt(itemCount / (float)columns);
            var viewHeight = Mathf.Min(220f, rows * cellHeight + 8f);
            var contentHeight = rows * cellHeight + 8f;

            brushGridScrollPosition = EditorGUILayout.BeginScrollView(brushGridScrollPosition, GUILayout.Height(viewHeight));
            for (var row = 0; row < rows; row++)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    for (var column = 0; column < columns; column++)
                    {
                        var item = row * columns + column;
                        if (item >= itemCount)
                        {
                            GUILayout.Space(cellWidth);
                            continue;
                        }

                        DrawBrushPresetGridItem(item, cellWidth, cellHeight, previewSize);
                    }
                }
            }

            GUILayout.Space(Mathf.Max(0f, contentHeight - rows * cellHeight));
            EditorGUILayout.EndScrollView();
        }

        private void DrawBrushPresetGridItem(int brushIndex, float cellWidth, float cellHeight, float previewSize)
        {
            if (brushPresets.Count == 0)
            {
                DrawDefaultBrushGridItem(cellWidth, cellHeight, previewSize);
                return;
            }

            var selected = brushIndex == selectedBrushIndex;
            var label = brushPresets[brushIndex].displayName;
            var preview = AssetPreview.GetAssetPreview(brushPresets[brushIndex].maskTexture) ?? brushPresets[brushIndex].maskTexture;
            var oldColor = GUI.backgroundColor;
            GUI.backgroundColor = selected ? new Color(0.45f, 0.75f, 1f, 1f) : oldColor;

            if (GUILayout.Button(GUIContent.none, GUILayout.Width(cellWidth), GUILayout.Height(cellHeight)))
            {
                selectedBrushIndex = brushIndex;
                status = BuildBrushStatus();
                Repaint();
            }

            GUI.backgroundColor = oldColor;
            var rect = GUILayoutUtility.GetLastRect();
            var previewRect = new Rect(rect.x + (cellWidth - previewSize) * 0.5f, rect.y + 6f, previewSize, previewSize);
            if (preview != null)
            {
                GUI.DrawTexture(previewRect, preview, ScaleMode.ScaleToFit, true);
            }
            else
            {
                Handles.BeginGUI();
                Handles.color = selected ? Color.white : new Color(0.85f, 0.85f, 0.85f, 1f);
                Handles.DrawWireDisc(previewRect.center, Vector3.forward, previewSize * 0.32f);
                Handles.EndGUI();
            }

            var labelRect = new Rect(rect.x + 4f, rect.y + previewSize + 10f, cellWidth - 8f, cellHeight - previewSize - 12f);
            GUI.Label(labelRect, label, EditorStyles.centeredGreyMiniLabel);
        }

        private void DrawDefaultBrushGridItem(float cellWidth, float cellHeight, float previewSize)
        {
            var oldColor = GUI.backgroundColor;
            GUI.backgroundColor = selectedBrushIndex == -1 ? new Color(0.45f, 0.75f, 1f, 1f) : oldColor;

            if (GUILayout.Button(GUIContent.none, GUILayout.Width(cellWidth), GUILayout.Height(cellHeight)))
            {
                selectedBrushIndex = -1;
                status = BuildBrushStatus();
                Repaint();
            }

            GUI.backgroundColor = oldColor;
            var rect = GUILayoutUtility.GetLastRect();
            var previewRect = new Rect(rect.x + (cellWidth - previewSize) * 0.5f, rect.y + 6f, previewSize, previewSize);
            Handles.BeginGUI();
            Handles.color = selectedBrushIndex == -1 ? Color.white : new Color(0.85f, 0.85f, 0.85f, 1f);
            Handles.DrawWireDisc(previewRect.center, Vector3.forward, previewSize * 0.32f);
            Handles.EndGUI();
            var labelRect = new Rect(rect.x + 4f, rect.y + previewSize + 10f, cellWidth - 8f, cellHeight - previewSize - 12f);
            GUI.Label(labelRect, "默认圆形", EditorStyles.centeredGreyMiniLabel);
        }

        private int FindBrushIndex(string displayName)
        {
            return ResolveBrushIndex(displayName, selectedBrushIndex, brushPresets.Count);
        }

        private int ResolveBrushIndex(string displayName, int currentIndex, int brushCount)
        {
            if (string.IsNullOrEmpty(displayName))
            {
                return FindFirstReadableBrushIndex();
            }

            for (var i = 0; i < brushPresets.Count; i++)
            {
                if (brushPresets[i].displayName == displayName && brushPresets[i].readableMask != null)
                {
                    return i;
                }
            }

            if (currentIndex >= 0 && currentIndex < brushCount && brushPresets[currentIndex].readableMask != null)
            {
                return currentIndex;
            }

            return FindFirstReadableBrushIndex();
        }

        private int FindFirstReadableBrushIndex()
        {
            for (var index = 0; index < brushPresets.Count; index++)
            {
                if (brushPresets[index].readableMask != null)
                {
                    return index;
                }
            }

            return -1;
        }

        private void UpdateBrushAngleForEvent(Event currentEvent, Vector2 uv)
        {
            if (profile.brushDirectionMode == TerrainMaskBrushDirectionMode.ManualAngle)
            {
                activeBrushAngle = Mathf.Repeat(profile.manualBrushAngle, 360f);
                return;
            }

            if (profile.brushDirectionMode == TerrainMaskBrushDirectionMode.RandomOnStroke)
            {
                activeBrushAngle = GenerateRandomBrushAngle();
                return;
            }

            if (currentEvent.type == EventType.MouseDown)
            {
                hasPreviousPaintUv = false;
                return;
            }

            if (hasPreviousPaintUv)
            {
                var delta = uv - previousPaintUv;
                if (delta.sqrMagnitude > 0.0000001f)
                {
                    activeBrushAngle = Mathf.Repeat(Mathf.Atan2(delta.y, delta.x) * Mathf.Rad2Deg, 360f);
                }
            }
        }

        private float GetCurrentBrushAngle()
        {
            return profile.brushDirectionMode == TerrainMaskBrushDirectionMode.ManualAngle
                ? Mathf.Repeat(profile.manualBrushAngle, 360f)
                : Mathf.Repeat(activeBrushAngle, 360f);
        }

        private bool HandleSceneShortcuts(Event currentEvent, SceneView sceneView)
        {
            if (currentEvent.type == EventType.KeyDown && currentEvent.keyCode == ToggleEraseShortcut)
            {
                eraseMode = !eraseMode;
                status = eraseMode ? "已切换到擦除模式。" : "已切换到绘制模式。";
                currentEvent.Use();
                Repaint();
                sceneView.Repaint();
                return true;
            }

            if (currentEvent.type == EventType.KeyDown && currentEvent.keyCode == ManualAngleShortcut)
            {
                manualAngleShortcutHeld = true;
                profile.brushDirectionMode = TerrainMaskBrushDirectionMode.ManualAngle;
                profile.manualBrushAngle = Mathf.Repeat(profile.manualBrushAngle, 360f);
                status = "按住 R 并横向拖动可调节手动角度。";
                currentEvent.Use();
                Repaint();
                sceneView.Repaint();
                return true;
            }

            if (currentEvent.type == EventType.KeyUp && currentEvent.keyCode == ManualAngleShortcut)
            {
                manualAngleShortcutHeld = false;
                adjustingManualAngle = false;
                currentEvent.Use();
                Repaint();
                sceneView.Repaint();
                return true;
            }

            if (!manualAngleShortcutHeld)
            {
                return false;
            }

            if (currentEvent.type == EventType.MouseDown && currentEvent.button == 0 && !currentEvent.alt)
            {
                adjustingManualAngle = true;
                manualAngleDragStartX = currentEvent.mousePosition.x;
                manualAngleDragStartValue = Mathf.Repeat(profile.manualBrushAngle, 360f);
                currentEvent.Use();
                return true;
            }

            if (currentEvent.type == EventType.MouseDrag && adjustingManualAngle && currentEvent.button == 0 && !currentEvent.alt)
            {
                AdjustManualBrushAngle(currentEvent.mousePosition.x - manualAngleDragStartX);
                currentEvent.Use();
                Repaint();
                sceneView.Repaint();
                return true;
            }

            if (currentEvent.type == EventType.MouseUp && adjustingManualAngle && currentEvent.button == 0)
            {
                adjustingManualAngle = false;
                currentEvent.Use();
                return true;
            }

            return false;
        }

        private void AdjustManualBrushAngle(float dragDeltaX)
        {
            profile.brushDirectionMode = TerrainMaskBrushDirectionMode.ManualAngle;
            profile.manualBrushAngle = Mathf.Repeat(manualAngleDragStartValue + dragDeltaX * ManualAngleDragSensitivity, 360f);
            EditorUtility.SetDirty(profile);
            status = $"手动角度：{profile.manualBrushAngle:F1}°";
        }

        private static float GenerateRandomBrushAngle()
        {
            return UnityEngine.Random.Range(0f, 360f);
        }

        private void DrawBrushPresetPreview(Event currentEvent, RaycastHit hit, TerrainMaskBrushPreset preset, float rotationDegrees)
        {
            var halfSize = GetWorldPreviewRadius(hit, preset.radiusScale);
            var normal = hit.normal.normalized;
            var tangent = Vector3.Cross(normal, Vector3.up);
            if (tangent.sqrMagnitude < 0.0001f)
            {
                tangent = Vector3.Cross(normal, Vector3.right);
            }

            tangent.Normalize();
            var bitangent = Vector3.Cross(normal, tangent).normalized;
            var rotation = Quaternion.AngleAxis(rotationDegrees, normal);
            tangent = rotation * tangent;
            bitangent = rotation * bitangent;
            var p0 = hit.point - tangent * halfSize - bitangent * halfSize;
            var p1 = hit.point + tangent * halfSize - bitangent * halfSize;
            var p2 = hit.point + tangent * halfSize + bitangent * halfSize;
            var p3 = hit.point - tangent * halfSize + bitangent * halfSize;
            if (currentEvent.type == EventType.Repaint)
            {
                DrawTransparentBrushMaskPreview(preset, p0, p1, p2, p3, normal);
            }

            Handles.DrawAAPolyLine(2f, p0, p1, p2, p3, p0);
        }

        private void DrawTransparentBrushMaskPreview(TerrainMaskBrushPreset preset, Vector3 p0, Vector3 p1, Vector3 p2, Vector3 p3, Vector3 normal)
        {
            var previewTexture = preset.readableMask != null ? preset.readableMask : preset.maskTexture;
            if (previewTexture == null || !EnsurePreviewMaterial() || !EnsurePreviewMesh())
            {
                return;
            }

            var previewColor = GetChannelColor(profile.channel, eraseMode);
            previewColor.a = eraseMode ? 0.35f : 0.55f;

            var vertices = previewMesh.vertices;
            var offset = normal * PreviewSurfaceOffset;
            vertices[0] = p0 + offset;
            vertices[1] = p1 + offset;
            vertices[2] = p2 + offset;
            vertices[3] = p3 + offset;
            previewMesh.vertices = vertices;
            previewMesh.RecalculateBounds();
            DrawPreviewTexture(GetPreviewAlphaTexture(preset, previewTexture), previewColor);
        }

        private void DrawPreviewTexture(Texture2D texture, Color color)
        {
            previewMaterial.SetTexture("_MainTex", texture);
            previewMaterial.SetColor("_Color", color);
            previewMaterial.SetPass(0);
            Graphics.DrawMeshNow(previewMesh, Matrix4x4.identity);
        }

        private Texture2D GetPreviewAlphaTexture(TerrainMaskBrushPreset preset, Texture2D source)
        {
            if (previewAlphaTexture != null && previewAlphaSource == source)
            {
                return previewAlphaTexture;
            }

            DestroyPreviewAlphaTexture();
            previewAlphaSource = source;
            previewAlphaTexture = BuildPreviewAlphaTexture(preset, source);
            return previewAlphaTexture;
        }

        private Texture2D BuildPreviewAlphaTexture(TerrainMaskBrushPreset preset, Texture2D source)
        {
            previewAlphaTexture = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, true)
            {
                name = source.name + "_TerrainMaskBrushPreviewAlpha",
                hideFlags = HideFlags.HideAndDontSave,
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var pixels = source.GetPixels();
            for (var i = 0; i < pixels.Length; i++)
            {
                var alpha = Mathf.Clamp01(pixels[i].grayscale * pixels[i].a);
                if (preset != null)
                {
                    alpha = Mathf.InverseLerp(preset.remapMin, preset.remapMax, alpha);
                    if (preset.invert)
                    {
                        alpha = 1f - alpha;
                    }

                    alpha = Mathf.Clamp01(alpha * preset.falloff.Evaluate(alpha));
                }

                pixels[i] = new Color(1f, 1f, 1f, alpha);
            }

            previewAlphaTexture.SetPixels(pixels);
            previewAlphaTexture.Apply(false, false);
            return previewAlphaTexture;
        }

        private bool EnsurePreviewMaterial()
        {
            if (previewMaterial != null)
            {
                return true;
            }

            var shader = FindPreviewShader();
            if (shader == null)
            {
                status = "笔刷形状预览材质创建失败：找不到可用的 Editor 透明贴图 Shader。";
                return false;
            }

            previewMaterial = new Material(shader)
            {
                name = "TerrainMaskBrushPreviewMaterial",
                hideFlags = HideFlags.HideAndDontSave
            };
            previewMaterial.SetInt("_SrcBlend", (int)UnityEngine.Rendering.BlendMode.SrcAlpha);
            previewMaterial.SetInt("_DstBlend", (int)UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha);
            previewMaterial.SetInt("_Cull", (int)UnityEngine.Rendering.CullMode.Off);
            previewMaterial.SetInt("_ZWrite", 0);
            previewMaterial.SetInt("_ZTest", (int)UnityEngine.Rendering.CompareFunction.Always);
            previewMaterial.renderQueue = 5000;
            return true;
        }

        private static Shader FindPreviewShader()
        {
            return Shader.Find("Hidden/TerrainMaskBrush/Preview")
                ?? Shader.Find("UI/Default")
                ?? Shader.Find("Sprites/Default");
        }

        private bool EnsurePreviewMesh()
        {
            if (previewMesh != null)
            {
                return true;
            }

            previewMesh = new Mesh
            {
                name = "TerrainMaskBrushPreviewMesh",
                hideFlags = HideFlags.HideAndDontSave
            };
            previewMesh.vertices = new[]
            {
                Vector3.zero,
                Vector3.right,
                Vector3.right + Vector3.forward,
                Vector3.forward
            };
            previewMesh.uv = new[]
            {
                new Vector2(0f, 0f),
                new Vector2(1f, 0f),
                new Vector2(1f, 1f),
                new Vector2(0f, 1f)
            };
            previewMesh.triangles = new[] { 0, 1, 2, 0, 2, 3 };
            previewMesh.RecalculateBounds();
            return true;
        }

        private void DestroyPreviewResources()
        {
            if (previewMaterial != null)
            {
                DestroyImmediate(previewMaterial);
                previewMaterial = null;
            }

            if (previewMesh != null)
            {
                DestroyImmediate(previewMesh);
                previewMesh = null;
            }

            DestroyPreviewAlphaTexture();
        }

        private void DestroyPreviewAlphaTexture()
        {
            if (previewAlphaTexture != null)
            {
                DestroyImmediate(previewAlphaTexture);
                previewAlphaTexture = null;
            }

            previewAlphaSource = null;
        }

        private float GetWorldPreviewRadius(RaycastHit hit, float radiusScale)
        {
            var colliderBounds = hit.collider.bounds;
            return Mathf.Max(colliderBounds.size.x, colliderBounds.size.z) * profile.brushRadius * radiusScale;
        }

        private static Color GetChannelColor(TerrainMaskBrushChannel channel, bool erase)
        {
            var color = Color.white;
            switch (channel)
            {
                case TerrainMaskBrushChannel.Road:
                    color = new Color(1f, 0.25f, 0.2f, 1f);
                    break;
                case TerrainMaskBrushChannel.GrassEdge:
                    color = new Color(0.2f, 1f, 0.35f, 1f);
                    break;
                case TerrainMaskBrushChannel.DirtDark:
                    color = new Color(0.2f, 0.45f, 1f, 1f);
                    break;
                case TerrainMaskBrushChannel.EdgeBreakup:
                    color = new Color(1f, 1f, 0.25f, 1f);
                    break;
            }

            color.a = erase ? 0.45f : 0.9f;
            return color;
        }

        private static TerrainMaskBrushProfile LoadOrCreateProfile()
        {
            var profile = AssetDatabase.LoadAssetAtPath<TerrainMaskBrushProfile>(ProfilePath);
            if (profile != null)
            {
                return profile;
            }

            profile = CreateInstance<TerrainMaskBrushProfile>();
            var folder = "Assets/TerrainMaskBrush/Editor";
            if (!AssetDatabase.IsValidFolder(folder))
            {
                AssetDatabase.CreateFolder("Assets/TerrainMaskBrush", "Editor");
            }

            AssetDatabase.CreateAsset(profile, ProfilePath);
            AssetDatabase.SaveAssets();
            return profile;
        }
    }
}
#endif







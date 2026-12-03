#if UNITY_EDITOR
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using Random = UnityEngine.Random;

namespace SampleProject.EditorTools.GrassBrush
{
    public class GrassBrushWindow : EditorWindow
    {
        private const string ProfilePath = "Assets/Editor/GrassBrush/Profiles/DefaultGrassBrushProfile.asset";
        private GrassBrushProfile profile;
        private GrassBrushState state;
        private Transform outputParent;
        private Vector2 scroll;
        private bool brushEnabled;
        private bool eraseMode;
        private bool removeGeneratedGrassMode;
        private bool showPreview = true;
        private bool showGrassPreview = true;
        private bool pendingShadowMaskDebugSample;
        private int generatedPointCount;
        private string lastSampleMessage = string.Empty;
        private GroundColorSampleStatus lastSampleStatus = GroundColorSampleStatus.DefaultColor;
        private Dictionary<int, GrassBrushSourceRendererSet> previewSourceCache = new Dictionary<int, GrassBrushSourceRendererSet>();
        private Dictionary<Mesh, GrassBrushMeshColorData> previewColorDataCache = new Dictionary<Mesh, GrassBrushMeshColorData>();
        private List<PreviewRendererSlot> previewRendererSlots = new List<PreviewRendererSlot>();
        private GameObject previewRoot;
        private int previewRendererSlotCount;
        private string lastSceneFolderSyncSceneName = string.Empty;

        [MenuItem("Tools/Xx工具箱/草刷工具")]
        public static void Open()
        {
            var window = GetWindow<GrassBrushWindow>();
            window.titleContent = new GUIContent("草刷工具");
            window.minSize = new Vector2(430f, 560f);
            window.Show();
        }

        private void OnEnable()
        {
            profile = LoadOrCreateProfile();
            state = CreateInstance<GrassBrushState>();
            SyncProfileToCurrentSceneFolders(false);
            EnsurePreviewRuntimeState();
            SceneView.duringSceneGui -= OnSceneGUI;
            SceneView.duringSceneGui += OnSceneGUI;
        }

        private void OnDisable()
        {
            SceneView.duringSceneGui -= OnSceneGUI;
            if (state != null)
            {
                DestroyImmediate(state);
            }

            ClearPreviewSourceCache();
            ClearPreviewMeshCache();
        }

        private void OnGUI()
        {
            if (profile == null)
            {
                profile = LoadOrCreateProfile();
            }

            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField("草刷工具", EditorStyles.boldLabel);
            profile = (GrassBrushProfile)EditorGUILayout.ObjectField("配置文件", profile, typeof(GrassBrushProfile), false);
            if (profile == null)
            {
                EditorGUILayout.HelpBox("请指定一个草刷配置文件，或者创建默认配置。", MessageType.Warning);
                if (GUILayout.Button("创建默认配置"))
                {
                    profile = LoadOrCreateProfile();
                }

                EditorGUILayout.EndScrollView();
                return;
            }

            SyncProfileToCurrentSceneFoldersIfSceneChanged();
            DrawProfileSettings();
            DrawBrushSettings();
            DrawColliderTools();
            DrawLibrary();
            DrawActions();
            DrawStatus();

            EditorGUILayout.EndScrollView();
        }

        private void DrawProfileSettings()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("输出设置", EditorStyles.boldLabel);
            profile.scanRoot = EditorGUILayout.TextField("扫描目录", profile.scanRoot);
            profile.outputFolder = EditorGUILayout.TextField("输出目录", profile.outputFolder);
            outputParent = (Transform)EditorGUILayout.ObjectField("输出父节点", outputParent, typeof(Transform), true);
        }

        private void DrawBrushSettings()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("笔刷设置", EditorStyles.boldLabel);
            brushEnabled = EditorGUILayout.Toggle("开启刷草", brushEnabled);
            eraseMode = EditorGUILayout.Toggle("擦除模式", eraseMode);
            removeGeneratedGrassMode = EditorGUILayout.Toggle("生成后剔除草片", removeGeneratedGrassMode);
            if (removeGeneratedGrassMode)
            {
                EditorGUILayout.HelpBox("开启后在 SceneView 左键点击已生成草块中的异常草片，只会修改命中的 GrassBlock_*.asset。", MessageType.Warning);
            }

            showPreview = EditorGUILayout.Toggle("显示笔刷范围", showPreview);
            showGrassPreview = EditorGUILayout.Toggle("显示草点预览", showGrassPreview);
            profile.brushRadius = EditorGUILayout.Slider("笔刷半径", profile.brushRadius, 0.1f, 20f);
            profile.density = EditorGUILayout.Slider("密度", profile.density, 1f, 80f);
            profile.minPointSpacing = EditorGUILayout.Slider("最小草点间距", profile.minPointSpacing, 0f, 2f);
            profile.randomYaw = EditorGUILayout.Slider("随机旋转角度", profile.randomYaw, 0f, 180f);
            profile.maxSlope = EditorGUILayout.Slider("最大坡度", profile.maxSlope, 0f, 89f);
            profile.alignToNormal = EditorGUILayout.Toggle("跟随地面法线", profile.alignToNormal);
        }

        private void DrawColliderTools()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("地面碰撞体工具", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("如果地面没有碰撞体，刷草射线就打不到地面。请先在 Hierarchy 或 Scene 里选中地面实例，再用这里添加临时 Mesh Collider。", MessageType.Info);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("给选中地面添加临时碰撞体", GUILayout.Height(28f)))
                {
                    var result = GrassBrushTemporaryColliderUtility.AddTemporaryCollidersDetailed(Selection.gameObjects);
                    lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                    lastSampleMessage = result.ToMessage();
                    SceneView.RepaintAll();
                }

                if (GUILayout.Button("清理临时碰撞体", GUILayout.Height(28f)))
                {
                    var removed = GrassBrushTemporaryColliderUtility.ClearTemporaryColliders();
                    lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                    lastSampleMessage = $"已清理 {removed} 个临时碰撞体。";
                    SceneView.RepaintAll();
                }
            }

            if (GUILayout.Button("验证鼠标命中点 ShadowMask", GUILayout.Height(28f)))
            {
                pendingShadowMaskDebugSample = true;
                lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                lastSampleMessage = "请在 SceneView 中左键点击一个已烘焙地面点。";
                SceneView.RepaintAll();
                Repaint();
            }
        }

        private void DrawLibrary()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("草资源库", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("添加草资源"))
                {
                    Undo.RecordObject(profile, "添加草资源");
                    profile.items.Add(new GrassBrushItem());
                    EditorUtility.SetDirty(profile);
                }

                if (GUILayout.Button("扫描当前地图"))
                {
                    ScanGrassCandidates();
                }
            }

            for (var i = 0; i < profile.items.Count; i++)
            {
                var item = profile.items[i];
                EditorGUILayout.BeginVertical(EditorStyles.helpBox);
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.LabelField($"草资源 {i}: {item.DisplayName}", EditorStyles.boldLabel);
                    if (GUILayout.Button("移除", GUILayout.Width(70f)))
                    {
                        Undo.RecordObject(profile, "移除草资源");
                        profile.items.RemoveAt(i);
                        EditorUtility.SetDirty(profile);
                        i--;
                        EditorGUILayout.EndVertical();
                        continue;
                    }
                }

                item.prefab = (GameObject)EditorGUILayout.ObjectField("Prefab 预制体", item.prefab, typeof(GameObject), false);
                item.mesh = (Mesh)EditorGUILayout.ObjectField("Mesh 网格", item.mesh, typeof(Mesh), false);
                item.materialTemplate = (Material)EditorGUILayout.ObjectField("材质", item.materialTemplate, typeof(Material), false);
                item.weight = EditorGUILayout.FloatField("随机权重", item.weight);
                item.scaleRange = EditorGUILayout.Vector2Field("缩放范围", item.scaleRange);
                item.maxSlope = EditorGUILayout.Slider("允许最大坡度", item.maxSlope, 0f, 89f);
                EditorGUILayout.EndVertical();
            }
        }

        private void DrawActions()
        {
            EnsureState();
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("操作", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("生成合并草块", GUILayout.Height(28f)))
                {
                    GenerateBlocks();
                }

                if (GUILayout.Button("清空草点", GUILayout.Height(28f)))
                {
                    Undo.RecordObject(state, "清空草点");
                    state.points.Clear();
                    generatedPointCount = 0;
                    SceneView.RepaintAll();
                }
            }

            if (GUILayout.Button("修复草块投影开关", GUILayout.Height(28f)))
            {
                RepairGrassBrushShadowCasters();
            }
            if (GUILayout.Button("重新匹配草色和烘焙投影", GUILayout.Height(28f)))
            {
                RematchGrassColors();
            }

            using (new EditorGUI.DisabledScope(!GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot))
            {
                if (GUILayout.Button("撤回上次剔除草片", GUILayout.Height(28f)))
                {
                    RestoreLastPrunedGrass();
                }
            }
        }

        private void DrawStatus()
        {
            EditorGUILayout.Space();
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("当前草点数量", state != null ? state.points.Count.ToString() : "0");
            EditorGUILayout.LabelField("最近取色结果", $"{GetSampleStatusText(lastSampleStatus)}：{lastSampleMessage}");

            if (GUI.changed)
            {
                EditorUtility.SetDirty(profile);
                SceneView.RepaintAll();
            }
        }

        private void OnSceneGUI(SceneView sceneView)
        {
            if (profile == null)
            {
                if (Event.current != null && Event.current.type == EventType.Repaint)
                {
                    DestroyPreviewRenderers();
                }

                return;
            }

            EnsureState();
            var evt = Event.current;
            sceneView.wantsMouseMove = true;
            if (!brushEnabled && !pendingShadowMaskDebugSample)
            {
                if (evt != null && evt.type == EventType.Repaint)
                {
                    DestroyPreviewRenderers();
                }

                return;
            }

            if (showGrassPreview && evt.type == EventType.Repaint)
            {
                DrawGrassPreview();
            }
            else if (evt.type == EventType.Repaint)
            {
                DestroyPreviewRenderers();
            }

            var ray = HandleUtility.GUIPointToWorldRay(evt.mousePosition);
            if (removeGeneratedGrassMode
                && evt.type == EventType.MouseDown
                && evt.button == 0
                && !evt.alt)
            {
                TryPruneHitGrass(ray);
                evt.Use();
                return;
            }

            if (!Physics.Raycast(ray, out var hit, 100000f))
            {
                var hint = pendingShadowMaskDebugSample
                    ? "没有命中地面碰撞体。请先选中地面，点击“给选中地面添加临时碰撞体”，然后再验证 ShadowMask。"
                    : "没有命中地面碰撞体。请先选中地面，点击“给选中地面添加临时碰撞体”。";
                DrawSceneHint(sceneView, hint);
                if (evt.type == EventType.MouseMove || evt.type == EventType.MouseDrag)
                {
                    lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                    lastSampleMessage = "鼠标下方没有检测到 Collider，所以不会显示笔刷。";
                    Repaint();
                }

                return;
            }

            if (showPreview)
            {
                Handles.color = removeGeneratedGrassMode
                    ? new Color(1f, 0.85f, 0.2f, 0.9f)
                    : eraseMode ? new Color(1f, 0.2f, 0.15f, 0.85f) : new Color(0.25f, 0.9f, 0.35f, 0.85f);
                Handles.DrawWireDisc(hit.point, hit.normal, profile.brushRadius);
                sceneView.Repaint();
            }

            if (evt.type == EventType.Layout)
            {
                HandleUtility.AddDefaultControl(GUIUtility.GetControlID(FocusType.Passive));
            }

            if ((evt.type == EventType.MouseDrag || evt.type == EventType.MouseDown) && evt.button == 0 && !evt.alt)
            {
                if (pendingShadowMaskDebugSample)
                {
                    SampleShadowMaskDebug(hit);
                    evt.Use();
                    return;
                }

                if (eraseMode)
                {
                    Erase(hit.point);
                }
                else
                {
                    Paint(hit);
                }

                evt.Use();
            }
        }

        private static void DrawSceneHint(SceneView sceneView, string message)
        {
            Handles.BeginGUI();
            var rect = new Rect(12f, sceneView.position.height - 74f, 460f, 36f);
            EditorGUI.HelpBox(rect, message, MessageType.Warning);
            Handles.EndGUI();
            sceneView.Repaint();
        }

        private void DrawGrassPreview()
        {
            if (state.points.Count == 0 || profile.items.Count == 0)
            {
                DestroyPreviewRenderers();
                return;
            }

            previewRendererSlotCount = 0;
            var previewStart = Mathf.Clamp(generatedPointCount, 0, state.points.Count);
            var maxPreviewCount = Mathf.Min(state.points.Count, previewStart + 800);
            try
            {
                for (var i = previewStart; i < maxPreviewCount; i++)
                {
                    var point = state.points[i];
                    if (point.itemIndex < 0 || point.itemIndex >= profile.items.Count)
                    {
                        continue;
                    }

                    DrawGrassPointPreview(profile.items[point.itemIndex], point);
                }
            }
            finally
            {
                HideUnusedPreviewRenderers();
                ClearPreviewSourceCache();
            }
        }

        private void DrawGrassPointPreview(GrassBrushItem item, GrassScatterPoint point)
        {
            EnsurePreviewRuntimeState();
            var sources = GetPreviewSources(point.itemIndex, item);
            foreach (var source in sources.renderers)
            {
                var materials = source.materials;
                var fallback = AssetDatabase.GetBuiltinExtraResource<Material>("Default-Diffuse.mat");
                var subMeshCount = Mathf.Max(1, source.mesh.subMeshCount);
                for (var subMesh = 0; subMesh < subMeshCount; subMesh++)
                {
                    var sourceMaterial = materials != null && subMesh < materials.Length && materials[subMesh] != null
                        ? materials[subMesh]
                        : null;
                    var preview = ResolvePreviewMaterial(item.materialTemplate, sourceMaterial, fallback);
                    if (preview == null)
                    {
                        continue;
                    }

                    var previewMesh = GrassBlockBuilder.BuildPreviewMesh(source.mesh, subMesh, source.localMatrix, point);
                    if (previewMesh == null)
                    {
                        continue;
                    }

                    AssignPreviewRenderer(previewMesh, preview);
                }
            }
        }

        private GrassBrushSourceRendererSet GetPreviewSources(int itemIndex, GrassBrushItem item)
        {
            EnsurePreviewRuntimeState();
            if (!previewSourceCache.TryGetValue(itemIndex, out var sources))
            {
                sources = GrassBrushSourceUtility.CollectRenderers(item);
                previewSourceCache.Add(itemIndex, sources);
            }

            return sources;
        }

        private void ClearPreviewSourceCache()
        {
            if (previewSourceCache == null)
            {
                return;
            }

            foreach (var sourceSet in previewSourceCache.Values)
            {
                sourceSet.Dispose();
            }

            previewSourceCache.Clear();
        }

        private void ClearPreviewMeshCache()
        {
            previewColorDataCache?.Clear();
            DestroyPreviewRenderers();
        }

        private void HidePreviewRenderers()
        {
            previewRendererSlotCount = 0;
            HideUnusedPreviewRenderers();
        }

        private void EnsurePreviewRuntimeState()
        {
            if (previewSourceCache == null)
            {
                previewSourceCache = new Dictionary<int, GrassBrushSourceRendererSet>();
            }

            if (previewColorDataCache == null)
            {
                previewColorDataCache = new Dictionary<Mesh, GrassBrushMeshColorData>();
            }

            if (previewRendererSlots == null)
            {
                previewRendererSlots = new List<PreviewRendererSlot>();
            }
        }

        private void AssignPreviewRenderer(Mesh mesh, Material material)
        {
            var slot = GetPreviewRendererSlot(previewRendererSlotCount++);
            if (slot.mesh != null)
            {
                DestroyImmediate(slot.mesh);
            }

            slot.mesh = mesh;
            slot.filter.sharedMesh = mesh;
            slot.renderer.sharedMaterial = material;
            slot.gameObject.SetActive(true);
        }

        private PreviewRendererSlot GetPreviewRendererSlot(int index)
        {
            EnsurePreviewRoot();
            while (previewRendererSlots.Count <= index)
            {
                previewRendererSlots.Add(CreatePreviewRendererSlot(previewRendererSlots.Count));
            }

            return previewRendererSlots[index];
        }

        private void EnsurePreviewRoot()
        {
            if (previewRoot != null)
            {
                return;
            }

            previewRoot = new GameObject("GrassBrushPreviewRoot")
            {
                hideFlags = HideFlags.HideAndDontSave
            };
        }

        private PreviewRendererSlot CreatePreviewRendererSlot(int index)
        {
            var gameObject = new GameObject($"GrassBrushPreview_{index}")
            {
                hideFlags = HideFlags.HideAndDontSave
            };
            gameObject.transform.SetParent(previewRoot.transform, false);
            gameObject.transform.localPosition = Vector3.zero;
            gameObject.transform.localRotation = Quaternion.identity;
            gameObject.transform.localScale = Vector3.one;

            var filter = gameObject.AddComponent<MeshFilter>();
            var renderer = gameObject.AddComponent<MeshRenderer>();
            GrassBrushShadowUtility.DisableShadowCasting(renderer);
            return new PreviewRendererSlot(gameObject, filter, renderer);
        }

        private void HideUnusedPreviewRenderers()
        {
            if (previewRendererSlots == null)
            {
                return;
            }

            for (var i = previewRendererSlotCount; i < previewRendererSlots.Count; i++)
            {
                var slot = previewRendererSlots[i];
                if (slot.gameObject != null)
                {
                    slot.gameObject.SetActive(false);
                }

                if (slot.mesh != null)
                {
                    DestroyImmediate(slot.mesh);
                    slot.mesh = null;
                }

                if (slot.filter != null)
                {
                    slot.filter.sharedMesh = null;
                }
            }
        }

        private void DestroyPreviewRenderers()
        {
            if (previewRendererSlots != null)
            {
                foreach (var slot in previewRendererSlots)
                {
                    if (slot.mesh != null)
                    {
                        DestroyImmediate(slot.mesh);
                    }

                    if (slot.gameObject != null)
                    {
                        DestroyImmediate(slot.gameObject);
                    }
                }

                previewRendererSlots.Clear();
            }

            if (previewRoot != null)
            {
                DestroyImmediate(previewRoot);
                previewRoot = null;
            }

            previewRendererSlotCount = 0;
        }

        private sealed class PreviewRendererSlot
        {
            public readonly GameObject gameObject;
            public readonly MeshFilter filter;
            public readonly MeshRenderer renderer;
            public Mesh mesh;

            public PreviewRendererSlot(GameObject gameObject, MeshFilter filter, MeshRenderer renderer)
            {
                this.gameObject = gameObject;
                this.filter = filter;
                this.renderer = renderer;
            }
        }

        public static Material ResolvePreviewMaterial(Material itemMaterial, Material sourceMaterial, Material fallbackMaterial)
        {
            return GrassBrushSourceUtility.ResolveMaterial(itemMaterial, new[] { sourceMaterial }, 0, fallbackMaterial);
        }

        private Mesh BuildPreviewMeshForPoint(Mesh sourceMesh, Color groundColor, Matrix4x4 localToWorld)
        {
            if (sourceMesh == null)
            {
                return null;
            }

            EnsurePreviewRuntimeState();
            if (!previewColorDataCache.TryGetValue(sourceMesh, out var colorData) || colorData == null)
            {
                colorData = GrassBrushMeshUtility.AnalyzeColorData(sourceMesh);
                previewColorDataCache[sourceMesh] = colorData;
            }

            return BuildPreviewMesh(sourceMesh, groundColor, colorData, localToWorld);
        }

        public static Mesh BuildPreviewMesh(Mesh sourceMesh, Color groundColor)
        {
            var colorData = GrassBrushMeshUtility.AnalyzeColorData(sourceMesh);
            var previewMesh = Instantiate(sourceMesh);
            previewMesh.name = $"{sourceMesh.name}_GrassBrushPreview";
            previewMesh.hideFlags = HideFlags.HideAndDontSave;
            previewMesh.SetColors(GrassBrushMeshUtility.BuildVertexColors(groundColor, colorData));
            return previewMesh;
        }

        public static Mesh BuildPreviewMesh(Mesh sourceMesh, Color groundColor, Matrix4x4 localToWorld)
        {
            var colorData = GrassBrushMeshUtility.AnalyzeColorData(sourceMesh);
            return BuildPreviewMesh(sourceMesh, groundColor, colorData, localToWorld);
        }

        private static Mesh BuildPreviewMesh(Mesh sourceMesh, Color groundColor, GrassBrushMeshColorData colorData, Matrix4x4 localToWorld)
        {
            var previewMesh = Instantiate(sourceMesh);
            previewMesh.name = $"{sourceMesh.name}_GrassBrushPreview";
            previewMesh.hideFlags = HideFlags.HideAndDontSave;

            previewMesh.SetColors(GrassBrushMeshUtility.BuildVertexColors(groundColor, colorData, localToWorld));
            return previewMesh;
        }

        private void Paint(RaycastHit hit)
        {
            if (profile.items.Count == 0)
            {
                lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                lastSampleMessage = "请先在草资源库里添加草 prefab 或 mesh。";
                Repaint();
                return;
            }

            var slope = Vector3.Angle(hit.normal, Vector3.up);
            if (slope > profile.maxSlope)
            {
                return;
            }

            var count = Mathf.Max(1, Mathf.RoundToInt(profile.density * profile.brushRadius * 0.2f));
            var sample = GroundColorSampler.Sample(hit);
            lastSampleStatus = sample.status;
            lastSampleMessage = sample.message;

            Undo.RecordObject(state, "刷草点");
            for (var i = 0; i < count; i++)
            {
                var offset = Random.insideUnitCircle * profile.brushRadius;
                var origin = hit.point + new Vector3(offset.x, profile.brushRadius, offset.y);
                if (!Physics.Raycast(origin, Vector3.down, out var scatterHit, profile.brushRadius * 2f + 5f))
                {
                    continue;
                }

                var itemIndex = PickItemIndex();
                if (itemIndex < 0)
                {
                    continue;
                }

                var item = profile.items[itemIndex];
                var itemSlope = Vector3.Angle(scatterHit.normal, Vector3.up);
                if (itemSlope > Mathf.Min(profile.maxSlope, item.maxSlope))
                {
                    continue;
                }

                if (!CanPlacePoint(scatterHit.point))
                {
                    continue;
                }

                var scatterSample = GroundColorSampler.Sample(scatterHit);
                var normalizedScaleRange = NormalizeScaleRange(item.scaleRange);
                var scale = Random.Range(normalizedScaleRange.x, normalizedScaleRange.y);
                var yaw = Random.Range(-profile.randomYaw, profile.randomYaw);
                var upRotation = profile.alignToNormal
                    ? Quaternion.FromToRotation(Vector3.up, scatterHit.normal)
                    : Quaternion.identity;
                var point = new GrassScatterPoint
                {
                    position = scatterHit.point,
                    normal = scatterHit.normal,
                    rotation = upRotation * Quaternion.Euler(0f, yaw, 0f),
                    scale = Vector3.one * scale,
                    groundColor = scatterSample.color,
                    bakedShadow = GrassShadowMaskDebugSampler.SampleBakedShadow(scatterHit),
                    hasBakedShadow = true,
                    itemIndex = itemIndex
                };
                state.points.Add(point);
            }

            SceneView.RepaintAll();
            Repaint();
        }

        private bool CanPlacePoint(Vector3 position)
        {
            return CanPlacePoint(state.points, position, profile.minPointSpacing);
        }

        internal static Vector2 NormalizeScaleRange(Vector2 scaleRange)
        {
            return new Vector2(
                Mathf.Min(scaleRange.x, scaleRange.y),
                Mathf.Max(scaleRange.x, scaleRange.y));
        }

        public static bool CanPlacePoint(IReadOnlyList<GrassScatterPoint> points, Vector3 position, float minPointSpacing)
        {
            if (minPointSpacing <= 0f)
            {
                return true;
            }

            var minSpacingSqr = minPointSpacing * minPointSpacing;
            for (var i = 0; i < points.Count; i++)
            {
                if ((points[i].position - position).sqrMagnitude < minSpacingSqr)
                {
                    return false;
                }
            }

            return true;
        }

        private void Erase(Vector3 center)
        {
            Undo.RecordObject(state, "擦除草点");
            var radiusSqr = profile.brushRadius * profile.brushRadius;
            state.points.RemoveAll(point => (point.position - center).sqrMagnitude <= radiusSqr);
            generatedPointCount = Mathf.Min(generatedPointCount, state.points.Count);
            SceneView.RepaintAll();
            Repaint();
        }

        private int PickItemIndex()
        {
            var total = 0f;
            foreach (var item in profile.items)
            {
                if (item.SourceObject != null)
                {
                    total += Mathf.Max(0f, item.weight);
                }
            }

            if (total <= 0f)
            {
                return -1;
            }

            var value = Random.value * total;
            for (var i = 0; i < profile.items.Count; i++)
            {
                var item = profile.items[i];
                if (item.SourceObject == null)
                {
                    continue;
                }

                value -= Mathf.Max(0f, item.weight);
                if (value <= 0f)
                {
                    return i;
                }
            }

            return profile.items.Count - 1;
        }

        private void GenerateBlocks()
        {
            if (!SyncProfileToCurrentSceneFolders(true))
            {
                Repaint();
                return;
            }

            var generateStart = Mathf.Clamp(generatedPointCount, 0, state.points.Count);
            if (state.points.Count == generateStart)
            {
                lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                lastSampleMessage = "当前没有新的草点可生成。";
                Repaint();
                return;
            }

            var parent = outputParent != null ? outputParent : GetOrCreateOutputParent();
            var pendingPoints = state.points.GetRange(generateStart, state.points.Count - generateStart);
            var blocks = GrassBlockBuilder.BuildBlocks(profile, pendingPoints, parent);
            generatedPointCount = state.points.Count;
            EditorSceneManager.MarkSceneDirty(EditorSceneManager.GetActiveScene());
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = $"已生成 {blocks.Count} 个合并草块，新增草点 {pendingPoints.Count} 个。";
            Repaint();
        }

        private void RepairGrassBrushShadowCasters()
        {
            var parent = outputParent != null ? outputParent : GameObject.Find("GrassBrushGenerated")?.transform;
            var repaired = GrassBrushShadowUtility.RepairGeneratedRenderers(profile, parent);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = $"已修复 {repaired} 个草块投影开关。";
            SceneView.RepaintAll();
            Repaint();
        }

        private void RematchGrassColors()
        {
            if (!SyncProfileToCurrentSceneFolders(true))
            {
                Repaint();
                return;
            }

            EnsureState();
            var parent = outputParent != null ? outputParent : GameObject.Find("GrassBrushGenerated")?.transform;
            var result = GrassBrushColorRematcher.Rematch(profile, state, parent);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = result.ToMessage();
            SceneView.RepaintAll();
            Repaint();
        }

        private void TryPruneHitGrass(Ray ray)
        {
            if (!SyncProfileToCurrentSceneFolders(true))
            {
                Repaint();
                return;
            }

            var parent = outputParent != null ? outputParent : GameObject.Find("GrassBrushGenerated")?.transform;
            var pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(ray, profile.outputFolder, parent, out var result);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = result.message;
            if (pruned)
            {
                SceneView.RepaintAll();
            }

            Repaint();
        }

        private void RestoreLastPrunedGrass()
        {
            var restored = GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out var result);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = result.message;
            if (restored)
            {
                SceneView.RepaintAll();
            }

            Repaint();
        }

        private void SampleShadowMaskDebug(RaycastHit hit)
        {
            pendingShadowMaskDebugSample = false;
            var sample = GrassShadowMaskDebugSampler.Sample(hit);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = sample.ToShortMessage();
            Debug.Log(sample.ToDetailedMessage());
            SceneView.RepaintAll();
            Repaint();
        }

        private Transform GetOrCreateOutputParent()
        {
            var existing = GameObject.Find("GrassBrushGenerated");
            if (existing != null)
            {
                return existing.transform;
            }

            var parent = new GameObject("GrassBrushGenerated");
            Undo.RegisterCreatedObjectUndo(parent, "创建草刷输出父节点");
            return parent.transform;
        }

        private static string ResolveCurrentSceneOutputFolder()
        {
            var scene = EditorSceneManager.GetActiveScene();
            return string.IsNullOrEmpty(scene.path) ? string.Empty : ResolveSceneOutputFolder(scene.name);
        }

        internal static string ResolveSceneMapRoot(string sceneName)
        {
            var normalizedSceneName = NormalizeSceneName(sceneName);
            if (string.IsNullOrEmpty(normalizedSceneName))
            {
                return string.Empty;
            }

            return $"Assets/Res/Art/Maps/BattleMap/{normalizedSceneName}";
        }

        internal static string ResolveSceneOutputFolder(string sceneName)
        {
            var sceneMapRoot = ResolveSceneMapRoot(sceneName);
            if (string.IsNullOrEmpty(sceneMapRoot))
            {
                return string.Empty;
            }

            return $"{sceneMapRoot}/Models";
        }

        internal static bool SyncProfileToSceneFolders(GrassBrushProfile targetProfile, string sceneName)
        {
            if (targetProfile == null)
            {
                return false;
            }

            var sceneMapRoot = ResolveSceneMapRoot(sceneName);
            var sceneOutputFolder = ResolveSceneOutputFolder(sceneName);
            if (string.IsNullOrEmpty(sceneMapRoot) || string.IsNullOrEmpty(sceneOutputFolder))
            {
                return false;
            }

            targetProfile.scanRoot = sceneMapRoot;
            targetProfile.outputFolder = sceneOutputFolder;
            return true;
        }

        private bool SyncProfileToCurrentSceneFolders(bool showInvalidSceneMessage)
        {
            if (profile == null)
            {
                return false;
            }

            var scene = EditorSceneManager.GetActiveScene();
            lastSceneFolderSyncSceneName = GetSceneFolderSyncKey(scene);
            var sceneMapRoot = string.IsNullOrEmpty(scene.path) ? string.Empty : ResolveSceneMapRoot(scene.name);
            var sceneOutputFolder = string.IsNullOrEmpty(scene.path) ? string.Empty : ResolveSceneOutputFolder(scene.name);
            if (string.IsNullOrEmpty(sceneMapRoot) || string.IsNullOrEmpty(sceneOutputFolder))
            {
                if (showInvalidSceneMessage)
                {
                    lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                    lastSampleMessage = "当前场景无效，请先打开并保存正式地图场景。";
                }

                return false;
            }

            if (profile.scanRoot == sceneMapRoot && profile.outputFolder == sceneOutputFolder)
            {
                return true;
            }

            Undo.RecordObject(profile, "同步草刷当前场景目录");
            profile.scanRoot = sceneMapRoot;
            profile.outputFolder = sceneOutputFolder;
            EditorUtility.SetDirty(profile);
            return true;
        }

        private void SyncProfileToCurrentSceneFoldersIfSceneChanged()
        {
            var scene = EditorSceneManager.GetActiveScene();
            var sceneKey = GetSceneFolderSyncKey(scene);
            if (sceneKey == lastSceneFolderSyncSceneName)
            {
                return;
            }

            SyncProfileToCurrentSceneFolders(false);
        }

        private static string NormalizeAssetPath(string path)
        {
            return string.IsNullOrWhiteSpace(path) ? string.Empty : path.Replace('\\', '/').TrimEnd('/');
        }

        private static string NormalizeSceneName(string sceneName)
        {
            var normalized = NormalizeAssetPath(sceneName);
            if (string.IsNullOrEmpty(normalized))
            {
                return string.Empty;
            }

            if (normalized.EndsWith(".unity", System.StringComparison.OrdinalIgnoreCase))
            {
                normalized = Path.GetFileNameWithoutExtension(normalized);
            }

            return string.IsNullOrWhiteSpace(normalized) ? string.Empty : normalized;
        }

        private static string GetSceneFolderSyncKey(UnityEngine.SceneManagement.Scene scene)
        {
            return $"{scene.path}|{scene.name}";
        }

        private void ScanGrassCandidates()
        {
            if (!SyncProfileToCurrentSceneFolders(true))
            {
                return;
            }

            if (string.IsNullOrEmpty(profile.scanRoot) || !AssetDatabase.IsValidFolder(profile.scanRoot))
            {
                lastSampleStatus = GroundColorSampleStatus.DefaultColor;
                lastSampleMessage = $"扫描目录无效：{profile.scanRoot}";
                return;
            }

            Undo.RecordObject(profile, "扫描草资源");
            var guids = AssetDatabase.FindAssets("grass t:Prefab", new[] { profile.scanRoot });
            var added = 0;
            foreach (var guid in guids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (prefab == null || ContainsSource(prefab))
                {
                    continue;
                }

                profile.items.Add(new GrassBrushItem
                {
                    prefab = prefab
                });
                added++;
            }

            var meshGuids = AssetDatabase.FindAssets("grass t:Mesh", new[] { profile.scanRoot });
            foreach (var guid in meshGuids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var mesh = AssetDatabase.LoadAssetAtPath<Mesh>(path);
                if (mesh == null || ContainsSource(mesh))
                {
                    continue;
                }

                profile.items.Add(new GrassBrushItem
                {
                    mesh = mesh
                });
                added++;
            }

            EditorUtility.SetDirty(profile);
            lastSampleStatus = GroundColorSampleStatus.DefaultColor;
            lastSampleMessage = $"已从 {Path.GetFileName(profile.scanRoot)} 添加 {added} 个草资源。";
        }

        private bool ContainsSource(Object source)
        {
            foreach (var item in profile.items)
            {
                if (item.SourceObject == source)
                {
                    return true;
                }
            }

            return false;
        }

        private static GrassBrushProfile LoadOrCreateProfile()
        {
            var profile = AssetDatabase.LoadAssetAtPath<GrassBrushProfile>(ProfilePath);
            if (profile != null)
            {
                return profile;
            }

            EnsureFolder("Assets/Editor/GrassBrush/Profiles");
            profile = CreateInstance<GrassBrushProfile>();
            AssetDatabase.CreateAsset(profile, ProfilePath);
            AssetDatabase.SaveAssets();
            return profile;
        }

        private static void EnsureFolder(string folder)
        {
            if (AssetDatabase.IsValidFolder(folder))
            {
                return;
            }

            var parts = folder.Split('/');
            var current = parts[0];
            for (var i = 1; i < parts.Length; i++)
            {
                var next = $"{current}/{parts[i]}";
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, parts[i]);
                }

                current = next;
            }
        }

        private void EnsureState()
        {
            if (state == null)
            {
                state = CreateInstance<GrassBrushState>();
            }
        }

        private static string GetSampleStatusText(GroundColorSampleStatus status)
        {
            switch (status)
            {
                case GroundColorSampleStatus.Texture:
                    return "贴图取色";
                case GroundColorSampleStatus.MaterialColor:
                    return "材质颜色";
                case GroundColorSampleStatus.NoRenderer:
                    return "没有渲染器";
                case GroundColorSampleStatus.NoReadableTexture:
                    return "贴图不可读";
                case GroundColorSampleStatus.DefaultColor:
                default:
                    return "默认颜色";
            }
        }
    }
}
#endif

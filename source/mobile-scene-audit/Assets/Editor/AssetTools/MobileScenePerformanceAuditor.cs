using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

// 场景性能检测器
// 只做无损扫描和建议输出，不自动修改场景、材质、灯光，避免误改美术资源。
public sealed class MobileScenePerformanceAuditor : EditorWindow
{
    // 问题严重程度：用于控制列表显示和报告排序。
    private enum Severity
    {
        Info,
        Warning,
        Error
    }

    // 问题分类：用于把检测结果分组展示。
    private enum IssueCategory
    {
        Summary,
        Outline,
        Lighting,
        Reflection,
        Camera,
        Renderer,
        Geometry,
        Particle,
        Collider,
        LOD,
        StaticBatch,
        Material,
        Other
    }

    private sealed class AuditIssue
    {
        public Severity Severity;
        public IssueCategory Category;
        public GameObject GameObject;
        public UnityEngine.Object Asset;
        public string Title;
        public string Detail;
        public string Suggestion;
        public int SortScore;
    }

    // 单个 Renderer 的体检缓存，避免后续规则重复取组件和重复计算网格面数。
    private sealed class RendererInfo
    {
        public Renderer Renderer;
        public string HierarchyPath;
        public int MaterialSlotCount;
        public int SubMeshCount;
        public int TriangleCount;
        public bool HasOutline;
        public float OutlineWidth;
        public bool IsStatic;
        public bool IsSkinned;
        public bool IsProbablyCharacter;
        public bool IsProbablyInteractable;
        public bool IsProbablyBackground;
        public bool IsRepeated;
        public int SameAssetInstanceCount;
        public Bounds Bounds;
        public string MainAssetPath;
    }

    private const string WindowTitle = "场景性能检测器";
    private const string MenuPath = "Tools/Xx工具箱/场景性能检测器";
    private const string LastReportPrefsKey = "MobileScenePerformanceAuditor.LastReportPath";

    private readonly List<AuditIssue> issues = new List<AuditIssue>();
    private readonly List<RendererInfo> rendererInfos = new List<RendererInfo>();
    private readonly Dictionary<string, int> prefabInstanceCounts = new Dictionary<string, int>();
    private readonly HashSet<Material> uniqueMaterials = new HashSet<Material>();
    private readonly HashSet<Shader> uniqueShaders = new HashSet<Shader>();

    private Vector2 scroll;
    private bool includeInactive = true;
    private bool scanSelectionOnly;
    private bool showInfo = true;
    private bool showWarnings = true;
    private bool showErrors = true;
    private bool analyzeTextures;
    private bool useGameCamera = true;
    private bool foldSummary = true;
    private bool foldOutline = true;
    private bool foldLighting = true;
    private bool foldRendering = true;
    private bool foldOther = true;
    private int lowEndTriangleTarget = 100000;
    private int midEndTriangleTarget = 200000;
    private int batchTarget = 200;
    private int setPassTarget = 80;
    private string status = "打开场景后点击“扫描当前场景”。";
    private string lastReportPath;
    private Camera auditCamera;

    private int totalRendererCount;
    private int enabledRendererCount;
    private int totalMaterialSlots;
    private int estimatedDrawCalls;
    private int estimatedSetPass;
    private int totalTriangles;
    private int outlineTriangles;
    private int outlineRendererCount;
    private int lightCount;
    private int realtimeLightCount;
    private int shadowLightCount;
    private int pointLightCount;
    private int reflectionProbeCount;
    private int realtimeReflectionProbeCount;
    private int cameraCount;
    private int enabledCameraCount;
    private int particleSystemCount;
    private int meshColliderCount;
    private int lodGroupCount;
    private int visibleRendererCount;
    private int visibleTriangles;
    private int visibleOutlineTriangles;
    private int visibleMaterialSlots;
    private int visibleEstimatedDrawCalls;
    private int visibleEstimatedSetPass;
    private bool unityStatsAvailable;
    private int unityStatsBatches;
    private int unityStatsSetPass;
    private int unityStatsTriangles;

    [MenuItem(MenuPath)]
    public static void Open()
    {
        var window = GetWindow<MobileScenePerformanceAuditor>(WindowTitle);
        window.minSize = new Vector2(720f, 520f);
        window.Show();
    }

    private void OnEnable()
    {
        lastReportPath = EditorPrefs.GetString(LastReportPrefsKey, string.Empty);
    }

    private void OnGUI()
    {
        DrawToolbar();
        EditorGUILayout.Space(6f);
        DrawSettings();
        EditorGUILayout.Space(8f);
        DrawSummary();
        EditorGUILayout.Space(8f);

        scroll = EditorGUILayout.BeginScrollView(scroll);
        DrawIssueGroups();
        EditorGUILayout.EndScrollView();
    }

    private void DrawToolbar()
    {
        using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
        {
            if (GUILayout.Button("扫描当前场景", EditorStyles.toolbarButton, GUILayout.Width(120f)))
            {
                RunAudit();
            }

            using (new EditorGUI.DisabledScope(issues.Count == 0))
            {
                if (GUILayout.Button("导出 Markdown 报告", EditorStyles.toolbarButton, GUILayout.Width(150f)))
                {
                    ExportMarkdownReport();
                }
            }

            GUILayout.FlexibleSpace();
            GUILayout.Label(status, EditorStyles.miniLabel);
        }
    }

    private void DrawSettings()
    {
        EditorGUILayout.LabelField("扫描设置", EditorStyles.boldLabel);
        using (new EditorGUILayout.HorizontalScope())
        {
            includeInactive = EditorGUILayout.ToggleLeft("包含未激活对象", includeInactive, GUILayout.Width(130f));
            scanSelectionOnly = EditorGUILayout.ToggleLeft("只扫描当前选中层级", scanSelectionOnly, GUILayout.Width(150f));
            analyzeTextures = EditorGUILayout.ToggleLeft("附带贴图提示", analyzeTextures, GUILayout.Width(120f));
            useGameCamera = EditorGUILayout.ToggleLeft("按Game相机估算", useGameCamera, GUILayout.Width(130f));
        }

        using (new EditorGUILayout.HorizontalScope())
        {
            auditCamera = (Camera)EditorGUILayout.ObjectField("检测相机", auditCamera, typeof(Camera), true);
            if (GUILayout.Button("使用主相机", GUILayout.Width(90f)))
            {
                auditCamera = Camera.main;
            }
        }

        using (new EditorGUILayout.HorizontalScope())
        {
            lowEndTriangleTarget = EditorGUILayout.IntField("低端 Tris 目标", lowEndTriangleTarget);
            midEndTriangleTarget = EditorGUILayout.IntField("中端 Tris 目标", midEndTriangleTarget);
            batchTarget = EditorGUILayout.IntField("空场景 Batches 目标", batchTarget);
            setPassTarget = EditorGUILayout.IntField("SetPass 目标", setPassTarget);
        }

        DrawPerformanceReferenceTips();

        using (new EditorGUILayout.HorizontalScope())
        {
            showErrors = EditorGUILayout.ToggleLeft("显示错误", showErrors, GUILayout.Width(90f));
            showWarnings = EditorGUILayout.ToggleLeft("显示警告", showWarnings, GUILayout.Width(90f));
            showInfo = EditorGUILayout.ToggleLeft("显示提示", showInfo, GUILayout.Width(90f));
        }
    }

    private static void DrawPerformanceReferenceTips()
    {
        // 这里是给制作人员现场对照的简版预算，只针对不加角色、不加战斗特效、不加战斗 UI 的空场景。
        EditorGUILayout.HelpBox(
            "空场景参考：低端可见 Tris 5-10万 / Batches≤150 / SetPass≤30；中端 Tris 10-20万 / Batches≤200 / SetPass 30-60；表现型副本 Tris 20-30万、Batches 200-300 需重点观察。勾边会让 Stats Tris 接近翻倍，地面、墙体、背景和重复道具优先关实时勾边。最终以真机 Profiler 和 Game Stats 当前视图为准。",
            MessageType.Info);
    }

    private void DrawSummary()
    {
        foldSummary = EditorGUILayout.Foldout(foldSummary, "概览", true);
        if (!foldSummary)
        {
            return;
        }

        EditorGUILayout.BeginVertical(EditorStyles.helpBox);
        EditorGUILayout.LabelField("Renderers", totalRendererCount + " 个，启用 " + enabledRendererCount + " 个");
        if (unityStatsAvailable)
        {
            EditorGUILayout.LabelField("Unity Stats 当前Game视图", "Batches " + unityStatsBatches + " / SetPass " + unityStatsSetPass + " / Tris " + unityStatsTriangles);
        }
        else
        {
            EditorGUILayout.LabelField("Unity Stats 当前Game视图", "未读取到。请打开Game窗口并显示Stats后再扫描。");
        }
        EditorGUILayout.LabelField("Game相机可见估算", "Renderers " + visibleRendererCount + " / Tris " + visibleTriangles + " / 勾边额外约 " + visibleOutlineTriangles);
        EditorGUILayout.LabelField("Game相机材质槽 / 估算 DrawCall / 估算 SetPass", visibleMaterialSlots + " / " + visibleEstimatedDrawCalls + " / " + visibleEstimatedSetPass);
        EditorGUILayout.LabelField("全场景资源上限估算", "Tris " + totalTriangles + "，勾边额外约 " + outlineTriangles + "，DrawCall " + estimatedDrawCalls + "，SetPass " + estimatedSetPass);
        EditorGUILayout.LabelField("材质 / Shader", uniqueMaterials.Count + " / " + uniqueShaders.Count);
        EditorGUILayout.LabelField("灯光", lightCount + " 个，实时 " + realtimeLightCount + " 个，开阴影 " + shadowLightCount + " 个，Point " + pointLightCount + " 个");
        EditorGUILayout.LabelField("ReflectionProbe / Camera / ParticleSystem / MeshCollider / LODGroup",
            reflectionProbeCount + " / " + enabledCameraCount + "(" + cameraCount + ") / " + particleSystemCount + " / " + meshColliderCount + " / " + lodGroupCount);
        if (!string.IsNullOrEmpty(lastReportPath))
        {
            EditorGUILayout.LabelField("上次报告", lastReportPath);
        }
        EditorGUILayout.EndVertical();
    }

    private void DrawIssueGroups()
    {
        foldOutline = DrawCategoryFoldout(foldOutline, "勾边建议", IssueCategory.Outline);
        foldLighting = DrawCategoryFoldout(foldLighting, "灯光 / 反射 / 相机", IssueCategory.Lighting, IssueCategory.Reflection, IssueCategory.Camera);
        foldRendering = DrawCategoryFoldout(foldRendering, "渲染 / 几何 / 材质", IssueCategory.Renderer, IssueCategory.Geometry, IssueCategory.Material, IssueCategory.StaticBatch);
        foldOther = DrawCategoryFoldout(foldOther, "粒子 / 碰撞 / LOD / 其他", IssueCategory.Particle, IssueCategory.Collider, IssueCategory.LOD, IssueCategory.Other, IssueCategory.Summary);
    }

    private bool DrawCategoryFoldout(bool foldout, string title, params IssueCategory[] categories)
    {
        var count = CountVisibleIssues(categories);
        foldout = EditorGUILayout.Foldout(foldout, title + " (" + count + ")", true);
        if (!foldout)
        {
            return foldout;
        }

        foreach (var issue in issues)
        {
            if (!ShouldShow(issue) || Array.IndexOf(categories, issue.Category) < 0)
            {
                continue;
            }

            DrawIssue(issue);
        }

        if (count == 0)
        {
            EditorGUILayout.HelpBox("当前分类没有问题。", MessageType.Info);
        }

        return foldout;
    }

    private void DrawIssue(AuditIssue issue)
    {
        MessageType messageType = MessageType.Info;
        if (issue.Severity == Severity.Warning)
        {
            messageType = MessageType.Warning;
        }
        else if (issue.Severity == Severity.Error)
        {
            messageType = MessageType.Error;
        }

        EditorGUILayout.BeginVertical(EditorStyles.helpBox);
        EditorGUILayout.HelpBox(issue.Title + "\n" + issue.Detail + "\n建议：" + issue.Suggestion, messageType);
        using (new EditorGUILayout.HorizontalScope())
        {
            if (issue.GameObject != null)
            {
                EditorGUILayout.ObjectField("对象", issue.GameObject, typeof(GameObject), true);
                if (GUILayout.Button("选中", GUILayout.Width(60f)))
                {
                    Selection.activeObject = issue.GameObject;
                    EditorGUIUtility.PingObject(issue.GameObject);
                }
            }
            else if (issue.Asset != null)
            {
                EditorGUILayout.ObjectField("资源", issue.Asset, typeof(UnityEngine.Object), false);
                if (GUILayout.Button("定位", GUILayout.Width(60f)))
                {
                    Selection.activeObject = issue.Asset;
                    EditorGUIUtility.PingObject(issue.Asset);
                }
            }
        }
        EditorGUILayout.EndVertical();
    }

    private int CountVisibleIssues(params IssueCategory[] categories)
    {
        var count = 0;
        foreach (var issue in issues)
        {
            if (ShouldShow(issue) && Array.IndexOf(categories, issue.Category) >= 0)
            {
                count++;
            }
        }
        return count;
    }

    private bool ShouldShow(AuditIssue issue)
    {
        if (issue.Severity == Severity.Info)
        {
            return showInfo;
        }
        if (issue.Severity == Severity.Warning)
        {
            return showWarnings;
        }
        return showErrors;
    }

    private void RunAudit()
    {
        // 扫描流程按“资源渲染压力 -> 灯光反射相机 -> 特效碰撞LOD -> 总预算”逐层收敛。
        ClearResults();

        var roots = CollectRoots();
        if (roots.Count == 0)
        {
            status = "没有找到可扫描对象。";
            return;
        }

        CountPrefabInstances(roots);
        AnalyzeRenderers(roots);
        AnalyzeGameViewPressure();
        ReadUnityStats();
        AnalyzeLights(roots);
        AnalyzeReflectionProbes(roots);
        AnalyzeCameras(roots);
        AnalyzeParticleSystems(roots);
        AnalyzeColliders(roots);
        AnalyzeLodGroups(roots);
        AnalyzePostProcessingLikeComponents(roots);
        AddSceneBudgetIssues();

        issues.Sort(delegate (AuditIssue a, AuditIssue b)
        {
            var severityCompare = b.Severity.CompareTo(a.Severity);
            if (severityCompare != 0)
            {
                return severityCompare;
            }

            var scoreCompare = b.SortScore.CompareTo(a.SortScore);
            if (scoreCompare != 0)
            {
                return scoreCompare;
            }

            return string.Compare(a.Title, b.Title, StringComparison.Ordinal);
        });

        status = "扫描完成：" + issues.Count + " 条建议。";
    }

    private void ClearResults()
    {
        issues.Clear();
        rendererInfos.Clear();
        prefabInstanceCounts.Clear();
        uniqueMaterials.Clear();
        uniqueShaders.Clear();

        totalRendererCount = 0;
        enabledRendererCount = 0;
        totalMaterialSlots = 0;
        estimatedDrawCalls = 0;
        estimatedSetPass = 0;
        totalTriangles = 0;
        outlineTriangles = 0;
        outlineRendererCount = 0;
        lightCount = 0;
        realtimeLightCount = 0;
        shadowLightCount = 0;
        pointLightCount = 0;
        reflectionProbeCount = 0;
        realtimeReflectionProbeCount = 0;
        cameraCount = 0;
        enabledCameraCount = 0;
        particleSystemCount = 0;
        meshColliderCount = 0;
        lodGroupCount = 0;
        visibleRendererCount = 0;
        visibleTriangles = 0;
        visibleOutlineTriangles = 0;
        visibleMaterialSlots = 0;
        visibleEstimatedDrawCalls = 0;
        visibleEstimatedSetPass = 0;
        unityStatsAvailable = false;
        unityStatsBatches = 0;
        unityStatsSetPass = 0;
        unityStatsTriangles = 0;
    }

    private List<GameObject> CollectRoots()
    {
        var roots = new List<GameObject>();
        if (scanSelectionOnly && Selection.gameObjects != null && Selection.gameObjects.Length > 0)
        {
            roots.AddRange(Selection.gameObjects);
            return roots;
        }

        for (var i = 0; i < SceneManager.sceneCount; i++)
        {
            var scene = SceneManager.GetSceneAt(i);
            if (!scene.isLoaded)
            {
                continue;
            }

            roots.AddRange(scene.GetRootGameObjects());
        }

        return roots;
    }

    private void CountPrefabInstances(List<GameObject> roots)
    {
        // 统计同一 Prefab/模型资源出现次数，用来识别“重复小道具 + 勾边 Pass”带来的批次放大。
        var renderers = GetComponentsInRoots<Renderer>(roots);
        foreach (var renderer in renderers)
        {
            var path = GetMainAssetPath(renderer.gameObject);
            if (string.IsNullOrEmpty(path))
            {
                continue;
            }

            if (!prefabInstanceCounts.ContainsKey(path))
            {
                prefabInstanceCounts.Add(path, 0);
            }

            prefabInstanceCounts[path]++;
        }
    }

    private void AnalyzeRenderers(List<GameObject> roots)
    {
        var renderers = GetComponentsInRoots<Renderer>(roots);
        foreach (var renderer in renderers)
        {
            if (renderer == null)
            {
                continue;
            }

            totalRendererCount++;
            if (renderer.enabled && renderer.gameObject.activeInHierarchy)
            {
                enabledRendererCount++;
            }

            var info = BuildRendererInfo(renderer);
            rendererInfos.Add(info);
            totalMaterialSlots += info.MaterialSlotCount;
            totalTriangles += info.TriangleCount;
            estimatedDrawCalls += Mathf.Max(1, info.MaterialSlotCount);
            estimatedSetPass += EstimateSetPassCost(renderer.sharedMaterials);

            if (info.HasOutline)
            {
                outlineRendererCount++;
                outlineTriangles += info.TriangleCount;
                estimatedDrawCalls += Mathf.Max(1, info.MaterialSlotCount);
                estimatedSetPass += EstimateSetPassCost(renderer.sharedMaterials);
            }

            AddRendererIssues(info);
            CollectMaterialIssues(renderer, info);
        }
    }

    private void AnalyzeGameViewPressure()
    {
        // Game 框压力应优先看当前相机可见对象，而不是全场景所有资源。
        // 这里做相机视锥估算；真实数值仍以 Unity Stats / 真机 Profiler 为准。
        var camera = ResolveAuditCamera();
        if (!useGameCamera || camera == null)
        {
            return;
        }

        var planes = GeometryUtility.CalculateFrustumPlanes(camera);
        foreach (var info in rendererInfos)
        {
            var renderer = info.Renderer;
            if (renderer == null || !renderer.enabled || !renderer.gameObject.activeInHierarchy)
            {
                continue;
            }

            if (((1 << renderer.gameObject.layer) & camera.cullingMask) == 0)
            {
                continue;
            }

            if (!GeometryUtility.TestPlanesAABB(planes, renderer.bounds))
            {
                continue;
            }

            visibleRendererCount++;
            visibleTriangles += info.TriangleCount;
            visibleMaterialSlots += info.MaterialSlotCount;
            visibleEstimatedDrawCalls += Mathf.Max(1, info.MaterialSlotCount);
            visibleEstimatedSetPass += EstimateSetPassCost(renderer.sharedMaterials);

            if (info.HasOutline)
            {
                visibleOutlineTriangles += info.TriangleCount;
                visibleEstimatedDrawCalls += Mathf.Max(1, info.MaterialSlotCount);
                visibleEstimatedSetPass += EstimateSetPassCost(renderer.sharedMaterials);
            }
        }
    }

    private Camera ResolveAuditCamera()
    {
        if (auditCamera != null)
        {
            return auditCamera;
        }

        if (Camera.main != null)
        {
            auditCamera = Camera.main;
            return auditCamera;
        }

        var cameras = Camera.allCameras;
        for (var i = 0; i < cameras.Length; i++)
        {
            if (cameras[i] != null && cameras[i].enabled && cameras[i].gameObject.activeInHierarchy)
            {
                auditCamera = cameras[i];
                return auditCamera;
            }
        }

        return null;
    }

    private void ReadUnityStats()
    {
        // UnityStats 是 UnityEditor 内部类，能读到 Game 视图 Stats 面板同源数据。
        // 不同 Unity 版本字段名可能变化，所以用反射并允许失败。
        var type = typeof(Editor).Assembly.GetType("UnityEditor.UnityStats");
        if (type == null)
        {
            return;
        }

        var batches = ReadUnityStatsInt(type, "batches");
        var setPass = ReadUnityStatsInt(type, "setPassCalls");
        var tris = ReadUnityStatsInt(type, "triangles");
        if (batches < 0 && setPass < 0 && tris < 0)
        {
            return;
        }

        unityStatsAvailable = true;
        unityStatsBatches = Mathf.Max(0, batches);
        unityStatsSetPass = Mathf.Max(0, setPass);
        unityStatsTriangles = Mathf.Max(0, tris);
    }

    private static int ReadUnityStatsInt(Type type, string propertyName)
    {
        var property = type.GetProperty(propertyName, BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic);
        if (property == null)
        {
            return -1;
        }

        var value = property.GetValue(null, null);
        if (value == null)
        {
            return -1;
        }

        int result;
        if (int.TryParse(value.ToString(), out result))
        {
            return result;
        }

        return -1;
    }

    private RendererInfo BuildRendererInfo(Renderer renderer)
    {
        // 这里用命名、Tag、Layer、是否蒙皮、静态标记做启发式判断。
        // 判断结果不是绝对结论，目的是把最值得人工复查的物体排到前面。
        var info = new RendererInfo();
        info.Renderer = renderer;
        info.HierarchyPath = GetHierarchyPath(renderer.transform);
        info.Bounds = renderer.bounds;
        info.MaterialSlotCount = renderer.sharedMaterials == null ? 0 : renderer.sharedMaterials.Length;
        info.TriangleCount = GetRendererTriangleCount(renderer, out info.SubMeshCount);
        var staticFlags = GameObjectUtility.GetStaticEditorFlags(renderer.gameObject);
        info.IsStatic = (staticFlags & StaticEditorFlags.BatchingStatic) != 0 ||
                        (staticFlags & StaticEditorFlags.ContributeGI) != 0;
        info.IsSkinned = renderer is SkinnedMeshRenderer;
        info.MainAssetPath = GetMainAssetPath(renderer.gameObject);

        if (!string.IsNullOrEmpty(info.MainAssetPath) && prefabInstanceCounts.ContainsKey(info.MainAssetPath))
        {
            info.SameAssetInstanceCount = prefabInstanceCounts[info.MainAssetPath];
            info.IsRepeated = info.SameAssetInstanceCount >= 5;
        }

        info.HasOutline = HasOutlineEnabled(renderer.sharedMaterials, out info.OutlineWidth);
        var words = (info.HierarchyPath + " " + info.MainAssetPath + " " + renderer.gameObject.tag + " " + LayerMask.LayerToName(renderer.gameObject.layer)).ToLowerInvariant();
        info.IsProbablyCharacter = info.IsSkinned || ContainsAny(words, "role", "hero", "character", "player", "monster", "enemy", "boss", "npc", "actor", "avatar", "角色", "英雄", "怪", "敌", "主角");
        info.IsProbablyInteractable = ContainsAny(words, "interact", "trigger", "door", "chest", "break", "pick", "collect", "机关", "交互", "宝箱", "可破坏", "门");
        info.IsProbablyBackground = ContainsAny(words, "dimian", "ground", "floor", "terrain", "wall", "stone", "rock", "shitou", "shidun", "building", "bg", "back", "far", "sky", "tree", "grass", "caoduo", "xiangzi", "shadai", "juma", "tuiche", "zhangpeng", "地面", "墙", "背景", "远景", "天空", "石", "草", "箱", "沙袋", "拒马", "推车", "帐篷");

        return info;
    }

    private void AddRendererIssues(RendererInfo info)
    {
        // 勾边建议的核心规则：
        // 角色、怪物、交互物可以保留；地面、墙体、远景、大型装饰、重复道具优先关闭。
        var renderer = info.Renderer;
        if (renderer == null)
        {
            return;
        }

        if (info.HasOutline && ShouldAvoidOutline(info))
        {
            AddIssue(Severity.Warning, IssueCategory.Outline, renderer.gameObject, null,
                "静态/背景物件开了勾边",
                info.HierarchyPath + "\nTris " + info.TriangleCount + "，材质槽 " + info.MaterialSlotCount + "，勾边宽度 " + info.OutlineWidth + "，同资源实例 " + info.SameAssetInstanceCount,
                "关闭实时外扩壳勾边，改用贴图暗边、AO、顶点色或手绘边缘。角色、怪物、关键交互物再保留勾边。",
                info.TriangleCount + info.SameAssetInstanceCount * 2000);
        }
        else if (!info.HasOutline && ShouldPreferOutline(info))
        {
            AddIssue(Severity.Info, IssueCategory.Outline, renderer.gameObject, null,
                "可考虑保留勾边的重点对象",
                info.HierarchyPath + "\n该对象像角色或交互物，当前没有检测到勾边开关。",
                "如果战斗识别需要，可以给角色、怪物、机关、可破坏物开启勾边；宽度建议小于背景道具，避免遮挡和填充过高。",
                10);
        }

        if (info.HasOutline && info.OutlineWidth >= 4f)
        {
            AddIssue(Severity.Warning, IssueCategory.Outline, renderer.gameObject, null,
                "勾边宽度偏大",
                info.HierarchyPath + "\n检测到 OutlineWidth 约 " + info.OutlineWidth + "。",
                "手机端建议优先降低背景或小道具勾边宽度；大体块背景最好直接关闭。",
                Mathf.RoundToInt(info.OutlineWidth * 1000f));
        }

        if (info.MaterialSlotCount >= 4)
        {
            AddIssue(Severity.Warning, IssueCategory.Renderer, renderer.gameObject, null,
                "单个 Renderer 材质槽较多",
                info.HierarchyPath + "\n材质槽 " + info.MaterialSlotCount + "，估算至少 " + info.MaterialSlotCount + " 个 DrawCall；如果开勾边还会再加一轮。",
                "能合并材质就合并，重复道具尽量共用材质；避免一个小道具拆很多材质。",
                info.MaterialSlotCount * 1000);
        }

        if (info.TriangleCount >= 30000 && info.HasOutline)
        {
            AddIssue(Severity.Warning, IssueCategory.Geometry, renderer.gameObject, null,
                "高面数对象开启勾边",
                info.HierarchyPath + "\n基础 Tris " + info.TriangleCount + "，外扩壳会让渲染 Tris 近似翻倍。",
                "如果不是角色或近景重点物，关闭勾边；如果必须要轮廓，制作低模 outline mesh。",
                info.TriangleCount);
        }

        if (info.IsRepeated && info.HasOutline)
        {
            AddIssue(Severity.Warning, IssueCategory.Outline, renderer.gameObject, null,
                "重复道具开勾边会放大批次成本",
                info.HierarchyPath + "\n同资源实例数约 " + info.SameAssetInstanceCount + "，每个实例都会额外绘制勾边 Pass。",
                "重复背景道具优先关闭勾边，或只保留前景少数几个关键实例。",
                info.SameAssetInstanceCount * 1500);
        }

        if (!info.IsStatic && info.IsProbablyBackground && renderer is MeshRenderer)
        {
            AddIssue(Severity.Info, IssueCategory.StaticBatch, renderer.gameObject, null,
                "背景物件未标记静态",
                info.HierarchyPath,
                "如果运行时不会移动，建议检查 Batching Static、Contribute GI、Occluder/Occludee 等静态标记是否符合项目规范。",
                50);
        }
    }

    private void CollectMaterialIssues(Renderer renderer, RendererInfo info)
    {
        // 材质扫描主要看空槽、Shader/Keyword 多样性、贴图提醒。
        // 贴图不是本轮重点，默认不展开，避免报告被贴图问题淹没。
        var materials = renderer.sharedMaterials;
        if (materials == null)
        {
            return;
        }

        for (var i = 0; i < materials.Length; i++)
        {
            var material = materials[i];
            if (material == null)
            {
                AddIssue(Severity.Warning, IssueCategory.Material, renderer.gameObject, null,
                    "Renderer 存在空材质槽",
                    info.HierarchyPath + "\n材质槽索引 " + i + " 为空。",
                    "清理空材质槽，避免不可预期的渲染状态或资源维护问题。",
                    300);
                continue;
            }

            uniqueMaterials.Add(material);
            if (material.shader != null)
            {
                uniqueShaders.Add(material.shader);
            }

            if (analyzeTextures)
            {
                AnalyzeMaterialTextureHints(renderer.gameObject, material);
            }
        }
    }

    private void AnalyzeMaterialTextureHints(GameObject go, Material material)
    {
        if (!material.HasProperty("_MainTex"))
        {
            return;
        }

        var texture = material.GetTexture("_MainTex") as Texture2D;
        if (texture == null)
        {
            return;
        }

        if (texture.width > 1024 || texture.height > 1024)
        {
            AddIssue(Severity.Info, IssueCategory.Material, go, texture,
                "贴图尺寸超过 1024",
                material.name + " 使用 " + texture.name + "，尺寸 " + texture.width + "x" + texture.height + "。",
                "你们后续会统一压 1024，这里只作为提醒，不作为本工具重点问题。",
                20);
        }
    }

    private bool ShouldAvoidOutline(RendererInfo info)
    {
        // 大体块、重复件、静态背景开外扩壳勾边，通常收益低但会稳定增加 Tris、DrawCall、SetPass。
        if (info.IsProbablyCharacter || info.IsProbablyInteractable)
        {
            return false;
        }

        if (info.IsProbablyBackground || info.IsStatic || info.IsRepeated)
        {
            return true;
        }

        var size = info.Bounds.size;
        var maxAxis = Mathf.Max(size.x, Mathf.Max(size.y, size.z));
        if (maxAxis >= 12f)
        {
            return true;
        }

        return info.TriangleCount >= 10000 && !info.IsSkinned;
    }

    private bool ShouldPreferOutline(RendererInfo info)
    {
        // 只给视觉识别强相关的对象提示“可开勾边”，不主动要求全场景统一开。
        return (info.IsProbablyCharacter || info.IsProbablyInteractable) && !info.IsProbablyBackground;
    }

    private void AnalyzeLights(List<GameObject> roots)
    {
        // 移动端场景灯光优先检查实时阴影、实时点光和非方向光阴影。
        var lights = GetComponentsInRoots<Light>(roots);
        foreach (var light in lights)
        {
            lightCount++;
            if (light.type == LightType.Point)
            {
                pointLightCount++;
            }

            var isRealtime = light.lightmapBakeType == LightmapBakeType.Realtime || light.lightmapBakeType == LightmapBakeType.Mixed;
            if (isRealtime)
            {
                realtimeLightCount++;
            }

            if (light.shadows != LightShadows.None)
            {
                shadowLightCount++;
            }

            if (light.type == LightType.Directional && light.shadows != LightShadows.None)
            {
                AddIssue(Severity.Warning, IssueCategory.Lighting, light.gameObject, null,
                    "Directional Light 开启实时阴影",
                    GetHierarchyPath(light.transform) + "\n阴影类型 " + light.shadows + "，BakeType " + light.lightmapBakeType,
                    "手机端建议只让角色层吃实时阴影，静态场景阴影尽量烘焙。确认 Shadow Distance、级联数量和阴影分辨率是否针对移动端降低。",
                    5000);
            }

            if (light.type == LightType.Point && isRealtime)
            {
                AddIssue(Severity.Warning, IssueCategory.Lighting, light.gameObject, null,
                    "Point Light 为实时或 Mixed",
                    GetHierarchyPath(light.transform) + "\nRange " + light.range + "，Intensity " + light.intensity + "，阴影 " + light.shadows,
                    "点光源在移动端容易增加逐像素光照成本。场景装饰光优先改 Baked，或缩小范围并关闭阴影。",
                    3000);
            }

            if (light.shadows != LightShadows.None && light.type != LightType.Directional)
            {
                AddIssue(Severity.Error, IssueCategory.Lighting, light.gameObject, null,
                    "非方向光开启阴影",
                    GetHierarchyPath(light.transform) + "\n类型 " + light.type + "，阴影 " + light.shadows,
                    "移动端场景里 Point/Spot 阴影成本很高，除非是极少量强需求镜头，否则建议关闭或烘焙。",
                    6000);
            }
        }
    }

    private void AnalyzeReflectionProbes(List<GameObject> roots)
    {
        // 反射探针重点看是否实时刷新，以及分辨率是否超过移动端常用保守值。
        var probes = GetComponentsInRoots<ReflectionProbe>(roots);
        foreach (var probe in probes)
        {
            reflectionProbeCount++;
            if (IsRealtimeReflectionProbe(probe))
            {
                realtimeReflectionProbeCount++;
                AddIssue(Severity.Error, IssueCategory.Reflection, probe.gameObject, null,
                    "ReflectionProbe 为实时刷新",
                    GetHierarchyPath(probe.transform) + "\nResolution " + probe.resolution + "，RefreshMode " + probe.refreshMode,
                    "移动端战斗场景不建议实时反射探针。改为 Baked 或 Custom，必要时降低分辨率。",
                    5000);
            }

            if (probe.resolution > 256)
            {
                AddIssue(Severity.Warning, IssueCategory.Reflection, probe.gameObject, null,
                    "ReflectionProbe 分辨率偏高",
                    GetHierarchyPath(probe.transform) + "\nResolution " + probe.resolution,
                    "普通移动端战斗场景建议先试 256。只有强反射主体很近时再保留 512。",
                    probe.resolution);
            }
        }
    }

    private void AnalyzeCameras(List<GameObject> roots)
    {
        // 多 Camera 可能导致重复绘制，尤其战斗相机、布阵相机、预览相机同时启用时要人工确认。
        var cameras = GetComponentsInRoots<Camera>(roots);
        foreach (var camera in cameras)
        {
            cameraCount++;
            if (camera.enabled && camera.gameObject.activeInHierarchy)
            {
                enabledCameraCount++;
            }

            if (camera.enabled && camera.gameObject.activeInHierarchy && camera.depth > 0)
            {
                AddIssue(Severity.Info, IssueCategory.Camera, camera.gameObject, null,
                    "启用的叠加 Camera",
                    GetHierarchyPath(camera.transform) + "\nDepth " + camera.depth + "，ClearFlags " + camera.clearFlags,
                    "确认是否真的需要多相机渲染。多 Camera 可能重复绘制场景或增加后处理成本。",
                    Mathf.RoundToInt(camera.depth * 100f));
            }
        }

        if (enabledCameraCount > 1)
        {
            AddIssue(Severity.Warning, IssueCategory.Camera, null, null,
                "场景中启用 Camera 超过 1 个",
                "启用 Camera 数量：" + enabledCameraCount,
                "确认布阵相机、战斗相机、预览相机是否会在运行时互斥。手机端应避免多个 Camera 同时渲染同一层。",
                enabledCameraCount * 1000);
        }
    }

    private static bool IsRealtimeReflectionProbe(ReflectionProbe probe)
    {
        // Unity 不同小版本里反射探针枚举名字可能被 API Updater 调整。
        // 用字符串判断可以避免因为枚举名差异导致整个 Editor 工具编译失败。
        return probe != null && probe.mode.ToString() == "Realtime";
    }

    private void AnalyzeParticleSystems(List<GameObject> roots)
    {
        // 静态场景里粒子可能不多，但战斗峰值会和角色技能叠加，所以常驻粒子要提前标出。
        var particleSystems = GetComponentsInRoots<ParticleSystem>(roots);
        foreach (var ps in particleSystems)
        {
            particleSystemCount++;
            var main = ps.main;
            var emission = ps.emission;
            var renderer = ps.GetComponent<ParticleSystemRenderer>();

            if (main.maxParticles >= 300)
            {
                AddIssue(Severity.Warning, IssueCategory.Particle, ps.gameObject, null,
                    "ParticleSystem 最大粒子数偏高",
                    GetHierarchyPath(ps.transform) + "\nMaxParticles " + main.maxParticles,
                    "战斗峰值要把角色技能一起测。场景常驻粒子建议控制数量、生命周期和透明重叠面积。",
                    main.maxParticles);
            }

            if (emission.enabled)
            {
                var rate = emission.rateOverTime.constantMax;
                if (rate >= 80f)
                {
                    AddIssue(Severity.Warning, IssueCategory.Particle, ps.gameObject, null,
                        "ParticleSystem 发射率偏高",
                        GetHierarchyPath(ps.transform) + "\nRateOverTime " + rate,
                        "降低常驻环境粒子发射率，避免战斗技能叠加时填充率爆峰。",
                        Mathf.RoundToInt(rate));
                }
            }

            if (renderer != null && renderer.sharedMaterial != null)
            {
                uniqueMaterials.Add(renderer.sharedMaterial);
                if (renderer.sharedMaterial.shader != null)
                {
                    uniqueShaders.Add(renderer.sharedMaterial.shader);
                }
            }
        }
    }

    private void AnalyzeColliders(List<GameObject> roots)
    {
        // MeshCollider 对移动端战斗场景通常不是首选，复杂网格碰撞要特别复查。
        var meshColliders = GetComponentsInRoots<MeshCollider>(roots);
        foreach (var collider in meshColliders)
        {
            meshColliderCount++;
            var tris = collider.sharedMesh == null ? 0 : CountMeshTriangles(collider.sharedMesh);
            var severity = collider.convex ? Severity.Info : Severity.Warning;
            AddIssue(severity, IssueCategory.Collider, collider.gameObject, null,
                "MeshCollider 成本检查",
                GetHierarchyPath(collider.transform) + "\nConvex " + collider.convex + "，Mesh Tris " + tris,
                "移动端战斗场景优先使用 Box/Sphere/Capsule 或低模碰撞网格。复杂 MeshCollider 尤其要避免参与动态碰撞。",
                tris);
        }
    }

    private void AnalyzeLodGroups(List<GameObject> roots)
    {
        // LOD 不是所有小道具都需要，但大体块、高面数、远景物件没有 LOD 时应给出提示。
        var lodGroups = GetComponentsInRoots<LODGroup>(roots);
        lodGroupCount = lodGroups.Count;

        foreach (var lodGroup in lodGroups)
        {
            var lods = lodGroup.GetLODs();
            if (lods == null || lods.Length <= 1)
            {
                AddIssue(Severity.Info, IssueCategory.LOD, lodGroup.gameObject, null,
                    "LODGroup 只有一级或为空",
                    GetHierarchyPath(lodGroup.transform),
                    "如果是大体块或远景物件，建议补 LOD 或确认视距内不会成为瓶颈。",
                    100);
            }
        }

        foreach (var info in rendererInfos)
        {
            if (info.Renderer == null || info.Renderer.GetComponentInParent<LODGroup>() != null)
            {
                continue;
            }

            var maxAxis = Mathf.Max(info.Bounds.size.x, Mathf.Max(info.Bounds.size.y, info.Bounds.size.z));
            if (info.TriangleCount >= 20000 && maxAxis >= 8f && info.IsProbablyBackground)
            {
                AddIssue(Severity.Info, IssueCategory.LOD, info.Renderer.gameObject, null,
                    "大体块高面数背景物件没有 LODGroup",
                    info.HierarchyPath + "\nTris " + info.TriangleCount + "，Bounds 最大轴 " + maxAxis.ToString("0.0"),
                    "如果镜头会拉远或同时看见多个大物件，建议加 LOD 或拆分远景低模。",
                    info.TriangleCount);
            }
        }
    }

    private void AnalyzePostProcessingLikeComponents(List<GameObject> roots)
    {
        // 不直接依赖具体后处理包，通过组件名做宽松匹配，避免项目包版本差异导致编译失败。
        foreach (var root in roots)
        {
            var components = root.GetComponentsInChildren<Component>(includeInactive);
            foreach (var component in components)
            {
                if (component == null)
                {
                    continue;
                }

                var typeName = component.GetType().Name.ToLowerInvariant();
                if (typeName.Contains("volume") || typeName.Contains("postprocess") || typeName.Contains("bloom") || typeName.Contains("renderfeature"))
                {
                    AddIssue(Severity.Info, IssueCategory.Other, component.gameObject, null,
                        "检测到后处理或 Volume 相关组件",
                        GetHierarchyPath(component.transform) + "\n组件：" + component.GetType().Name,
                        "确认移动端品质档是否关闭高成本后处理，尤其 Bloom、SSAO、景深、颜色查找纹理和额外 RenderFeature。",
                        100);
                }
            }
        }
    }

    private void AddSceneBudgetIssues()
    {
        // Game 框压力优先使用 Unity Stats；读不到 Stats 时，再用当前相机视锥估算。
        // 全场景估算只用于发现资源上限和潜在问题，不直接代表手机画面压力。
        var budgetTriangles = unityStatsAvailable && unityStatsTriangles > 0 ? unityStatsTriangles : visibleTriangles + visibleOutlineTriangles;
        var budgetBatches = unityStatsAvailable && unityStatsBatches > 0 ? unityStatsBatches : visibleEstimatedDrawCalls;
        var budgetSetPass = unityStatsAvailable && unityStatsSetPass > 0 ? unityStatsSetPass : visibleEstimatedSetPass;
        var budgetSource = unityStatsAvailable ? "Unity Stats 当前Game视图" : "Game相机可见估算";

        if (budgetTriangles > midEndTriangleTarget)
        {
            AddIssue(Severity.Warning, IssueCategory.Summary, null, null,
                "Game视图 Tris 超过中端目标",
                budgetSource + " Tris：" + budgetTriangles + "，中端目标：" + midEndTriangleTarget + "。可见勾边额外约：" + visibleOutlineTriangles,
                "先关闭背景和重复道具勾边，再检查高面数大体块和 LOD。战斗峰值还需要真机 Profiler 验证。",
                budgetTriangles);
        }
        else if (budgetTriangles > lowEndTriangleTarget)
        {
            AddIssue(Severity.Info, IssueCategory.Summary, null, null,
                "Game视图 Tris 超过低端保守目标",
                budgetSource + " Tris：" + budgetTriangles + "，低端目标：" + lowEndTriangleTarget + "。",
                "该值未必必须优化，但低端安卓要结合角色、怪物、技能峰值一起看。",
                budgetTriangles);
        }

        if (budgetBatches > batchTarget)
        {
            AddIssue(Severity.Warning, IssueCategory.Summary, null, null,
                "Game视图 Batches 超过目标",
                budgetSource + " Batches/DrawCall：" + budgetBatches + "，目标：" + batchTarget + "。",
                "合并重复道具材质、关闭不必要勾边 Pass、检查静态批处理或 GPU Instancing。",
                budgetBatches * 100);
        }

        if (budgetSetPass > setPassTarget)
        {
            AddIssue(Severity.Warning, IssueCategory.Summary, null, null,
                "Game视图 SetPass 超过目标",
                budgetSource + " SetPass：" + budgetSetPass + "，目标：" + setPassTarget + "。",
                "减少 Shader/Keyword/材质变体数量。勾边材质会明显增加 Pass 和状态切换。",
                budgetSetPass * 100);
        }

        if (outlineRendererCount > 0)
        {
            AddIssue(Severity.Info, IssueCategory.Summary, null, null,
                "勾边总体成本",
                "全场景开启勾边 Renderer：" + outlineRendererCount + "，全场景勾边额外 Tris 约：" + outlineTriangles + "；当前相机可见勾边额外 Tris 约：" + visibleOutlineTriangles,
                "只让角色、怪物、交互物保留外扩壳勾边；地面、墙、大背景、远景、重复道具优先关闭。",
                visibleOutlineTriangles);
        }
    }

    private List<T> GetComponentsInRoots<T>(List<GameObject> roots) where T : Component
    {
        var result = new List<T>();
        foreach (var root in roots)
        {
            if (root == null)
            {
                continue;
            }

            result.AddRange(root.GetComponentsInChildren<T>(includeInactive));
        }

        return result;
    }

    private static int GetRendererTriangleCount(Renderer renderer, out int subMeshCount)
    {
        subMeshCount = 0;
        if (renderer is MeshRenderer)
        {
            var meshFilter = renderer.GetComponent<MeshFilter>();
            if (meshFilter != null && meshFilter.sharedMesh != null)
            {
                subMeshCount = meshFilter.sharedMesh.subMeshCount;
                return CountMeshTriangles(meshFilter.sharedMesh);
            }
        }

        var skinned = renderer as SkinnedMeshRenderer;
        if (skinned != null && skinned.sharedMesh != null)
        {
            subMeshCount = skinned.sharedMesh.subMeshCount;
            return CountMeshTriangles(skinned.sharedMesh);
        }

        return 0;
    }

    private static int CountMeshTriangles(Mesh mesh)
    {
        if (mesh == null)
        {
            return 0;
        }

        long count = 0;
        for (var i = 0; i < mesh.subMeshCount; i++)
        {
            count += mesh.GetIndexCount(i) / 3;
        }

        if (count > int.MaxValue)
        {
            return int.MaxValue;
        }

        return (int)count;
    }

    private static bool HasOutlineEnabled(Material[] materials, out float maxWidth)
    {
        // 兼容项目里常见的勾边写法：Shader Keyword + 材质浮点开关 + 勾边宽度。
        maxWidth = 0f;
        if (materials == null)
        {
            return false;
        }

        var enabled = false;
        foreach (var material in materials)
        {
            if (material == null)
            {
                continue;
            }

            if (material.IsKeywordEnabled("_ISOUTLINE_ON") ||
                material.IsKeywordEnabled("OUTLINE_ON") ||
                material.IsKeywordEnabled("_OUTLINE_ON"))
            {
                enabled = true;
            }

            if (material.HasProperty("_IsOutline") && material.GetFloat("_IsOutline") > 0.5f)
            {
                enabled = true;
            }

            if (material.HasProperty("_Outline") && material.GetFloat("_Outline") > 0.5f)
            {
                enabled = true;
            }

            if (material.HasProperty("_OutlineWidth"))
            {
                maxWidth = Mathf.Max(maxWidth, material.GetFloat("_OutlineWidth"));
            }
        }

        return enabled;
    }

    private int EstimateSetPassCost(Material[] materials)
    {
        // SetPass 这里只能离线近似：同 Shader + 同 Keyword 视为一类状态。
        // 真实 SetPass 还会受渲染队列、Pass 数、灯光模式、SRP 批处理等影响。
        if (materials == null || materials.Length == 0)
        {
            return 1;
        }

        var keys = new HashSet<string>();
        foreach (var material in materials)
        {
            if (material == null || material.shader == null)
            {
                keys.Add("null");
                continue;
            }

            keys.Add(material.shader.name + "|" + string.Join(",", material.shaderKeywords));
        }

        return Mathf.Max(1, keys.Count);
    }

    private static string GetMainAssetPath(GameObject go)
    {
        // 优先拿 Prefab 源资源，其次退回 Mesh 资源，用于重复实例统计。
        var prefab = PrefabUtility.GetCorrespondingObjectFromSource(go);
        if (prefab != null)
        {
            var path = AssetDatabase.GetAssetPath(prefab);
            if (!string.IsNullOrEmpty(path))
            {
                return path;
            }
        }

        var meshFilter = go.GetComponent<MeshFilter>();
        if (meshFilter != null && meshFilter.sharedMesh != null)
        {
            var meshPath = AssetDatabase.GetAssetPath(meshFilter.sharedMesh);
            if (!string.IsNullOrEmpty(meshPath))
            {
                return meshPath;
            }
        }

        var skinned = go.GetComponent<SkinnedMeshRenderer>();
        if (skinned != null && skinned.sharedMesh != null)
        {
            var skinnedPath = AssetDatabase.GetAssetPath(skinned.sharedMesh);
            if (!string.IsNullOrEmpty(skinnedPath))
            {
                return skinnedPath;
            }
        }

        return string.Empty;
    }

    private static string GetHierarchyPath(Transform transform)
    {
        if (transform == null)
        {
            return string.Empty;
        }

        var stack = new Stack<string>();
        var current = transform;
        while (current != null)
        {
            stack.Push(current.name);
            current = current.parent;
        }

        return string.Join("/", stack.ToArray());
    }

    private static bool ContainsAny(string source, params string[] words)
    {
        if (string.IsNullOrEmpty(source))
        {
            return false;
        }

        for (var i = 0; i < words.Length; i++)
        {
            if (source.Contains(words[i].ToLowerInvariant()))
            {
                return true;
            }
        }

        return false;
    }

    private void AddIssue(Severity severity, IssueCategory category, GameObject go, UnityEngine.Object asset, string title, string detail, string suggestion, int sortScore)
    {
        var issue = new AuditIssue();
        issue.Severity = severity;
        issue.Category = category;
        issue.GameObject = go;
        issue.Asset = asset;
        issue.Title = title;
        issue.Detail = detail;
        issue.Suggestion = suggestion;
        issue.SortScore = sortScore;
        issues.Add(issue);
    }

    private void ExportMarkdownReport()
    {
        // 导出 Markdown，方便发给美术、TA、程序一起看，不要求大家都打开 Unity 窗口。
        var activeScene = SceneManager.GetActiveScene();
        var sceneName = string.IsNullOrEmpty(activeScene.name) ? "UntitledScene" : activeScene.name;
        var defaultPath = string.IsNullOrEmpty(lastReportPath)
            ? Path.Combine(Application.dataPath, "../MobileScenePerformanceAudit_" + sceneName + ".md")
            : lastReportPath;

        var path = EditorUtility.SaveFilePanel("导出移动端场景性能体检报告", Path.GetDirectoryName(defaultPath), Path.GetFileName(defaultPath), "md");
        if (string.IsNullOrEmpty(path))
        {
            return;
        }

        File.WriteAllText(path, BuildMarkdownReport(), Encoding.UTF8);
        lastReportPath = path;
        EditorPrefs.SetString(LastReportPrefsKey, path);
        status = "报告已导出：" + path;
        EditorUtility.RevealInFinder(path);
    }

    private string BuildMarkdownReport()
    {
        var sb = new StringBuilder();
        var activeScene = SceneManager.GetActiveScene();
        sb.AppendLine("# 移动端场景性能体检报告");
        sb.AppendLine();
        sb.AppendLine("- 场景: `" + activeScene.path + "`");
        sb.AppendLine("- 时间: `" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "`");
        sb.AppendLine("- Renderers: `" + totalRendererCount + "`，启用 `" + enabledRendererCount + "`");
        if (unityStatsAvailable)
        {
            sb.AppendLine("- Unity Stats 当前Game视图: `Batches " + unityStatsBatches + " / SetPass " + unityStatsSetPass + " / Tris " + unityStatsTriangles + "`");
        }
        else
        {
            sb.AppendLine("- Unity Stats 当前Game视图: `未读取到`");
        }
        sb.AppendLine("- Game相机可见估算: `Renderers " + visibleRendererCount + " / Tris " + visibleTriangles + " / 勾边额外约 " + visibleOutlineTriangles + "`");
        sb.AppendLine("- Game相机材质槽 / 估算 DrawCall / 估算 SetPass: `" + visibleMaterialSlots + " / " + visibleEstimatedDrawCalls + " / " + visibleEstimatedSetPass + "`");
        sb.AppendLine("- 全场景资源上限估算: `Tris " + totalTriangles + " / 勾边额外约 " + outlineTriangles + " / DrawCall " + estimatedDrawCalls + " / SetPass " + estimatedSetPass + "`");
        sb.AppendLine("- 灯光: `" + lightCount + "`，实时 `" + realtimeLightCount + "`，开阴影 `" + shadowLightCount + "`，Point `" + pointLightCount + "`");
        sb.AppendLine("- ReflectionProbe / Camera / ParticleSystem / MeshCollider / LODGroup: `" + reflectionProbeCount + " / " + enabledCameraCount + "(" + cameraCount + ") / " + particleSystemCount + " / " + meshColliderCount + " / " + lodGroupCount + "`");
        sb.AppendLine();

        AppendMarkdownCategory(sb, "勾边建议", IssueCategory.Outline);
        AppendMarkdownCategory(sb, "灯光 / 反射 / 相机", IssueCategory.Lighting, IssueCategory.Reflection, IssueCategory.Camera);
        AppendMarkdownCategory(sb, "渲染 / 几何 / 材质", IssueCategory.Renderer, IssueCategory.Geometry, IssueCategory.Material, IssueCategory.StaticBatch);
        AppendMarkdownCategory(sb, "粒子 / 碰撞 / LOD / 其他", IssueCategory.Particle, IssueCategory.Collider, IssueCategory.LOD, IssueCategory.Other, IssueCategory.Summary);
        return sb.ToString();
    }

    private void AppendMarkdownCategory(StringBuilder sb, string title, params IssueCategory[] categories)
    {
        sb.AppendLine("## " + title);
        sb.AppendLine();

        var wrote = false;
        foreach (var issue in issues)
        {
            if (Array.IndexOf(categories, issue.Category) < 0)
            {
                continue;
            }

            wrote = true;
            sb.AppendLine("### [" + issue.Severity + "] " + issue.Title);
            if (issue.GameObject != null)
            {
                sb.AppendLine("- 对象: `" + GetHierarchyPath(issue.GameObject.transform) + "`");
            }
            else if (issue.Asset != null)
            {
                sb.AppendLine("- 资源: `" + AssetDatabase.GetAssetPath(issue.Asset) + "`");
            }
            sb.AppendLine("- 详情: " + issue.Detail.Replace("\n", " / "));
            sb.AppendLine("- 建议: " + issue.Suggestion);
            sb.AppendLine();
        }

        if (!wrote)
        {
            sb.AppendLine("无。");
            sb.AppendLine();
        }
    }
}

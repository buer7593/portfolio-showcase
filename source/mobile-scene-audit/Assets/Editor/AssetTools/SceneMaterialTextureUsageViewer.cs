using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

public sealed class SceneMaterialTextureUsageViewer : EditorWindow
{
    private sealed class MaterialUsage
    {
        public Material Material;
        public string MaterialPath;
        public string ShaderName;
        public readonly List<string> ObjectPaths = new List<string>();
        public readonly List<GameObject> Objects = new List<GameObject>();
        public readonly List<TextureUsage> Textures = new List<TextureUsage>();
        public bool Foldout;
        public bool IsOutsideExpectedFolder;
        public bool HasMissingAssetPath;
    }

    private sealed class TextureUsage
    {
        public string PropertyName;
        public Texture Texture;
        public string TexturePath;
        public string FolderPath;
        public bool IsOutsideExpectedFolder;
        public bool HasMissingAssetPath;
    }

    private const string WindowTitle = "当前场景材质贴图路径查看器";
    private const string MenuPath = "Tools/Xx工具箱/当前场景材质贴图路径查看器";
    private const string BattleMapRoot = "Assets/Res/Art/Maps/BattleMap/";

    private readonly List<MaterialUsage> materialUsages = new List<MaterialUsage>();
    private Vector2 scroll;
    private bool includeInactive = true;
    private bool showOnlyProblems;
    private string keyword = string.Empty;
    private string expectedFolder = string.Empty;
    private string status = "点击“扫描当前场景”查看材质和贴图路径。";
    private MessageType statusType = MessageType.Info;
    private int problemMaterialCount;
    private int problemTextureCount;
    private int textureCount;

    [MenuItem(MenuPath)]
    public static void Open()
    {
        var window = GetWindow<SceneMaterialTextureUsageViewer>(WindowTitle);
        window.minSize = new Vector2(920f, 560f);
        window.Show();
    }

    internal static string BuildExpectedBattleMapFolderForTest(string sceneName)
    {
        return BuildExpectedBattleMapFolder(sceneName);
    }

    internal static bool IsPathInsideExpectedFolderForTest(string assetPath, string expectedFolderPath)
    {
        return IsPathInsideExpectedFolder(assetPath, expectedFolderPath);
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
        DrawMaterials();
        EditorGUILayout.EndScrollView();
    }

    private void DrawToolbar()
    {
        using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
        {
            if (GUILayout.Button("扫描当前场景", EditorStyles.toolbarButton, GUILayout.Width(120f)))
            {
                ScanActiveScene();
            }

            GUILayout.FlexibleSpace();
            GUILayout.Label(status, EditorStyles.miniLabel);
        }
    }

    private void DrawSettings()
    {
        var scene = SceneManager.GetActiveScene();
        EditorGUILayout.LabelField("当前场景", string.IsNullOrEmpty(scene.path) ? scene.name : scene.path);
        EditorGUILayout.LabelField("期望地图资源目录", string.IsNullOrEmpty(expectedFolder) ? BuildExpectedBattleMapFolder(scene.name) : expectedFolder);

        using (new EditorGUILayout.HorizontalScope())
        {
            includeInactive = EditorGUILayout.ToggleLeft("包含未激活对象", includeInactive, GUILayout.Width(130f));
            showOnlyProblems = EditorGUILayout.ToggleLeft("只显示异常路径", showOnlyProblems, GUILayout.Width(130f));
            EditorGUILayout.LabelField("过滤", GUILayout.Width(32f));
            keyword = EditorGUILayout.TextField(keyword);
        }

        if (!string.IsNullOrEmpty(status))
        {
            EditorGUILayout.HelpBox(status, statusType);
        }
    }

    private void DrawSummary()
    {
        using (new EditorGUILayout.VerticalScope(EditorStyles.helpBox))
        {
            EditorGUILayout.LabelField("扫描结果", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("材质球数量", materialUsages.Count.ToString());
            EditorGUILayout.LabelField("贴图引用数量", textureCount.ToString());
            EditorGUILayout.LabelField("跨目录/无路径材质", problemMaterialCount.ToString());
            EditorGUILayout.LabelField("跨目录/无路径贴图", problemTextureCount.ToString());
        }
    }

    private void DrawMaterials()
    {
        if (materialUsages.Count == 0)
        {
            EditorGUILayout.HelpBox("暂无扫描结果。", MessageType.Info);
            return;
        }

        foreach (var usage in materialUsages)
        {
            if (!ShouldShow(usage))
            {
                continue;
            }

            DrawMaterialUsage(usage);
        }
    }

    private void DrawMaterialUsage(MaterialUsage usage)
    {
        using (new EditorGUILayout.VerticalScope(EditorStyles.helpBox))
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                var marker = GetMaterialMarker(usage);
                usage.Foldout = EditorGUILayout.Foldout(usage.Foldout, marker + usage.Material.name, true);
                GUILayout.Label("引用对象 " + usage.Objects.Count, EditorStyles.miniLabel, GUILayout.Width(90f));

                if (GUILayout.Button("定位材质", GUILayout.Width(80f)))
                {
                    PingObject(usage.Material);
                }

                using (new EditorGUI.DisabledScope(usage.Objects.Count == 0))
                {
                    if (GUILayout.Button("定位对象", GUILayout.Width(80f)))
                    {
                        PingObject(usage.Objects[0]);
                    }
                }
            }

            EditorGUILayout.LabelField("材质路径", string.IsNullOrEmpty(usage.MaterialPath) ? "无资产路径（可能是内置或运行时材质）" : usage.MaterialPath);
            EditorGUILayout.LabelField("Shader", usage.ShaderName);

            if (usage.IsOutsideExpectedFolder)
            {
                EditorGUILayout.HelpBox("材质球不在当前地图资源目录下。", MessageType.Warning);
            }
            else if (usage.HasMissingAssetPath)
            {
                EditorGUILayout.HelpBox("材质球没有项目资产路径。", MessageType.Warning);
            }

            if (!usage.Foldout)
            {
                return;
            }

            DrawTextureUsages(usage);
            DrawObjectUsages(usage);
        }
    }

    private void DrawTextureUsages(MaterialUsage usage)
    {
        EditorGUILayout.Space(3f);
        EditorGUILayout.LabelField("贴图属性", EditorStyles.boldLabel);

        if (usage.Textures.Count == 0)
        {
            EditorGUILayout.LabelField("未找到贴图属性引用。", EditorStyles.miniLabel);
            return;
        }

        foreach (var textureUsage in usage.Textures)
        {
            using (new EditorGUILayout.VerticalScope(EditorStyles.helpBox))
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.LabelField(GetTextureMarker(textureUsage) + textureUsage.PropertyName, GUILayout.Width(210f));
                    EditorGUILayout.ObjectField(textureUsage.Texture, typeof(Texture), false);
                    if (GUILayout.Button("定位贴图", GUILayout.Width(80f)))
                    {
                        PingObject(textureUsage.Texture);
                    }
                }

                EditorGUILayout.LabelField("贴图路径", string.IsNullOrEmpty(textureUsage.TexturePath) ? "无资产路径（可能是内置或运行时贴图）" : textureUsage.TexturePath);
                EditorGUILayout.LabelField("所在目录", string.IsNullOrEmpty(textureUsage.FolderPath) ? "无资产路径" : textureUsage.FolderPath);
            }
        }
    }

    private void DrawObjectUsages(MaterialUsage usage)
    {
        EditorGUILayout.Space(3f);
        EditorGUILayout.LabelField("场景引用对象", EditorStyles.boldLabel);

        for (var i = 0; i < usage.ObjectPaths.Count; i++)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField(usage.ObjectPaths[i]);
                if (GUILayout.Button("定位", GUILayout.Width(52f)))
                {
                    PingObject(usage.Objects[i]);
                }
            }
        }
    }

    private void ScanActiveScene()
    {
        materialUsages.Clear();
        problemMaterialCount = 0;
        problemTextureCount = 0;
        textureCount = 0;

        var scene = SceneManager.GetActiveScene();
        if (!scene.IsValid())
        {
            SetStatus("当前没有有效场景。", MessageType.Error);
            return;
        }

        expectedFolder = BuildExpectedBattleMapFolder(scene.name);
        var usageMap = new Dictionary<Material, MaterialUsage>();

        foreach (var root in scene.GetRootGameObjects())
        {
            CollectRendererMaterials(root, usageMap);
            CollectTerrainMaterials(root, usageMap);
        }

        materialUsages.Sort(CompareMaterialUsage);
        CountProblems();
        SetStatus($"扫描完成：材质 {materialUsages.Count} 个，贴图引用 {textureCount} 个，异常材质 {problemMaterialCount} 个，异常贴图 {problemTextureCount} 个。", MessageType.Info);
    }

    private void CollectRendererMaterials(GameObject root, Dictionary<Material, MaterialUsage> usageMap)
    {
        var renderers = root.GetComponentsInChildren<Renderer>(includeInactive);
        foreach (var renderer in renderers)
        {
            if (renderer == null)
            {
                continue;
            }

            if (!includeInactive && (!renderer.gameObject.activeInHierarchy || !renderer.enabled))
            {
                continue;
            }

            var materials = renderer.sharedMaterials;
            if (materials == null)
            {
                continue;
            }

            foreach (var material in materials)
            {
                AddMaterialUsage(material, renderer.gameObject, usageMap);
            }
        }
    }

    private void CollectTerrainMaterials(GameObject root, Dictionary<Material, MaterialUsage> usageMap)
    {
        var terrains = root.GetComponentsInChildren<Terrain>(includeInactive);
        foreach (var terrain in terrains)
        {
            if (terrain == null || terrain.materialTemplate == null)
            {
                continue;
            }

            if (!includeInactive && !terrain.gameObject.activeInHierarchy)
            {
                continue;
            }

            AddMaterialUsage(terrain.materialTemplate, terrain.gameObject, usageMap);
        }
    }

    private void AddMaterialUsage(Material material, GameObject owner, Dictionary<Material, MaterialUsage> usageMap)
    {
        if (material == null || owner == null)
        {
            return;
        }

        if (!usageMap.TryGetValue(material, out var usage))
        {
            usage = CreateMaterialUsage(material);
            usageMap.Add(material, usage);
            materialUsages.Add(usage);
        }

        if (!usage.Objects.Contains(owner))
        {
            usage.Objects.Add(owner);
            usage.ObjectPaths.Add(GetHierarchyPath(owner.transform));
        }
    }

    private MaterialUsage CreateMaterialUsage(Material material)
    {
        var materialPath = AssetDatabase.GetAssetPath(material).Replace("\\", "/");
        var usage = new MaterialUsage
        {
            Material = material,
            MaterialPath = materialPath,
            ShaderName = material.shader == null ? "Missing Shader" : material.shader.name,
            IsOutsideExpectedFolder = IsProblemPath(materialPath),
            HasMissingAssetPath = string.IsNullOrEmpty(materialPath)
        };

        CollectTextureUsages(usage);
        return usage;
    }

    private void CollectTextureUsages(MaterialUsage usage)
    {
        var material = usage.Material;
        var shader = material.shader;
        if (shader == null)
        {
            return;
        }

        var propertyCount = ShaderUtil.GetPropertyCount(shader);
        for (var i = 0; i < propertyCount; i++)
        {
            if (ShaderUtil.GetPropertyType(shader, i) != ShaderUtil.ShaderPropertyType.TexEnv)
            {
                continue;
            }

            var propertyName = ShaderUtil.GetPropertyName(shader, i);
            var texture = material.GetTexture(propertyName);
            if (texture == null)
            {
                continue;
            }

            var texturePath = AssetDatabase.GetAssetPath(texture).Replace("\\", "/");
            usage.Textures.Add(new TextureUsage
            {
                PropertyName = propertyName,
                Texture = texture,
                TexturePath = texturePath,
                FolderPath = GetFolderPath(texturePath),
                IsOutsideExpectedFolder = IsProblemPath(texturePath),
                HasMissingAssetPath = string.IsNullOrEmpty(texturePath)
            });
        }
    }

    private void CountProblems()
    {
        foreach (var usage in materialUsages)
        {
            var materialHasProblem = usage.IsOutsideExpectedFolder || usage.HasMissingAssetPath;
            foreach (var textureUsage in usage.Textures)
            {
                textureCount++;
                if (textureUsage.IsOutsideExpectedFolder || textureUsage.HasMissingAssetPath)
                {
                    problemTextureCount++;
                    materialHasProblem = true;
                }
            }

            if (materialHasProblem)
            {
                problemMaterialCount++;
            }
        }
    }

    private bool ShouldShow(MaterialUsage usage)
    {
        var hasProblem = usage.IsOutsideExpectedFolder || usage.HasMissingAssetPath || HasProblemTexture(usage);
        if (showOnlyProblems && !hasProblem)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(keyword))
        {
            return true;
        }

        return MatchesKeyword(usage, keyword);
    }

    private static bool HasProblemTexture(MaterialUsage usage)
    {
        foreach (var textureUsage in usage.Textures)
        {
            if (textureUsage.IsOutsideExpectedFolder || textureUsage.HasMissingAssetPath)
            {
                return true;
            }
        }

        return false;
    }

    private static bool MatchesKeyword(MaterialUsage usage, string value)
    {
        if (ContainsIgnoreCase(usage.Material.name, value)
            || ContainsIgnoreCase(usage.MaterialPath, value)
            || ContainsIgnoreCase(usage.ShaderName, value))
        {
            return true;
        }

        foreach (var objectPath in usage.ObjectPaths)
        {
            if (ContainsIgnoreCase(objectPath, value))
            {
                return true;
            }
        }

        foreach (var textureUsage in usage.Textures)
        {
            if (ContainsIgnoreCase(textureUsage.PropertyName, value)
                || ContainsIgnoreCase(textureUsage.Texture.name, value)
                || ContainsIgnoreCase(textureUsage.TexturePath, value)
                || ContainsIgnoreCase(textureUsage.FolderPath, value))
            {
                return true;
            }
        }

        return false;
    }

    private bool IsProblemPath(string assetPath)
    {
        return !string.IsNullOrEmpty(assetPath) && !IsPathInsideExpectedFolder(assetPath, expectedFolder);
    }

    private static string BuildExpectedBattleMapFolder(string sceneName)
    {
        return BattleMapRoot + sceneName + "/";
    }

    private static bool IsPathInsideExpectedFolder(string assetPath, string expectedFolderPath)
    {
        if (string.IsNullOrEmpty(assetPath) || string.IsNullOrEmpty(expectedFolderPath))
        {
            return false;
        }

        var normalizedPath = assetPath.Replace("\\", "/");
        var normalizedFolder = expectedFolderPath.Replace("\\", "/");
        if (!normalizedFolder.EndsWith("/", StringComparison.Ordinal))
        {
            normalizedFolder += "/";
        }

        return normalizedPath.StartsWith(normalizedFolder, StringComparison.OrdinalIgnoreCase);
    }

    private static string GetFolderPath(string assetPath)
    {
        if (string.IsNullOrEmpty(assetPath))
        {
            return string.Empty;
        }

        var index = assetPath.LastIndexOf("/", StringComparison.Ordinal);
        return index < 0 ? string.Empty : assetPath.Substring(0, index);
    }

    private static string GetHierarchyPath(Transform transform)
    {
        if (transform == null)
        {
            return string.Empty;
        }

        var names = new List<string>();
        var current = transform;
        while (current != null)
        {
            names.Add(current.name);
            current = current.parent;
        }

        names.Reverse();
        return string.Join("/", names.ToArray());
    }

    private static string GetMaterialMarker(MaterialUsage usage)
    {
        if (usage.IsOutsideExpectedFolder)
        {
            return "[跨目录材质] ";
        }

        if (usage.HasMissingAssetPath)
        {
            return "[无路径材质] ";
        }

        if (HasProblemTexture(usage))
        {
            return "[贴图异常] ";
        }

        return string.Empty;
    }

    private static string GetTextureMarker(TextureUsage usage)
    {
        if (usage.IsOutsideExpectedFolder)
        {
            return "[跨目录] ";
        }

        if (usage.HasMissingAssetPath)
        {
            return "[无路径] ";
        }

        return string.Empty;
    }

    private static void PingObject(UnityEngine.Object target)
    {
        if (target == null)
        {
            return;
        }

        Selection.activeObject = target;
        EditorGUIUtility.PingObject(target);
    }

    private static bool ContainsIgnoreCase(string source, string value)
    {
        return !string.IsNullOrEmpty(source)
            && !string.IsNullOrEmpty(value)
            && source.IndexOf(value, StringComparison.OrdinalIgnoreCase) >= 0;
    }

    private static int CompareMaterialUsage(MaterialUsage left, MaterialUsage right)
    {
        var leftProblem = left.IsOutsideExpectedFolder || left.HasMissingAssetPath || HasProblemTexture(left);
        var rightProblem = right.IsOutsideExpectedFolder || right.HasMissingAssetPath || HasProblemTexture(right);
        if (leftProblem != rightProblem)
        {
            return leftProblem ? -1 : 1;
        }

        return string.Compare(left.Material.name, right.Material.name, StringComparison.OrdinalIgnoreCase);
    }

    private void SetStatus(string message, MessageType messageType)
    {
        status = message;
        statusType = messageType;
        Repaint();
    }
}

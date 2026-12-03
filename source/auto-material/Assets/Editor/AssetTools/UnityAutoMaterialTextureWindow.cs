using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

public sealed class UnityAutoMaterialTextureWindow : EditorWindow
{
    private const string WindowTitle = "Unity自动赋予材质贴图";
    private const string MenuPath = "Tools/Xx\u5de5\u5177\u7bb1/Unity\u81ea\u52a8\u8d4b\u4e88\u6750\u8d28\u8d34\u56fe";

    private const string PreviewFolder = "Assets/Editor/AssetTools/MaxSubMaterialPreview";

    private static readonly Color[] PreviewColors =
    {
        new Color(1f, 0.08f, 0.06f),
        new Color(0.05f, 0.85f, 0.15f),
        new Color(0.08f, 0.35f, 1f),
        new Color(1f, 0.85f, 0.04f),
        new Color(0.95f, 0.12f, 1f),
        new Color(0f, 0.85f, 0.95f),
        new Color(1f, 0.45f, 0.05f),
        new Color(0.55f, 0.2f, 1f),
    };

    private DefaultAsset materialFolderAsset;
    private string materialFolderPath = "Assets";
    private bool recursiveSearch = true;
    private bool showElementTools = true;
    private bool showAdvancedTools;
    private bool showDiagnosticDetails;
    private Vector2 scroll;
    private readonly List<string> logs = new List<string>();
    private readonly Dictionary<int, Material> elementMaterials = new Dictionary<int, Material>();

    [MenuItem(MenuPath, false, 100)]
    private static void Open()
    {
        var window = GetWindow<UnityAutoMaterialTextureWindow>(WindowTitle);
        window.minSize = new Vector2(720f, 520f);
        window.Show();
    }

    private void OnGUI()
    {
        EditorGUILayout.LabelField("按 Element 显式映射子材质", EditorStyles.boldLabel);
        EditorGUILayout.HelpBox(
            "Unity 没保留 Max 子材质名时，不能可靠自动判断 Element 对应哪个材质。请选中场景里的模型对象，用预览按钮定位每个 Element，再把正确材质拖到对应行里应用。",
            MessageType.Info);

        DrawFolderControls();
        DrawActions();
        DrawElementMapping();
        DrawLogs();
    }

    private void DrawFolderControls()
    {
        EditorGUILayout.Space(4f);
        EditorGUILayout.LabelField("材质目录", EditorStyles.boldLabel);

        EditorGUI.BeginChangeCheck();
        materialFolderAsset = (DefaultAsset)EditorGUILayout.ObjectField("拖入目录", materialFolderAsset, typeof(DefaultAsset), false);
        if (EditorGUI.EndChangeCheck())
        {
            ApplyDraggedFolder();
        }

        materialFolderPath = EditorGUILayout.TextField("目录路径", materialFolderPath);

        using (new EditorGUILayout.HorizontalScope())
        {
            if (GUILayout.Button("粘贴剪贴板路径", GUILayout.Height(24f)))
            {
                materialFolderPath = EditorGUIUtility.systemCopyBuffer;
                Repaint();
            }

            if (GUILayout.Button("选择目录", GUILayout.Height(24f)))
            {
                var selected = EditorUtility.OpenFolderPanel("选择材质目录", Application.dataPath, string.Empty);
                if (!string.IsNullOrEmpty(selected))
                {
                    materialFolderPath = selected;
                }
            }
        }

        recursiveSearch = EditorGUILayout.ToggleLeft("递归显示子目录中的材质", recursiveSearch);
    }

    private void DrawActions()
    {
        if (UseOrganizedActions())
        {
            DrawOrganizedActions();
            return;
        }

        EditorGUILayout.Space(8f);
        using (new EditorGUILayout.HorizontalScope())
        {
            if (GUILayout.Button("按UV象限创建Env_Lit材质", GUILayout.Height(30f)))
            {
                CreateEnvLitMaterialsByUvTile();
            }

            if (GUILayout.Button("自动匹配Texs贴图", GUILayout.Height(30f)))
            {
                AssignTexturesForSelectedMaterials();
            }

            if (GUILayout.Button("刷新 Element", GUILayout.Height(30f)))
            {
                RefreshElements();
            }

            if (GUILayout.Button("全部彩色预览", GUILayout.Height(30f)))
            {
                PreviewAllElements();
            }

            if (GUILayout.Button("恢复原材质", GUILayout.Height(30f)))
            {
                RestoreSelectedRenderers();
            }

            if (GUILayout.Button("应用映射", GUILayout.Height(30f)))
            {
                ApplyExplicitMapping();
            }
        }

        using (new EditorGUILayout.HorizontalScope())
        {
            if (GUILayout.Button("诊断选中模型色差", GUILayout.Height(28f)))
            {
                DiagnoseSelectedColorDifference();
            }
        }
    }

    private static bool UseOrganizedActions()
    {
        return true;
    }

    private void DrawOrganizedActions()
    {
        EditorGUILayout.Space(8f);
        EditorGUILayout.LabelField("常用流程", EditorStyles.boldLabel);
        EditorGUILayout.HelpBox("平时主要用这里：创建材质、匹配贴图、诊断两个模型为什么看起来不一样。", MessageType.None);
        using (new EditorGUILayout.HorizontalScope())
        {
            DrawActionButton("按UV象限创建Env_Lit材质", "选中模型后，按每个 SubMesh 的 UV 象限创建/复用材质，并赋回 Renderer。", CreateEnvLitMaterialsByUvTile);
            DrawActionButton("自动匹配Texs贴图", "选中材质球或模型后，从同级 Texs 目录匹配 _D/_Mask/_N 贴图。", AssignTexturesForSelectedMaterials);
            DrawActionButton("诊断选中模型色差", "选中两个模型后，对比贴图、材质参数、Renderer、Mesh、UV、顶点色等差异。", DiagnoseSelectedColorDifference);
        }
        showDiagnosticDetails = EditorGUILayout.ToggleLeft("色差诊断同时输出详细原始数据", showDiagnosticDetails);

        showElementTools = EditorGUILayout.Foldout(showElementTools, "Element手动修复（自动赋材质失败时才用）", true);
        if (showElementTools)
        {
            EditorGUILayout.HelpBox("这些按钮用于手动确认 Element 0/1/2 对应模型哪一块，再把正确材质拖到下面表格后应用。只匹配贴图时不用管这里。", MessageType.None);
            using (new EditorGUILayout.HorizontalScope())
            {
                DrawActionButton("刷新 Element", "重新读取当前选中模型的材质槽数量，只刷新下面列表，不改模型。", RefreshElements);
                DrawActionButton("恢复原材质", "撤回彩色预览材质，恢复预览前的材质。", RestoreSelectedRenderers);
                DrawActionButton("应用映射", "把下面 Element 表格里手动指定的材质，真正赋给选中模型。", ApplyExplicitMapping);
            }
        }

        showAdvancedTools = EditorGUILayout.Foldout(showAdvancedTools, "高级调试", true);
        if (showAdvancedTools)
        {
            EditorGUILayout.HelpBox("高级调试用于定位子材质顺序问题，会临时改选中模型材质；可用恢复原材质或 Ctrl+Z 撤回。", MessageType.None);
            using (new EditorGUILayout.HorizontalScope())
            {
                DrawActionButton("全部彩色预览", "把每个 Element 临时换成不同颜色，方便肉眼看 Element 对应区域。", PreviewAllElements);
            }
        }
    }

    private static void DrawActionButton(string label, string tooltip, System.Action action)
    {
        if (GUILayout.Button(new GUIContent(label, tooltip), GUILayout.Height(30f)))
        {
            action();
        }
    }

    private void DrawElementMapping()
    {
        if (!showElementTools)
        {
            return;
        }

        EditorGUILayout.Space(8f);
        EditorGUILayout.LabelField("Element 映射", EditorStyles.boldLabel);

        var renderers = CollectSelectedRenderers();
        if (renderers.Count == 0)
        {
            EditorGUILayout.HelpBox("请选择场景里带 Mesh Renderer 或 Skinned Mesh Renderer 的模型对象。", MessageType.Warning);
            return;
        }

        var maxSlots = GetMaxMaterialSlotCount(renderers);
        var candidates = FindMaterials(NormalizeToAssetPath(materialFolderPath));

        using (new EditorGUILayout.HorizontalScope())
        {
            EditorGUILayout.LabelField("候选材质数", candidates.Count.ToString());
            if (GUILayout.Button("按当前 Renderer 材质填入映射", GUILayout.Width(180f)))
            {
                FillFromCurrentRenderer(renderers);
            }
        }

        scroll = EditorGUILayout.BeginScrollView(scroll, GUILayout.MinHeight(220f));
        for (var i = 0; i < maxSlots; i++)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField("Element " + i, GUILayout.Width(80f));

                Material current;
                elementMaterials.TryGetValue(i, out current);
                var next = (Material)EditorGUILayout.ObjectField(current, typeof(Material), false);
                if (next != current)
                {
                    if (next == null)
                    {
                        elementMaterials.Remove(i);
                    }
                    else
                    {
                        elementMaterials[i] = next;
                    }
                }

                if (GUILayout.Button("预览", GUILayout.Width(56f)))
                {
                    PreviewSingleElement(i);
                }

                if (GUILayout.Button("定位材质", GUILayout.Width(72f)))
                {
                    PingMappedMaterial(i);
                }
            }
        }

        EditorGUILayout.EndScrollView();

        if (candidates.Count > 0)
        {
            EditorGUILayout.HelpBox("可以从 Project 的材质目录里把正确材质拖到上面的 Element 行。工具不会再按文件名顺序自动乱赋。", MessageType.None);
        }
    }

    private void DrawLogs()
    {
        EditorGUILayout.Space(8f);
        EditorGUILayout.LabelField("日志", EditorStyles.boldLabel);

        for (var i = 0; i < logs.Count; i++)
        {
            EditorGUILayout.SelectableLabel(logs[i], GUILayout.Height(EditorGUIUtility.singleLineHeight));
        }
    }

    private void ApplyDraggedFolder()
    {
        if (materialFolderAsset == null)
        {
            return;
        }

        var path = AssetDatabase.GetAssetPath(materialFolderAsset);
        if (AssetDatabase.IsValidFolder(path))
        {
            materialFolderPath = path;
            logs.Add("已设置材质目录: " + path);
        }
        else
        {
            logs.Add("拖入的对象不是文件夹: " + path);
        }
    }

    private void RefreshElements()
    {
        logs.Clear();
        var renderers = CollectSelectedRenderers();
        logs.Add("Renderer 数量: " + renderers.Count);
        foreach (var renderer in renderers)
        {
            logs.Add(GetHierarchyPath(renderer.transform) + "  Element数量: " + renderer.sharedMaterials.Length);
        }
    }

    private void DiagnoseSelectedColorDifference()
    {
        logs.Clear();
        var renderers = CollectSelectedRenderers();
        var selectedMaterials = CollectSelectedMaterials();

        logs.Add("色差诊断开始");
        logs.Add("选中 Renderer 数量: " + renderers.Count);
        logs.Add("选中 Material 数量: " + selectedMaterials.Count);

        if (renderers.Count == 0 && selectedMaterials.Count == 0)
        {
            logs.Add("请选中场景里的模型，或 Project 里的材质球。");
            Debug.Log("[Unity自动赋予材质贴图] 色差诊断: 没有选中 Renderer 或 Material。");
            return;
        }

        AppendColorDifferenceSummary(renderers, selectedMaterials);
        if (!showDiagnosticDetails)
        {
            var summaryOnlyLog = string.Join("\n", logs.ToArray());
            Debug.Log("[Unity自动赋予材质贴图] 色差诊断结果:\n" + summaryOnlyLog);
            return;
        }

        logs.Add("---- 详细数据（用于继续排查）");
        for (var i = 0; i < renderers.Count; i++)
        {
            AppendRendererDiagnostics(renderers[i], i);
        }

        if (renderers.Count == 0)
        {
            for (var i = 0; i < selectedMaterials.Count; i++)
            {
                AppendMaterialDiagnostics(selectedMaterials[i], "SelectedMaterial[" + i + "]");
            }
        }

        var fullLog = string.Join("\n", logs.ToArray());
        Debug.Log("[Unity自动赋予材质贴图] 色差诊断结果:\n" + fullLog);
    }

    private void PreviewAllElements()
    {
        var renderers = CollectSelectedRenderers();
        foreach (var renderer in renderers)
        {
            var slots = renderer.sharedMaterials;
            Undo.RecordObject(renderer, WindowTitle);
            for (var i = 0; i < slots.Length; i++)
            {
                slots[i] = GetPreviewMaterial(i);
            }

            AssignSharedMaterials(renderer, slots);
        }

        logs.Add("已设置全部彩色预览，可 Ctrl+Z 撤回。");
    }

    private void PreviewSingleElement(int elementIndex)
    {
        var renderers = CollectSelectedRenderers();
        foreach (var renderer in renderers)
        {
            var slots = renderer.sharedMaterials;
            if (elementIndex < 0 || elementIndex >= slots.Length)
            {
                continue;
            }

            Undo.RecordObject(renderer, WindowTitle);
            for (var i = 0; i < slots.Length; i++)
            {
                slots[i] = i == elementIndex ? GetPreviewMaterial(i) : GetMutedPreviewMaterial();
            }

            AssignSharedMaterials(renderer, slots);
        }

        logs.Add("正在预览 Element " + elementIndex + "，可 Ctrl+Z 撤回。");
    }

    private void RestoreSelectedRenderers()
    {
        Undo.PerformUndo();
        logs.Add("已执行一次 Undo。若仍是预览材质，可继续 Ctrl+Z。");
    }

    private void FillFromCurrentRenderer(List<Renderer> renderers)
    {
        if (renderers.Count == 0)
        {
            return;
        }

        elementMaterials.Clear();
        var slots = renderers[0].sharedMaterials;
        for (var i = 0; i < slots.Length; i++)
        {
            if (slots[i] != null && !slots[i].name.StartsWith("ElementPreview_"))
            {
                elementMaterials[i] = slots[i];
            }
        }

        logs.Add("已从第一个 Renderer 当前材质填入映射。");
    }

    private void CreateEnvLitMaterialsByUvTile()
    {
        logs.Clear();

        var assetFolder = ResolveMaterialFolderForSelection();
        if (string.IsNullOrEmpty(assetFolder) || !AssetDatabase.IsValidFolder(assetFolder))
        {
            EditorUtility.DisplayDialog(WindowTitle, "没有找到有效的 Mats 目录。请拖入 Mats 目录，或确认模型资源旁边/上级存在 Mats 文件夹。", "OK");
            return;
        }

        var renderers = CollectSelectedRenderers();
        if (renderers.Count == 0)
        {
            EditorUtility.DisplayDialog(WindowTitle, "请选中场景里的模型对象。", "OK");
            return;
        }

        var shader = Shader.Find("SampleProject/Env_Lit");
        if (shader == null)
        {
            EditorUtility.DisplayDialog(WindowTitle, "没有找到 Shader: SampleProject/Env_Lit", "OK");
            return;
        }

        var createdCount = 0;
        var reusedCount = 0;
        var textureAssignedCount = 0;
        var assignedCount = 0;
        logs.Add("使用材质目录: " + assetFolder);
        var texFolder = ResolveTexsFolderFromMatsFolder(assetFolder);
        var sceneKey = GetSceneKeyFromMatsFolder(assetFolder);
        var textureLookup = BuildTextureLookup(texFolder);
        var textureCandidates = BuildTextureCandidates(texFolder);
        if (!string.IsNullOrEmpty(texFolder))
        {
            logs.Add("使用贴图目录: " + texFolder);
        }

        foreach (var renderer in renderers)
        {
            var mesh = GetRendererMesh(renderer);
            if (mesh == null)
            {
                logs.Add("跳过，无 Mesh: " + GetHierarchyPath(renderer.transform));
                continue;
            }

            var uvTiles = GetSubMeshUvTiles(mesh);
            if (uvTiles.Count == 0)
            {
                logs.Add("跳过，无 UV: " + GetHierarchyPath(renderer.transform));
                continue;
            }

            var useTileSuffix = HasMultipleUvTiles(uvTiles);
            var slots = renderer.sharedMaterials;
            if (slots.Length < mesh.subMeshCount)
            {
                var newSlots = new Material[mesh.subMeshCount];
                for (var i = 0; i < slots.Length; i++)
                {
                    newSlots[i] = slots[i];
                }

                slots = newSlots;
            }

            Undo.RecordObject(renderer, WindowTitle);
            for (var subMeshIndex = 0; subMeshIndex < mesh.subMeshCount; subMeshIndex++)
            {
                var tile = subMeshIndex < uvTiles.Count ? uvTiles[subMeshIndex] : 1001;
                var materialName = BuildUvTileMaterialName(GetModelName(renderer, mesh), tile, useTileSuffix);
                var material = LoadOrCreateMaterial(assetFolder, materialName, shader, ref createdCount, ref reusedCount);
                textureAssignedCount += AssignTexturesToMaterial(material, textureLookup, textureCandidates, material.name, tile, sceneKey);
                slots[subMeshIndex] = material;
                assignedCount++;
                logs.Add("Element " + subMeshIndex + " -> " + material.name);
            }

            AssignSharedMaterials(renderer, slots);
        }

        AssetDatabase.SaveAssets();
        var message = "完成\n创建材质: " + createdCount + "\n复用材质: " + reusedCount + "\n贴图赋值: " + textureAssignedCount + "\n赋值槽位: " + assignedCount;
        EditorUtility.DisplayDialog(WindowTitle, message, "OK");
    }

    private void AssignTexturesForSelectedMaterials()
    {
        logs.Clear();

        var matsFolder = ResolveMaterialFolderForSelection();
        if (string.IsNullOrEmpty(matsFolder) || !AssetDatabase.IsValidFolder(matsFolder))
        {
            EditorUtility.DisplayDialog(WindowTitle, "没有找到有效的 Mats 目录。", "OK");
            return;
        }

        var texFolder = ResolveTexsFolderFromMatsFolder(matsFolder);
        if (string.IsNullOrEmpty(texFolder) || !AssetDatabase.IsValidFolder(texFolder))
        {
            EditorUtility.DisplayDialog(WindowTitle, "没有找到 Texs 目录。", "OK");
            return;
        }

        var selectedMaterials = CollectSelectedMaterials();
        var sceneKey = GetSceneKeyFromMatsFolder(matsFolder);
        var textures = BuildTextureLookup(texFolder);
        var textureCandidates = BuildTextureCandidates(texFolder);
        var materials = selectedMaterials.Count > 0 ? selectedMaterials : CollectAssignedMaterialsFromSelectedRenderers();
        if (materials.Count == 0)
        {
            materials = FindMaterials(matsFolder);
        }

        var assignedCount = 0;
        foreach (var material in materials)
        {
            assignedCount += AssignTexturesToMaterial(material, textures, textureCandidates, material.name, ExtractTileFromName(material.name), sceneKey);
        }

        AssetDatabase.SaveAssets();
        var message = "完成\n材质数量: " + materials.Count + "\n贴图赋值: " + assignedCount;
        EditorUtility.DisplayDialog(WindowTitle, message, "OK");
    }

    private void ApplyExplicitMapping()
    {
        var renderers = CollectSelectedRenderers();
        var changedRenderers = 0;
        var assignedSlots = 0;
        var skippedSlots = 0;

        foreach (var renderer in renderers)
        {
            var slots = renderer.sharedMaterials;
            var changed = false;
            Undo.RecordObject(renderer, WindowTitle);

            for (var i = 0; i < slots.Length; i++)
            {
                Material material;
                if (elementMaterials.TryGetValue(i, out material) && material != null)
                {
                    slots[i] = material;
                    assignedSlots++;
                    changed = true;
                }
                else
                {
                    skippedSlots++;
                }
            }

            if (changed)
            {
                AssignSharedMaterials(renderer, slots);
                changedRenderers++;
            }
        }

        var message = "完成\nRenderer: " + changedRenderers + "\n赋值槽位: " + assignedSlots + "\n跳过槽位: " + skippedSlots;
        logs.Add(message.Replace("\n", "  "));
        EditorUtility.DisplayDialog(WindowTitle, message, "OK");
    }

    private static void AssignSharedMaterials(Renderer renderer, Material[] slots)
    {
        if (renderer == null || slots == null)
        {
            return;
        }

        renderer.sharedMaterials = slots;
        PrefabUtility.RecordPrefabInstancePropertyModifications(renderer);
        EditorUtility.SetDirty(renderer);
        if (renderer.gameObject != null && renderer.gameObject.scene.IsValid())
        {
            EditorSceneManager.MarkSceneDirty(renderer.gameObject.scene);
        }
    }

    private static Material LoadOrCreateMaterial(string folder, string materialName, Shader shader, ref int createdCount, ref int reusedCount)
    {
        var path = folder.TrimEnd('/') + "/" + materialName + ".mat";
        var material = AssetDatabase.LoadAssetAtPath<Material>(path);
        if (material != null)
        {
            reusedCount++;
            return material;
        }

        material = new Material(shader);
        material.name = materialName;
        AssetDatabase.CreateAsset(material, path);
        createdCount++;
        return material;
    }

    private static string ResolveTexsFolderFromMatsFolder(string matsFolder)
    {
        if (string.IsNullOrEmpty(matsFolder))
        {
            return null;
        }

        var normalized = matsFolder.Replace("\\", "/");
        var parent = Path.GetDirectoryName(normalized);
        if (!string.IsNullOrEmpty(parent))
        {
            var sibling = Path.Combine(parent, "Texs").Replace("\\", "/");
            if (AssetDatabase.IsValidFolder(sibling))
            {
                return sibling;
            }
        }

        var dir = normalized;
        while (!string.IsNullOrEmpty(dir) && dir.StartsWith("Assets"))
        {
            var texs = Path.Combine(dir, "Texs").Replace("\\", "/");
            if (AssetDatabase.IsValidFolder(texs))
            {
                return texs;
            }

            dir = Path.GetDirectoryName(dir);
        }

        return null;
    }

    private static Dictionary<string, Texture2D> BuildTextureLookup(string texFolder)
    {
        var lookup = new Dictionary<string, Texture2D>();
        if (string.IsNullOrEmpty(texFolder) || !AssetDatabase.IsValidFolder(texFolder))
        {
            return lookup;
        }

        var guids = AssetDatabase.FindAssets("t:Texture2D", new[] { texFolder });
        foreach (var guid in guids)
        {
            var path = AssetDatabase.GUIDToAssetPath(guid);
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
            if (texture == null)
            {
                continue;
            }

            var key = NormalizeTextureKey(texture.name);
            if (!lookup.ContainsKey(key))
            {
                lookup.Add(key, texture);
            }
        }

        return lookup;
    }

    private static List<TextureCandidate> BuildTextureCandidates(string texFolder)
    {
        var candidates = new List<TextureCandidate>();
        if (string.IsNullOrEmpty(texFolder) || !AssetDatabase.IsValidFolder(texFolder))
        {
            return candidates;
        }

        var guids = AssetDatabase.FindAssets("t:Texture2D", new[] { texFolder });
        foreach (var guid in guids)
        {
            var path = AssetDatabase.GUIDToAssetPath(guid);
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
            if (texture == null)
            {
                continue;
            }

            candidates.Add(new TextureCandidate
            {
                Texture = texture,
                NameKey = NormalizeTextureKey(texture.name),
                Tile = ExtractTileFromName(texture.name),
                KindlessNameKey = RemoveKnownTextureSuffix(NormalizeTextureKey(texture.name))
            });
        }

        return candidates;
    }

    private static int AssignTexturesToMaterial(Material material, Dictionary<string, Texture2D> textures, List<TextureCandidate> textureCandidates, string modelName, int uvTile, string sceneKey)
    {
        if (material == null)
        {
            return 0;
        }

        var assigned = 0;
        assigned += TryAssignTexture(material, textures, textureCandidates, "_BaseMap", GetTextureSearchKeys(material.name, TextureKind.Base), TextureKind.Base, modelName, uvTile, sceneKey);
        assigned += TryAssignTexture(material, textures, textureCandidates, "_MaskMap", GetTextureSearchKeys(material.name, TextureKind.Mask), TextureKind.Mask, modelName, uvTile, sceneKey);
        assigned += TryAssignTexture(material, textures, textureCandidates, "_BumpMap", GetTextureSearchKeys(material.name, TextureKind.Normal), TextureKind.Normal, modelName, uvTile, sceneKey);

        if (assigned > 0)
        {
            EditorUtility.SetDirty(material);
        }

        return assigned;
    }

    private static int TryAssignTexture(Material material, Dictionary<string, Texture2D> textures, List<TextureCandidate> textureCandidates, string propertyName, List<string> searchKeys, TextureKind kind, string modelName, int uvTile, string sceneKey)
    {
        if (!material.HasProperty(propertyName))
        {
            return 0;
        }

        if (textures != null)
        {
            foreach (var key in searchKeys)
            {
                Texture2D texture;
                if (textures.TryGetValue(key, out texture))
                {
                    SetMaterialTexture(material, propertyName, texture);
                    Debug.LogFormat("[Unity自动赋予材质贴图] 精确匹配: {0}.{1} -> {2}", material.name, propertyName, texture.name);
                    return 1;
                }
            }
        }

        var fuzzy = FindFuzzyTexture(textureCandidates, kind, modelName, uvTile, sceneKey);
        if (fuzzy != null)
        {
            SetMaterialTexture(material, propertyName, fuzzy);
            var requiredMaterialKey = GetMaterialKeyForMatching(modelName, sceneKey);
            var candidateMaterialKey = GetMaterialKeyForMatching(RemoveKnownTextureSuffix(NormalizeTextureKey(fuzzy.name)), sceneKey);
            Debug.LogFormat("[UnityAutoMaterialTexture] Fuzzy match detail: material={0}, property={1}, texture={2}, materialKey={3}, textureKey={4}, tile={5}",
                material.name,
                propertyName,
                fuzzy.name,
                requiredMaterialKey,
                candidateMaterialKey,
                uvTile > 0 ? uvTile.ToString() : "none");
            Debug.LogFormat("[Unity自动赋予材质贴图] 模糊匹配: {0}.{1} -> {2}", material.name, propertyName, fuzzy.name);
            return 1;
        }

        return 0;
    }

    private static void SetMaterialTexture(Material material, string propertyName, Texture2D texture)
    {
        material.SetTexture(propertyName, texture);
        if (propertyName == "_BumpMap")
        {
            material.EnableKeyword("_NORMALMAP");
        }
    }

    private static Texture2D FindFuzzyTexture(List<TextureCandidate> candidates, TextureKind kind, string modelName, int uvTile, string sceneKey)
    {
        if (candidates == null || candidates.Count == 0)
        {
            return null;
        }

        var requiredMaterialKey = GetMaterialKeyForMatching(modelName, sceneKey);
        if (string.IsNullOrEmpty(requiredMaterialKey))
        {
            return null;
        }

        var bestScore = 0;
        Texture2D bestTexture = null;

        foreach (var candidate in candidates)
        {
            if (!IsTextureKind(candidate.NameKey, kind))
            {
                continue;
            }

            var score = 0;
            var hasTileMatch = false;
            if (!IsSameSceneCandidate(candidate.KindlessNameKey, sceneKey))
            {
                continue;
            }

            var candidateMaterialKey = GetMaterialKeyForMatching(candidate.KindlessNameKey, sceneKey);
            if (string.IsNullOrEmpty(candidateMaterialKey))
            {
                continue;
            }

            var hasExactMaterialMatch = candidateMaterialKey == requiredMaterialKey;
            var hasFuzzyMaterialMatch = AreMaterialKeysCompatible(requiredMaterialKey, candidateMaterialKey);
            if (!hasExactMaterialMatch && !hasFuzzyMaterialMatch)
            {
                continue;
            }

            if (uvTile > 0 && candidate.NameKey.Contains(uvTile.ToString()))
            {
                score += 100;
                hasTileMatch = true;
            }

            if (hasExactMaterialMatch)
            {
                score += 200;
            }
            else
            {
                score += 80;
            }

            score += 80 + requiredMaterialKey.Length;

            if (candidate.Tile > 0 && candidate.Tile == uvTile)
            {
                score += 30;
                hasTileMatch = true;
            }

            if (hasTileMatch && score > bestScore)
            {
                bestScore = score;
                bestTexture = candidate.Texture;
            }
        }

        return bestScore > 0 ? bestTexture : null;
    }

    private static bool AreMaterialKeysCompatible(string requiredMaterialKey, string candidateMaterialKey)
    {
        if (string.IsNullOrEmpty(requiredMaterialKey) || string.IsNullOrEmpty(candidateMaterialKey))
        {
            return false;
        }

        if (IsSafeMaterialVariant(requiredMaterialKey, candidateMaterialKey))
        {
            return true;
        }

        return requiredMaterialKey.Length >= 4
            && candidateMaterialKey.Length >= 4
            && requiredMaterialKey.Length >= 5
            && candidateMaterialKey.Length >= 5
            && requiredMaterialKey.StartsWith(candidateMaterialKey.Substring(0, 2), System.StringComparison.OrdinalIgnoreCase)
            && GetEditDistance(requiredMaterialKey, candidateMaterialKey) <= 1;
    }

    private static bool IsSafeMaterialVariant(string requiredMaterialKey, string candidateMaterialKey)
    {
        return IsSafeMaterialVariantOneWay(requiredMaterialKey, candidateMaterialKey)
            || IsSafeMaterialVariantOneWay(candidateMaterialKey, requiredMaterialKey);
    }

    private static bool IsSafeMaterialVariantOneWay(string baseKey, string variantKey)
    {
        if (string.IsNullOrEmpty(baseKey) || string.IsNullOrEmpty(variantKey))
        {
            return false;
        }

        if (baseKey.Length < 3 || variantKey.Length <= baseKey.Length)
        {
            return false;
        }

        if (!variantKey.StartsWith(baseKey, System.StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var suffix = variantKey.Substring(baseKey.Length);
        if (suffix.StartsWith("_", System.StringComparison.OrdinalIgnoreCase))
        {
            suffix = suffix.Substring(1);
        }

        if (string.IsNullOrEmpty(suffix))
        {
            return false;
        }

        for (var i = 0; i < suffix.Length; i++)
        {
            if (!char.IsDigit(suffix[i]))
            {
                return false;
            }
        }

        return true;
    }

    private static int GetEditDistance(string a, string b)
    {
        if (a == b)
        {
            return 0;
        }

        if (string.IsNullOrEmpty(a))
        {
            return string.IsNullOrEmpty(b) ? 0 : b.Length;
        }

        if (string.IsNullOrEmpty(b))
        {
            return a.Length;
        }

        var previous = new int[b.Length + 1];
        var current = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++)
        {
            previous[j] = j;
        }

        for (var i = 1; i <= a.Length; i++)
        {
            current[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                current[j] = Mathf.Min(
                    Mathf.Min(current[j - 1] + 1, previous[j] + 1),
                    previous[j - 1] + cost);
            }

            var temp = previous;
            previous = current;
            current = temp;
        }

        return previous[b.Length];
    }

    private static bool IsTextureKind(string nameKey, TextureKind kind)
    {
        switch (kind)
        {
            case TextureKind.Base:
                return HasAnySuffix(nameKey, "_d", "_basecolor", "_basemap", "_albedo", "_diffuse", "_color");
            case TextureKind.Mask:
                return HasAnySuffix(nameKey, "_mask", "_m", "_orm", "_mra");
            case TextureKind.Normal:
                return HasAnySuffix(nameKey, "_n", "_normal", "_normalmap");
            default:
                return false;
        }
    }

    private static bool HasAnySuffix(string value, params string[] suffixes)
    {
        for (var i = 0; i < suffixes.Length; i++)
        {
            if (value.EndsWith(suffixes[i], System.StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    private static List<string> GetNameTokens(string name)
    {
        var result = new List<string>();
        var normalized = NormalizeTextureKey(name);
        var parts = normalized.Split('_');
        for (var i = 0; i < parts.Length; i++)
        {
            var token = parts[i];
            if (token.Length >= 3 && ExtractTileFromName(token) <= 0)
            {
                result.Add(token);
            }
        }

        if (result.Count == 0 && normalized.Length >= 3)
        {
            result.Add(normalized);
        }

        return result;
    }

    private static List<string> GetStrongNameKeys(string name)
    {
        var result = new List<string>();
        var normalized = NormalizeTextureKey(name);
        var withoutKind = RemoveKnownTextureSuffix(normalized);
        var withoutTile = RemoveTileToken(withoutKind);

        if (withoutTile.Length >= 3)
        {
            result.Add(withoutTile);
        }

        var tokens = GetNameTokens(withoutTile);
        for (var i = tokens.Count - 1; i >= 0; i--)
        {
            if (IsSpecificToken(tokens[i]))
            {
                result.Add(tokens[i]);
                break;
            }
        }

        return result;
    }

    private static string GetSceneKeyFromMatsFolder(string matsFolder)
    {
        if (string.IsNullOrEmpty(matsFolder))
        {
            return string.Empty;
        }

        var normalized = matsFolder.Replace("\\", "/").TrimEnd('/');
        var sceneFolder = Path.GetFileName(Path.GetDirectoryName(normalized));
        return GetSceneKeyFromName(sceneFolder);
    }

    private static string GetSceneKeyFromName(string name)
    {
        var withoutKind = RemoveKnownTextureSuffix(NormalizeTextureKey(name));
        var withoutTile = RemoveTileToken(withoutKind);
        var tokens = GetNameTokens(withoutTile);
        var kept = new List<string>();

        for (var i = 0; i < tokens.Count; i++)
        {
            if (tokens[i] == "scene")
            {
                continue;
            }

            if (!IsSceneToken(tokens[i]))
            {
                break;
            }

            kept.Add(tokens[i]);
        }

        return string.Join("_", kept.ToArray());
    }

    private static string GetMaterialKeyForMatching(string name, string sceneKey)
    {
        var withoutKind = RemoveKnownTextureSuffix(NormalizeTextureKey(name));
        var withoutTile = RemoveTileToken(withoutKind);

        if (!string.IsNullOrEmpty(sceneKey))
        {
            if (withoutTile == sceneKey)
            {
                return string.Empty;
            }

            if (withoutTile.StartsWith(sceneKey + "_", System.StringComparison.OrdinalIgnoreCase))
            {
                withoutTile = withoutTile.Substring(sceneKey.Length + 1);
            }
            else if (withoutTile.StartsWith("scene_" + sceneKey + "_", System.StringComparison.OrdinalIgnoreCase))
            {
                withoutTile = withoutTile.Substring(("scene_" + sceneKey + "_").Length);
            }
        }

        var tokens = GetNameTokens(withoutTile);
        for (var i = tokens.Count - 1; i >= 0; i--)
        {
            if (IsSpecificToken(tokens[i]))
            {
                return tokens[i];
            }
        }

        return withoutTile;
    }

    private static bool IsSameSceneCandidate(string candidateNameKey, string sceneKey)
    {
        if (string.IsNullOrEmpty(sceneKey))
        {
            return true;
        }

        return candidateNameKey.StartsWith(sceneKey + "_", System.StringComparison.OrdinalIgnoreCase)
            || candidateNameKey.StartsWith("scene_" + sceneKey + "_", System.StringComparison.OrdinalIgnoreCase)
            || candidateNameKey.Contains("_" + sceneKey + "_");
    }

    private static bool IsSceneToken(string token)
    {
        switch (token)
        {
            case "zd":
            case "hml1":
            case "hml2":
            case "hml3":
            case "jlb1":
            case "function":
            case "xbxlcyc":
            case "xbxlcjc":
            case "team":
            case "boss":
            case "wisdom":
            case "tower":
                return true;
            default:
                return false;
        }
    }

    private static string GetRequiredMaterialToken(string name)
    {
        var withoutKind = RemoveKnownTextureSuffix(NormalizeTextureKey(name));
        var withoutTile = RemoveTileToken(withoutKind);
        var tokens = GetNameTokens(withoutTile);
        for (var i = tokens.Count - 1; i >= 0; i--)
        {
            if (IsSpecificToken(tokens[i]))
            {
                return tokens[i];
            }
        }

        return string.Empty;
    }

    private static string RemoveKnownTextureSuffix(string value)
    {
        var suffixes = new[]
        {
            "_basecolor", "_basemap", "_albedo", "_diffuse", "_normalmap", "_normal",
            "_color", "_mask", "_orm", "_mra", "_d", "_n", "_m"
        };

        for (var i = 0; i < suffixes.Length; i++)
        {
            if (value.EndsWith(suffixes[i], System.StringComparison.OrdinalIgnoreCase))
            {
                return value.Substring(0, value.Length - suffixes[i].Length);
            }
        }

        return value;
    }

    private static string RemoveTileToken(string value)
    {
        var parts = value.Split('_');
        var kept = new List<string>();
        for (var i = 0; i < parts.Length; i++)
        {
            if (ExtractTileFromName(parts[i]) > 0)
            {
                continue;
            }

            kept.Add(parts[i]);
        }

        return string.Join("_", kept.ToArray());
    }

    private static bool IsSpecificToken(string token)
    {
        if (string.IsNullOrEmpty(token) || token.Length < 3)
        {
            return false;
        }

        switch (token)
        {
            case "scene":
            case "sc":
            case "zd":
            case "hml1":
            case "hml2":
            case "hml3":
            case "xbxlcyc":
            case "mat":
            case "tex":
                return false;
            default:
                return true;
        }
    }

    private static List<string> GetTextureSearchKeys(string materialName, TextureKind kind)
    {
        var keys = new List<string>();
        var baseName = NormalizeTextureKey(materialName);
        var baseNames = new List<string> { baseName };
        if (baseName.StartsWith("scene_", System.StringComparison.OrdinalIgnoreCase))
        {
            baseNames.Add(baseName.Substring("scene_".Length));
        }

        switch (kind)
        {
            case TextureKind.Base:
                AddTextureKeys(keys, baseNames, string.Empty, "_d", "_basecolor", "_basemap", "_albedo", "_diffuse", "_color");
                break;
            case TextureKind.Mask:
                AddTextureKeys(keys, baseNames, "_mask", "_m", "_orm", "_mra");
                break;
            case TextureKind.Normal:
                AddTextureKeys(keys, baseNames, "_n", "_normal", "_normalmap");
                break;
        }

        return keys;
    }

    private static void AddTextureKeys(List<string> keys, List<string> baseNames, params string[] suffixes)
    {
        for (var baseIndex = 0; baseIndex < baseNames.Count; baseIndex++)
        {
            var baseName = baseNames[baseIndex];
            for (var i = 0; i < suffixes.Length; i++)
            {
                var key = baseName + suffixes[i];
                if (!keys.Contains(key))
                {
                    keys.Add(key);
                }
            }
        }
    }

    private static string NormalizeTextureKey(string name)
    {
        return string.IsNullOrEmpty(name)
            ? string.Empty
            : name.Trim().Replace(" ", string.Empty).Replace("-", "_").ToLowerInvariant();
    }

    private static int ExtractTileFromName(string name)
    {
        var normalized = NormalizeTextureKey(name);
        for (var i = 0; i <= normalized.Length - 4; i++)
        {
            var c0 = normalized[i];
            var c1 = normalized[i + 1];
            var c2 = normalized[i + 2];
            var c3 = normalized[i + 3];
            if (char.IsDigit(c0) && char.IsDigit(c1) && char.IsDigit(c2) && char.IsDigit(c3))
            {
                var value = (c0 - '0') * 1000 + (c1 - '0') * 100 + (c2 - '0') * 10 + (c3 - '0');
                if (value >= 1001 && value <= 1999)
                {
                    return value;
                }
            }
        }

        return -1;
    }

    private enum TextureKind
    {
        Base,
        Mask,
        Normal
    }

    private sealed class TextureCandidate
    {
        public Texture2D Texture;
        public string NameKey;
        public string KindlessNameKey;
        public int Tile;
    }

    private string ResolveMaterialFolderForSelection()
    {
        var selectedMaterialFolder = GuessMatsFolderFromSelectedMaterials();
        if (!string.IsNullOrEmpty(selectedMaterialFolder))
        {
            materialFolderPath = selectedMaterialFolder;
            return selectedMaterialFolder;
        }

        var folder = NormalizeToAssetPath(materialFolderPath);
        if (!string.IsNullOrEmpty(folder) && folder != "Assets" && AssetDatabase.IsValidFolder(folder))
        {
            return folder;
        }

        var guessed = GuessMatsFolderFromSelectedRenderers();
        if (!string.IsNullOrEmpty(guessed))
        {
            materialFolderPath = guessed;
            return guessed;
        }

        return AssetDatabase.IsValidFolder(folder) ? folder : null;
    }

    private static string GuessMatsFolderFromSelectedMaterials()
    {
        foreach (var material in CollectSelectedMaterials())
        {
            var path = AssetDatabase.GetAssetPath(material);
            if (string.IsNullOrEmpty(path))
            {
                continue;
            }

            var folder = Path.GetDirectoryName(path).Replace("\\", "/");
            if (AssetDatabase.IsValidFolder(folder) && string.Equals(Path.GetFileName(folder), "Mats", System.StringComparison.OrdinalIgnoreCase))
            {
                return folder;
            }
        }

        return null;
    }

    private static string GuessMatsFolderFromSelectedRenderers()
    {
        var renderers = CollectSelectedRenderers();
        foreach (var renderer in renderers)
        {
            var mesh = GetRendererMesh(renderer);
            var meshPath = AssetDatabase.GetAssetPath(mesh);
            var guessed = GuessMatsFolderFromAssetPath(meshPath);
            if (!string.IsNullOrEmpty(guessed))
            {
                return guessed;
            }
        }

        return null;
    }

    private static string GuessMatsFolderFromAssetPath(string assetPath)
    {
        if (string.IsNullOrEmpty(assetPath))
        {
            return null;
        }

        var dir = Path.GetDirectoryName(assetPath);
        while (!string.IsNullOrEmpty(dir) && dir.Replace("\\", "/").StartsWith("Assets"))
        {
            var mats = Path.Combine(dir, "Mats").Replace("\\", "/");
            if (AssetDatabase.IsValidFolder(mats))
            {
                return mats;
            }

            if (Path.GetFileName(dir) == "Models")
            {
                var parent = Path.GetDirectoryName(dir);
                if (!string.IsNullOrEmpty(parent))
                {
                    mats = Path.Combine(parent, "Mats").Replace("\\", "/");
                    if (AssetDatabase.IsValidFolder(mats))
                    {
                        return mats;
                    }
                }
            }

            dir = Path.GetDirectoryName(dir);
        }

        return null;
    }

    private static string BuildUvTileMaterialName(string meshName, int tile, bool useTileSuffix)
    {
        var baseName = SanitizeAssetName(meshName);
        return useTileSuffix ? baseName + "_" + tile : baseName;
    }

    private static string GetModelName(Renderer renderer, Mesh mesh)
    {
        if (renderer != null && renderer.gameObject != null && !string.IsNullOrEmpty(renderer.gameObject.name))
        {
            return renderer.gameObject.name;
        }

        return mesh != null ? mesh.name : "Material";
    }

    private static string SanitizeAssetName(string rawName)
    {
        if (string.IsNullOrEmpty(rawName))
        {
            return "Material";
        }

        var invalid = Path.GetInvalidFileNameChars();
        var result = rawName;
        for (var i = 0; i < invalid.Length; i++)
        {
            result = result.Replace(invalid[i], '_');
        }

        return result;
    }

    private static Mesh GetRendererMesh(Renderer renderer)
    {
        var meshFilter = renderer.GetComponent<MeshFilter>();
        if (meshFilter != null)
        {
            return meshFilter.sharedMesh;
        }

        var skinned = renderer as SkinnedMeshRenderer;
        return skinned != null ? skinned.sharedMesh : null;
    }

    private void AppendColorDifferenceSummary(List<Renderer> renderers, List<Material> selectedMaterials)
    {
        logs.Add("---- 结论摘要");
        if (renderers.Count >= 2)
        {
            var left = BuildRendererCompareMap(renderers[0]);
            var right = BuildRendererCompareMap(renderers[1]);
            AppendCompareMapDifferences("模型A", "模型B", left, right);
            return;
        }

        if (selectedMaterials.Count >= 2)
        {
            var leftMat = BuildMaterialCompareMap(selectedMaterials[0], "材质A");
            var rightMat = BuildMaterialCompareMap(selectedMaterials[1], "材质B");
            AppendCompareMapDifferences("材质A", "材质B", leftMat, rightMat);
            return;
        }

        logs.Add("需要同时选中两个模型，才能直接对比差异。当前只输出单个对象的检查信息。");
        showDiagnosticDetails = true;
    }

    private void AppendCompareMapDifferences(string leftName, string rightName, Dictionary<string, string> left, Dictionary<string, string> right)
    {
        var keys = new List<string>();
        foreach (var pair in left)
        {
            if (!keys.Contains(pair.Key))
            {
                keys.Add(pair.Key);
            }
        }

        foreach (var pair in right)
        {
            if (!keys.Contains(pair.Key))
            {
                keys.Add(pair.Key);
            }
        }

        keys.Sort(System.StringComparer.OrdinalIgnoreCase);
        var differenceCount = 0;
        for (var i = 0; i < keys.Count; i++)
        {
            var key = keys[i];
            if (ShouldSkipLowValueDifference(key))
            {
                continue;
            }

            string leftValue;
            string rightValue;
            left.TryGetValue(key, out leftValue);
            right.TryGetValue(key, out rightValue);

            if (leftValue == rightValue)
            {
                continue;
            }

            differenceCount++;
            logs.Add("【差异】" + key + "  " + leftName + ": " + EmptyToNone(leftValue) + "  |  " + rightName + ": " + EmptyToNone(rightValue));
        }

        if (differenceCount == 0)
        {
            logs.Add("没有发现材质贴图、关键参数、Renderer 设置、Mesh UV/顶点色/法线数量上的差异。");
            logs.Add("如果画面仍有色差，优先检查实时灯光方向、模型法线具体方向、Shader 是否读取世界位置/物体坐标。");
        }
        else
        {
            logs.Add("共发现 " + differenceCount + " 处差异。优先看贴图 GUID、VertexColor、UV范围、Renderer 阴影/Probe 设置。");
        }
    }

    private static bool ShouldSkipLowValueDifference(string key)
    {
        return key == "对象"
            || key == "Mesh资源"
            || key.EndsWith(" 材质名", System.StringComparison.OrdinalIgnoreCase)
            || key.EndsWith(" 材质路径", System.StringComparison.OrdinalIgnoreCase);
    }

    private Dictionary<string, string> BuildRendererCompareMap(Renderer renderer)
    {
        var result = new Dictionary<string, string>();
        if (renderer == null)
        {
            return result;
        }

        result["对象"] = GetHierarchyPath(renderer.transform);
        result["Renderer类型"] = renderer.GetType().Name;
        result["Cast Shadows"] = renderer.shadowCastingMode.ToString();
        result["Receive Shadows"] = renderer.receiveShadows.ToString();
        result["Light Probe"] = renderer.lightProbeUsage.ToString();
        result["Reflection Probe"] = renderer.reflectionProbeUsage.ToString();
        result["Static Flags"] = GameObjectUtility.GetStaticEditorFlags(renderer.gameObject).ToString();
        result["Lightmap Index"] = renderer.lightmapIndex.ToString();
        result["Realtime Lightmap Index"] = renderer.realtimeLightmapIndex.ToString();

        var mesh = GetRendererMesh(renderer);
        AddMeshCompareData(result, mesh);

        var materials = renderer.sharedMaterials;
        result["材质槽数量"] = materials.Length.ToString();
        for (var i = 0; i < materials.Length; i++)
        {
            AddMaterialCompareData(result, "Element " + i, materials[i]);
        }

        return result;
    }

    private Dictionary<string, string> BuildMaterialCompareMap(Material material, string prefix)
    {
        var result = new Dictionary<string, string>();
        AddMaterialCompareData(result, prefix, material);
        return result;
    }

    private void AddMeshCompareData(Dictionary<string, string> result, Mesh mesh)
    {
        if (mesh == null)
        {
            result["Mesh"] = "null";
            return;
        }

        result["Mesh资源"] = AssetDatabase.GetAssetPath(mesh);
        result["顶点数"] = mesh.vertexCount.ToString();
        result["SubMesh数"] = mesh.subMeshCount.ToString();
        result["法线数量"] = SafeArrayLength(mesh.normals).ToString();
        result["切线数量"] = SafeArrayLength(mesh.tangents).ToString();
        result["顶点色数量"] = (SafeArrayLength(mesh.colors) + SafeArrayLength(mesh.colors32)).ToString();
        result["UV0范围"] = GetUvRangeText(mesh.uv);
        result["UV2范围"] = GetUvRangeText(mesh.uv2);
        result["顶点色范围"] = GetVertexColorRangeText(mesh);
    }

    private void AddMaterialCompareData(Dictionary<string, string> result, string prefix, Material material)
    {
        if (material == null)
        {
            result[prefix + " 材质"] = "null";
            return;
        }

        result[prefix + " 材质名"] = material.name;
        result[prefix + " Shader"] = material.shader != null ? material.shader.name : "null";
        result[prefix + " 材质路径"] = AssetDatabase.GetAssetPath(material);
        AddTextureCompareData(result, prefix, material, "_BaseMap");
        AddTextureCompareData(result, prefix, material, "_MaskMap");
        AddTextureCompareData(result, prefix, material, "_BumpMap");
        AddFloatCompareData(result, prefix, material, "_NormalIntensity");
        AddFloatCompareData(result, prefix, material, "_ToonyFactor");
        AddFloatCompareData(result, prefix, material, "_ShadeSaturation");
        AddFloatCompareData(result, prefix, material, "_ShadeBrightness");
        AddFloatCompareData(result, prefix, material, "_ISRIM");
        AddFloatCompareData(result, prefix, material, "_IsOutline");
        AddColorCompareData(result, prefix, material, "_BaseColor");
        AddColorCompareData(result, prefix, material, "_ShadeColor");
        AddColorCompareData(result, prefix, material, "_RimColor");
    }

    private void AddTextureCompareData(Dictionary<string, string> result, string prefix, Material material, string propertyName)
    {
        if (!material.HasProperty(propertyName))
        {
            return;
        }

        var texture = material.GetTexture(propertyName);
        if (texture == null)
        {
            result[prefix + " " + propertyName] = "null";
            return;
        }

        var path = AssetDatabase.GetAssetPath(texture);
        result[prefix + " " + propertyName] = texture.name + " | " + AssetDatabase.AssetPathToGUID(path);
    }

    private void AddFloatCompareData(Dictionary<string, string> result, string prefix, Material material, string propertyName)
    {
        if (material.HasProperty(propertyName))
        {
            result[prefix + " " + propertyName] = FormatFloat(material.GetFloat(propertyName));
        }
    }

    private void AddColorCompareData(Dictionary<string, string> result, string prefix, Material material, string propertyName)
    {
        if (material.HasProperty(propertyName))
        {
            result[prefix + " " + propertyName] = FormatColor(material.GetColor(propertyName));
        }
    }

    private static string GetUvRangeText(Vector2[] uvs)
    {
        if (uvs == null || uvs.Length == 0)
        {
            return "无";
        }

        var min = uvs[0];
        var max = uvs[0];
        for (var i = 1; i < uvs.Length; i++)
        {
            min = Vector2.Min(min, uvs[i]);
            max = Vector2.Max(max, uvs[i]);
        }

        return "min(" + FormatFloat(min.x) + "," + FormatFloat(min.y) + ") max(" + FormatFloat(max.x) + "," + FormatFloat(max.y) + ")";
    }

    private static string GetVertexColorRangeText(Mesh mesh)
    {
        var colors = mesh.colors;
        if (colors != null && colors.Length > 0)
        {
            var min = colors[0];
            var max = colors[0];
            for (var i = 1; i < colors.Length; i++)
            {
                min.r = Mathf.Min(min.r, colors[i].r);
                min.g = Mathf.Min(min.g, colors[i].g);
                min.b = Mathf.Min(min.b, colors[i].b);
                min.a = Mathf.Min(min.a, colors[i].a);
                max.r = Mathf.Max(max.r, colors[i].r);
                max.g = Mathf.Max(max.g, colors[i].g);
                max.b = Mathf.Max(max.b, colors[i].b);
                max.a = Mathf.Max(max.a, colors[i].a);
            }

            return "min" + FormatColor(min) + " max" + FormatColor(max);
        }

        var colors32 = mesh.colors32;
        if (colors32 != null && colors32.Length > 0)
        {
            return "有 Colors32，数量 " + colors32.Length;
        }

        return "无";
    }

    private static string EmptyToNone(string value)
    {
        return string.IsNullOrEmpty(value) ? "无" : value;
    }

    private void AppendRendererDiagnostics(Renderer renderer, int rendererIndex)
    {
        if (renderer == null)
        {
            return;
        }

        logs.Add("---- Renderer[" + rendererIndex + "] " + GetHierarchyPath(renderer.transform));
        logs.Add("Renderer类型: " + renderer.GetType().Name);
        logs.Add("Enabled: " + renderer.enabled
            + "  CastShadows: " + renderer.shadowCastingMode
            + "  ReceiveShadows: " + renderer.receiveShadows
            + "  LightProbe: " + renderer.lightProbeUsage
            + "  ReflectionProbe: " + renderer.reflectionProbeUsage);
        logs.Add("StaticFlags: " + GameObjectUtility.GetStaticEditorFlags(renderer.gameObject)
            + "  LightmapIndex: " + renderer.lightmapIndex
            + "  RealtimeLightmapIndex: " + renderer.realtimeLightmapIndex);

        var mesh = GetRendererMesh(renderer);
        AppendMeshDiagnostics(mesh);

        var materials = renderer.sharedMaterials;
        logs.Add("材质槽数量: " + materials.Length);
        for (var i = 0; i < materials.Length; i++)
        {
            AppendMaterialDiagnostics(materials[i], "Element[" + i + "]");
        }
    }

    private void AppendMeshDiagnostics(Mesh mesh)
    {
        if (mesh == null)
        {
            logs.Add("Mesh: null");
            return;
        }

        var meshPath = AssetDatabase.GetAssetPath(mesh);
        logs.Add("Mesh: " + mesh.name + "  Path: " + meshPath);
        logs.Add("Vertex/SubMesh: " + mesh.vertexCount + "/" + mesh.subMeshCount
            + "  Normals: " + SafeArrayLength(mesh.normals)
            + "  Tangents: " + SafeArrayLength(mesh.tangents)
            + "  Colors: " + SafeArrayLength(mesh.colors)
            + "  Colors32: " + SafeArrayLength(mesh.colors32)
            + "  UV0: " + SafeArrayLength(mesh.uv)
            + "  UV2: " + SafeArrayLength(mesh.uv2));

        AppendUvRange("UV0", mesh.uv);
        AppendUvRange("UV2", mesh.uv2);
        AppendColorRange(mesh);
    }

    private void AppendUvRange(string label, Vector2[] uvs)
    {
        if (uvs == null || uvs.Length == 0)
        {
            logs.Add(label + ": 空");
            return;
        }

        var min = uvs[0];
        var max = uvs[0];
        for (var i = 1; i < uvs.Length; i++)
        {
            min = Vector2.Min(min, uvs[i]);
            max = Vector2.Max(max, uvs[i]);
        }

        logs.Add(label + ": min(" + FormatFloat(min.x) + ", " + FormatFloat(min.y)
            + ") max(" + FormatFloat(max.x) + ", " + FormatFloat(max.y) + ")");
    }

    private void AppendColorRange(Mesh mesh)
    {
        var colors = mesh.colors;
        if (colors != null && colors.Length > 0)
        {
            var min = colors[0];
            var max = colors[0];
            for (var i = 1; i < colors.Length; i++)
            {
                min.r = Mathf.Min(min.r, colors[i].r);
                min.g = Mathf.Min(min.g, colors[i].g);
                min.b = Mathf.Min(min.b, colors[i].b);
                min.a = Mathf.Min(min.a, colors[i].a);
                max.r = Mathf.Max(max.r, colors[i].r);
                max.g = Mathf.Max(max.g, colors[i].g);
                max.b = Mathf.Max(max.b, colors[i].b);
                max.a = Mathf.Max(max.a, colors[i].a);
            }

            logs.Add("VertexColor: min" + FormatColor(min) + " max" + FormatColor(max));
            return;
        }

        var colors32 = mesh.colors32;
        if (colors32 != null && colors32.Length > 0)
        {
            var min = (Color32)colors32[0];
            var max = (Color32)colors32[0];
            for (var i = 1; i < colors32.Length; i++)
            {
                min.r = (byte)Mathf.Min(min.r, colors32[i].r);
                min.g = (byte)Mathf.Min(min.g, colors32[i].g);
                min.b = (byte)Mathf.Min(min.b, colors32[i].b);
                min.a = (byte)Mathf.Min(min.a, colors32[i].a);
                max.r = (byte)Mathf.Max(max.r, colors32[i].r);
                max.g = (byte)Mathf.Max(max.g, colors32[i].g);
                max.b = (byte)Mathf.Max(max.b, colors32[i].b);
                max.a = (byte)Mathf.Max(max.a, colors32[i].a);
            }

            logs.Add("VertexColor32: min(" + min.r + "," + min.g + "," + min.b + "," + min.a
                + ") max(" + max.r + "," + max.g + "," + max.b + "," + max.a + ")");
            return;
        }

        logs.Add("VertexColor: 无");
    }

    private void AppendMaterialDiagnostics(Material material, string label)
    {
        if (material == null)
        {
            logs.Add(label + ": Material null");
            return;
        }

        var path = AssetDatabase.GetAssetPath(material);
        logs.Add(label + ": " + material.name + "  Shader: " + (material.shader != null ? material.shader.name : "null") + "  Path: " + path);
        AppendTextureDiagnostic(material, "_BaseMap");
        AppendTextureDiagnostic(material, "_MainTex");
        AppendTextureDiagnostic(material, "_MaskMap");
        AppendTextureDiagnostic(material, "_BumpMap");
        AppendFloatDiagnostic(material, "_MetallicOffset");
        AppendFloatDiagnostic(material, "_RoughnessOffset");
        AppendFloatDiagnostic(material, "_OcclusionOffset");
        AppendFloatDiagnostic(material, "_NormalIntensity");
        AppendFloatDiagnostic(material, "_ToonyFactor");
        AppendFloatDiagnostic(material, "_ShadeSaturation");
        AppendFloatDiagnostic(material, "_ShadeBrightness");
        AppendFloatDiagnostic(material, "_ISRIM");
        AppendFloatDiagnostic(material, "_IsOutline");
        AppendColorDiagnostic(material, "_BaseColor");
        AppendColorDiagnostic(material, "_ShadeColor");
        AppendColorDiagnostic(material, "_RimColor");
    }

    private void AppendTextureDiagnostic(Material material, string propertyName)
    {
        if (!material.HasProperty(propertyName))
        {
            return;
        }

        var texture = material.GetTexture(propertyName);
        if (texture == null)
        {
            logs.Add("  " + propertyName + ": null");
            return;
        }

        var path = AssetDatabase.GetAssetPath(texture);
        var guid = AssetDatabase.AssetPathToGUID(path);
        logs.Add("  " + propertyName + ": " + texture.name + "  GUID: " + guid + "  Path: " + path);
    }

    private void AppendFloatDiagnostic(Material material, string propertyName)
    {
        if (material.HasProperty(propertyName))
        {
            logs.Add("  " + propertyName + ": " + FormatFloat(material.GetFloat(propertyName)));
        }
    }

    private void AppendColorDiagnostic(Material material, string propertyName)
    {
        if (material.HasProperty(propertyName))
        {
            logs.Add("  " + propertyName + ": " + FormatColor(material.GetColor(propertyName)));
        }
    }

    private static int SafeArrayLength<T>(T[] array)
    {
        return array == null ? 0 : array.Length;
    }

    private static string FormatFloat(float value)
    {
        return value.ToString("0.###");
    }

    private static string FormatColor(Color color)
    {
        return "(" + FormatFloat(color.r) + "," + FormatFloat(color.g) + "," + FormatFloat(color.b) + "," + FormatFloat(color.a) + ")";
    }

    private static List<int> GetSubMeshUvTiles(Mesh mesh)
    {
        var result = new List<int>();
        var uvs = mesh.uv;
        if (uvs == null || uvs.Length == 0)
        {
            return result;
        }

        for (var subMeshIndex = 0; subMeshIndex < mesh.subMeshCount; subMeshIndex++)
        {
            var triangles = mesh.GetTriangles(subMeshIndex);
            result.Add(GetDominantUvTile(uvs, triangles));
        }

        return result;
    }

    private static int GetDominantUvTile(Vector2[] uvs, int[] triangles)
    {
        var tileCounts = new Dictionary<int, int>();
        for (var i = 0; i < triangles.Length; i++)
        {
            var vertexIndex = triangles[i];
            if (vertexIndex < 0 || vertexIndex >= uvs.Length)
            {
                continue;
            }

            var tile = GetUvTile(uvs[vertexIndex]);
            int count;
            tileCounts.TryGetValue(tile, out count);
            tileCounts[tile] = count + 1;
        }

        var bestTile = 1001;
        var bestCount = -1;
        foreach (var pair in tileCounts)
        {
            if (pair.Value > bestCount)
            {
                bestTile = pair.Key;
                bestCount = pair.Value;
            }
        }

        return bestTile;
    }

    private static int GetUvTile(Vector2 uv)
    {
        var u = Mathf.FloorToInt(uv.x);
        var v = Mathf.FloorToInt(uv.y);
        return 1001 + u + v * 10;
    }

    private static bool HasMultipleUvTiles(List<int> tiles)
    {
        if (tiles.Count <= 1)
        {
            return false;
        }

        var first = tiles[0];
        for (var i = 1; i < tiles.Count; i++)
        {
            if (tiles[i] != first)
            {
                return true;
            }
        }

        return false;
    }

    private void PingMappedMaterial(int elementIndex)
    {
        Material material;
        if (elementMaterials.TryGetValue(elementIndex, out material) && material != null)
        {
            EditorGUIUtility.PingObject(material);
            Selection.activeObject = material;
        }
    }

    private List<Material> FindMaterials(string assetFolder)
    {
        var materials = new List<Material>();
        if (string.IsNullOrEmpty(assetFolder) || !AssetDatabase.IsValidFolder(assetFolder))
        {
            return materials;
        }

        var paths = new List<string>();
        var guids = AssetDatabase.FindAssets("t:Material", new[] { assetFolder });
        foreach (var guid in guids)
        {
            var path = AssetDatabase.GUIDToAssetPath(guid);
            if (!recursiveSearch && Path.GetDirectoryName(path).Replace("\\", "/") != assetFolder)
            {
                continue;
            }

            paths.Add(path);
        }

        paths.Sort(System.StringComparer.OrdinalIgnoreCase);
        foreach (var path in paths)
        {
            var material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material != null)
            {
                materials.Add(material);
            }
        }

        return materials;
    }

    private static List<Material> CollectAssignedMaterialsFromSelectedRenderers()
    {
        var result = new List<Material>();
        var seen = new HashSet<Material>();
        var renderers = CollectSelectedRenderers();
        foreach (var renderer in renderers)
        {
            var slots = renderer.sharedMaterials;
            for (var i = 0; i < slots.Length; i++)
            {
                var material = slots[i];
                if (material == null || material.name.StartsWith("ElementPreview_"))
                {
                    continue;
                }

                if (seen.Add(material))
                {
                    result.Add(material);
                }
            }
        }

        return result;
    }

    private static List<Material> CollectSelectedMaterials()
    {
        var result = new List<Material>();
        var seen = new HashSet<Material>();
        foreach (var obj in Selection.objects)
        {
            var material = obj as Material;
            if (material == null || material.name.StartsWith("ElementPreview_"))
            {
                continue;
            }

            if (seen.Add(material))
            {
                result.Add(material);
            }
        }

        return result;
    }

    private static List<Renderer> CollectSelectedRenderers()
    {
        var result = new List<Renderer>();
        var seen = new HashSet<Renderer>();
        foreach (var go in Selection.gameObjects)
        {
            if (go == null)
            {
                continue;
            }

            foreach (var renderer in go.GetComponentsInChildren<Renderer>(true))
            {
                if (renderer != null && seen.Add(renderer))
                {
                    result.Add(renderer);
                }
            }
        }

        return result;
    }

    private static int GetMaxMaterialSlotCount(List<Renderer> renderers)
    {
        var max = 0;
        foreach (var renderer in renderers)
        {
            if (renderer != null && renderer.sharedMaterials.Length > max)
            {
                max = renderer.sharedMaterials.Length;
            }
        }

        return max;
    }

    private static Material GetPreviewMaterial(int index)
    {
        EnsurePreviewFolder();

        var path = PreviewFolder + "/ElementPreview_" + index.ToString("00") + ".mat";
        var material = AssetDatabase.LoadAssetAtPath<Material>(path);
        if (material != null)
        {
            return material;
        }

        material = CreatePreviewMaterial("ElementPreview_" + index.ToString("00"), PreviewColors[index % PreviewColors.Length]);
        AssetDatabase.CreateAsset(material, path);
        return material;
    }

    private static Material GetMutedPreviewMaterial()
    {
        EnsurePreviewFolder();

        var path = PreviewFolder + "/ElementPreview_Muted.mat";
        var material = AssetDatabase.LoadAssetAtPath<Material>(path);
        if (material != null)
        {
            return material;
        }

        material = CreatePreviewMaterial("ElementPreview_Muted", new Color(0.18f, 0.18f, 0.18f));
        AssetDatabase.CreateAsset(material, path);
        return material;
    }

    private static Material CreatePreviewMaterial(string name, Color color)
    {
        var shader = Shader.Find("Universal Render Pipeline/Lit");
        if (shader == null)
        {
            shader = Shader.Find("Standard");
        }

        var material = new Material(shader);
        material.name = name;
        if (material.HasProperty("_BaseColor"))
        {
            material.SetColor("_BaseColor", color);
        }

        if (material.HasProperty("_Color"))
        {
            material.SetColor("_Color", color);
        }

        return material;
    }

    private static void EnsurePreviewFolder()
    {
        if (AssetDatabase.IsValidFolder(PreviewFolder))
        {
            return;
        }

        if (!AssetDatabase.IsValidFolder("Assets/Editor"))
        {
            AssetDatabase.CreateFolder("Assets", "Editor");
        }

        if (!AssetDatabase.IsValidFolder("Assets/Editor/AssetTools"))
        {
            AssetDatabase.CreateFolder("Assets/Editor", "AssetTools");
        }

        AssetDatabase.CreateFolder("Assets/Editor/AssetTools", "MaxSubMaterialPreview");
    }

    private static string NormalizeToAssetPath(string rawPath)
    {
        if (string.IsNullOrEmpty(rawPath))
        {
            return null;
        }

        var path = rawPath.Trim().Trim('"').Replace("\\", "/");
        if (path.StartsWith("Assets", System.StringComparison.OrdinalIgnoreCase))
        {
            return "Assets" + path.Substring("Assets".Length);
        }

        var assetsIndex = path.IndexOf("/Assets/", System.StringComparison.OrdinalIgnoreCase);
        if (assetsIndex >= 0)
        {
            return "Assets" + path.Substring(assetsIndex + "/Assets".Length);
        }

        var dataPath = Application.dataPath.Replace("\\", "/");
        if (path.StartsWith(dataPath, System.StringComparison.OrdinalIgnoreCase))
        {
            return "Assets" + path.Substring(dataPath.Length);
        }

        return null;
    }

    private static string GetHierarchyPath(Transform transform)
    {
        if (transform == null)
        {
            return string.Empty;
        }

        var path = transform.name;
        while (transform.parent != null)
        {
            transform = transform.parent;
            path = transform.name + "/" + path;
        }

        return path;
    }
}

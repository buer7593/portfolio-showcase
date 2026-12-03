using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

// Shadow 代理网格合并工具。
// 默认生成新合并节点并禁用原 Renderer，不删除原物体，方便对比和回滚。
public sealed class ShadowProxyMeshCombiner : EditorWindow
{
    private sealed class SourceRenderer
    {
        public MeshFilter MeshFilter;
        public MeshRenderer Renderer;
        public Mesh Mesh;
        public Material[] Materials;
        public int TriangleCount;
    }

    private sealed class PreviewStats
    {
        public int SourceRendererCount;
        public int ActiveSourceRendererCount;
        public int DisabledOrInactiveCount;
        public int UnsupportedCount;
        public int UnreadableMeshCount;
        public int MaterialCount;
        public int MeshCount;
        public int TriangleCount;
        public int ShadowOnlyCount;
        public int ShadowOnCount;
        public int ShadowTwoSidedCount;
        public int ShadowOffCount;
        public readonly List<string> UnsupportedSamples = new List<string>();
    }

    private sealed class ReadableImporterState
    {
        public string AssetPath;
        public bool OriginalReadable;
        public bool Changed;
    }

    private const string WindowTitle = "Shadow代理网格合并";
    private const string MenuPath = "Tools/Xx工具箱/Shadow代理网格合并";
    private const string CombinedObjectName = "shadow_combined";
    private const string LegacyGeneratedFolderName = "Generated/ShadowProxy";
    private const string BattleMapRoot = "Assets/Res/Art/Maps/BattleMap/";
    private const string ModelsFolderName = "Models";

    private readonly List<GameObject> targetRoots = new List<GameObject>();
    private PreviewStats lastStats;
    private Vector2 scroll;
    private string status = "选择要合并的 GameObject 集合或父节点，然后点击“使用当前选中集合”。";
    private MessageType statusType = MessageType.Info;

    [MenuItem(MenuPath)]
    public static void Open()
    {
        var window = GetWindow<ShadowProxyMeshCombiner>(WindowTitle);
        window.minSize = new Vector2(680f, 480f);
        window.Show();
    }

    private void OnEnable()
    {
        if (targetRoots.Count == 0)
        {
            SetTargetRootsFromSelection(false);
        }
    }

    private void OnGUI()
    {
        DrawToolbar();
        EditorGUILayout.Space(8f);
        DrawTargetInfo();
        EditorGUILayout.Space(8f);
        DrawPreview();
    }

    private void DrawToolbar()
    {
        using (new EditorGUILayout.HorizontalScope(EditorStyles.toolbar))
        {
            if (GUILayout.Button("使用当前选中集合", EditorStyles.toolbarButton, GUILayout.Width(150f)))
            {
                if (!SetTargetRootsFromSelection(true))
                {
                    return;
                }

                RefreshPreview();
                SetStatus($"已使用当前选中集合：{targetRoots.Count} 个根对象。", MessageType.Info);
            }

            using (new EditorGUI.DisabledScope(targetRoots.Count == 0))
            {
                if (GUILayout.Button("预览统计", EditorStyles.toolbarButton, GUILayout.Width(90f)))
                {
                    RefreshPreview();
                }

                if (GUILayout.Button("生成合并代理", EditorStyles.toolbarButton, GUILayout.Width(120f)))
                {
                    GenerateCombinedProxy();
                }

                if (GUILayout.Button("恢复原始代理", EditorStyles.toolbarButton, GUILayout.Width(120f)))
                {
                    RestoreOriginalProxies();
                }
            }
        }
    }

    private void DrawTargetInfo()
    {
        EditorGUILayout.LabelField("选中根数量", targetRoots.Count.ToString());
        EditorGUILayout.LabelField("共同父节点", GetCombineParentLabel());
        EditorGUILayout.LabelField("当前场景", SceneManager.GetActiveScene().path);
        DrawOutputFolderInfo();

        if (!string.IsNullOrEmpty(status))
        {
            EditorGUILayout.HelpBox(status, statusType);
        }
    }

    private void DrawOutputFolderInfo()
    {
        if (targetRoots.Count == 0)
        {
            EditorGUILayout.LabelField("输出目录", "未识别");
            return;
        }

        if (TryGetOutputFolder(targetRoots, out var outputFolder, out var error))
        {
            EditorGUILayout.LabelField("输出目录", outputFolder);
        }
        else
        {
            EditorGUILayout.LabelField("输出目录", "未识别");
            EditorGUILayout.HelpBox(error, MessageType.Warning);
        }
    }

    private void DrawPreview()
    {
        scroll = EditorGUILayout.BeginScrollView(scroll);

        if (lastStats == null)
        {
            EditorGUILayout.HelpBox("点击“预览统计”查看 shadow 代理数量、材质和三角面。", MessageType.Info);
            EditorGUILayout.EndScrollView();
            return;
        }

        EditorGUILayout.LabelField("预览统计", EditorStyles.boldLabel);
        EditorGUILayout.LabelField("可识别 MeshRenderer", lastStats.SourceRendererCount.ToString());
        EditorGUILayout.LabelField("当前会参与合并", lastStats.ActiveSourceRendererCount.ToString());
        EditorGUILayout.LabelField("禁用或未激活跳过", lastStats.DisabledOrInactiveCount.ToString());
        EditorGUILayout.LabelField("不支持对象", lastStats.UnsupportedCount.ToString());
        EditorGUILayout.LabelField("不可读 Mesh", lastStats.UnreadableMeshCount.ToString());
        EditorGUILayout.LabelField("Mesh 数", lastStats.MeshCount.ToString());
        EditorGUILayout.LabelField("材质数", lastStats.MaterialCount.ToString());
        EditorGUILayout.LabelField("三角面数", lastStats.TriangleCount.ToString());
        EditorGUILayout.Space(4f);
        EditorGUILayout.LabelField("ShadowCastingMode", EditorStyles.boldLabel);
        EditorGUILayout.LabelField("ShadowsOnly", lastStats.ShadowOnlyCount.ToString());
        EditorGUILayout.LabelField("On", lastStats.ShadowOnCount.ToString());
        EditorGUILayout.LabelField("TwoSided", lastStats.ShadowTwoSidedCount.ToString());
        EditorGUILayout.LabelField("Off", lastStats.ShadowOffCount.ToString());

        if (lastStats.UnsupportedSamples.Count > 0)
        {
            EditorGUILayout.Space(8f);
            EditorGUILayout.LabelField("不支持样例", EditorStyles.boldLabel);
            foreach (var sample in lastStats.UnsupportedSamples)
            {
                EditorGUILayout.LabelField(sample, EditorStyles.wordWrappedMiniLabel);
            }
        }

        EditorGUILayout.Space(8f);
        EditorGUILayout.HelpBox("合并主要减少 Shadow casters、Batches 和 Renderer 数量，不会直接减少 Tris。若单个大 Bounds 让阴影剔除变差，可以恢复后改用分块合并方案。", MessageType.Info);
        EditorGUILayout.EndScrollView();
    }

    private void RefreshPreview()
    {
        if (targetRoots.Count == 0)
        {
            lastStats = null;
            SetStatus("请先选择要合并的 GameObject 或父节点。", MessageType.Warning);
            return;
        }

        var sources = CollectSources(targetRoots, out lastStats);
        SetStatus($"预览完成：选中根 {targetRoots.Count} 个，可识别 {lastStats.SourceRendererCount} 个 Renderer，当前会合并 {sources.Count} 个。", MessageType.Info);
    }

    private void GenerateCombinedProxy()
    {
        if (targetRoots.Count == 0)
        {
            SetStatus("请先选择要合并的 GameObject 或父节点。", MessageType.Warning);
            return;
        }

        var combineParent = GetCommonParent(targetRoots);
        if (FindCombinedChild(combineParent) != null)
        {
            SetStatus("已存在 shadow_combined。请先恢复原始代理，再重新生成。", MessageType.Warning);
            EditorUtility.DisplayDialog(WindowTitle, "已存在 shadow_combined。\n请先点击“恢复原始代理”，再重新生成。", "知道了");
            return;
        }

        var scene = GetTargetScene(targetRoots);
        if (!scene.IsValid() || string.IsNullOrEmpty(scene.path))
        {
            SetStatus("当前场景尚未保存，无法命名合并产物或安全清理旧产物。请先保存场景。", MessageType.Error);
            return;
        }

        var sources = CollectSources(targetRoots, out lastStats);
        if (sources.Count == 0)
        {
            SetStatus("没有可合并的 active + enabled MeshRenderer。", MessageType.Warning);
            return;
        }

        var readableStates = new List<ReadableImporterState>();
        var changedReadableCount = 0;
        try
        {
            changedReadableCount = MakeUnreadableMeshesTemporarilyReadable(sources, readableStates);
            if (readableStates.Count > 0)
            {
                sources = CollectSources(targetRoots, out lastStats);
            }

            if (!TryGetOutputFolder(targetRoots, out var outputFolder, out var outputError))
            {
                SetStatus($"生成失败：{outputError}", MessageType.Error);
                return;
            }

            EnsureAssetFolder(outputFolder);
            var cleanedLegacyCount = CleanupLegacyOutputs(scene, outputFolder);
            var meshPath = AssetDatabase.GenerateUniqueAssetPath($"{outputFolder}/{scene.name}_shadow_combined.asset");
            var manifestPath = AssetDatabase.GenerateUniqueAssetPath($"{outputFolder}/{scene.name}_shadow_combined_manifest.txt");

            var combinedMesh = BuildCombinedMesh(combineParent, sources, out var combinedMaterials);
            AssetDatabase.CreateAsset(combinedMesh, meshPath);
            WriteManifest(manifestPath, targetRoots, sources);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            var combinedGo = new GameObject(CombinedObjectName);
            Undo.RegisterCreatedObjectUndo(combinedGo, "Create shadow combined");
            combinedGo.layer = targetRoots[0].layer;
            combinedGo.isStatic = targetRoots[0].isStatic;
            GameObjectUtility.SetStaticEditorFlags(combinedGo, GameObjectUtility.GetStaticEditorFlags(targetRoots[0]));
            combinedGo.transform.SetParent(combineParent, false);
            combinedGo.transform.localPosition = Vector3.zero;
            combinedGo.transform.localRotation = Quaternion.identity;
            combinedGo.transform.localScale = Vector3.one;

            var meshFilter = Undo.AddComponent<MeshFilter>(combinedGo);
            meshFilter.sharedMesh = combinedMesh;

            var meshRenderer = Undo.AddComponent<MeshRenderer>(combinedGo);
            meshRenderer.sharedMaterials = combinedMaterials.ToArray();
            meshRenderer.shadowCastingMode = ShadowCastingMode.ShadowsOnly;
            meshRenderer.receiveShadows = false;

            foreach (var source in sources)
            {
                Undo.RecordObject(source.Renderer, "Disable original shadow proxy renderer");
                source.Renderer.enabled = false;
                EditorUtility.SetDirty(source.Renderer);
            }

            EditorSceneManager.MarkSceneDirty(scene);
            Selection.activeGameObject = combinedGo;
            RefreshPreview();
            var readableMessage = changedReadableCount > 0 ? $"，临时开启并恢复 {changedReadableCount} 个模型 Read/Write" : string.Empty;
            var cleanupMessage = cleanedLegacyCount > 0 ? $"，清理旧目录误产物 {cleanedLegacyCount} 个" : string.Empty;
            SetStatus($"已生成 {CombinedObjectName}：{meshPath}{readableMessage}{cleanupMessage}", MessageType.Info);
        }
        catch (Exception ex)
        {
            SetStatus($"生成失败：{ex.Message}", MessageType.Error);
            Debug.LogException(ex);
        }
        finally
        {
            RestoreReadableImporterStates(readableStates);
        }
    }

    private void RestoreOriginalProxies()
    {
        if (targetRoots.Count == 0)
        {
            SetStatus("请先选择要恢复的 GameObject 或父节点。", MessageType.Warning);
            return;
        }

        var scene = GetTargetScene(targetRoots);
        var restoredCount = 0;
        var manifestPath = string.IsNullOrEmpty(scene.path) ? string.Empty : FindLatestManifestPath(scene, targetRoots);

        if (!string.IsNullOrEmpty(manifestPath))
        {
            restoredCount = RestoreFromManifest(manifestPath);
        }
        else
        {
            var enableAll = EditorUtility.DisplayDialog(
                WindowTitle,
                "未找到恢复清单。\n是否启用目标节点下所有非 shadow_combined 的 MeshRenderer？",
                "启用",
                "取消");

            if (!enableAll)
            {
                SetStatus("已取消恢复。", MessageType.Warning);
                return;
            }

            var sources = CollectAllEligibleSources(targetRoots);
            foreach (var source in sources)
            {
                Undo.RecordObject(source.Renderer, "Restore shadow proxy renderer");
                source.Renderer.enabled = true;
                EditorUtility.SetDirty(source.Renderer);
                restoredCount++;
            }
        }

        var combinedChild = FindCombinedChild(GetCommonParent(targetRoots));
        if (combinedChild != null)
        {
            Undo.DestroyObjectImmediate(combinedChild);
        }

        EditorSceneManager.MarkSceneDirty(scene);
        RefreshPreview();
        SetStatus($"恢复完成：已恢复 {restoredCount} 个原始 Renderer。", MessageType.Info);
    }

    private bool SetTargetRootsFromSelection(bool showWarning)
    {
        var roots = NormalizeSelectionRoots(Selection.gameObjects);
        if (roots.Count == 0)
        {
            if (showWarning)
            {
                SetStatus("当前没有选中 GameObject。", MessageType.Warning);
            }

            return false;
        }

        targetRoots.Clear();
        targetRoots.AddRange(roots);
        return true;
    }

    private static List<GameObject> NormalizeSelectionRoots(GameObject[] selection)
    {
        var result = new List<GameObject>();
        if (selection == null || selection.Length == 0)
        {
            return result;
        }

        foreach (var go in selection)
        {
            if (go == null || IsInCombinedSubtree(go.transform))
            {
                continue;
            }

            var hasSelectedAncestor = false;
            var current = go.transform.parent;
            while (current != null)
            {
                foreach (var selected in selection)
                {
                    if (selected != null && selected.transform == current)
                    {
                        hasSelectedAncestor = true;
                        break;
                    }
                }

                if (hasSelectedAncestor)
                {
                    break;
                }

                current = current.parent;
            }

            if (!hasSelectedAncestor && !result.Contains(go))
            {
                result.Add(go);
            }
        }

        result.Sort((a, b) => string.Compare(GetHierarchyPath(a.transform), GetHierarchyPath(b.transform), StringComparison.Ordinal));
        return result;
    }

    private static Scene GetTargetScene(List<GameObject> roots)
    {
        if (roots == null || roots.Count == 0 || roots[0] == null)
        {
            return default;
        }

        var scene = roots[0].scene;
        foreach (var root in roots)
        {
            if (root == null || root.scene != scene)
            {
                return default;
            }
        }

        return scene;
    }

    private static Transform GetCommonParent(List<GameObject> roots)
    {
        if (roots == null || roots.Count == 0)
        {
            return null;
        }

        var parent = roots[0] == null ? null : roots[0].transform.parent;
        while (parent != null)
        {
            var containsAll = true;
            foreach (var root in roots)
            {
                if (root == null || !IsDescendantOf(root.transform, parent))
                {
                    containsAll = false;
                    break;
                }
            }

            if (containsAll)
            {
                return parent;
            }

            parent = parent.parent;
        }

        return null;
    }

    private string GetCombineParentLabel()
    {
        if (targetRoots.Count == 0)
        {
            return "未选择";
        }

        var parent = GetCommonParent(targetRoots);
        return parent == null ? "场景根节点" : GetHierarchyPath(parent);
    }

    private static bool IsDescendantOf(Transform child, Transform ancestor)
    {
        var current = child;
        while (current != null)
        {
            if (current == ancestor)
            {
                return true;
            }

            current = current.parent;
        }

        return false;
    }

    private static string GetRootSetId(List<GameObject> roots)
    {
        var ids = new List<string>();
        foreach (var root in roots)
        {
            if (root != null)
            {
                ids.Add(GlobalObjectId.GetGlobalObjectIdSlow(root).ToString());
            }
        }

        ids.Sort(StringComparer.Ordinal);
        return string.Join("|", ids.ToArray());
    }

    private static List<SourceRenderer> CollectSources(List<GameObject> roots, out PreviewStats stats)
    {
        stats = new PreviewStats();
        var result = new List<SourceRenderer>();
        var visited = new HashSet<MeshRenderer>();
        var uniqueMaterials = new HashSet<Material>();
        var uniqueMeshes = new HashSet<Mesh>();
        foreach (var root in roots)
        {
            AddSources(root, stats, result, visited, uniqueMaterials, uniqueMeshes);
        }

        stats.MeshCount = uniqueMeshes.Count;
        stats.MaterialCount = uniqueMaterials.Count;
        return result;
    }

    private static void AddSources(
        GameObject root,
        PreviewStats stats,
        List<SourceRenderer> result,
        HashSet<MeshRenderer> visited,
        HashSet<Material> uniqueMaterials,
        HashSet<Mesh> uniqueMeshes)
    {
        var renderers = root.GetComponentsInChildren<MeshRenderer>(true);

        foreach (var renderer in renderers)
        {
            if (renderer == null || !visited.Add(renderer) || IsInCombinedSubtree(renderer.transform))
            {
                continue;
            }

            var meshFilter = renderer.GetComponent<MeshFilter>();
            if (meshFilter == null || meshFilter.sharedMesh == null)
            {
                AddUnsupported(stats, renderer.transform, "缺少 MeshFilter 或 Mesh");
                continue;
            }

            var mesh = meshFilter.sharedMesh;
            var materials = renderer.sharedMaterials;
            if (!mesh.isReadable)
            {
                stats.UnreadableMeshCount++;
            }

            if (materials == null || materials.Length == 0 || !HasAnyValidMaterial(materials))
            {
                AddUnsupported(stats, renderer.transform, "缺少材质");
                continue;
            }

            if (!HasAnyRenderableSubMesh(mesh, materials))
            {
                AddUnsupported(stats, renderer.transform, "没有可渲染 SubMesh");
                continue;
            }

            var triangleCount = CountRenderableTriangles(mesh, materials);
            stats.SourceRendererCount++;
            stats.TriangleCount += triangleCount;
            uniqueMeshes.Add(mesh);
            AddMaterials(uniqueMaterials, materials);
            AddShadowMode(stats, renderer.shadowCastingMode);

            var source = new SourceRenderer
            {
                MeshFilter = meshFilter,
                Renderer = renderer,
                Mesh = mesh,
                Materials = materials,
                TriangleCount = triangleCount
            };

            if (renderer.enabled && renderer.gameObject.activeInHierarchy)
            {
                stats.ActiveSourceRendererCount++;
                result.Add(source);
            }
            else
            {
                stats.DisabledOrInactiveCount++;
            }
        }

    }

    private static List<SourceRenderer> CollectAllEligibleSources(List<GameObject> roots)
    {
        var activeSources = CollectSources(roots, out _);
        var allSources = new List<SourceRenderer>(activeSources);
        var visited = new HashSet<MeshRenderer>();
        foreach (var source in activeSources)
        {
            visited.Add(source.Renderer);
        }

        foreach (var root in roots)
        {
            var renderers = root.GetComponentsInChildren<MeshRenderer>(true);
            foreach (var renderer in renderers)
            {
                if (renderer == null || !visited.Add(renderer) || IsInCombinedSubtree(renderer.transform) || renderer.enabled)
                {
                    continue;
                }

                var meshFilter = renderer.GetComponent<MeshFilter>();
                if (meshFilter == null || meshFilter.sharedMesh == null)
                {
                    continue;
                }

                var materials = renderer.sharedMaterials;
                if (materials == null || materials.Length == 0 || !HasAnyValidMaterial(materials))
                {
                    continue;
                }

                allSources.Add(new SourceRenderer
                {
                    MeshFilter = meshFilter,
                    Renderer = renderer,
                    Mesh = meshFilter.sharedMesh,
                    Materials = materials,
                    TriangleCount = CountRenderableTriangles(meshFilter.sharedMesh, materials)
                });
            }
        }

        return allSources;
    }

    private static Mesh BuildCombinedMesh(Transform root, List<SourceRenderer> sources, out List<Material> materials)
    {
        var materialOrder = new List<Material>();
        var combineByMaterial = new Dictionary<Material, List<CombineInstance>>();
        var rootWorldToLocal = root == null ? Matrix4x4.identity : root.worldToLocalMatrix;

        foreach (var source in sources)
        {
            if (!source.Mesh.isReadable)
            {
                var assetPath = AssetDatabase.GetAssetPath(source.Mesh);
                throw new InvalidOperationException($"Mesh 仍不可读，无法合并：{GetHierarchyPath(source.Renderer.transform)}，资源：{assetPath}。工具已尝试临时开启 Read/Write，请检查该资源是否可由 ModelImporter 重新导入。");
            }

            var subMeshCount = Mathf.Min(source.Mesh.subMeshCount, source.Materials.Length);
            for (var subMeshIndex = 0; subMeshIndex < subMeshCount; subMeshIndex++)
            {
                var material = source.Materials[subMeshIndex];
                if (material == null || source.Mesh.GetIndexCount(subMeshIndex) == 0)
                {
                    continue;
                }

                if (!combineByMaterial.TryGetValue(material, out var combineInstances))
                {
                    combineInstances = new List<CombineInstance>();
                    combineByMaterial.Add(material, combineInstances);
                    materialOrder.Add(material);
                }

                combineInstances.Add(new CombineInstance
                {
                    mesh = source.Mesh,
                    subMeshIndex = subMeshIndex,
                    transform = rootWorldToLocal * source.MeshFilter.transform.localToWorldMatrix
                });
            }
        }

        var finalCombine = new List<CombineInstance>();
        var temporaryMeshes = new List<Mesh>();

        foreach (var material in materialOrder)
        {
            var tempMesh = new Mesh
            {
                name = $"{CombinedObjectName}_{material.name}",
                indexFormat = IndexFormat.UInt32
            };
            tempMesh.CombineMeshes(combineByMaterial[material].ToArray(), true, true, false);
            temporaryMeshes.Add(tempMesh);
            finalCombine.Add(new CombineInstance
            {
                mesh = tempMesh,
                subMeshIndex = 0,
                transform = Matrix4x4.identity
            });
        }

        var combinedMesh = new Mesh
        {
            name = CombinedObjectName,
            indexFormat = IndexFormat.UInt32
        };
        combinedMesh.CombineMeshes(finalCombine.ToArray(), false, false, false);
        combinedMesh.RecalculateBounds();

        foreach (var tempMesh in temporaryMeshes)
        {
            DestroyImmediate(tempMesh);
        }

        materials = materialOrder;
        return combinedMesh;
    }

    private static int MakeUnreadableMeshesTemporarilyReadable(List<SourceRenderer> sources, List<ReadableImporterState> states)
    {
        var changedCount = 0;
        var visitedPaths = new HashSet<string>();

        foreach (var source in sources)
        {
            if (source.Mesh == null || source.Mesh.isReadable)
            {
                continue;
            }

            var assetPath = AssetDatabase.GetAssetPath(source.Mesh);
            if (string.IsNullOrEmpty(assetPath))
            {
                throw new InvalidOperationException($"Mesh 不可读且找不到资产路径：{GetHierarchyPath(source.Renderer.transform)}。");
            }

            if (!visitedPaths.Add(assetPath))
            {
                continue;
            }

            var importer = AssetImporter.GetAtPath(assetPath) as ModelImporter;
            if (importer == null)
            {
                throw new InvalidOperationException($"Mesh 不可读且无法通过 ModelImporter 临时开启 Read/Write：{GetHierarchyPath(source.Renderer.transform)}，资源：{assetPath}。");
            }

            var state = new ReadableImporterState
            {
                AssetPath = assetPath,
                OriginalReadable = importer.isReadable,
                Changed = false
            };
            states.Add(state);

            if (!importer.isReadable)
            {
                importer.isReadable = true;
                importer.SaveAndReimport();
                state.Changed = true;
                changedCount++;
            }
            else
            {
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            }
        }

        return changedCount;
    }

    private static void RestoreReadableImporterStates(List<ReadableImporterState> states)
    {
        foreach (var state in states)
        {
            if (!state.Changed)
            {
                continue;
            }

            try
            {
                var importer = AssetImporter.GetAtPath(state.AssetPath) as ModelImporter;
                if (importer == null)
                {
                    Debug.LogWarning($"Shadow代理网格合并：无法恢复 Read/Write，找不到 ModelImporter：{state.AssetPath}");
                    continue;
                }

                if (importer.isReadable == state.OriginalReadable)
                {
                    continue;
                }

                importer.isReadable = state.OriginalReadable;
                importer.SaveAndReimport();
            }
            catch (Exception ex)
            {
                Debug.LogError($"Shadow代理网格合并：恢复 Read/Write 失败：{state.AssetPath}\n{ex}");
            }
        }
    }

    private static void WriteManifest(string manifestAssetPath, List<GameObject> roots, List<SourceRenderer> sources)
    {
        var rootSetId = GetRootSetId(roots);
        var lines = new List<string>
        {
            "# ShadowProxyMeshCombiner manifest",
            $"# RootSetGlobalObjectIds\t{rootSetId}",
            "# GlobalObjectId\tenabled\thierarchyPath"
        };

        foreach (var source in sources)
        {
            var id = GlobalObjectId.GetGlobalObjectIdSlow(source.Renderer);
            lines.Add($"{id}\t{source.Renderer.enabled}\t{GetHierarchyPath(source.Renderer.transform)}");
        }

        var fullPath = AssetPathToFullPath(manifestAssetPath);
        File.WriteAllLines(fullPath, lines, new UTF8Encoding(false));
        AssetDatabase.ImportAsset(manifestAssetPath);
    }

    private static int RestoreFromManifest(string manifestAssetPath)
    {
        var fullPath = AssetPathToFullPath(manifestAssetPath);
        if (!File.Exists(fullPath))
        {
            return 0;
        }

        var restoredCount = 0;
        foreach (var line in File.ReadAllLines(fullPath, Encoding.UTF8))
        {
            if (string.IsNullOrWhiteSpace(line) || line.StartsWith("#", StringComparison.Ordinal))
            {
                continue;
            }

            var parts = line.Split('\t');
            if (parts.Length < 2)
            {
                continue;
            }

            if (!GlobalObjectId.TryParse(parts[0], out var id))
            {
                continue;
            }

            var renderer = GlobalObjectId.GlobalObjectIdentifierToObjectSlow(id) as Renderer;
            if (renderer == null)
            {
                continue;
            }

            var enabled = bool.TryParse(parts[1], out var parsedEnabled) && parsedEnabled;
            Undo.RecordObject(renderer, "Restore shadow proxy renderer");
            renderer.enabled = enabled;
            EditorUtility.SetDirty(renderer);
            restoredCount++;
        }

        return restoredCount;
    }

    private static string FindLatestManifestPath(Scene scene, List<GameObject> roots)
    {
        if (roots == null || roots.Count == 0 || !TryGetOutputFolder(roots, out var outputFolder, out _))
        {
            return string.Empty;
        }

        if (!AssetDatabase.IsValidFolder(outputFolder))
        {
            return string.Empty;
        }

        var guids = AssetDatabase.FindAssets($"{scene.name}_shadow_combined_manifest t:TextAsset", new[] { outputFolder });
        if (guids.Length == 0)
        {
            return string.Empty;
        }

        var latestPath = string.Empty;
        var latestWriteTime = DateTime.MinValue;
        var rootSetId = GetRootSetId(roots);
        foreach (var guid in guids)
        {
            var assetPath = AssetDatabase.GUIDToAssetPath(guid);
            var fullPath = AssetPathToFullPath(assetPath);
            if (!File.Exists(fullPath))
            {
                continue;
            }

            if (!ManifestMatchesRootSet(fullPath, rootSetId))
            {
                continue;
            }

            var writeTime = File.GetLastWriteTimeUtc(fullPath);
            if (writeTime <= latestWriteTime)
            {
                continue;
            }

            latestWriteTime = writeTime;
            latestPath = assetPath;
        }

        return latestPath;
    }

    private static bool ManifestMatchesRootSet(string fullPath, string rootSetId)
    {
        foreach (var line in File.ReadLines(fullPath, Encoding.UTF8))
        {
            if (line.StartsWith("# RootSetGlobalObjectIds\t", StringComparison.Ordinal))
            {
                return string.Equals(line.Substring("# RootSetGlobalObjectIds\t".Length), rootSetId, StringComparison.Ordinal);
            }
        }

        return false;
    }

    private static GameObject FindCombinedChild(Transform parent)
    {
        if (parent == null)
        {
            return null;
        }

        for (var i = 0; i < parent.childCount; i++)
        {
            var child = parent.GetChild(i);
            if (child.name == CombinedObjectName)
            {
                return child.gameObject;
            }
        }

        return null;
    }

    private static bool IsInCombinedSubtree(Transform transform)
    {
        var current = transform;
        while (current != null)
        {
            if (current.name == CombinedObjectName)
            {
                return true;
            }

            current = current.parent;
        }

        return false;
    }

    private static bool HasAnyValidMaterial(Material[] materials)
    {
        foreach (var material in materials)
        {
            if (material != null)
            {
                return true;
            }
        }

        return false;
    }

    private static bool HasAnyRenderableSubMesh(Mesh mesh, Material[] materials)
    {
        var subMeshCount = Mathf.Min(mesh.subMeshCount, materials.Length);
        for (var i = 0; i < subMeshCount; i++)
        {
            if (materials[i] != null && mesh.GetIndexCount(i) > 0)
            {
                return true;
            }
        }

        return false;
    }

    private static int CountRenderableTriangles(Mesh mesh, Material[] materials)
    {
        var triangleCount = 0;
        var subMeshCount = Mathf.Min(mesh.subMeshCount, materials.Length);
        for (var i = 0; i < subMeshCount; i++)
        {
            if (materials[i] == null)
            {
                continue;
            }

            triangleCount += (int)(mesh.GetIndexCount(i) / 3);
        }

        return triangleCount;
    }

    private static void AddMaterials(HashSet<Material> uniqueMaterials, Material[] materials)
    {
        foreach (var material in materials)
        {
            if (material != null)
            {
                uniqueMaterials.Add(material);
            }
        }
    }

    private static void AddShadowMode(PreviewStats stats, ShadowCastingMode mode)
    {
        switch (mode)
        {
            case ShadowCastingMode.ShadowsOnly:
                stats.ShadowOnlyCount++;
                break;
            case ShadowCastingMode.On:
                stats.ShadowOnCount++;
                break;
            case ShadowCastingMode.TwoSided:
                stats.ShadowTwoSidedCount++;
                break;
            case ShadowCastingMode.Off:
                stats.ShadowOffCount++;
                break;
        }
    }

    private static void AddUnsupported(PreviewStats stats, Transform transform, string reason)
    {
        stats.UnsupportedCount++;
        if (stats.UnsupportedSamples.Count < 8)
        {
            stats.UnsupportedSamples.Add($"{reason}：{GetHierarchyPath(transform)}");
        }
    }

    private static bool TryGetOutputFolder(List<GameObject> roots, out string outputFolder, out string error)
    {
        outputFolder = string.Empty;
        error = string.Empty;

        if (roots == null || roots.Count == 0)
        {
            error = "请先选择要合并的 GameObject 集合或父节点。";
            return false;
        }

        var scene = GetTargetScene(roots);
        if (TryGetOutputFolderFromScene(scene, out outputFolder))
        {
            return true;
        }

        var sources = CollectAllEligibleSources(roots);
        return TryGetOutputFolder(sources, out outputFolder, out error);
    }

    private static bool TryGetOutputFolder(List<SourceRenderer> sources, out string outputFolder, out string error)
    {
        outputFolder = string.Empty;
        error = string.Empty;

        var outputFolders = new HashSet<string>();
        var invalidSamples = new List<string>();

        foreach (var source in sources)
        {
            if (source.Mesh == null)
            {
                continue;
            }

            var assetPath = AssetDatabase.GetAssetPath(source.Mesh).Replace("\\", "/");
            if (string.IsNullOrEmpty(assetPath))
            {
                invalidSamples.Add($"{GetHierarchyPath(source.Renderer.transform)}：找不到 Mesh 资产路径");
                continue;
            }

            if (TryGetOutputFolderFromMeshAsset(assetPath, out var folder))
            {
                outputFolders.Add(folder);
            }
            else if (!IsAllowedSharedMeshAsset(assetPath))
            {
                invalidSamples.Add($"{GetHierarchyPath(source.Renderer.transform)}：{assetPath}");
            }
        }

        if (invalidSamples.Count > 0)
        {
            error = "无法从当前场景名或源 Mesh 推导资源输出目录。合并产物必须直接落到 Assets/Res/Art/Maps/BattleMap/<SceneName>/Models/。\n" + string.Join("\n", invalidSamples.ToArray());
            return false;
        }

        if (outputFolders.Count == 1)
        {
            foreach (var folder in outputFolders)
            {
                outputFolder = folder;
                return true;
            }
        }

        if (outputFolders.Count > 1)
        {
            error = "shadow 代理来自多个 BattleMap/Models 资源目录，请先统一资源来源：\n" + string.Join("\n", outputFolders);
            return false;
        }

        error = "没有可用于推导输出目录的 Mesh 资源。";

        return false;
    }

    private static bool TryGetOutputFolderFromScene(Scene scene, out string outputFolder)
    {
        outputFolder = string.Empty;

        if (!scene.IsValid() || string.IsNullOrEmpty(scene.name))
        {
            return false;
        }

        var candidate = $"{BattleMapRoot}{scene.name}/{ModelsFolderName}";
        if (!AssetDatabase.IsValidFolder(candidate))
        {
            return false;
        }

        outputFolder = candidate;
        return true;
    }

    private static bool IsAllowedSharedMeshAsset(string assetPath)
    {
        return assetPath.StartsWith("Assets/Res/Art/Maps/Common/", StringComparison.OrdinalIgnoreCase);
    }

    private static bool TryGetOutputFolderFromMeshAsset(string assetPath, out string outputFolder)
    {
        outputFolder = string.Empty;

        if (!assetPath.StartsWith(BattleMapRoot, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        var modelsSegment = $"/{ModelsFolderName}/";
        var modelsIndex = assetPath.IndexOf(modelsSegment, StringComparison.OrdinalIgnoreCase);
        if (modelsIndex < 0)
        {
            return false;
        }

        var modelsFolder = assetPath.Substring(0, modelsIndex + modelsSegment.Length - 1);
        if (modelsFolder.IndexOf("/ArtEx/ModuleScenes/", StringComparison.OrdinalIgnoreCase) >= 0)
        {
            return false;
        }

        outputFolder = modelsFolder;
        return true;
    }

    private static string GetLegacySceneOutputFolder(Scene scene)
    {
        var sceneFolder = Path.GetDirectoryName(scene.path);
        if (string.IsNullOrEmpty(sceneFolder))
        {
            return string.Empty;
        }

        return $"{sceneFolder.Replace("\\", "/")}/{LegacyGeneratedFolderName}";
    }

    private static int CleanupLegacyOutputs(Scene scene, string currentOutputFolder)
    {
        var deletedCount = 0;
        deletedCount += CleanupLegacyGeneratedFolder(scene, GetLegacySceneOutputFolder(scene), currentOutputFolder);
        deletedCount += CleanupLegacyGeneratedFolder(scene, $"{currentOutputFolder}/{LegacyGeneratedFolderName}", currentOutputFolder);
        return deletedCount;
    }

    private static int CleanupLegacyGeneratedFolder(Scene scene, string legacyFolder, string currentOutputFolder)
    {
        if (string.IsNullOrEmpty(legacyFolder) || string.Equals(legacyFolder, currentOutputFolder, StringComparison.OrdinalIgnoreCase))
        {
            return 0;
        }

        if (!AssetDatabase.IsValidFolder(legacyFolder))
        {
            return 0;
        }

        var fullLegacyFolder = AssetPathToFullPath(legacyFolder);
        if (!Directory.Exists(fullLegacyFolder))
        {
            return 0;
        }

        var sceneDependencies = new HashSet<string>(AssetDatabase.GetDependencies(scene.path, true), StringComparer.OrdinalIgnoreCase);
        var deletedCount = 0;
        foreach (var fullPath in Directory.GetFiles(fullLegacyFolder, "*", SearchOption.TopDirectoryOnly))
        {
            var fileName = Path.GetFileName(fullPath);
            if (!IsToolGeneratedLegacyFile(fileName))
            {
                continue;
            }

            var assetPath = FullPathToAssetPath(fullPath);
            if (string.IsNullOrEmpty(assetPath) || sceneDependencies.Contains(assetPath))
            {
                continue;
            }

            if (AssetDatabase.DeleteAsset(assetPath))
            {
                deletedCount++;
            }
        }

        DeleteEmptyFolder(legacyFolder);
        DeleteEmptyFolder(Path.GetDirectoryName(legacyFolder)?.Replace("\\", "/"));
        return deletedCount;
    }

    private static bool IsToolGeneratedLegacyFile(string fileName)
    {
        return fileName.EndsWith("_shadow_combined.asset", StringComparison.OrdinalIgnoreCase)
            || fileName.EndsWith("_shadow_combined_manifest.txt", StringComparison.OrdinalIgnoreCase);
    }

    private static string FullPathToAssetPath(string fullPath)
    {
        var projectRoot = Directory.GetParent(Application.dataPath).FullName;
        var relativePath = fullPath.Substring(projectRoot.Length).TrimStart(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        return relativePath.Replace("\\", "/");
    }

    private static void DeleteEmptyFolder(string folderAssetPath)
    {
        if (string.IsNullOrEmpty(folderAssetPath) || !AssetDatabase.IsValidFolder(folderAssetPath))
        {
            return;
        }

        var fullPath = AssetPathToFullPath(folderAssetPath);
        if (!Directory.Exists(fullPath) || Directory.GetFileSystemEntries(fullPath).Length > 0)
        {
            return;
        }

        AssetDatabase.DeleteAsset(folderAssetPath);
    }

    private static void EnsureAssetFolder(string folder)
    {
        var normalized = folder.Replace("\\", "/");
        if (AssetDatabase.IsValidFolder(normalized))
        {
            return;
        }

        var parts = normalized.Split('/');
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

    private static string AssetPathToFullPath(string assetPath)
    {
        var projectRoot = Directory.GetParent(Application.dataPath).FullName;
        return Path.Combine(projectRoot, assetPath.Replace('/', Path.DirectorySeparatorChar));
    }

    private static string GetHierarchyPath(Transform transform)
    {
        if (transform == null)
        {
            return string.Empty;
        }

        var names = new Stack<string>();
        var current = transform;
        while (current != null)
        {
            names.Push(current.name);
            current = current.parent;
        }

        return string.Join("/", names.ToArray());
    }

    private void SetStatus(string message, MessageType messageType)
    {
        status = message;
        statusType = messageType;
        Repaint();
    }
}

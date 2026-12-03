using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace TextureRemapTool.Editor
{
    public sealed class TextureAtlasBatchWindow : EditorWindow
    {
        private const string OutputFolderKey = "TextureRemapTool.Atlas.OutputFolder";
        private const string OutputModeKey = "TextureRemapTool.Atlas.OutputMode";
        private const string AtlasSizeKey = "TextureRemapTool.Atlas.Size";
        private const string PaddingKey = "TextureRemapTool.Atlas.Padding";
        private const string ApplyMaterialKey = "TextureRemapTool.Atlas.ApplyMaterial";
        private static readonly string[] SceneResourceSearchRoots =
        {
            "Assets/Res/Art/Maps/BattleMap",
            "Assets/Res/Art/Maps/AdventureMap",
            "Assets/Res/Art/Maps/Common",
            "Assets/Res/Art/Maps/Others"
        };

        private static readonly string[] BaseColorProperties = { "_BaseMap", "_MainTex", "_BaseColorMap" };
        private static readonly string[] MaskProperties = { "_MaskMap", "_MetallicGlossMap" };
        private static readonly string[] NormalProperties = { "_BumpMap", "_NormalMap" };

        private readonly List<AtlasEntry> entries = new List<AtlasEntry>();
        private readonly List<SkipRecord> skipped = new List<SkipRecord>();

        private OutputMode outputMode = OutputMode.AutoSceneResource;
        private string manualOutputFolder = "Assets";
        private string sceneResourceFolder = string.Empty;
        private string sceneResourceResolveSource = string.Empty;
        private int atlasSize = 2048;
        private int padding = 8;
        private bool applyMaterial = true;
        private Vector2 scroll;
        private string log = "就绪";

        [MenuItem("Tools/Xx工具箱/Unity贴图重映射工具/批量合图")]
        public static void Open()
        {
            var window = GetWindow<TextureAtlasBatchWindow>("批量合图");
            window.minSize = new Vector2(520f, 620f);
            window.LoadPrefs();
            window.Show();
        }

        private void OnEnable()
        {
            LoadPrefs();
            RefreshSceneResourceFolder(false);
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("场景小物件批量合图", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("从当前场景选择里收集 MeshRenderer + MeshFilter 静态小物件，生成 BaseColor / Mask / Normal 图集、Mesh UV 副本和共享材质。不会修改原 FBX、原 Mesh、原材质或原贴图。", MessageType.Info);

            DrawCollectionSection();
            EditorGUILayout.Space(8f);
            DrawOutputSection();
            EditorGUILayout.Space(8f);
            DrawEntryList();
            EditorGUILayout.Space(8f);
            DrawActions();
            EditorGUILayout.Space(8f);
            DrawLog();
        }

        private void DrawCollectionSection()
        {
            EditorGUILayout.LabelField("输入", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("从当前选择收集小物件", GUILayout.Height(28f)))
                {
                    CollectFromSelection();
                }

                if (GUILayout.Button("清空列表", GUILayout.Height(28f), GUILayout.Width(120f)))
                {
                    entries.Clear();
                    skipped.Clear();
                    log = "已清空";
                }
            }

            EditorGUILayout.LabelField("有效物件", entries.Count.ToString());
            EditorGUILayout.LabelField("跳过物件", skipped.Count.ToString());
        }

        private void DrawOutputSection()
        {
            EditorGUILayout.LabelField("输出", EditorStyles.boldLabel);
            outputMode = (OutputMode)EditorGUILayout.Popup("输出模式", (int)outputMode, new[] { "自动识别当前场景资源目录", "手动选择输出目录" });

            if (outputMode == OutputMode.AutoSceneResource)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    using (new EditorGUI.DisabledScope(true))
                    {
                        EditorGUILayout.TextField("场景资源目录", string.IsNullOrEmpty(sceneResourceFolder) ? "未识别" : sceneResourceFolder);
                    }

                    if (GUILayout.Button("刷新识别", GUILayout.Width(88f)))
                    {
                        RefreshSceneResourceFolder(true);
                    }
                }

                EditorGUILayout.HelpBox("自动模式会输出到：场景资源目录/Texs/Atlas、Mats、Models/AtlasMeshes。识别失败时可切换手动模式。", MessageType.None);
            }
            else
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    manualOutputFolder = EditorGUILayout.TextField("手动根目录", manualOutputFolder);
                    if (GUILayout.Button("选择目录", GUILayout.Width(88f)))
                    {
                        var absolute = EditorUtility.OpenFolderPanel("选择 Project 内输出根目录", ProjectRoot, string.Empty);
                        if (!string.IsNullOrEmpty(absolute))
                        {
                            var assetPath = AbsoluteToAssetPath(absolute);
                            if (string.IsNullOrEmpty(assetPath))
                            {
                                ShowError("输出目录必须在当前 Unity Project 的 Assets 目录下。");
                            }
                            else
                            {
                                manualOutputFolder = assetPath;
                                SavePrefs();
                            }
                        }
                    }
                }

                EditorGUILayout.HelpBox("手动模式会以所选目录为根目录，仍按 Texs/Atlas、Mats、Models/AtlasMeshes 分类输出。", MessageType.None);
            }

            var sizes = new[] { 1024, 2048, 4096 };
            var selectedIndex = Mathf.Max(0, Array.IndexOf(sizes, atlasSize));
            selectedIndex = EditorGUILayout.Popup("图集尺寸", selectedIndex, new[] { "1024", "2048", "4096" });
            atlasSize = sizes[selectedIndex];
            padding = Mathf.Max(0, EditorGUILayout.IntField("Padding", padding));
            applyMaterial = EditorGUILayout.Toggle("回填共享材质", applyMaterial);
            SavePrefs();
        }

        private void DrawEntryList()
        {
            EditorGUILayout.LabelField("待合图物件", EditorStyles.boldLabel);
            using (var view = new EditorGUILayout.ScrollViewScope(scroll, GUILayout.MinHeight(120f), GUILayout.MaxHeight(220f)))
            {
                scroll = view.scrollPosition;
                if (entries.Count == 0)
                {
                    EditorGUILayout.HelpBox("请先在场景中选择木桶、箱子、栅栏等静态 MeshRenderer 物件，再点击收集。", MessageType.None);
                }

                for (var i = 0; i < entries.Count; i++)
                {
                    var entry = entries[i];
                    using (new EditorGUILayout.VerticalScope(EditorStyles.helpBox))
                    {
                        EditorGUILayout.ObjectField("Renderer", entry.Renderer, typeof(MeshRenderer), true);
                        EditorGUILayout.ObjectField("材质", entry.Material, typeof(Material), false);
                        EditorGUILayout.LabelField("BaseColor", AssetDatabase.GetAssetPath(entry.BaseColorTexture));
                        EditorGUILayout.LabelField("Mask", AssetDatabase.GetAssetPath(entry.MaskTexture));
                        EditorGUILayout.LabelField("Normal", AssetDatabase.GetAssetPath(entry.NormalTexture));
                    }
                }
            }
        }

        private void DrawActions()
        {
            using (new EditorGUI.DisabledScope(entries.Count == 0))
            {
                if (GUILayout.Button("生成图集并回填", GUILayout.Height(34f)))
                {
                    GenerateAtlas();
                }
            }
        }

        private void DrawLog()
        {
            EditorGUILayout.LabelField("日志", EditorStyles.boldLabel);
            using (new EditorGUILayout.VerticalScope(EditorStyles.helpBox))
            {
                EditorGUILayout.TextArea(log, GUILayout.MinHeight(140f));
            }
        }

        private void CollectFromSelection()
        {
            entries.Clear();
            skipped.Clear();

            var selectedObjects = Selection.gameObjects;
            if (selectedObjects == null || selectedObjects.Length == 0)
            {
                log = "未选择场景物件。";
                return;
            }

            var visitedRenderers = new HashSet<MeshRenderer>();
            var visitedSkinned = new HashSet<SkinnedMeshRenderer>();

            foreach (var selected in selectedObjects)
            {
                if (selected == null)
                {
                    continue;
                }

                foreach (var skinned in selected.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                {
                    if (skinned != null && visitedSkinned.Add(skinned))
                    {
                        skipped.Add(new SkipRecord(GetObjectPath(skinned.transform), "SkinnedMeshRenderer 不属于 v1 静态小物件范围"));
                    }
                }

                foreach (var renderer in selected.GetComponentsInChildren<MeshRenderer>(true))
                {
                    if (renderer == null || !visitedRenderers.Add(renderer))
                    {
                        continue;
                    }

                    TryAddRenderer(renderer);
                }
            }

            var builder = new StringBuilder();
            builder.AppendLine("收集完成");
            builder.AppendLine("有效物件: " + entries.Count);
            builder.AppendLine("跳过物件: " + skipped.Count);
            foreach (var skip in skipped)
            {
                builder.AppendLine("- " + skip.ObjectPath + ": " + skip.Reason);
            }

            RefreshSceneResourceFolder(false);
            if (!string.IsNullOrEmpty(sceneResourceFolder))
            {
                builder.AppendLine("识别到场景资源目录: " + sceneResourceFolder);
            }

            log = builder.ToString();
        }

        private void TryAddRenderer(MeshRenderer renderer)
        {
            var path = GetObjectPath(renderer.transform);
            var meshFilter = renderer.GetComponent<MeshFilter>();
            if (meshFilter == null || meshFilter.sharedMesh == null)
            {
                skipped.Add(new SkipRecord(path, "缺少 MeshFilter 或 Mesh"));
                return;
            }

            var mesh = meshFilter.sharedMesh;
            if (mesh.uv == null || mesh.uv.Length != mesh.vertexCount)
            {
                skipped.Add(new SkipRecord(path, "Mesh 没有可用 UV0"));
                return;
            }

            var material = FirstValidMaterial(renderer.sharedMaterials);
            if (material == null)
            {
                skipped.Add(new SkipRecord(path, "缺少有效材质"));
                return;
            }

            entries.Add(new AtlasEntry
            {
                Renderer = renderer,
                MeshFilter = meshFilter,
                SourceMesh = mesh,
                Material = material,
                BaseColorTexture = FindTexture(material, BaseColorProperties),
                MaskTexture = FindTexture(material, MaskProperties),
                NormalTexture = FindTexture(material, NormalProperties)
            });
        }

        private void GenerateAtlas()
        {
            if (!TryResolveOutputLayout(out var outputLayout))
            {
                return;
            }

            var report = new AtlasReport
            {
                atlasSize = atlasSize,
                padding = padding,
                outputMode = outputLayout.ModeLabel,
                outputFolder = outputLayout.RootFolder,
                textureFolder = outputLayout.TextureFolder,
                materialFolder = outputLayout.MaterialFolder,
                meshFolder = outputLayout.MeshFolder,
                records = new List<AtlasReportRecord>(),
                skipped = new List<SkipRecord>(skipped)
            };

            var tempTextures = new List<Texture2D>();
            try
            {
                var baseTiles = new Texture2D[entries.Count];
                for (var i = 0; i < entries.Count; i++)
                {
                    var size = GetSourceTileSize(entries[i]);
                    baseTiles[i] = ReadTexturePixels(entries[i].BaseColorTexture, size.x, size.y, Color.white, false);
                    tempTextures.Add(baseTiles[i]);
                }

                var baseAtlas = new Texture2D(4, 4, TextureFormat.RGBA32, false, false);
                tempTextures.Add(baseAtlas);
                var rects = baseAtlas.PackTextures(baseTiles, padding, atlasSize, false);
                if (rects == null || rects.Length != entries.Count)
                {
                    throw new InvalidOperationException("图集打包失败：rect 数量不正确。");
                }

                var actualWidth = baseAtlas.width;
                var actualHeight = baseAtlas.height;
                var maskAtlas = CreateAtlasFromRects(entries, rects, actualWidth, actualHeight, ChannelType.Mask, tempTextures);
                var normalAtlas = CreateAtlasFromRects(entries, rects, actualWidth, actualHeight, ChannelType.Normal, tempTextures);

                var baseAssetPath = CombineAssetPath(outputLayout.TextureFolder, "Atlas_BaseColor.png");
                var maskAssetPath = CombineAssetPath(outputLayout.TextureFolder, "Atlas_Mask.png");
                var normalAssetPath = CombineAssetPath(outputLayout.TextureFolder, "Atlas_Normal.png");

                WriteTexture(baseAtlas, baseAssetPath);
                WriteTexture(maskAtlas, maskAssetPath);
                WriteTexture(normalAtlas, normalAssetPath);
                AssetDatabase.Refresh();
                ConfigureTextureImporter(baseAssetPath, TextureKind.BaseColor);
                ConfigureTextureImporter(maskAssetPath, TextureKind.Mask);
                ConfigureTextureImporter(normalAssetPath, TextureKind.Normal);

                var baseTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(baseAssetPath);
                var maskTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(maskAssetPath);
                var normalTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(normalAssetPath);
                var material = CreateAtlasMaterial(baseTexture, maskTexture, normalTexture, outputLayout.MaterialFolder);

                for (var i = 0; i < entries.Count; i++)
                {
                    var entry = entries[i];
                    var meshPath = CreateRemappedMesh(entry, rects[i], outputLayout.MeshFolder);
                    report.records.Add(CreateReportRecord(entry, rects[i], meshPath));

                    Undo.RecordObject(entry.MeshFilter, "Apply atlas mesh");
                    entry.MeshFilter.sharedMesh = AssetDatabase.LoadAssetAtPath<Mesh>(meshPath);

                    if (applyMaterial)
                    {
                        Undo.RecordObject(entry.Renderer, "Apply atlas material");
                        var materialCount = Mathf.Max(1, entry.SourceMesh.subMeshCount);
                        var sharedMaterials = new Material[materialCount];
                        for (var materialIndex = 0; materialIndex < sharedMaterials.Length; materialIndex++)
                        {
                            sharedMaterials[materialIndex] = material;
                        }

                        entry.Renderer.sharedMaterials = sharedMaterials;
                    }

                    EditorUtility.SetDirty(entry.MeshFilter);
                    EditorUtility.SetDirty(entry.Renderer);
                }

                WriteReport(report, outputLayout.ReportPath);
                AssetDatabase.SaveAssets();
                AssetDatabase.Refresh();

                var builder = new StringBuilder();
                builder.AppendLine("批量合图完成");
                builder.AppendLine("有效物件: " + entries.Count);
                builder.AppendLine("输出模式: " + outputLayout.ModeLabel);
                builder.AppendLine("输出根目录: " + outputLayout.RootFolder);
                builder.AppendLine("BaseColor: " + baseAssetPath);
                builder.AppendLine("Mask: " + maskAssetPath);
                builder.AppendLine("Normal: " + normalAssetPath);
                builder.AppendLine("材质: " + CombineAssetPath(outputLayout.MaterialFolder, "AtlasMaterial.mat"));
                builder.AppendLine("报告: " + outputLayout.ReportPath);
                log = builder.ToString();
            }
            catch (Exception ex)
            {
                log = "批量合图失败:\n" + ex;
                Debug.LogException(ex);
            }
            finally
            {
                foreach (var texture in tempTextures)
                {
                    if (texture != null)
                    {
                        DestroyImmediate(texture);
                    }
                }
            }
        }

        private Texture2D CreateAtlasFromRects(IReadOnlyList<AtlasEntry> atlasEntries, Rect[] rects, int width, int height, ChannelType channel, ICollection<Texture2D> tempTextures)
        {
            var linear = channel != ChannelType.BaseColor;
            var defaultColor = channel == ChannelType.Normal ? new Color(0.5f, 0.5f, 1f, 1f) : Color.black;
            var atlas = new Texture2D(width, height, TextureFormat.RGBA32, false, linear);
            tempTextures.Add(atlas);

            var fill = new Color[width * height];
            for (var i = 0; i < fill.Length; i++)
            {
                fill[i] = defaultColor;
            }

            atlas.SetPixels(fill);

            for (var i = 0; i < atlasEntries.Count; i++)
            {
                var rect = rects[i];
                var x = Mathf.Clamp(Mathf.RoundToInt(rect.x * width), 0, width - 1);
                var y = Mathf.Clamp(Mathf.RoundToInt(rect.y * height), 0, height - 1);
                var tileWidth = Mathf.Clamp(Mathf.RoundToInt(rect.width * width), 1, width - x);
                var tileHeight = Mathf.Clamp(Mathf.RoundToInt(rect.height * height), 1, height - y);
                var source = channel == ChannelType.Mask ? atlasEntries[i].MaskTexture : atlasEntries[i].NormalTexture;
                var tile = ReadTexturePixels(source, tileWidth, tileHeight, defaultColor, linear);
                tempTextures.Add(tile);
                atlas.SetPixels(x, y, tileWidth, tileHeight, tile.GetPixels());
            }

            atlas.Apply(false, false);
            return atlas;
        }

        private string CreateRemappedMesh(AtlasEntry entry, Rect rect, string meshFolder)
        {
            var copy = Instantiate(entry.SourceMesh);
            copy.name = SanitizeFileName(entry.Renderer.gameObject.name) + "_Atlas";

            var sourceUvs = entry.SourceMesh.uv;
            var newUvs = new Vector2[sourceUvs.Length];
            for (var i = 0; i < sourceUvs.Length; i++)
            {
                var uv = sourceUvs[i];
                newUvs[i] = new Vector2(rect.x + uv.x * rect.width, rect.y + uv.y * rect.height);
            }

            copy.uv = newUvs;
            copy.RecalculateBounds();

            var meshPath = AssetDatabase.GenerateUniqueAssetPath(CombineAssetPath(meshFolder, copy.name + ".mesh"));
            AssetDatabase.CreateAsset(copy, meshPath);
            return meshPath;
        }

        private Material CreateAtlasMaterial(Texture2D baseTexture, Texture2D maskTexture, Texture2D normalTexture, string materialFolder)
        {
            var sourceMaterial = entries.Count > 0 ? entries[0].Material : null;
            var material = sourceMaterial != null ? new Material(sourceMaterial) : new Material(Shader.Find("Standard"));
            material.name = "AtlasMaterial";
            SetTextureIfExists(material, BaseColorProperties, baseTexture);
            SetTextureIfExists(material, MaskProperties, maskTexture);
            SetTextureIfExists(material, NormalProperties, normalTexture);
            material.EnableKeyword("_NORMALMAP");

            var materialPath = AssetDatabase.GenerateUniqueAssetPath(CombineAssetPath(materialFolder, "AtlasMaterial.mat"));
            AssetDatabase.CreateAsset(material, materialPath);
            return material;
        }

        private static void SetTextureIfExists(Material material, IEnumerable<string> properties, Texture2D texture)
        {
            if (material == null || texture == null)
            {
                return;
            }

            foreach (var property in properties)
            {
                if (material.HasProperty(property))
                {
                    material.SetTexture(property, texture);
                }
            }
        }

        private AtlasReportRecord CreateReportRecord(AtlasEntry entry, Rect rect, string meshPath)
        {
            return new AtlasReportRecord
            {
                objectPath = GetObjectPath(entry.Renderer.transform),
                originalMesh = AssetDatabase.GetAssetPath(entry.SourceMesh),
                originalMaterial = AssetDatabase.GetAssetPath(entry.Material),
                baseColorTexture = AssetDatabase.GetAssetPath(entry.BaseColorTexture),
                maskTexture = AssetDatabase.GetAssetPath(entry.MaskTexture),
                normalTexture = AssetDatabase.GetAssetPath(entry.NormalTexture),
                outputMesh = meshPath,
                rect = new RectRecord(rect)
            };
        }

        private void WriteReport(AtlasReport report, string reportPath)
        {
            var json = JsonUtility.ToJson(report, true);
            File.WriteAllText(ToAbsolutePath(reportPath), json, Encoding.UTF8);
        }

        private static Texture2D ReadTexturePixels(Texture2D source, int width, int height, Color defaultColor, bool linear)
        {
            width = Mathf.Max(1, width);
            height = Mathf.Max(1, height);
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false, linear);

            if (source == null)
            {
                var fill = new Color[width * height];
                for (var i = 0; i < fill.Length; i++)
                {
                    fill[i] = defaultColor;
                }

                texture.SetPixels(fill);
                texture.Apply(false, false);
                return texture;
            }

            var previous = RenderTexture.active;
            var readWrite = linear ? RenderTextureReadWrite.Linear : RenderTextureReadWrite.sRGB;
            var renderTexture = RenderTexture.GetTemporary(width, height, 0, RenderTextureFormat.ARGB32, readWrite);
            try
            {
                Graphics.Blit(source, renderTexture);
                RenderTexture.active = renderTexture;
                texture.ReadPixels(new Rect(0f, 0f, width, height), 0, 0);
                texture.Apply(false, false);
                return texture;
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(renderTexture);
            }
        }

        private static Vector2Int GetSourceTileSize(AtlasEntry entry)
        {
            var texture = entry.BaseColorTexture != null ? entry.BaseColorTexture : entry.MaskTexture != null ? entry.MaskTexture : entry.NormalTexture;
            if (texture == null)
            {
                return new Vector2Int(64, 64);
            }

            return new Vector2Int(Mathf.Max(1, texture.width), Mathf.Max(1, texture.height));
        }

        private bool TryResolveOutputLayout(out OutputLayout layout)
        {
            layout = null;
            var rootFolder = string.Empty;
            var modeLabel = outputMode == OutputMode.AutoSceneResource ? "自动识别当前场景资源目录" : "手动选择输出目录";

            if (outputMode == OutputMode.AutoSceneResource)
            {
                RefreshSceneResourceFolder(false);
                rootFolder = sceneResourceFolder;
                if (string.IsNullOrWhiteSpace(rootFolder))
                {
                    ShowError("无法识别当前场景资源目录。请确认当前场景已保存，或先收集带有场景资源路径的物件；也可以切换到手动选择输出目录。");
                    return false;
                }
            }
            else
            {
                rootFolder = manualOutputFolder;
            }

            if (!ValidateAssetFolder(rootFolder, out rootFolder))
            {
                return false;
            }

            var textureFolder = CombineAssetPath(rootFolder, "Texs/Atlas");
            var materialFolder = CombineAssetPath(rootFolder, "Mats");
            var meshFolder = CombineAssetPath(rootFolder, "Models/AtlasMeshes");
            Directory.CreateDirectory(ToAbsolutePath(textureFolder));
            Directory.CreateDirectory(ToAbsolutePath(materialFolder));
            Directory.CreateDirectory(ToAbsolutePath(meshFolder));

            if (outputMode == OutputMode.Manual)
            {
                manualOutputFolder = rootFolder;
            }

            SavePrefs();
            layout = new OutputLayout
            {
                ModeLabel = modeLabel,
                RootFolder = rootFolder,
                TextureFolder = textureFolder,
                MaterialFolder = materialFolder,
                MeshFolder = meshFolder,
                ReportPath = CombineAssetPath(rootFolder, "AtlasReport.json")
            };
            return true;
        }

        private bool ValidateAssetFolder(string folder, out string normalizedFolder)
        {
            normalizedFolder = string.Empty;
            if (string.IsNullOrWhiteSpace(folder))
            {
                ShowError("请先设置输出目录。");
                return false;
            }

            normalizedFolder = folder.Replace("\\", "/").TrimEnd('/');
            if (!normalizedFolder.StartsWith("Assets/", StringComparison.Ordinal) && normalizedFolder != "Assets")
            {
                ShowError("输出目录必须是 Project 内的 Assets 路径。");
                return false;
            }

            Directory.CreateDirectory(ToAbsolutePath(normalizedFolder));
            return true;
        }

        private void RefreshSceneResourceFolder(bool showResult)
        {
            if (TryResolveSceneResourceFolder(out var folder, out var source, out var reason))
            {
                sceneResourceFolder = folder;
                sceneResourceResolveSource = source;
                if (showResult)
                {
                    log = "已识别当前场景资源目录: " + sceneResourceFolder + "\n识别来源: " + sceneResourceResolveSource;
                }
            }
            else
            {
                sceneResourceFolder = string.Empty;
                sceneResourceResolveSource = string.Empty;
                if (showResult)
                {
                    log = "未能识别当前场景资源目录: " + reason;
                }
            }
        }

        private bool TryResolveSceneResourceFolder(out string folder, out string source, out string reason)
        {
            folder = string.Empty;
            source = string.Empty;
            reason = string.Empty;

            var scene = SceneManager.GetActiveScene();
            if (scene.IsValid() && !string.IsNullOrEmpty(scene.path) && TryFindSceneResourceRoot(scene.path, out folder))
            {
                source = "从当前场景路径向上查找";
                return true;
            }

            if (scene.IsValid() && TryFindSceneResourceRootBySceneName(scene.name, out folder, out source))
            {
                return true;
            }

            var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < entries.Count; i++)
            {
                AddResourceRootFromAssetPath(AssetDatabase.GetAssetPath(entries[i].SourceMesh), roots);
                AddResourceRootFromAssetPath(AssetDatabase.GetAssetPath(entries[i].Material), roots);
                AddResourceRootFromAssetPath(AssetDatabase.GetAssetPath(entries[i].BaseColorTexture), roots);
                AddResourceRootFromAssetPath(AssetDatabase.GetAssetPath(entries[i].MaskTexture), roots);
                AddResourceRootFromAssetPath(AssetDatabase.GetAssetPath(entries[i].NormalTexture), roots);
            }

            if (roots.Count == 1)
            {
                foreach (var root in roots)
                {
                    folder = root;
                    source = "从已收集物件资源路径推导";
                    return true;
                }
            }

            var scenePath = scene.IsValid() ? scene.path : string.Empty;
            if (roots.Count > 1)
            {
                reason = "从已收集资源推导到多个场景资源目录，请改用手动模式。当前场景路径: " + (string.IsNullOrEmpty(scenePath) ? "未保存或为空" : scenePath);
            }
            else
            {
                reason = "未能从当前场景路径、场景名或已收集资源推导资源目录。当前场景路径: " + (string.IsNullOrEmpty(scenePath) ? "未保存或为空" : scenePath);
            }

            return false;
        }

        private static bool TryFindSceneResourceRootBySceneName(string sceneName, out string rootFolder, out string source)
        {
            rootFolder = string.Empty;
            source = string.Empty;
            if (string.IsNullOrWhiteSpace(sceneName))
            {
                return false;
            }

            var candidates = new List<string>();
            for (var i = 0; i < SceneResourceSearchRoots.Length; i++)
            {
                var searchRoot = SceneResourceSearchRoots[i];
                if (!AssetDatabase.IsValidFolder(searchRoot))
                {
                    continue;
                }

                var directCandidate = CombineAssetPath(searchRoot, sceneName);
                if (AssetDatabase.IsValidFolder(directCandidate) && CountSceneResourceSubfolders(directCandidate) >= 2)
                {
                    candidates.Add(directCandidate);
                }

                var guids = AssetDatabase.FindAssets(sceneName + " t:Folder", new[] { searchRoot });
                for (var guidIndex = 0; guidIndex < guids.Length; guidIndex++)
                {
                    var path = AssetDatabase.GUIDToAssetPath(guids[guidIndex]);
                    if (string.Equals(GetAssetPathName(path), sceneName, StringComparison.OrdinalIgnoreCase) && CountSceneResourceSubfolders(path) >= 2 && !candidates.Contains(path))
                    {
                        candidates.Add(path);
                    }
                }
            }

            if (candidates.Count == 1)
            {
                rootFolder = candidates[0];
                source = "通过场景名匹配 Art/Maps 资源目录";
                return true;
            }

            return false;
        }

        private static void AddResourceRootFromAssetPath(string assetPath, ISet<string> roots)
        {
            if (TryFindSceneResourceRoot(assetPath, out var root))
            {
                roots.Add(root);
            }
        }

        private static bool TryFindSceneResourceRoot(string assetPath, out string rootFolder)
        {
            rootFolder = string.Empty;
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return false;
            }

            var folder = assetPath.Replace("\\", "/");
            if (Path.HasExtension(folder))
            {
                folder = ParentAssetFolder(folder);
            }

            while (!string.IsNullOrEmpty(folder) && folder.StartsWith("Assets", StringComparison.Ordinal))
            {
                if (CountSceneResourceSubfolders(folder) >= 2)
                {
                    rootFolder = folder;
                    return true;
                }

                var parent = ParentAssetFolder(folder);
                if (parent == folder)
                {
                    break;
                }

                folder = parent;
            }

            return false;
        }

        private static int CountSceneResourceSubfolders(string assetFolder)
        {
            var count = 0;
            if (AssetDatabase.IsValidFolder(CombineAssetPath(assetFolder, "Mats")))
            {
                count++;
            }

            if (AssetDatabase.IsValidFolder(CombineAssetPath(assetFolder, "Models")))
            {
                count++;
            }

            if (AssetDatabase.IsValidFolder(CombineAssetPath(assetFolder, "Texs")))
            {
                count++;
            }

            return count;
        }

        private static string ParentAssetFolder(string assetPath)
        {
            var normalized = assetPath.Replace("\\", "/").TrimEnd('/');
            var index = normalized.LastIndexOf('/');
            return index <= 0 ? string.Empty : normalized.Substring(0, index);
        }

        private static string GetAssetPathName(string assetPath)
        {
            var normalized = assetPath.Replace("\\", "/").TrimEnd('/');
            var index = normalized.LastIndexOf('/');
            return index < 0 ? normalized : normalized.Substring(index + 1);
        }

        private static void WriteTexture(Texture2D texture, string assetPath)
        {
            var absolute = ToAbsolutePath(assetPath);
            Directory.CreateDirectory(Path.GetDirectoryName(absolute));
            File.WriteAllBytes(absolute, texture.EncodeToPNG());
        }

        private static void ConfigureTextureImporter(string assetPath, TextureKind kind)
        {
            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null)
            {
                return;
            }

            importer.textureType = kind == TextureKind.Normal ? TextureImporterType.NormalMap : TextureImporterType.Default;
            importer.sRGBTexture = kind == TextureKind.BaseColor;
            importer.alphaSource = TextureImporterAlphaSource.FromInput;
            importer.mipmapEnabled = false;
            importer.SaveAndReimport();
        }

        private static Material FirstValidMaterial(Material[] materials)
        {
            if (materials == null)
            {
                return null;
            }

            foreach (var material in materials)
            {
                if (material != null)
                {
                    return material;
                }
            }

            return null;
        }

        private static Texture2D FindTexture(Material material, IEnumerable<string> properties)
        {
            if (material == null)
            {
                return null;
            }

            foreach (var property in properties)
            {
                if (material.HasProperty(property))
                {
                    var texture = material.GetTexture(property) as Texture2D;
                    if (texture != null)
                    {
                        return texture;
                    }
                }
            }

            return null;
        }

        private static string GetObjectPath(Transform transform)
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

        private static string SanitizeFileName(string name)
        {
            if (string.IsNullOrWhiteSpace(name))
            {
                return "AtlasMesh";
            }

            foreach (var invalid in Path.GetInvalidFileNameChars())
            {
                name = name.Replace(invalid, '_');
            }

            return name;
        }

        private static string CombineAssetPath(string folder, string fileName)
        {
            return (folder.TrimEnd('/') + "/" + fileName).Replace("\\", "/");
        }

        private static string AbsoluteToAssetPath(string absolutePath)
        {
            var normalized = absolutePath.Replace("\\", "/");
            var root = ProjectRoot.Replace("\\", "/").TrimEnd('/');
            if (!normalized.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }

            return normalized.Substring(root.Length + 1);
        }

        private static string ToAbsolutePath(string assetPath)
        {
            return Path.GetFullPath(Path.Combine(ProjectRoot, assetPath.Replace("/", Path.DirectorySeparatorChar.ToString())));
        }

        private static string ProjectRoot
        {
            get { return Directory.GetCurrentDirectory(); }
        }

        private void ShowError(string message)
        {
            log = message;
            EditorUtility.DisplayDialog("批量合图", message, "确定");
        }

        private void LoadPrefs()
        {
            outputMode = (OutputMode)EditorPrefs.GetInt(OutputModeKey, (int)outputMode);
            manualOutputFolder = EditorPrefs.GetString(OutputFolderKey, manualOutputFolder);
            atlasSize = EditorPrefs.GetInt(AtlasSizeKey, atlasSize);
            padding = EditorPrefs.GetInt(PaddingKey, padding);
            applyMaterial = EditorPrefs.GetBool(ApplyMaterialKey, applyMaterial);
        }

        private void SavePrefs()
        {
            EditorPrefs.SetInt(OutputModeKey, (int)outputMode);
            EditorPrefs.SetString(OutputFolderKey, manualOutputFolder);
            EditorPrefs.SetInt(AtlasSizeKey, atlasSize);
            EditorPrefs.SetInt(PaddingKey, padding);
            EditorPrefs.SetBool(ApplyMaterialKey, applyMaterial);
        }

        private enum OutputMode
        {
            AutoSceneResource,
            Manual
        }

        private enum ChannelType
        {
            BaseColor,
            Mask,
            Normal
        }

        private enum TextureKind
        {
            BaseColor,
            Mask,
            Normal
        }

        [Serializable]
        private sealed class AtlasEntry
        {
            public MeshRenderer Renderer;
            public MeshFilter MeshFilter;
            public Mesh SourceMesh;
            public Material Material;
            public Texture2D BaseColorTexture;
            public Texture2D MaskTexture;
            public Texture2D NormalTexture;
        }

        [Serializable]
        private sealed class AtlasReport
        {
            public int atlasSize;
            public int padding;
            public string outputMode;
            public string outputFolder;
            public string textureFolder;
            public string materialFolder;
            public string meshFolder;
            public List<AtlasReportRecord> records;
            public List<SkipRecord> skipped;
        }

        private sealed class OutputLayout
        {
            public string ModeLabel;
            public string RootFolder;
            public string TextureFolder;
            public string MaterialFolder;
            public string MeshFolder;
            public string ReportPath;
        }

        [Serializable]
        private sealed class AtlasReportRecord
        {
            public string objectPath;
            public string originalMesh;
            public string originalMaterial;
            public string baseColorTexture;
            public string maskTexture;
            public string normalTexture;
            public string outputMesh;
            public RectRecord rect;
        }

        [Serializable]
        private sealed class RectRecord
        {
            public float x;
            public float y;
            public float width;
            public float height;

            public RectRecord(Rect rect)
            {
                x = rect.x;
                y = rect.y;
                width = rect.width;
                height = rect.height;
            }
        }

        [Serializable]
        private sealed class SkipRecord
        {
            public string ObjectPath;
            public string Reason;

            public SkipRecord(string objectPath, string reason)
            {
                ObjectPath = objectPath;
                Reason = reason;
            }
        }
    }
}

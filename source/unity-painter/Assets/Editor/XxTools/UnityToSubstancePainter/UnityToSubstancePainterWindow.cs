using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using UnityEditor;
using UnityEngine;

namespace XxTools.UnityToSubstancePainter
{
    public sealed class UnityToSubstancePainterWindow : EditorWindow
    {
        private const string MenuPath = "Tools/Xx工具箱/Substance Painter/选中模型创建SP任务";
        private const string WindowTitle = "Unity一键导入Substance Painter";
        private const string DefaultTaskRoot = @"public-example/tasks";
        private const string TaskRootPrefsKey = "XxTools.UnityToSubstancePainter.TaskRoot";
        private const string ResolutionPrefsKey = "XxTools.UnityToSubstancePainter.Resolution";
        private const string PreferOriginalFbxPrefsKey = "XxTools.UnityToSubstancePainter.PreferOriginalFbx";
        private const string PainterHost = "127.0.0.1";
        private const int PainterPort = 9877;
        private const int PainterTimeoutMs = 120000;
        private const string FbxExporterPackageName = "com.unity.formats.fbx";
        private const string WorkflowTextureSet = "texture_set";
        private const string WorkflowUvTile = "uv_tile";
        private const string UnifiedUdimMaterialName = "Unity_UDIM_Surface";
        private const string ExpectedPainterPluginVersion = "20260618_unity_basecolor_udim_single_material_v3";

        private static readonly string[] ColorTextureProperties =
        {
            "_BaseMap", "_MainTex", "_BaseColorMap", "_AlbedoMap", "_DiffuseMap", "_ColorMap"
        };

        private static readonly string[] ColorProperties = { "_BaseColor", "_Color" };

        private string taskRoot;
        private int resolution;
        private bool preferOriginalFbx;
        private Vector2 logScroll;
        private readonly List<string> logs = new List<string>();

        [MenuItem(MenuPath, false, 120)]
        public static void Open()
        {
            var window = GetWindow<UnityToSubstancePainterWindow>(WindowTitle);
            window.ApplyWindowSizeConstraints();
            window.Show();
        }

        private void OnEnable()
        {
            ApplyWindowSizeConstraints();
            taskRoot = EditorPrefs.GetString(TaskRootPrefsKey, DefaultTaskRoot);
            resolution = EditorPrefs.GetInt(ResolutionPrefsKey, 2048);
            preferOriginalFbx = EditorPrefs.GetBool(PreferOriginalFbxPrefsKey, true);
        }

        private void ApplyWindowSizeConstraints()
        {
            minSize = new Vector2(360f, 260f);
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("Unity 选中模型创建 Substance Painter 任务", EditorStyles.boldLabel);
            EditorGUILayout.Space(6);

            EditorGUILayout.LabelField("任务输出目录", EditorStyles.miniBoldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                taskRoot = EditorGUILayout.TextField(taskRoot, GUILayout.MinWidth(80));
                if (GUILayout.Button("浏览", GUILayout.Width(72)))
                {
                    var picked = EditorUtility.OpenFolderPanel("选择任务输出目录", taskRoot, string.Empty);
                    if (!string.IsNullOrEmpty(picked))
                    {
                        taskRoot = picked;
                    }
                }
            }

            resolution = EditorGUILayout.IntPopup(
                "SP 工程分辨率",
                resolution,
                new[] { "1024", "2048", "4096" },
                new[] { 1024, 2048, 4096 });
            preferOriginalFbx = EditorGUILayout.ToggleLeft("优先复用原始 FBX", preferOriginalFbx);

            EditorGUILayout.HelpBox(
                "请先打开 Substance Painter，并在 Python > Plugins 中启用 painter_plugin。Unity 会连接本机 127.0.0.1:9877 创建新 SP 工程。",
                MessageType.Info);

            using (new EditorGUI.DisabledScope(Selection.gameObjects.Length == 0))
            {
                if (GUILayout.Button("选中模型创建 SP 任务", GUILayout.Height(34)))
                {
                    CreatePainterTaskFromSelection();
                }
            }

            if (Selection.gameObjects.Length == 0)
            {
                EditorGUILayout.HelpBox("请先在场景中选中一个或多个模型 GameObject。", MessageType.Warning);
            }

            DrawLogs();
        }

        private void DrawLogs()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("日志", EditorStyles.boldLabel);
            logScroll = EditorGUILayout.BeginScrollView(logScroll, GUILayout.MinHeight(80), GUILayout.ExpandHeight(true));
            foreach (var line in logs)
            {
                EditorGUILayout.LabelField(line, EditorStyles.wordWrappedMiniLabel);
            }

            EditorGUILayout.EndScrollView();
        }

        private void CreatePainterTaskFromSelection()
        {
            logs.Clear();
            EditorPrefs.SetString(TaskRootPrefsKey, taskRoot);
            EditorPrefs.SetInt(ResolutionPrefsKey, resolution);
            EditorPrefs.SetBool(PreferOriginalFbxPrefsKey, preferOriginalFbx);

            try
            {
                if (string.IsNullOrWhiteSpace(taskRoot))
                {
                    ShowError("请先设置任务输出目录。");
                    return;
                }

                var selectedRoots = CollectSelectedRoots();
                if (selectedRoots.Length == 0)
                {
                    ShowError("请先选择场景里的模型对象。");
                    return;
                }

                if (!SelectionHasMeshRenderer(selectedRoots))
                {
                    ShowError("选中对象或其子级没有可导出的 MeshRenderer/SkinnedMeshRenderer。");
                    return;
                }

                var taskName = BuildTaskName(selectedRoots);
                var taskFolder = CreateTaskFolder(taskRoot, taskName);
                var modelPath = Path.Combine(taskFolder, "model.fbx");
                var textureFolder = Path.Combine(taskFolder, "textures");
                var projectPath = Path.Combine(taskFolder, taskName + ".spp");
                var taskJsonPath = Path.Combine(taskFolder, "task.json");

                Directory.CreateDirectory(textureFolder);

                var baseColorItems = ExtractBaseColorItems(selectedRoots, textureFolder, taskName);
                var workflow = DetectWorkflow(baseColorItems);
                var geometry = ExportModel(selectedRoots, modelPath, workflow);
                var baseColor = baseColorItems.Count > 0
                    ? baseColorItems[0]
                    : BaseColorExport.FromColor(new[] { 0.8f, 0.8f, 0.8f }, "默认灰色");

                var request = new PainterCommandRequest
                {
                    command = "create_unity_basecolor_project",
                    Params = new PainterTaskParams
                    {
                        mesh_file_path = modelPath,
                        workflow = workflow,
                        basecolor_texture_path = baseColor.TexturePath ?? string.Empty,
                        basecolor_color = baseColor.Color,
                        basecolor_items = baseColorItems.ToArray(),
                        project_file_path = projectPath,
                        task_name = taskName,
                        resolution = resolution
                    }
                };

                File.WriteAllBytes(taskJsonPath, new UTF8Encoding(false).GetBytes(request.ToJson(true)));
                Log("任务包已生成: " + taskFolder);
                Log("模型来源: " + geometry);
                Log("Painter 工作流: " + workflow);
                Log("BaseColor 材质数量: " + baseColorItems.Count);
                foreach (var item in baseColorItems)
                {
                    Log("BaseColor 来源: " + item.Description);
                }

                var status = CheckPainterPluginVersion();
                if (!string.IsNullOrEmpty(status.error))
                {
                    ShowError(status.error);
                    return;
                }

                Log("Painter 插件版本: " + status.pluginVersion);

                var response = SendToPainter(request);
                if (!string.IsNullOrEmpty(response.error))
                {
                    ShowError("Painter 创建任务失败:\n" + response.error);
                    return;
                }

                Log("Painter 返回: " + response.raw);
                EditorUtility.DisplayDialog("Unity到SP", "SP 任务创建完成。\n" + projectPath, "确定");
            }
            catch (Exception ex)
            {
                Debug.LogException(ex);
                ShowError("创建 SP 任务失败:\n" + ex.Message);
            }
            finally
            {
                AssetDatabase.Refresh();
                Repaint();
            }
        }

        private static GameObject[] CollectSelectedRoots()
        {
            var roots = new List<GameObject>();
            var seen = new HashSet<GameObject>();
            foreach (var selected in Selection.gameObjects)
            {
                if (selected == null || EditorUtility.IsPersistent(selected))
                {
                    continue;
                }

                var root = selected;
                while (root.transform.parent != null && Array.IndexOf(Selection.gameObjects, root.transform.parent.gameObject) >= 0)
                {
                    root = root.transform.parent.gameObject;
                }

                if (seen.Add(root))
                {
                    roots.Add(root);
                }
            }

            return roots.ToArray();
        }

        private static bool SelectionHasMeshRenderer(GameObject[] roots)
        {
            foreach (var root in roots)
            {
                if (root.GetComponentsInChildren<MeshRenderer>(true).Length > 0 ||
                    root.GetComponentsInChildren<SkinnedMeshRenderer>(true).Length > 0)
                {
                    return true;
                }
            }

            return false;
        }

        private static string BuildTaskName(GameObject[] roots)
        {
            var sceneName = UnityEngine.SceneManagement.SceneManager.GetActiveScene().name;
            var name = roots.Length == 1 ? roots[0].name : sceneName + "_Selection";
            return SanitizeFileName(string.IsNullOrWhiteSpace(name) ? "UnitySelection" : name);
        }

        private static string CreateTaskFolder(string root, string taskName)
        {
            var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss", CultureInfo.InvariantCulture);
            var folder = Path.Combine(root, stamp + "_" + SanitizeFileName(taskName));
            Directory.CreateDirectory(folder);
            return folder;
        }

        private string ExportModel(GameObject[] roots, string modelPath, string workflow)
        {
            if (workflow == WorkflowUvTile)
            {
                return ExportUnifiedMaterialModel(roots, modelPath);
            }

            if (preferOriginalFbx && roots.Length == 1)
            {
                var originalFbx = FindOriginalFbxPath(roots[0]);
                if (!string.IsNullOrEmpty(originalFbx) && File.Exists(originalFbx))
                {
                    File.Copy(originalFbx, modelPath, true);
                    return "原始 FBX: " + originalFbx;
                }
            }

            var exporterType = FindFbxModelExporterType();
            if (exporterType == null)
            {
                throw new InvalidOperationException(
                    "当前项目没有安装 Unity FBX Exporter。请在 Package Manager 安装 " + FbxExporterPackageName + "，或选中来自原始 FBX 的单个模型。");
            }

            InvokeFbxExport(exporterType, modelPath, roots);
            return "Unity FBX Exporter";
        }

        private static string ExportUnifiedMaterialModel(GameObject[] roots, string modelPath)
        {
            var exporterType = FindFbxModelExporterType();
            if (exporterType == null)
            {
                throw new InvalidOperationException(
                    "UDIM/多象限流程必须使用 Unity FBX Exporter 导出单材质 FBX。请在 Package Manager 安装 " + FbxExporterPackageName + "。");
            }

            Material unifiedMaterial = null;
            var clones = new List<GameObject>();
            try
            {
                unifiedMaterial = CreateUnifiedUdimMaterial();
                foreach (var root in roots)
                {
                    var clone = UnityEngine.Object.Instantiate(root);
                    clone.name = root.name;
                    clone.hideFlags = HideFlags.HideAndDontSave;
                    clone.transform.position = root.transform.position;
                    clone.transform.rotation = root.transform.rotation;
                    clone.transform.localScale = root.transform.lossyScale;
                    ReplaceRendererMaterials(clone, unifiedMaterial);
                    clones.Add(clone);
                }

                InvokeFbxExport(exporterType, modelPath, clones.ToArray());
                return "Unity FBX Exporter（UDIM 单材质临时导出: " + UnifiedUdimMaterialName + "）";
            }
            finally
            {
                foreach (var clone in clones)
                {
                    if (clone != null)
                    {
                        UnityEngine.Object.DestroyImmediate(clone);
                    }
                }

                if (unifiedMaterial != null)
                {
                    UnityEngine.Object.DestroyImmediate(unifiedMaterial);
                }
            }
        }

        private static Material CreateUnifiedUdimMaterial()
        {
            var shader = Shader.Find("Standard")
                ?? Shader.Find("Universal Render Pipeline/Lit")
                ?? Shader.Find("HDRP/Lit")
                ?? Shader.Find("Sprites/Default");
            if (shader == null)
            {
                throw new InvalidOperationException("未找到可用于临时 UDIM 单材质导出的 Unity Shader。");
            }

            var material = new Material(shader)
            {
                name = UnifiedUdimMaterialName,
                hideFlags = HideFlags.HideAndDontSave
            };
            return material;
        }

        private static void ReplaceRendererMaterials(GameObject root, Material material)
        {
            foreach (var renderer in root.GetComponentsInChildren<Renderer>(true))
            {
                var existing = renderer.sharedMaterials;
                var slotCount = Math.Max(1, existing.Length);
                var unifiedSlots = new Material[slotCount];
                for (var i = 0; i < unifiedSlots.Length; i++)
                {
                    unifiedSlots[i] = material;
                }

                renderer.sharedMaterials = unifiedSlots;
            }
        }

        private static string FindOriginalFbxPath(GameObject root)
        {
            var candidates = new List<UnityEngine.Object>();
            candidates.Add(PrefabUtility.GetCorrespondingObjectFromOriginalSource(root));
            candidates.Add(PrefabUtility.GetCorrespondingObjectFromSource(root));

            var meshFilter = root.GetComponentInChildren<MeshFilter>(true);
            if (meshFilter != null)
            {
                candidates.Add(meshFilter.sharedMesh);
            }

            var skinned = root.GetComponentInChildren<SkinnedMeshRenderer>(true);
            if (skinned != null)
            {
                candidates.Add(skinned.sharedMesh);
            }

            foreach (var candidate in candidates)
            {
                var assetPath = AssetDatabase.GetAssetPath(candidate);
                if (IsFbxAssetPath(assetPath))
                {
                    return AssetPathToFullPath(assetPath);
                }
            }

            return string.Empty;
        }

        private static Type FindFbxModelExporterType()
        {
            foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                var type = assembly.GetType("UnityEditor.Formats.Fbx.Exporter.ModelExporter");
                if (type != null)
                {
                    return type;
                }
            }

            return null;
        }

        private static void InvokeFbxExport(Type exporterType, string modelPath, GameObject[] roots)
        {
            var exportObjects = exporterType.GetMethod(
                "ExportObjects",
                BindingFlags.Public | BindingFlags.Static,
                null,
                new[] { typeof(string), typeof(UnityEngine.Object[]) },
                null);

            if (exportObjects != null)
            {
                exportObjects.Invoke(null, new object[] { modelPath, roots });
                return;
            }

            var exportObject = exporterType.GetMethod(
                "ExportObject",
                BindingFlags.Public | BindingFlags.Static,
                null,
                new[] { typeof(string), typeof(UnityEngine.Object) },
                null);

            if (exportObject != null && roots.Length == 1)
            {
                exportObject.Invoke(null, new object[] { modelPath, roots[0] });
                return;
            }

            throw new MissingMethodException("未找到可用的 ModelExporter.ExportObjects/ExportObject 方法。");
        }

        private static List<BaseColorExport> ExtractBaseColorItems(GameObject[] roots, string textureFolder, string taskName)
        {
            var items = new List<BaseColorExport>();
            foreach (var material in CollectMaterials(roots))
            {
                var materialName = string.IsNullOrEmpty(material.name) ? "Material" : material.name;
                var layerName = "Unity_BaseColor_" + SanitizeLayerName(materialName);
                var udim = TryParseUdim(materialName, out var parsedUdim) ? parsedUdim : 0;
                var texture = GetColorTexture(material);
                if (texture != null)
                {
                    var copied = udim > 0
                        ? CopyUdimTexture(texture, textureFolder, taskName, udim)
                        : CopyTexture(texture, textureFolder, materialName);
                    if (!string.IsNullOrEmpty(copied))
                    {
                        items.Add(BaseColorExport.FromTexture(copied, materialName, layerName, udim));
                        continue;
                    }
                }

                if (TryGetMaterialColor(material, out var color))
                {
                    items.Add(BaseColorExport.FromColor(new[] { color.r, color.g, color.b }, materialName, layerName, udim));
                }
                else
                {
                    items.Add(BaseColorExport.FromColor(new[] { 0.8f, 0.8f, 0.8f }, materialName, layerName, udim));
                }
            }

            return items;
        }

        private static string DetectWorkflow(IReadOnlyList<BaseColorExport> items)
        {
            var udimCount = 0;
            foreach (var item in items)
            {
                if (item.Udim >= 1001 && item.Udim <= 1999)
                {
                    udimCount++;
                }
            }

            return udimCount >= 2 ? WorkflowUvTile : WorkflowTextureSet;
        }

        private static IEnumerable<Material> CollectMaterials(GameObject[] roots)
        {
            var seen = new HashSet<Material>();
            foreach (var root in roots)
            {
                foreach (var renderer in root.GetComponentsInChildren<Renderer>(true))
                {
                    foreach (var material in renderer.sharedMaterials)
                    {
                        if (material != null && seen.Add(material))
                        {
                            yield return material;
                        }
                    }
                }
            }
        }

        private static Texture GetColorTexture(Material material)
        {
            foreach (var propertyName in ColorTextureProperties)
            {
                if (material.HasProperty(propertyName))
                {
                    var texture = material.GetTexture(propertyName);
                    if (texture != null)
                    {
                        return texture;
                    }
                }
            }

            return null;
        }

        private static bool TryGetMaterialColor(Material material, out Color color)
        {
            foreach (var propertyName in ColorProperties)
            {
                if (material.HasProperty(propertyName))
                {
                    color = material.GetColor(propertyName);
                    return true;
                }
            }

            color = Color.white;
            return false;
        }

        private static string CopyTexture(Texture texture, string textureFolder)
        {
            return CopyTexture(texture, textureFolder, string.Empty);
        }

        private static string CopyTexture(Texture texture, string textureFolder, string materialName)
        {
            var assetPath = AssetDatabase.GetAssetPath(texture);
            var sourcePath = AssetPathToFullPath(assetPath);
            if (string.IsNullOrEmpty(sourcePath) || !File.Exists(sourcePath))
            {
                return string.Empty;
            }

            Directory.CreateDirectory(textureFolder);
            var extension = Path.GetExtension(assetPath);
            var fileName = BuildTextureExportFileName(materialName, texture.name, assetPath, extension);
            var target = Path.Combine(textureFolder, fileName);
            File.Copy(sourcePath, target, true);
            return target;
        }

        private static string CopyUdimTexture(Texture texture, string textureFolder, string taskName, int udim)
        {
            var assetPath = AssetDatabase.GetAssetPath(texture);
            var sourcePath = AssetPathToFullPath(assetPath);
            if (string.IsNullOrEmpty(sourcePath) || !File.Exists(sourcePath))
            {
                return string.Empty;
            }

            Directory.CreateDirectory(textureFolder);
            var extension = Path.GetExtension(assetPath);
            var safeTaskName = SanitizeFileName(taskName);
            if (string.IsNullOrEmpty(safeTaskName))
            {
                safeTaskName = "Unity_BaseColor";
            }

            var target = Path.Combine(textureFolder, safeTaskName + "_BaseColor." + udim + extension);
            File.Copy(sourcePath, target, true);
            return target;
        }

        private static string BuildTextureExportFileName(string materialName, string textureName, string assetPath, string extension)
        {
            var prefix = SanitizeFileName(materialName);
            var name = SanitizeFileName(textureName);
            var hash = ShortHash(assetPath);
            if (string.IsNullOrEmpty(prefix))
            {
                prefix = "Material";
            }
            if (string.IsNullOrEmpty(name))
            {
                name = "Texture";
            }

            return prefix + "_" + name + "_" + hash + extension;
        }

        private static string ShortHash(string value)
        {
            unchecked
            {
                var hash = 23;
                foreach (var ch in value ?? string.Empty)
                {
                    hash = hash * 31 + ch;
                }

                return ((uint)hash).ToString("x8", CultureInfo.InvariantCulture).Substring(0, 8);
            }
        }

        private static bool TryParseUdim(string materialName, out int udim)
        {
            udim = 0;
            if (string.IsNullOrEmpty(materialName) || materialName.Length < 4)
            {
                return false;
            }

            var start = materialName.Length - 4;
            if (start > 0 && materialName[start - 1] != '_')
            {
                return false;
            }

            if (!int.TryParse(materialName.Substring(start, 4), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value))
            {
                return false;
            }

            if (value < 1001 || value > 1999)
            {
                return false;
            }

            udim = value;
            return true;
        }

        private static string SanitizeLayerName(string value)
        {
            var safe = SanitizeFileName(value);
            return string.IsNullOrEmpty(safe) ? "Material" : safe;
        }

        private static PainterCommandResponse SendToPainter(PainterCommandRequest request)
        {
            return SendRawJsonToPainter(request.ToJson(false));
        }

        private static PainterPluginStatus CheckPainterPluginVersion()
        {
            var response = SendRawJsonToPainter("{\"command\":\"get_unity_basecolor_plugin_status\",\"params\":{}}");
            if (!string.IsNullOrEmpty(response.error))
            {
                if (IsUnknownCommandError(response.error))
                {
                    return PainterPluginStatus.Error(BuildOutdatedPainterPluginMessage("(旧插件不支持版本检查命令)"));
                }

                return PainterPluginStatus.Error(response.error);
            }

            var status = JsonUtility.FromJson<PainterPluginStatusJson>(response.raw);
            var actualVersion = status != null ? status.plugin_version : string.Empty;
            if (!string.Equals(actualVersion, ExpectedPainterPluginVersion, StringComparison.Ordinal))
            {
                var detail = string.IsNullOrEmpty(actualVersion) ? "(未读取到版本号)" : "当前版本: " + actualVersion;
                return PainterPluginStatus.Error(BuildOutdatedPainterPluginMessage(detail));
            }

            return PainterPluginStatus.Success(actualVersion);
        }

        private static string BuildOutdatedPainterPluginMessage(string detail)
        {
            return "Substance Painter 插件版本过旧。\n"
                   + "请在 SP 的 Python > Plugins 中关闭并重新启用 painter_plugin，或重启 SP。\n"
                   + "期望版本: " + ExpectedPainterPluginVersion + "\n"
                   + detail;
        }

        private static bool IsUnknownCommandError(string error)
        {
            return !string.IsNullOrEmpty(error) &&
                   error.IndexOf("Unknown command", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static PainterCommandResponse SendRawJsonToPainter(string json)
        {
            var payload = json + "\n";
            using (var client = new TcpClient())
            {
                var connect = client.BeginConnect(PainterHost, PainterPort, null, null);
                if (!connect.AsyncWaitHandle.WaitOne(2000))
                {
                    return PainterCommandResponse.Error("无法连接 Substance Painter。请确认 SP 已打开，并启用 Python > Plugins > painter_plugin。");
                }

                client.EndConnect(connect);
                client.ReceiveTimeout = PainterTimeoutMs;
                client.SendTimeout = PainterTimeoutMs;

                var bytes = Encoding.UTF8.GetBytes(payload);
                using (var stream = client.GetStream())
                {
                    stream.Write(bytes, 0, bytes.Length);

                    var buffer = new byte[4096];
                    var response = new MemoryStream();
                    int read;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        response.Write(buffer, 0, read);
                    }

                    var raw = Encoding.UTF8.GetString(response.ToArray()).Trim();
                    var parsed = JsonUtility.FromJson<PainterJsonResponse>(raw);
                    if (parsed != null && !string.IsNullOrEmpty(parsed.error))
                    {
                        return PainterCommandResponse.Error(parsed.error, raw);
                    }

                    return PainterCommandResponse.Success(raw);
                }
            }
        }

        private static bool IsFbxAssetPath(string path)
        {
            return !string.IsNullOrEmpty(path) &&
                   string.Equals(Path.GetExtension(path), ".fbx", StringComparison.OrdinalIgnoreCase);
        }

        private static string AssetPathToFullPath(string assetPath)
        {
            if (string.IsNullOrEmpty(assetPath))
            {
                return string.Empty;
            }

            var projectRoot = Directory.GetParent(Application.dataPath).FullName;
            return Path.GetFullPath(Path.Combine(projectRoot, assetPath));
        }

        private static string SanitizeFileName(string value)
        {
            var invalid = Path.GetInvalidFileNameChars();
            var builder = new StringBuilder(value.Length);
            foreach (var ch in value)
            {
                builder.Append(Array.IndexOf(invalid, ch) >= 0 ? '_' : ch);
            }

            return builder.ToString();
        }

        private void Log(string message)
        {
            logs.Add(DateTime.Now.ToString("HH:mm:ss", CultureInfo.InvariantCulture) + "  " + message);
            Debug.Log("[Unity到SP] " + message);
        }

        private void ShowError(string message)
        {
            Log(message);
            EditorUtility.DisplayDialog("Unity到SP", message, "确定");
        }

        [Serializable]
        private sealed class PainterCommandRequest
        {
            public string command;
            public PainterTaskParams Params;

            public string ToJson(bool pretty)
            {
                var indent = pretty ? "  " : string.Empty;
                var newline = pretty ? "\n" : string.Empty;
                var innerIndent = pretty ? "    " : string.Empty;
                var builder = new StringBuilder();
                builder.Append("{").Append(newline);
                builder.Append(indent).Append("\"command\":\"").Append(EscapeJson(command)).Append("\",").Append(newline);
                builder.Append(indent).Append("\"params\":{").Append(newline);
                builder.Append(innerIndent).Append("\"mesh_file_path\":\"").Append(EscapeJson(Params.mesh_file_path)).Append("\",").Append(newline);
                builder.Append(innerIndent).Append("\"workflow\":\"").Append(EscapeJson(Params.workflow)).Append("\",").Append(newline);
                builder.Append(innerIndent).Append("\"basecolor_texture_path\":\"").Append(EscapeJson(Params.basecolor_texture_path)).Append("\",").Append(newline);
                builder.Append(innerIndent).Append("\"basecolor_color\":[")
                    .Append(FormatFloat(Params.basecolor_color[0])).Append(",")
                    .Append(FormatFloat(Params.basecolor_color[1])).Append(",")
                    .Append(FormatFloat(Params.basecolor_color[2])).Append("],").Append(newline);
                builder.Append(innerIndent).Append("\"basecolor_items\":[").Append(newline);
                if (Params.basecolor_items != null)
                {
                    for (var i = 0; i < Params.basecolor_items.Length; i++)
                    {
                        var item = Params.basecolor_items[i];
                        builder.Append(innerIndent).Append(innerIndent).Append("{").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"material_name\":\"")
                            .Append(EscapeJson(item.MaterialName)).Append("\",").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"layer_name\":\"")
                            .Append(EscapeJson(item.LayerName)).Append("\",").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"basecolor_texture_path\":\"")
                            .Append(EscapeJson(item.TexturePath)).Append("\",").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"basecolor_color\":[")
                            .Append(FormatFloat(item.Color[0])).Append(",")
                            .Append(FormatFloat(item.Color[1])).Append(",")
                            .Append(FormatFloat(item.Color[2])).Append("],").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"udim\":")
                            .Append(item.Udim).Append(",").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"tile_u\":")
                            .Append(item.TileU).Append(",").Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append(innerIndent).Append("\"tile_v\":")
                            .Append(item.TileV).Append(newline);
                        builder.Append(innerIndent).Append(innerIndent).Append("}");
                        if (i < Params.basecolor_items.Length - 1)
                        {
                            builder.Append(",");
                        }
                        builder.Append(newline);
                    }
                }
                builder.Append(innerIndent).Append("],").Append(newline);
                builder.Append(innerIndent).Append("\"project_file_path\":\"").Append(EscapeJson(Params.project_file_path)).Append("\",").Append(newline);
                builder.Append(innerIndent).Append("\"task_name\":\"").Append(EscapeJson(Params.task_name)).Append("\",").Append(newline);
                builder.Append(innerIndent).Append("\"resolution\":").Append(Params.resolution).Append(newline);
                builder.Append(indent).Append("}").Append(newline);
                builder.Append("}");
                return builder.ToString();
            }

            private static string EscapeJson(string value)
            {
                if (string.IsNullOrEmpty(value))
                {
                    return string.Empty;
                }

                return value
                    .Replace("\\", "\\\\")
                    .Replace("\"", "\\\"")
                    .Replace("\r", "\\r")
                    .Replace("\n", "\\n")
                    .Replace("\t", "\\t");
            }

            private static string FormatFloat(float value)
            {
                return value.ToString("0.######", CultureInfo.InvariantCulture);
            }
        }

        [Serializable]
        private sealed class PainterTaskParams
        {
            public string mesh_file_path;
            public string workflow;
            public string basecolor_texture_path;
            public float[] basecolor_color;
            public BaseColorExport[] basecolor_items;
            public string project_file_path;
            public string task_name;
            public int resolution;
        }

        [Serializable]
        private sealed class PainterJsonResponse
        {
            public string error;
        }

        [Serializable]
        private sealed class PainterPluginStatusJson
        {
            public string plugin_version;
        }

        private sealed class PainterCommandResponse
        {
            public string error;
            public string raw;

            public static PainterCommandResponse Success(string raw)
            {
                return new PainterCommandResponse { raw = raw };
            }

            public static PainterCommandResponse Error(string error, string raw = "")
            {
                return new PainterCommandResponse { error = error, raw = raw };
            }
        }

        private sealed class PainterPluginStatus
        {
            public string error;
            public string pluginVersion;

            public static PainterPluginStatus Success(string pluginVersion)
            {
                return new PainterPluginStatus { pluginVersion = pluginVersion };
            }

            public static PainterPluginStatus Error(string error)
            {
                return new PainterPluginStatus { error = error };
            }
        }

        private sealed class BaseColorExport
        {
            public string MaterialName { get; private set; }
            public string LayerName { get; private set; }
            public string TexturePath { get; private set; }
            public float[] Color { get; private set; }
            public string Description { get; private set; }
            public int Udim { get; private set; }
            public int TileU { get; private set; }
            public int TileV { get; private set; }

            public static BaseColorExport FromTexture(string path, string materialName)
            {
                return FromTexture(path, materialName, "Unity_BaseColor");
            }

            public static BaseColorExport FromTexture(string path, string materialName, string layerName)
            {
                return FromTexture(path, materialName, layerName, 0);
            }

            public static BaseColorExport FromTexture(string path, string materialName, string layerName, int udim)
            {
                return new BaseColorExport
                {
                    MaterialName = materialName,
                    LayerName = layerName,
                    TexturePath = path,
                    Color = new[] { 1f, 1f, 1f },
                    Description = "贴图: " + path + " (" + materialName + ")",
                    Udim = udim,
                    TileU = UdimToTileU(udim),
                    TileV = UdimToTileV(udim)
                };
            }

            public static BaseColorExport FromColor(float[] color, string source)
            {
                return FromColor(color, source, "Unity_BaseColor");
            }

            public static BaseColorExport FromColor(float[] color, string source, string layerName)
            {
                return FromColor(color, source, layerName, 0);
            }

            public static BaseColorExport FromColor(float[] color, string source, string layerName, int udim)
            {
                return new BaseColorExport
                {
                    MaterialName = source,
                    LayerName = layerName,
                    TexturePath = string.Empty,
                    Color = color,
                    Description = "颜色: [" + color[0].ToString("0.###", CultureInfo.InvariantCulture) + ", " +
                                  color[1].ToString("0.###", CultureInfo.InvariantCulture) + ", " +
                                  color[2].ToString("0.###", CultureInfo.InvariantCulture) + "] (" + source + ")",
                    Udim = udim,
                    TileU = UdimToTileU(udim),
                    TileV = UdimToTileV(udim)
                };
            }

            private static int UdimToTileU(int udim)
            {
                return udim >= 1001 ? (udim - 1001) % 10 : 0;
            }

            private static int UdimToTileV(int udim)
            {
                return udim >= 1001 ? (udim - 1001) / 10 : 0;
            }
        }
    }
}

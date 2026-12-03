using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;
using XxTools.BlenderBackend;
using Debug = UnityEngine.Debug;
using Object = UnityEngine.Object;

namespace TextureRemapTool.Editor
{
    public sealed class TextureRemapWindow : EditorWindow
    {
        private const string WindowName = "Unity贴图重映射工具";
        private const string BlenderBackendRoot = @"public-example/BlenderBackend";

        private string blenderPath;
        private GameObject sourceModel;
        private GameObject targetModel;
        private readonly List<GameObject> sourceModelList = new List<GameObject>();
        private readonly List<GameObject> targetModelList = new List<GameObject>();
        private Texture2D sourceBaseColor;
        private Texture2D baseAtlas;
        private bool useBaseAtlas = true;
        private string outputFolder;
        private int resolution;
        private float rayDistance;
        private bool autoAlign;
        private bool applyToTargetMaterial = true;
        private bool showAdvancedBatchMode;
        private bool running;
        private string status = "就绪";
        private Vector2 scroll;
        private Vector2 statusScroll;

        [MenuItem("Tools/Xx工具箱/Unity贴图重映射工具")]
        public static void Open()
        {
            GetWindow<TextureRemapWindow>(WindowName);
        }

        private void OnEnable()
        {
            blenderPath = TextureRemapSettings.BlenderPath;
            outputFolder = TextureRemapSettings.OutputFolder;
            resolution = TextureRemapSettings.Resolution;
            rayDistance = TextureRemapSettings.RayDistance;
            autoAlign = TextureRemapSettings.AutoAlign;
        }

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField(WindowName, EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("把源模型 BaseColor 贴图烘焙到目标模型已有 UV 上。适用于同形、已对齐、UV 不同的两个模型。v1 只处理 BaseColor。", MessageType.Info);

            using (new EditorGUI.DisabledScope(running))
            {
                DrawBlenderPath();
                EditorGUILayout.Space(8);
                DrawInputs();
                EditorGUILayout.Space(8);
                DrawOutputSettings();
                EditorGUILayout.Space(12);

                using (new EditorGUILayout.HorizontalScope())
                {
                    GUILayout.FlexibleSpace();
                    if (GUILayout.Button("开始重映射", GUILayout.Height(32), GUILayout.MinWidth(180)))
                    {
                        _ = RunAsync();
                    }
                }
            }

            if (running)
            {
                EditorGUILayout.HelpBox("Blender 后台处理中，可以继续查看下方日志。", MessageType.Info);
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("日志", EditorStyles.boldLabel);
            statusScroll = EditorGUILayout.BeginScrollView(statusScroll, GUILayout.MinHeight(140), GUILayout.MaxHeight(260));
            EditorGUILayout.TextArea(status, GUILayout.ExpandHeight(true));
            EditorGUILayout.EndScrollView();
            EditorGUILayout.EndScrollView();
        }

        private void DrawBlenderPath()
        {
            EditorGUILayout.LabelField("Blender", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                blenderPath = EditorGUILayout.TextField("blender.exe", blenderPath);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selected = EditorUtility.OpenFilePanel("选择 blender.exe", Path.GetDirectoryName(blenderPath) ?? string.Empty, "exe");
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        blenderPath = selected;
                    }
                }
            }
        }

        private void DrawInputs()
        {
            EditorGUILayout.LabelField("输入", EditorStyles.boldLabel);
            sourceModel = (GameObject)EditorGUILayout.ObjectField("源模型", sourceModel, typeof(GameObject), true);
            targetModel = (GameObject)EditorGUILayout.ObjectField("目标模型", targetModel, typeof(GameObject), true);
            sourceBaseColor = (Texture2D)EditorGUILayout.ObjectField("源 BaseColor", sourceBaseColor, typeof(Texture2D), false);
            useBaseAtlas = EditorGUILayout.Toggle("使用目标图集作为底图", useBaseAtlas);
            using (new EditorGUI.DisabledScope(!useBaseAtlas))
            {
                baseAtlas = (Texture2D)EditorGUILayout.ObjectField("目标图集底图", baseAtlas, typeof(Texture2D), false);
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("从当前选择填入源/目标", GUILayout.Height(24)))
                {
                    FillFromSelection();
                }
            }

            EditorGUILayout.Space(4);
            EditorGUILayout.HelpBox("只需要重映射一个模型时，另外两个共用图集的模型不用拖进来；它们的贴图内容会从目标图集底图保留。", MessageType.None);
            DrawAdvancedBatchMode();
        }

        private void DrawAdvancedBatchMode()
        {
            showAdvancedBatchMode = EditorGUILayout.Foldout(showAdvancedBatchMode, "高级：多模型批量模式", true);
            if (!showAdvancedBatchMode)
            {
                return;
            }

            EditorGUILayout.HelpBox("仅在多个模型都需要重新 bake 到同一张目标 UV 图集时使用。列表不为空时会按列表顺序一一配对，并忽略上方单模型输入。", MessageType.Info);

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("把上方源/目标加入列表", GUILayout.Height(24)))
                {
                    AddSingleInputsToLists();
                }
            }

            DrawObjectList("源模型列表", sourceModelList);
            DrawObjectList("目标模型列表", targetModelList);

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("当前选择追加到源列表", GUILayout.Height(24)))
                {
                    AddSelectionToList(sourceModelList);
                }

                if (GUILayout.Button("当前选择追加到目标列表", GUILayout.Height(24)))
                {
                    AddSelectionToList(targetModelList);
                }
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("清空源列表", GUILayout.Height(22)))
                {
                    sourceModelList.Clear();
                }

                if (GUILayout.Button("清空目标列表", GUILayout.Height(22)))
                {
                    targetModelList.Clear();
                }
            }
        }

        private static void DrawObjectList(string label, List<GameObject> models)
        {
            EditorGUILayout.LabelField(label + " (" + CountValidModels(models) + ")", EditorStyles.boldLabel);
            for (var index = 0; index < models.Count; index++)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    models[index] = (GameObject)EditorGUILayout.ObjectField(index + 1 + ".", models[index], typeof(GameObject), true);
                    if (GUILayout.Button("移除", GUILayout.Width(52)))
                    {
                        models.RemoveAt(index);
                        index--;
                    }
                }
            }
        }

        private void AddSingleInputsToLists()
        {
            if (sourceModel != null && !sourceModelList.Contains(sourceModel))
            {
                sourceModelList.Add(sourceModel);
            }

            if (targetModel != null && !targetModelList.Contains(targetModel))
            {
                targetModelList.Add(targetModel);
            }
        }

        private static void AddSelectionToList(List<GameObject> models)
        {
            foreach (var selected in Selection.gameObjects)
            {
                if (selected != null && !models.Contains(selected))
                {
                    models.Add(selected);
                }
            }
        }

        private void DrawOutputSettings()
        {
            EditorGUILayout.LabelField("输出", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                outputFolder = EditorGUILayout.TextField("输出目录", outputFolder);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    SelectOutputFolder();
                }
            }

            DrawOutputFolderDropArea();
            resolution = EditorGUILayout.IntPopup("分辨率", resolution, new[] { "1024", "2048", "4096" }, new[] { 1024, 2048, 4096 });
            rayDistance = EditorGUILayout.FloatField("投射距离", Mathf.Max(0.0001f, rayDistance));
            autoAlign = EditorGUILayout.Toggle("自动对齐源模型到目标模型", autoAlign);
            if (autoAlign)
            {
                EditorGUILayout.HelpBox("自动对齐只会移动并等比缩放源模型到目标模型包围盒，不自动旋转，也不会修改目标模型。", MessageType.Info);
            }

            applyToTargetMaterial = EditorGUILayout.Toggle("回填到目标材质", applyToTargetMaterial);
        }

        private void SelectOutputFolder()
        {
            var currentFolder = ToProjectAbsolutePath(string.IsNullOrWhiteSpace(outputFolder) ? "Assets" : outputFolder);
            if (!Directory.Exists(currentFolder))
            {
                currentFolder = Application.dataPath;
            }

            var selected = EditorUtility.OpenFolderPanel("选择输出目录", currentFolder, string.Empty);
            if (string.IsNullOrWhiteSpace(selected))
            {
                return;
            }

            SetOutputFolderFromAbsolutePath(selected);
        }

        private void DrawOutputFolderDropArea()
        {
            var rect = GUILayoutUtility.GetRect(0, 34, GUILayout.ExpandWidth(true));
            GUI.Box(rect, "拖入 Project 内的文件夹作为输出目录", EditorStyles.helpBox);

            var currentEvent = Event.current;
            if (!rect.Contains(currentEvent.mousePosition))
            {
                return;
            }

            if (currentEvent.type == EventType.DragUpdated || currentEvent.type == EventType.DragPerform)
            {
                DragAndDrop.visualMode = DragAndDropVisualMode.Copy;
                if (currentEvent.type == EventType.DragPerform)
                {
                    DragAndDrop.AcceptDrag();
                    foreach (var path in DragAndDrop.paths)
                    {
                        if (TrySetOutputFolderFromDraggedPath(path))
                        {
                            GUI.changed = true;
                            break;
                        }
                    }
                }

                currentEvent.Use();
            }
        }

        private bool TrySetOutputFolderFromDraggedPath(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return false;
            }

            var absolutePath = Path.IsPathRooted(path)
                ? path
                : Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), path));

            if (!Directory.Exists(absolutePath))
            {
                status = "请拖入 Project 面板里的文件夹。";
                return false;
            }

            return SetOutputFolderFromAbsolutePath(absolutePath);
        }

        private bool SetOutputFolderFromAbsolutePath(string absolutePath)
        {
            var assetPath = AbsoluteToAssetPath(absolutePath);
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                status = "输出目录必须在当前 Unity 项目内。";
                return false;
            }

            outputFolder = assetPath;
            TextureRemapSettings.OutputFolder = outputFolder;
            return true;
        }

        private void FillFromSelection()
        {
            var selection = Selection.gameObjects;
            if (selection.Length >= 1)
            {
                sourceModel = selection[0];
            }

            if (selection.Length >= 2)
            {
                targetModel = selection[1];
            }
        }

        private async Task RunAsync()
        {
            SaveSettings();
            if (!ValidateInputs(out var sourceModelPaths, out var targetModelPaths, out var sourceTexturePath, out var baseAtlasPath, out var outputTexturePath))
            {
                Repaint();
                return;
            }

            running = true;
            status = "开始调用 Blender 后台重映射...\n";
            Repaint();

            try
            {
                var scriptPath = ResolveBlenderScriptPath();
                var processLog = await RunTextureRemapWithBackendOrFallback(scriptPath, sourceModelPaths, targetModelPaths, sourceTexturePath, baseAtlasPath, outputTexturePath);

                AssetDatabase.Refresh();
                ImportOutputTexture(outputTexturePath);
                if (applyToTargetMaterial)
                {
                    ApplyTextureToTargetMaterials(outputTexturePath, GetEffectiveTargetModels());
                }

                var outputAssetPath = AbsoluteToAssetPath(outputTexturePath);
                status = BuildSummary(sourceModelPaths, targetModelPaths, sourceTexturePath, baseAtlasPath, outputTexturePath, processLog);
                Debug.Log("贴图重映射完成：" + outputAssetPath);
            }
            catch (Exception exception)
            {
                status = "执行失败：\n" + exception.Message;
                Debug.LogError(exception);
            }
            finally
            {
                running = false;
                Repaint();
            }
        }

        private async Task<string> RunTextureRemapWithBackendOrFallback(string scriptPath, string[] sourceModelPaths, string[] targetModelPaths, string sourceTexturePath, string baseAtlasPath, string outputTexturePath)
        {
            try
            {
                var backendLog = await RunTextureRemapBackend(scriptPath, sourceModelPaths, targetModelPaths, sourceTexturePath, baseAtlasPath, outputTexturePath);
                return "Blender 底座执行成功。\n" + backendLog;
            }
            catch (Exception backendException)
            {
                var arguments = BuildBlenderArguments(scriptPath, sourceModelPaths, targetModelPaths, sourceTexturePath, baseAtlasPath, outputTexturePath);
                var fallbackLog = await RunProcessAsync(blenderPath, arguments);
                return "Blender 底座失败，已切回旧流程：\n" + backendException.Message + "\n\n" + fallbackLog;
            }
        }

        private async Task<string> RunTextureRemapBackend(string scriptPath, string[] sourceModelPaths, string[] targetModelPaths, string sourceTexturePath, string baseAtlasPath, string outputTexturePath)
        {
            var backendRoot = BlenderBackendClient.ResolveBackendRoot(BlenderBackendRoot);
            if (!Directory.Exists(backendRoot))
            {
                throw new DirectoryNotFoundException("找不到 Blender 底座目录：" + backendRoot);
            }

            var parameters = new StringBuilder();
            parameters.Append("{");
            AppendJsonArray(parameters, "source_models", sourceModelPaths, false);
            AppendJsonArray(parameters, "target_models", targetModelPaths, true);
            AppendJsonProperty(parameters, "source_texture", sourceTexturePath, true);
            AppendJsonProperty(parameters, "base_atlas", baseAtlasPath ?? string.Empty, true);
            AppendJsonProperty(parameters, "output_texture", outputTexturePath, true);
            AppendJsonProperty(parameters, "bake_script", scriptPath, true);
            AppendJsonNumber(parameters, "resolution", resolution, true);
            AppendJsonNumber(parameters, "ray_distance", rayDistance, true);
            AppendJsonNumber(parameters, "margin", 16, true);
            AppendJsonBool(parameters, "auto_align", autoAlign, true);
            parameters.Append("}");

            var result = await BlenderBackendClient.RunTaskAsync(backendRoot, "texture_auto_mapping", parameters.ToString(), blenderPath);
            BlenderBackendClient.EnsureOutputFile(result, outputTexturePath);
            return result.Stdout + result.Stderr + "\nResult: " + result.ResultJsonPath;
        }

        private void SaveSettings()
        {
            TextureRemapSettings.BlenderPath = blenderPath;
            TextureRemapSettings.OutputFolder = outputFolder;
            TextureRemapSettings.Resolution = resolution;
            TextureRemapSettings.RayDistance = rayDistance;
            TextureRemapSettings.AutoAlign = autoAlign;
        }

        private bool ValidateInputs(out string[] sourceModelPaths, out string[] targetModelPaths, out string sourceTexturePath, out string baseAtlasPath, out string outputTexturePath)
        {
            var sourceModels = GetEffectiveSourceModels();
            var targetModels = GetEffectiveTargetModels();
            sourceModelPaths = ResolveModelPaths(sourceModels);
            targetModelPaths = ResolveModelPaths(targetModels);
            sourceTexturePath = ResolveAssetFullPath(sourceBaseColor);
            baseAtlasPath = useBaseAtlas ? ResolveAssetFullPath(baseAtlas) : string.Empty;
            outputTexturePath = string.Empty;

            if (string.IsNullOrWhiteSpace(blenderPath) || !File.Exists(blenderPath))
            {
                status = "找不到 blender.exe，请检查 Blender 路径。";
                return false;
            }

            if (sourceModels.Length == 0 || targetModels.Length == 0)
            {
                status = "请至少填写一组源模型和目标模型。";
                return false;
            }

            if (sourceModels.Length != targetModels.Length)
            {
                status = "源模型列表和目标模型列表数量必须一致，当前源：" + sourceModels.Length + "，目标：" + targetModels.Length + "。";
                return false;
            }

            if (sourceModelPaths.Length != sourceModels.Length || HasMissingFile(sourceModelPaths))
            {
                status = "源模型必须来自 FBX / OBJ / GLB / GLTF 等可供 Blender 读取的模型文件。";
                return false;
            }

            if (targetModelPaths.Length != targetModels.Length || HasMissingFile(targetModelPaths))
            {
                status = "目标模型必须来自 FBX / OBJ / GLB / GLTF 等可供 Blender 读取的模型文件。";
                return false;
            }

            if (string.IsNullOrWhiteSpace(sourceTexturePath) || !File.Exists(sourceTexturePath))
            {
                status = "源 BaseColor 贴图不存在。";
                return false;
            }

            if (useBaseAtlas && (string.IsNullOrWhiteSpace(baseAtlasPath) || !File.Exists(baseAtlasPath)))
            {
                status = "启用底图模式时，必须指定已存在的目标图集底图。";
                return false;
            }

            var outputAbsoluteFolder = ToProjectAbsolutePath(outputFolder);
            var outputAssetFolder = AbsoluteToAssetPath(outputAbsoluteFolder);
            if (string.IsNullOrWhiteSpace(outputAssetFolder))
            {
                status = "输出目录必须在当前 Unity 项目内，例如 Assets/TextureRemapOutput。";
                return false;
            }

            Directory.CreateDirectory(outputAbsoluteFolder);
            outputTexturePath = Path.Combine(outputAbsoluteFolder, BuildOutputFileName(targetModels[0]));
            return true;
        }

        private GameObject[] GetEffectiveSourceModels()
        {
            return UseAdvancedModelLists() ? GetValidModels(sourceModelList) : GetFallbackModel(sourceModel);
        }

        private GameObject[] GetEffectiveTargetModels()
        {
            return UseAdvancedModelLists() ? GetValidModels(targetModelList) : GetFallbackModel(targetModel);
        }

        private bool UseAdvancedModelLists()
        {
            return CountValidModels(sourceModelList) > 0 || CountValidModels(targetModelList) > 0;
        }

        private static GameObject[] GetFallbackModel(GameObject fallback)
        {
            return fallback == null ? new GameObject[0] : new[] { fallback };
        }

        private static GameObject[] GetValidModels(List<GameObject> models)
        {
            var result = new List<GameObject>();
            foreach (var model in models)
            {
                if (model != null)
                {
                    result.Add(model);
                }
            }

            return result.ToArray();
        }

        private static int CountValidModels(List<GameObject> models)
        {
            var count = 0;
            foreach (var model in models)
            {
                if (model != null)
                {
                    count++;
                }
            }

            return count;
        }

        private static string[] ResolveModelPaths(GameObject[] models)
        {
            var paths = new List<string>();
            foreach (var model in models)
            {
                var path = ResolveModelPath(model);
                if (!string.IsNullOrWhiteSpace(path))
                {
                    paths.Add(path);
                }
            }

            return paths.ToArray();
        }

        private static bool HasMissingFile(string[] paths)
        {
            if (paths.Length == 0)
            {
                return true;
            }

            foreach (var path in paths)
            {
                if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                {
                    return true;
                }
            }

            return false;
        }

        private static string ResolveModelPath(GameObject model)
        {
            if (model == null)
            {
                return string.Empty;
            }

            var prefab = PrefabUtility.GetCorrespondingObjectFromSource(model);
            var asset = prefab != null ? prefab : model;
            var path = AssetDatabase.GetAssetPath(asset);
            if (string.IsNullOrWhiteSpace(path))
            {
                path = AssetDatabase.GetAssetPath(model);
            }

            if (string.IsNullOrWhiteSpace(path))
            {
                return string.Empty;
            }

            var extension = Path.GetExtension(path).ToLowerInvariant();
            if (extension != ".fbx" && extension != ".obj" && extension != ".glb" && extension != ".gltf")
            {
                return string.Empty;
            }

            return Path.GetFullPath(path);
        }

        private static string ResolveAssetFullPath(Object asset)
        {
            if (asset == null)
            {
                return string.Empty;
            }

            var path = AssetDatabase.GetAssetPath(asset);
            return string.IsNullOrWhiteSpace(path) ? string.Empty : Path.GetFullPath(path);
        }

        private static string BuildOutputFileName(GameObject target)
        {
            var cleanName = target != null ? target.name : "Target";
            foreach (var invalid in Path.GetInvalidFileNameChars())
            {
                cleanName = cleanName.Replace(invalid, '_');
            }

            return cleanName + "_BaseColor_Remapped.png";
        }

        private static string ResolveBlenderScriptPath()
        {
            var guids = AssetDatabase.FindAssets("texture_remap_bake");
            foreach (var guid in guids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (path.EndsWith("texture_remap_bake.py", StringComparison.OrdinalIgnoreCase))
                {
                    return Path.GetFullPath(path);
                }
            }

            throw new FileNotFoundException("找不到 Blender 后台脚本 texture_remap_bake.py。");
        }

        private string BuildBlenderArguments(string scriptPath, string[] sourceModelPaths, string[] targetModelPaths, string sourceTexturePath, string baseAtlasPath, string outputTexturePath)
        {
            var builder = new StringBuilder();
            builder.Append("--background ");
            builder.Append("--factory-startup ");
            builder.Append("--python ").Append(Quote(scriptPath)).Append(" ");
            builder.Append("-- ");
            builder.Append("--source-models ");
            AppendQuotedPaths(builder, sourceModelPaths);
            builder.Append("--target-models ");
            AppendQuotedPaths(builder, targetModelPaths);
            builder.Append("--source-texture ").Append(Quote(sourceTexturePath)).Append(" ");
            if (!string.IsNullOrWhiteSpace(baseAtlasPath))
            {
                builder.Append("--base-atlas ").Append(Quote(baseAtlasPath)).Append(" ");
            }

            builder.Append("--output-texture ").Append(Quote(outputTexturePath)).Append(" ");
            builder.Append("--resolution ").Append(resolution).Append(" ");
            builder.Append("--ray-distance ").Append(rayDistance.ToString("0.####")).Append(" ");
            builder.Append("--margin 16");

            if (autoAlign)
            {
                builder.Append(" --auto-align");
            }

            return builder.ToString();
        }

        private static void AppendQuotedPaths(StringBuilder builder, string[] paths)
        {
            foreach (var path in paths)
            {
                builder.Append(Quote(path)).Append(" ");
            }
        }

        private static void AppendJsonArray(StringBuilder builder, string name, string[] values, bool prependComma)
        {
            if (prependComma)
            {
                builder.Append(",");
            }

            builder.Append("\"").Append(name).Append("\":[");
            for (var index = 0; index < values.Length; index++)
            {
                if (index > 0)
                {
                    builder.Append(",");
                }

                builder.Append("\"").Append(EscapeJson(values[index])).Append("\"");
            }

            builder.Append("]");
        }

        private static void AppendJsonProperty(StringBuilder builder, string name, string value, bool prependComma)
        {
            if (prependComma)
            {
                builder.Append(",");
            }

            builder.Append("\"").Append(name).Append("\":\"").Append(EscapeJson(value ?? string.Empty)).Append("\"");
        }

        private static void AppendJsonNumber(StringBuilder builder, string name, float value, bool prependComma)
        {
            if (prependComma)
            {
                builder.Append(",");
            }

            builder.Append("\"").Append(name).Append("\":").Append(value.ToString(System.Globalization.CultureInfo.InvariantCulture));
        }

        private static void AppendJsonBool(StringBuilder builder, string name, bool value, bool prependComma)
        {
            if (prependComma)
            {
                builder.Append(",");
            }

            builder.Append("\"").Append(name).Append("\":").Append(value ? "true" : "false");
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty)
                .Replace("\\", "\\\\")
                .Replace("\"", "\\\"")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n");
        }

        private static async Task<string> RunProcessAsync(string fileName, string arguments)
        {
            var builder = new StringBuilder();
            var startInfo = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };

            using (var process = new Process { StartInfo = startInfo, EnableRaisingEvents = true })
            {
                process.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) builder.AppendLine(e.Data); };
                process.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) builder.AppendLine(e.Data); };

                if (!process.Start())
                {
                    throw new InvalidOperationException("无法启动 Blender。");
                }

                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                await Task.Run(() => process.WaitForExit());

                builder.AppendLine("Blender ExitCode: " + process.ExitCode);
                if (process.ExitCode != 0)
                {
                    throw new InvalidOperationException(builder.ToString());
                }
            }

            return builder.ToString();
        }

        private static void ImportOutputTexture(string outputTexturePath)
        {
            if (!File.Exists(outputTexturePath))
            {
                throw new FileNotFoundException("Blender 未生成输出贴图。", outputTexturePath);
            }

            var assetPath = AbsoluteToAssetPath(outputTexturePath);
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null)
            {
                throw new InvalidOperationException("输出贴图导入失败：" + assetPath);
            }

            importer.textureType = TextureImporterType.Default;
            importer.sRGBTexture = true;
            importer.alphaSource = TextureImporterAlphaSource.FromInput;
            importer.SaveAndReimport();
        }

        private void ApplyTextureToTargetMaterials(string outputTexturePath, GameObject[] targets)
        {
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(AbsoluteToAssetPath(outputTexturePath));
            if (texture == null)
            {
                return;
            }

            foreach (var target in targets)
            {
                if (target == null)
                {
                    continue;
                }

                foreach (var renderer in target.GetComponentsInChildren<Renderer>(true))
                {
                    if (renderer == null || renderer.sharedMaterial == null)
                    {
                        continue;
                    }

                    Undo.RecordObject(renderer.sharedMaterial, "Apply remapped base color");
                    SetMaterialTexture(renderer.sharedMaterial, texture, "_BaseMap", "_MainTex");
                    EditorUtility.SetDirty(renderer.sharedMaterial);
                }
            }
        }

        private static void SetMaterialTexture(Material material, Texture texture, params string[] propertyNames)
        {
            foreach (var propertyName in propertyNames)
            {
                if (material.HasProperty(propertyName))
                {
                    material.SetTexture(propertyName, texture);
                    return;
                }
            }
        }

        private static string BuildSummary(string[] sourceModelPaths, string[] targetModelPaths, string sourceTexturePath, string baseAtlasPath, string outputTexturePath, string processLog)
        {
            return "重映射完成\n"
                + "源模型数量：" + sourceModelPaths.Length + "\n"
                + string.Join("\n", sourceModelPaths) + "\n"
                + "目标模型数量：" + targetModelPaths.Length + "\n"
                + string.Join("\n", targetModelPaths) + "\n"
                + "源贴图：" + sourceTexturePath + "\n"
                + "目标图集底图：" + (string.IsNullOrWhiteSpace(baseAtlasPath) ? "未使用" : baseAtlasPath) + "\n"
                + "输出贴图：" + outputTexturePath + "\n\n"
                + processLog;
        }

        private static string ToProjectAbsolutePath(string path)
        {
            return Path.IsPathRooted(path) ? Path.GetFullPath(path) : Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), path));
        }

        private static string AbsoluteToAssetPath(string absolutePath)
        {
            var fullPath = Path.GetFullPath(absolutePath).Replace('\\', '/');
            var projectPath = Directory.GetCurrentDirectory().Replace('\\', '/');
            if (!fullPath.StartsWith(projectPath, StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }

            return fullPath.Substring(projectPath.Length + 1);
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }
    }
}

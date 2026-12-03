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

namespace TripoSmartMesh.Editor
{
    public sealed class BlenderDecimateWindow : EditorWindow
    {
        private const string DefaultBlenderPath = @"T:\Program Files\Blender Foundation\Blender 4.0\blender.exe";
        private const string BlenderBackendRoot = @"public-example/BlenderBackend";
        private const string UnityMaxBridgeTemporarySkipAssetPathsKey = "UnityMaxBridge.UnityImport.TemporarilySkippedAssetPaths";
        private const string QuadRemesherEngineRelativePath = "Vendor~/QuadRemesher/EngineWin/xremesh.exe";
        private const string AxisFixXMinus90 = "x_minus_90";
        private const string AxisFixNone = "none";
        private const float AxisRetryErrorThreshold = 0.25f;
        private const float AxisCenterRetryErrorThreshold = 0.35f;
        private const float AxisRetryImprovementMargin = 0.05f;
        private string blenderPath = DefaultBlenderPath;
        private string inputModelPath;
        private string outputModelPath;
        private int targetTriangles = 1500;
        private float ratio = 0.5f;
        private bool useTargetTriangles = true;
        private bool preserveUvs;
        private bool running;
        private bool safeRepairNonManifold;
        private float safeMergeDistance = 0.0001f;
        private int quadTargetCount = 5000;
        private float quadAdaptiveSize = 50f;
        private bool quadAdaptCount = true;
        private bool quadUseVertexColor;
        private bool quadUseMaterials;
        private bool quadUseNormals;
        private bool quadDetectHardEdges = true;
        private bool quadSymmetryX;
        private bool quadSymmetryY;
        private bool quadSymmetryZ;
        private string status = "就绪";
        private Vector2 scroll;
        private Vector2 statusScroll;
        private GameObject cachedSelectedObject;
        private string cachedSelectedName = string.Empty;
        private string cachedSelectedModelPath = string.Empty;
        private string cachedSelectedModelMessage = "请先在场景中选中要减面的模型。";
        private MessageType cachedSelectedModelMessageType = MessageType.Warning;
        private bool selectionCacheRefreshQueued;

        private sealed class SourceModelContext
        {
            public GameObject GameObject;
            public Vector3 Position;
            public Quaternion Rotation;
            public Vector3 LocalScale;
            public Renderer[] Renderers;
        }

        private enum ModelProcessMode
        {
            Decimate,
            SafeProcess,
            QuadRemesh
        }

        [MenuItem("Tools/Xx工具箱/Blender 后台减面测试")]
        public static void Open()
        {
            var window = GetWindow<BlenderDecimateWindow>("模型处理");
            window.minSize = new Vector2(360f, 520f);
        }

        private void OnEnable()
        {
            minSize = new Vector2(360f, 520f);
            RefreshSelectedModelCache();
        }

        private void OnDisable()
        {
            CancelQueuedSelectedModelCacheRefresh();
        }

        private void OnSelectionChange()
        {
            if (Selection.activeGameObject == cachedSelectedObject)
            {
                Repaint();
                return;
            }

            QueueSelectedModelCacheRefresh();
        }

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField("Blender 模型处理", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("同一面板内提供安全处理、减面和四边面化。输出保存到源模型同目录。", MessageType.Info);

            using (new EditorGUI.DisabledScope(running))
            {
                DrawBlenderPath();
                EditorGUILayout.Space(6);
                DrawSelectedModelInfo();
                EditorGUILayout.Space(6);
                DrawDecimateSettings();
                EditorGUILayout.Space(10);
                DrawSafeProcessSettings();
                EditorGUILayout.Space(10);
                DrawQuadRemesherSettings();
                EditorGUILayout.Space(10);

                DrawActionButtons();
            }

            if (running)
            {
                if (GUILayout.Button("正在执行，点击输出状态到 Console", GUILayout.Height(24)))
                {
                    Debug.Log(status);
                }
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            statusScroll = EditorGUILayout.BeginScrollView(statusScroll, GUILayout.MinHeight(72), GUILayout.MaxHeight(140));
            EditorGUILayout.TextArea(status, GUILayout.ExpandHeight(true));
            EditorGUILayout.EndScrollView();
            EditorGUILayout.EndScrollView();
        }

        private void DrawActionButtons()
        {
            if (GUILayout.Button("开始安全预处理", GUILayout.Height(30), GUILayout.ExpandWidth(true)))
            {
                _ = RunAsync(ModelProcessMode.SafeProcess);
            }

            if (GUILayout.Button("开始模型减面", GUILayout.Height(30), GUILayout.ExpandWidth(true)))
            {
                _ = RunAsync(ModelProcessMode.Decimate);
            }

            if (GUILayout.Button("开始四边面化", GUILayout.Height(30), GUILayout.ExpandWidth(true)))
            {
                _ = RunAsync(ModelProcessMode.QuadRemesh);
            }
        }

        private void DrawBlenderPath()
        {
            EditorGUILayout.LabelField("Blender", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope(GUILayout.ExpandWidth(true)))
            {
                EditorGUILayout.LabelField("blender.exe", GUILayout.Width(90));
                blenderPath = EditorGUILayout.TextField(blenderPath, GUILayout.MinWidth(120), GUILayout.ExpandWidth(true));
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selected = EditorUtility.OpenFilePanel("选择 blender.exe", @"T:\Program Files\Blender Foundation\Blender 4.0", "exe");
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        blenderPath = selected;
                    }
                }
            }
        }

        private void DrawSelectedModelInfo()
        {
            EditorGUILayout.LabelField("模型", EditorStyles.boldLabel);
            if (cachedSelectedObject == null)
            {
                EditorGUILayout.HelpBox(cachedSelectedModelMessage, cachedSelectedModelMessageType);
                return;
            }

            if (string.IsNullOrWhiteSpace(cachedSelectedModelPath))
            {
                EditorGUILayout.HelpBox(cachedSelectedModelMessage, cachedSelectedModelMessageType);
                return;
            }

            EditorGUILayout.HelpBox(cachedSelectedModelMessage, cachedSelectedModelMessageType);
        }

        private void DrawDecimateSettings()
        {
            EditorGUILayout.LabelField("减面参数", EditorStyles.boldLabel);
            useTargetTriangles = EditorGUILayout.Toggle("使用目标三角面数", useTargetTriangles);
            using (new EditorGUI.DisabledScope(!useTargetTriangles))
            {
                targetTriangles = EditorGUILayout.IntField("目标三角面数", Mathf.Max(1, targetTriangles));
            }

            using (new EditorGUI.DisabledScope(useTargetTriangles))
            {
                ratio = EditorGUILayout.Slider("减面比例", ratio, 0.01f, 1f);
            }

            preserveUvs = EditorGUILayout.Toggle("尽量保留 UV", preserveUvs);
        }

        private void DrawSafeProcessSettings()
        {
            EditorGUILayout.LabelField("模型安全预处理", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("调用 Blender 后台执行 Merge by Distance、Delete Loose、Degenerate Dissolve 和重算法线。默认不补洞、不封口；如确实需要封口，手动开启下方选项。输出统一为 FBX，保留已有 UV；无 UV 时只提示，不自动 Unwrap。", MessageType.Info);
            safeMergeDistance = EditorGUILayout.FloatField("重叠点合并距离", Mathf.Max(0.000001f, safeMergeDistance));
            safeRepairNonManifold = EditorGUILayout.Toggle("补洞/封口非流形", safeRepairNonManifold);
        }

        private void DrawQuadRemesherSettings()
        {
            EditorGUILayout.LabelField("Quad Remesher 四边面化", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("调用项目内置 Quad Remesher 引擎自动四边面化，输出为 FBX。", MessageType.Info);
            quadTargetCount = EditorGUILayout.IntField("目标四边面数", Mathf.Max(1, quadTargetCount));
            quadAdaptiveSize = EditorGUILayout.Slider("自适应强度", quadAdaptiveSize, 0f, 100f);
            quadAdaptCount = EditorGUILayout.Toggle("自适应面数", quadAdaptCount);
            quadUseVertexColor = EditorGUILayout.Toggle("使用顶点色", quadUseVertexColor);
            quadUseMaterials = EditorGUILayout.Toggle("使用材质分区", quadUseMaterials);
            quadUseNormals = EditorGUILayout.Toggle("使用法线分割", quadUseNormals);
            quadDetectHardEdges = EditorGUILayout.Toggle("按角度检测硬边", quadDetectHardEdges);
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.LabelField("对称轴", GUILayout.Width(120));
                quadSymmetryX = GUILayout.Toggle(quadSymmetryX, "X", GUILayout.Width(44));
                quadSymmetryY = GUILayout.Toggle(quadSymmetryY, "Y", GUILayout.Width(44));
                quadSymmetryZ = GUILayout.Toggle(quadSymmetryZ, "Z", GUILayout.Width(44));
            }
        }

        private void RefreshSelectedModelCache()
        {
            CancelQueuedSelectedModelCacheRefresh();
            RefreshSelectedModelCacheNow();
        }

        private void RefreshSelectedModelCacheNow()
        {
            cachedSelectedObject = Selection.activeGameObject;
            cachedSelectedName = cachedSelectedObject != null ? cachedSelectedObject.name : string.Empty;
            cachedSelectedModelPath = string.Empty;

            if (cachedSelectedObject == null)
            {
                cachedSelectedModelMessage = "请先在场景中选中要减面的模型。";
                cachedSelectedModelMessageType = MessageType.Warning;
                return;
            }

            cachedSelectedModelPath = ResolveSelectedModelPath();
            if (string.IsNullOrWhiteSpace(cachedSelectedModelPath))
            {
                cachedSelectedModelMessage = "当前选中：" + cachedSelectedName + "\n没有找到可供 Blender 读取的 FBX / OBJ / GLB / GLTF 源文件。";
                cachedSelectedModelMessageType = MessageType.Error;
                return;
            }

            cachedSelectedModelMessage = "当前选中：" + cachedSelectedName + "\n输出会自动保存到源模型同目录，并在原模型位置创建场景模型，不会创建外层空物体或 Prefab。";
            cachedSelectedModelMessageType = MessageType.Info;
        }

        private void QueueSelectedModelCacheRefresh()
        {
            if (selectionCacheRefreshQueued)
            {
                return;
            }

            selectionCacheRefreshQueued = true;
            EditorApplication.delayCall += RefreshSelectedModelCacheDelayed;
        }

        private void CancelQueuedSelectedModelCacheRefresh()
        {
            if (!selectionCacheRefreshQueued)
            {
                return;
            }

            EditorApplication.delayCall -= RefreshSelectedModelCacheDelayed;
            selectionCacheRefreshQueued = false;
        }

        private void RefreshSelectedModelCacheDelayed()
        {
            EditorApplication.delayCall -= RefreshSelectedModelCacheDelayed;
            selectionCacheRefreshQueued = false;

            if (this == null)
            {
                return;
            }

            if (Selection.activeGameObject != cachedSelectedObject)
            {
                RefreshSelectedModelCacheNow();
            }

            Repaint();
        }

        private async Task RunAsync(ModelProcessMode mode)
        {
            RefreshSelectedModelCache();
            if (!ValidateInputs(mode))
            {
                Repaint();
                return;
            }

            running = true;
            status = BuildRunningStatus(mode);
            Repaint();

            try
            {
                var sourceContext = CaptureSourceContext();
                inputModelPath = cachedSelectedModelPath;
                outputModelPath = BuildUniqueOutputPath(inputModelPath, mode);
                var scriptPath = WriteProcessBlenderScript(mode);
                var output = await RunProcessWithBackendOrFallback(scriptPath, mode, AxisFixXMinus90);
                if (mode == ModelProcessMode.Decimate)
                {
                    output = await SelectAxisSafeDecimateOutput(scriptPath, sourceContext, output);
                }
                var imported = ImportAndInstantiateOutput(outputModelPath, sourceContext);
                status = output + imported;
                Debug.Log(output);
            }
            catch (Exception ex)
            {
                status = ex.Message;
                Debug.LogError(ex);
            }
            finally
            {
                running = false;
                Repaint();
            }
        }

        private async Task<string> RunProcessWithBackendOrFallback(string scriptPath, ModelProcessMode mode, string axisFix)
        {
            try
            {
                var backendLog = await RunBackend(scriptPath, mode, axisFix);
                return "Blender 底座执行成功。\n" + backendLog;
            }
            catch (Exception backendException)
            {
                var arguments = BuildArguments(scriptPath, mode, axisFix);
                var fallbackLog = await RunProcessAsync(NormalizeBlenderPath(blenderPath), arguments, GetOperationName(mode));
                return "Blender 底座失败，已切回旧流程：\n" + backendException.Message + "\n\n" + fallbackLog;
            }
        }

        private async Task<string> RunBackend(string scriptPath, ModelProcessMode mode, string axisFix)
        {
            var backendRoot = BlenderBackendClient.ResolveBackendRoot(BlenderBackendRoot);
            if (!Directory.Exists(backendRoot))
            {
                throw new DirectoryNotFoundException("找不到 Blender 底座目录：" + backendRoot);
            }

            if (mode == ModelProcessMode.SafeProcess)
            {
                return await RunSafeProcessBackendWithCheckReset(scriptPath, backendRoot);
            }

            var parameters = mode == ModelProcessMode.QuadRemesh
                ? BuildQuadRemeshBackendParams(scriptPath)
                : BuildDecimateBackendParams(scriptPath, axisFix);
            var taskId = mode == ModelProcessMode.QuadRemesh ? "model_quad_remesh" : "model_decimate";
            var result = await BlenderBackendClient.RunTaskAsync(backendRoot, taskId, parameters, NormalizeBlenderPath(blenderPath));
            BlenderBackendClient.EnsureOutputFile(result, outputModelPath);
            return result.Stdout + result.Stderr + "\nResult: " + result.ResultJsonPath;
        }

        private async Task<string> RunSafeProcessBackendWithCheckReset(string scriptPath, string backendRoot)
        {
            var finalOutputPath = outputModelPath;
            var intermediateOutputPath = BuildBackendTemporaryModelPath(inputModelPath, "_check_reset");

            var checkResetParams = BuildCheckResetBackendParams(inputModelPath, intermediateOutputPath);
            var checkResetResult = await BlenderBackendClient.RunTaskAsync(backendRoot, "model_check_reset", checkResetParams, NormalizeBlenderPath(blenderPath));
            BlenderBackendClient.EnsureOutputFile(checkResetResult, intermediateOutputPath);

            inputModelPath = intermediateOutputPath;
            outputModelPath = finalOutputPath;
            var safeProcessParams = BuildSafeProcessBackendParams(scriptPath);
            var safeProcessResult = await BlenderBackendClient.RunTaskAsync(backendRoot, "model_safe_process", safeProcessParams, NormalizeBlenderPath(blenderPath));
            BlenderBackendClient.EnsureOutputFile(safeProcessResult, finalOutputPath);

            return "Blender 底座检查重置执行成功。\n"
                   + checkResetResult.Stdout + checkResetResult.Stderr + "\nResult: " + checkResetResult.ResultJsonPath
                   + "\n\nBlender 底座安全预处理执行成功。\n"
                   + safeProcessResult.Stdout + safeProcessResult.Stderr + "\nResult: " + safeProcessResult.ResultJsonPath;
        }

        private string BuildCheckResetBackendParams(string sourcePath, string intermediateOutputPath)
        {
            var builder = new StringBuilder();
            builder.Append("{");
            AppendJsonProperty(builder, "input_model", sourcePath, false);
            AppendJsonProperty(builder, "output_model", intermediateOutputPath, true);
            AppendJsonBool(builder, "export_model", true, true);
            AppendJsonBool(builder, "apply_transform", false, true);
            AppendJsonBool(builder, "apply_unity_axis_fix", false, true);
            AppendJsonBool(builder, "cleanup_loose", true, true);
            AppendJsonBool(builder, "recalc_normals", true, true);
            builder.Append("}");
            return builder.ToString();
        }

        private string BuildDecimateBackendParams(string scriptPath, string axisFix)
        {
            var builder = new StringBuilder();
            builder.Append("{");
            AppendJsonProperty(builder, "input_model", inputModelPath, false);
            AppendJsonProperty(builder, "output_model", outputModelPath, true);
            AppendJsonProperty(builder, "decimate_script", scriptPath, true);
            AppendJsonNumber(builder, "target_triangles", useTargetTriangles ? Mathf.Max(1, targetTriangles) : 0, true);
            AppendJsonNumber(builder, "ratio", Mathf.Clamp(ratio, 0.01f, 1f), true);
            AppendJsonBool(builder, "preserve_uvs", preserveUvs, true);
            AppendJsonProperty(builder, "axis_fix", NormalizeAxisFix(axisFix), true);
            builder.Append("}");
            return builder.ToString();
        }

        private string BuildSafeProcessBackendParams(string scriptPath)
        {
            var builder = new StringBuilder();
            builder.Append("{");
            AppendJsonProperty(builder, "input_model", inputModelPath, false);
            AppendJsonProperty(builder, "output_model", outputModelPath, true);
            AppendJsonProperty(builder, "safe_script", scriptPath, true);
            AppendJsonNumber(builder, "merge_distance", Mathf.Max(0.000001f, safeMergeDistance), true);
            AppendJsonBool(builder, "repair_non_manifold", safeRepairNonManifold, true);
            builder.Append("}");
            return builder.ToString();
        }

        private string BuildQuadRemeshBackendParams(string scriptPath)
        {
            var builder = new StringBuilder();
            builder.Append("{");
            AppendJsonProperty(builder, "input_model", inputModelPath, false);
            AppendJsonProperty(builder, "output_model", outputModelPath, true);
            AppendJsonProperty(builder, "quad_remesh_script", scriptPath, true);
            AppendJsonNumber(builder, "target_quad_count", Mathf.Max(1, quadTargetCount), true);
            AppendJsonNumber(builder, "adaptive_size", Mathf.Clamp(quadAdaptiveSize, 0f, 100f), true);
            AppendJsonBool(builder, "adapt_quad_count", quadAdaptCount, true);
            AppendJsonBool(builder, "use_vertex_color", quadUseVertexColor, true);
            AppendJsonBool(builder, "use_materials", quadUseMaterials, true);
            AppendJsonBool(builder, "use_normals", quadUseNormals, true);
            AppendJsonBool(builder, "autodetect_hard_edges", quadDetectHardEdges, true);
            AppendJsonBool(builder, "symmetry_x", quadSymmetryX, true);
            AppendJsonBool(builder, "symmetry_y", quadSymmetryY, true);
            AppendJsonBool(builder, "symmetry_z", quadSymmetryZ, true);
            AppendJsonProperty(builder, "engine_path", GetQuadRemesherEnginePath(), true);
            builder.Append("}");
            return builder.ToString();
        }

        private bool ValidateInputs(ModelProcessMode mode)
        {
            blenderPath = NormalizeBlenderPath(blenderPath);
            if (string.IsNullOrWhiteSpace(blenderPath) || !File.Exists(blenderPath))
            {
                status = "找不到 blender.exe，请检查 Blender 路径。";
                return false;
            }

            inputModelPath = cachedSelectedModelPath;
            if (string.IsNullOrWhiteSpace(inputModelPath) || !File.Exists(inputModelPath))
            {
                status = "请先在场景中选中一个来自 FBX / OBJ / GLB / GLTF 的模型。";
                return false;
            }

            if (!IsSupportedModel(inputModelPath))
            {
                status = "当前选中模型的源文件不是 Blender 工具支持的 FBX / OBJ / GLB / GLTF。";
                return false;
            }

            if (mode == ModelProcessMode.QuadRemesh && !File.Exists(GetQuadRemesherEnginePath()))
            {
                status = "找不到项目内 Quad Remesher 引擎：" + GetQuadRemesherEnginePath();
                return false;
            }

            outputModelPath = BuildPreviewOutputPath(inputModelPath, mode);

            if (!IsSupportedModel(outputModelPath))
            {
                status = "自动输出路径异常，仅支持 FBX / OBJ / GLB / GLTF。";
                return false;
            }

            return true;
        }

        private string BuildArguments(string scriptPath, ModelProcessMode mode, string axisFix)
        {
            var builder = new StringBuilder();
            AppendArg(builder, "--background");
            AppendArg(builder, "--factory-startup");
            AppendArg(builder, "--python");
            AppendArg(builder, scriptPath);
            AppendArg(builder, "--");
            AppendArg(builder, "--input");
            AppendArg(builder, inputModelPath);
            AppendArg(builder, "--output");
            AppendArg(builder, outputModelPath);
            if (mode == ModelProcessMode.SafeProcess)
            {
                AppendArg(builder, "--merge-distance");
                AppendArg(builder, Mathf.Max(0.000001f, safeMergeDistance).ToString(System.Globalization.CultureInfo.InvariantCulture));
                if (safeRepairNonManifold)
                {
                    AppendArg(builder, "--repair-non-manifold");
                }

                return builder.ToString();
            }

            if (mode == ModelProcessMode.QuadRemesh)
            {
                AppendArg(builder, "--engine");
                AppendArg(builder, GetQuadRemesherEnginePath());
                AppendArg(builder, "--target-quad-count");
                AppendArg(builder, Mathf.Max(1, quadTargetCount).ToString());
                AppendArg(builder, "--adaptive-size");
                AppendArg(builder, Mathf.Clamp(quadAdaptiveSize, 0f, 100f).ToString(System.Globalization.CultureInfo.InvariantCulture));
                if (quadAdaptCount)
                {
                    AppendArg(builder, "--adapt-quad-count");
                }
                if (quadUseVertexColor)
                {
                    AppendArg(builder, "--use-vertex-color");
                }
                if (quadUseMaterials)
                {
                    AppendArg(builder, "--use-materials");
                }
                if (quadUseNormals)
                {
                    AppendArg(builder, "--use-normals");
                }
                if (quadDetectHardEdges)
                {
                    AppendArg(builder, "--autodetect-hard-edges");
                }
                if (quadSymmetryX)
                {
                    AppendArg(builder, "--symmetry-x");
                }
                if (quadSymmetryY)
                {
                    AppendArg(builder, "--symmetry-y");
                }
                if (quadSymmetryZ)
                {
                    AppendArg(builder, "--symmetry-z");
                }

                return builder.ToString();
            }

            if (useTargetTriangles)
            {
                AppendArg(builder, "--target-triangles");
                AppendArg(builder, Mathf.Max(1, targetTriangles).ToString());
            }
            else
            {
                AppendArg(builder, "--ratio");
                AppendArg(builder, Mathf.Clamp(ratio, 0.01f, 1f).ToString(System.Globalization.CultureInfo.InvariantCulture));
            }

            if (preserveUvs)
            {
                AppendArg(builder, "--preserve-uvs");
            }
            AppendArg(builder, "--axis-fix");
            AppendArg(builder, NormalizeAxisFix(axisFix));

            return builder.ToString();
        }

        private static async Task<string> RunProcessAsync(string exePath, string arguments, string operationName)
        {
            var output = new StringBuilder();
            var startInfo = new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = arguments,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };

            using var process = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
            process.OutputDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) output.AppendLine(e.Data); };
            process.ErrorDataReceived += (_, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) output.AppendLine(e.Data); };
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            await Task.Run(() => process.WaitForExit());

            if (process.ExitCode != 0)
            {
                throw new InvalidOperationException(operationName + "失败，ExitCode=" + process.ExitCode + "\n" + output);
            }

            return output.ToString();
        }

        private static void AppendArg(StringBuilder builder, string value)
        {
            if (builder.Length > 0)
            {
                builder.Append(' ');
            }

            builder.Append('"').Append((value ?? string.Empty).Replace("\"", "\\\"")).Append('"');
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

        private static string NormalizeBlenderPath(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return DefaultBlenderPath;
            }

            path = path.Trim().Trim('"');
            if (Directory.Exists(path))
            {
                path = Path.Combine(path, "blender.exe");
            }

            return path;
        }

        private static string BuildRunningStatus(ModelProcessMode mode)
        {
            switch (mode)
            {
                case ModelProcessMode.SafeProcess:
                    return "正在调用 Blender 安全预处理...";
                case ModelProcessMode.QuadRemesh:
                    return "正在调用 Quad Remesher 四边面化...";
                default:
                    return "正在调用 Blender 减面...";
            }
        }

        private static string GetOperationName(ModelProcessMode mode)
        {
            switch (mode)
            {
                case ModelProcessMode.SafeProcess:
                    return "Blender 安全预处理";
                case ModelProcessMode.QuadRemesh:
                    return "Quad Remesher 四边面化";
                default:
                    return "Blender 减面";
            }
        }

        private static string GetQuadRemesherEnginePath()
        {
            return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), QuadRemesherEngineRelativePath));
        }

        private static string GetOutputSuffix(ModelProcessMode mode)
        {
            switch (mode)
            {
                case ModelProcessMode.SafeProcess:
                    return "_blender_safe_processed";
                case ModelProcessMode.QuadRemesh:
                    return "_quad_remesh";
                default:
                    return "_blender_decimated";
            }
        }

        private static string BuildPreviewOutputPath(string sourcePath, ModelProcessMode mode)
        {
            return BuildPreviewOutputPath(sourcePath, GetOutputSuffix(mode));
        }

        private static string BuildUniqueOutputPath(string sourcePath, ModelProcessMode mode)
        {
            return BuildUniqueOutputPath(sourcePath, GetOutputSuffix(mode));
        }

        private static string BuildPreviewOutputPath(string sourcePath, bool safeProcess = false, string customSuffix = null)
        {
            if (string.IsNullOrWhiteSpace(sourcePath))
            {
                return string.Empty;
            }

            var folder = Path.GetDirectoryName(sourcePath);
            var name = Path.GetFileNameWithoutExtension(sourcePath);
            var suffix = !string.IsNullOrWhiteSpace(customSuffix) ? customSuffix : (safeProcess ? "_blender_safe_processed" : "_blender_decimated");
            return Path.Combine(folder ?? string.Empty, name + suffix + ".fbx");
        }

        private static string BuildPreviewOutputPath(string sourcePath, string suffix)
        {
            if (string.IsNullOrWhiteSpace(sourcePath))
            {
                return string.Empty;
            }

            var folder = Path.GetDirectoryName(sourcePath);
            var name = Path.GetFileNameWithoutExtension(sourcePath);
            return Path.Combine(folder ?? string.Empty, name + suffix + ".fbx");
        }

        private static string BuildUniqueOutputPath(string sourcePath, bool safeProcess = false, string customSuffix = null)
        {
            var previewPath = BuildPreviewOutputPath(sourcePath, safeProcess, customSuffix);
            return BuildUniqueOutputPathFromPreview(previewPath);
        }

        private static string BuildUniqueOutputPath(string sourcePath, string suffix)
        {
            var previewPath = BuildPreviewOutputPath(sourcePath, suffix);
            return BuildUniqueOutputPathFromPreview(previewPath);
        }

        private static string BuildUniqueOutputPathFromPreview(string previewPath)
        {
            if (string.IsNullOrWhiteSpace(previewPath))
            {
                return string.Empty;
            }

            var projectRelativePath = ToProjectRelativePath(previewPath);
            if (!string.IsNullOrWhiteSpace(projectRelativePath))
            {
                var uniqueAssetPath = AssetDatabase.GenerateUniqueAssetPath(projectRelativePath);
                return ToAbsolutePath(uniqueAssetPath);
            }

            var folder = Path.GetDirectoryName(previewPath) ?? string.Empty;
            var name = Path.GetFileNameWithoutExtension(previewPath);
            var extension = Path.GetExtension(previewPath);
            var candidate = previewPath;
            var index = 1;
            while (File.Exists(candidate))
            {
                candidate = Path.Combine(folder, name + "_" + index + extension);
                index++;
            }

            return candidate;
        }

        private static string BuildBackendTemporaryModelPath(string sourcePath, string suffix)
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "BlenderBackendTemp");
            Directory.CreateDirectory(folder);
            var name = Path.GetFileNameWithoutExtension(sourcePath);
            var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss_fff");
            return Path.Combine(folder, name + suffix + "_" + stamp + ".fbx");
        }

        private static SourceModelContext CaptureSourceContext()
        {
            var selected = GetSelectedModelRoot();
            if (selected == null)
            {
                return null;
            }

            return new SourceModelContext
            {
                GameObject = selected,
                Position = selected.transform.position,
                Rotation = selected.transform.rotation,
                LocalScale = selected.transform.localScale,
                Renderers = selected.GetComponentsInChildren<Renderer>(true)
            };
        }

        private string ImportAndInstantiateOutput(string absoluteOutputPath, SourceModelContext sourceContext)
        {
            var assetPath = ToProjectRelativePath(absoluteOutputPath);
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return "\n输出文件不在当前 Unity 项目 Assets 目录内，已跳过场景自动创建：" + absoluteOutputPath;
            }

            AddTemporarilySkippedUnityMaxBridgeImport(assetPath);
            try
            {
                AssetDatabase.Refresh();
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            }
            finally
            {
                RemoveTemporarilySkippedUnityMaxBridgeImport(assetPath);
            }

            var modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (modelAsset == null)
            {
                return "\nUnity 未能加载输出模型：" + assetPath;
            }

            var modelInstance = PrefabUtility.InstantiatePrefab(modelAsset) as GameObject;
            if (modelInstance == null)
            {
                modelInstance = UnityEngine.Object.Instantiate(modelAsset);
            }

            if (modelInstance == null)
            {
                return "\nUnity 未能实例化输出模型：" + assetPath;
            }

            var instance = modelInstance;
            instance.name = Path.GetFileNameWithoutExtension(assetPath);
            if (sourceContext != null)
            {
                instance.transform.SetPositionAndRotation(sourceContext.Position, sourceContext.Rotation);
                instance.transform.localScale = sourceContext.LocalScale == Vector3.zero
                    ? Vector3.one
                    : sourceContext.LocalScale;
                LogBoundsScaleDiagnostics(instance, sourceContext);
            }

            var assignedMaterialCount = AssignMaterials(instance, sourceContext);

            Undo.RegisterCreatedObjectUndo(instance, "Create Blender Decimated Object");
            SetGeneratedOutputSelectionCache(instance, absoluteOutputPath, assetPath);
            Selection.activeGameObject = instance;
            EditorGUIUtility.PingObject(instance);

            return "\n已自动导入并在原模型位置创建场景模型：" + assetPath + "\n已自动赋予材质 Renderer 数：" + assignedMaterialCount + "\n返回对象为模型实例本体，Transform 直接继承源对象。";
        }

        private async Task<string> SelectAxisSafeDecimateOutput(string scriptPath, SourceModelContext sourceContext, string primaryOutput)
        {
            if (!TryGetModelBounds(inputModelPath, out var sourceBounds))
            {
                Debug.Log("Blender decimate axis_fix_selected=x_minus_90 reason=source_asset_bounds_unavailable");
                return primaryOutput + "\nBlender decimate axis_fix_selected=x_minus_90 reason=source_asset_bounds_unavailable";
            }

            if (!TryGetModelBounds(outputModelPath, out var primaryBounds))
            {
                Debug.Log("Blender decimate axis_fix_selected=x_minus_90 reason=primary_asset_bounds_unavailable");
                return primaryOutput + "\nBlender decimate axis_fix_selected=x_minus_90 reason=primary_asset_bounds_unavailable";
            }

            var primarySizeError = BoundsSizeError(sourceBounds.size, primaryBounds.size);
            var primaryCenterError = BoundsCenterError(sourceBounds, primaryBounds);
            var primaryError = primarySizeError + primaryCenterError;
            Debug.LogFormat(
                "Blender decimate asset-axis diagnostics: sourceSize={0}, sourceCenter={1}, primarySize={2}, primaryCenter={3}, sizeError={4:0.######}, centerError={5:0.######}, totalError={6:0.######}, axis_fix={7}",
                sourceBounds.size,
                sourceBounds.center,
                primaryBounds.size,
                primaryBounds.center,
                primarySizeError,
                primaryCenterError,
                primaryError,
                AxisFixXMinus90);

            if (primarySizeError <= AxisRetryErrorThreshold && primaryCenterError <= AxisCenterRetryErrorThreshold)
            {
                return primaryOutput
                       + "\nBlender decimate axis_fix_selected=x_minus_90 primary_size_error="
                       + primarySizeError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                       + " primary_center_error="
                       + primaryCenterError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                       + " primary_total_error="
                       + primaryError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
            }

            Debug.LogFormat("Blender decimate axis_fix_selected=x_minus_90 primaryTotalError={0:0.######} retry_disabled=true", primaryError);
            return primaryOutput
                   + "\nBlender decimate axis_fix_retry=false axis_fix_selected=x_minus_90 primary_total_error="
                   + primaryError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                   + " primary_size_error="
                   + primarySizeError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture)
                   + " primary_center_error="
                   + primaryCenterError.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture);
        }

        private static string NormalizeAxisFix(string axisFix)
        {
            return string.Equals(axisFix, AxisFixNone, StringComparison.OrdinalIgnoreCase) ? AxisFixNone : AxisFixXMinus90;
        }

        private static void DeleteGeneratedAssetFile(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return;
            }

            if (File.Exists(absolutePath))
            {
                File.Delete(absolutePath);
            }

            var metaPath = absolutePath + ".meta";
            if (File.Exists(metaPath))
            {
                File.Delete(metaPath);
            }

            AssetDatabase.Refresh();
        }

        private static float BoundsSizeError(Vector3 sourceSize, Vector3 targetSize)
        {
            var source = NormalizeBoundsSize(sourceSize);
            var target = NormalizeBoundsSize(targetSize);
            return Mathf.Abs(source.x - target.x) + Mathf.Abs(source.y - target.y) + Mathf.Abs(source.z - target.z);
        }

        private static float BoundsCenterError(Bounds sourceBounds, Bounds targetBounds)
        {
            var source = NormalizeBoundsCenter(sourceBounds);
            var target = NormalizeBoundsCenter(targetBounds);
            return Mathf.Abs(source.x - target.x) + Mathf.Abs(source.y - target.y) + Mathf.Abs(source.z - target.z);
        }

        private static Vector3 NormalizeBoundsSize(Vector3 size)
        {
            var max = MaxComponent(size);
            return max <= Mathf.Epsilon
                ? Vector3.zero
                : new Vector3(Mathf.Abs(size.x) / max, Mathf.Abs(size.y) / max, Mathf.Abs(size.z) / max);
        }

        private static Vector3 NormalizeBoundsCenter(Bounds bounds)
        {
            var max = MaxComponent(bounds.size);
            return max <= Mathf.Epsilon
                ? Vector3.zero
                : new Vector3(bounds.center.x / max, bounds.center.y / max, bounds.center.z / max);
        }

        private static bool TryGetModelBounds(string absolutePath, out Bounds bounds)
        {
            bounds = default;
            var assetPath = ToProjectRelativePath(absolutePath);
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return false;
            }

            AddTemporarilySkippedUnityMaxBridgeImport(assetPath);
            try
            {
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            }
            finally
            {
                RemoveTemporarilySkippedUnityMaxBridgeImport(assetPath);
            }

            var modelAsset = AssetDatabase.LoadAssetAtPath<GameObject>(assetPath);
            if (modelAsset == null)
            {
                return false;
            }

            var instance = PrefabUtility.InstantiatePrefab(modelAsset) as GameObject;
            if (instance == null)
            {
                instance = UnityEngine.Object.Instantiate(modelAsset);
            }

            if (instance == null)
            {
                return false;
            }

            try
            {
                instance.hideFlags = HideFlags.HideAndDontSave;
                return TryCalculateBounds(instance.GetComponentsInChildren<Renderer>(true), out bounds) &&
                       MaxComponent(bounds.size) > Mathf.Epsilon;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(instance);
            }
        }

        private void SetGeneratedOutputSelectionCache(GameObject instance, string absoluteOutputPath, string assetPath)
        {
            CancelQueuedSelectedModelCacheRefresh();
            cachedSelectedObject = instance;
            cachedSelectedName = instance != null ? instance.name : string.Empty;
            cachedSelectedModelPath = absoluteOutputPath;
            cachedSelectedModelMessage = "当前选中：" + cachedSelectedName + "\n输出会自动保存到源模型同目录，并在原模型位置创建场景模型，不会创建外层空物体或 Prefab。\n当前源文件：" + assetPath;
            cachedSelectedModelMessageType = MessageType.Info;
        }

        private static void AddTemporarilySkippedUnityMaxBridgeImport(string assetPath)
        {
            ModifyTemporarilySkippedUnityMaxBridgeImports(assetPath, true);
        }

        private static void RemoveTemporarilySkippedUnityMaxBridgeImport(string assetPath)
        {
            ModifyTemporarilySkippedUnityMaxBridgeImports(assetPath, false);
        }

        private static void ModifyTemporarilySkippedUnityMaxBridgeImports(string assetPath, bool add)
        {
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return;
            }

            var paths = LoadTemporarilySkippedUnityMaxBridgeImports();
            var normalized = NormalizeAssetPath(assetPath);
            var changed = add ? paths.Add(normalized) : paths.Remove(normalized);
            if (!changed)
            {
                return;
            }

            if (paths.Count == 0)
            {
                SessionState.EraseString(UnityMaxBridgeTemporarySkipAssetPathsKey);
                return;
            }

            var sorted = new List<string>(paths);
            sorted.Sort(StringComparer.OrdinalIgnoreCase);
            SessionState.SetString(UnityMaxBridgeTemporarySkipAssetPathsKey, string.Join("\n", sorted.ToArray()));
        }

        private static HashSet<string> LoadTemporarilySkippedUnityMaxBridgeImports()
        {
            var result = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var raw = SessionState.GetString(UnityMaxBridgeTemporarySkipAssetPathsKey, string.Empty);
            if (string.IsNullOrWhiteSpace(raw))
            {
                return result;
            }

            var paths = raw.Split('\n');
            for (var i = 0; i < paths.Length; i++)
            {
                var path = NormalizeAssetPath(paths[i]);
                if (!string.IsNullOrWhiteSpace(path))
                {
                    result.Add(path);
                }
            }

            return result;
        }

        private static string NormalizeAssetPath(string assetPath)
        {
            return (assetPath ?? string.Empty).Replace("\\", "/").Trim();
        }

        private static void LogBoundsScaleDiagnostics(GameObject instance, SourceModelContext sourceContext)
        {
            if (instance == null || sourceContext == null)
            {
                return;
            }

            if (!TryCalculateBounds(sourceContext.Renderers, out var sourceBounds) ||
                !TryCalculateBounds(instance.GetComponentsInChildren<Renderer>(true), out var targetBounds))
            {
                Debug.LogWarning("Blender 减面单位诊断跳过：无法读取原模型或减面模型 Renderer bounds。");
                return;
            }

            var sourceSize = MaxComponent(sourceBounds.size);
            var targetSize = MaxComponent(targetBounds.size);
            if (sourceSize <= Mathf.Epsilon || targetSize <= Mathf.Epsilon)
            {
                Debug.LogWarning("Blender 减面单位诊断跳过：Renderer bounds 尺寸异常。");
                return;
            }

            var ratio = sourceSize / targetSize;
            Debug.LogFormat(
                "Blender decimate bounds diagnostics: sourceSize={0:0.######}, targetSize={1:0.######}, ratio={2:0.######}, instanceScale={3}",
                sourceSize,
                targetSize,
                ratio,
                instance.transform.localScale);

            if (ratio < 0.02f || ratio > 50f)
            {
                Debug.LogWarningFormat(
                    "Blender 减面 FBX 单位可能异常：原/新 bounds 比例={0:0.######}。如果接近 0.01 或 100，说明 Blender 导出单位仍需检查。",
                    ratio);
            }
        }

        private static bool TryCalculateBounds(Renderer[] renderers, out Bounds bounds)
        {
            bounds = default;
            if (renderers == null || renderers.Length == 0)
            {
                return false;
            }

            var initialized = false;
            foreach (var renderer in renderers)
            {
                if (renderer == null)
                {
                    continue;
                }

                if (!initialized)
                {
                    bounds = renderer.bounds;
                    initialized = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return initialized;
        }

        private static float MaxComponent(Vector3 value)
        {
            return Mathf.Max(Mathf.Abs(value.x), Mathf.Abs(value.y), Mathf.Abs(value.z));
        }

        private static int AssignMaterials(GameObject instance, SourceModelContext sourceContext)
        {
            if (instance == null || sourceContext == null || sourceContext.Renderers == null)
            {
                return 0;
            }

            var sourceRenderers = sourceContext.Renderers;
            var targetRenderers = instance.GetComponentsInChildren<Renderer>(true);
            if (sourceRenderers.Length == 0 || targetRenderers.Length == 0)
            {
                return 0;
            }

            var sourceByName = new Dictionary<string, Renderer>(StringComparer.OrdinalIgnoreCase);
            foreach (var source in sourceRenderers)
            {
                if (source != null && !sourceByName.ContainsKey(source.name))
                {
                    sourceByName.Add(source.name, source);
                }
            }

            var assignedCount = 0;
            for (var index = 0; index < targetRenderers.Length; index++)
            {
                var target = targetRenderers[index];
                if (target == null)
                {
                    continue;
                }

                Renderer source;
                if (!sourceByName.TryGetValue(target.name, out source))
                {
                    source = sourceRenderers[Mathf.Min(index, sourceRenderers.Length - 1)];
                }

                if (source == null || source.sharedMaterials == null || source.sharedMaterials.Length == 0)
                {
                    continue;
                }

                target.sharedMaterials = source.sharedMaterials;
                assignedCount++;
            }

            return assignedCount;
        }

        private static string ToProjectRelativePath(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var projectRoot = Directory.GetCurrentDirectory().Replace("\\", "/").TrimEnd('/');
            var normalized = Path.GetFullPath(absolutePath).Replace("\\", "/");
            if (!normalized.StartsWith(projectRoot + "/", StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }

            return normalized.Substring(projectRoot.Length + 1);
        }

        private static string ToAbsolutePath(string assetPath)
        {
            return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), assetPath));
        }

        private static bool IsSupportedModel(string path)
        {
            var extension = Path.GetExtension(path).ToLowerInvariant();
            return extension == ".fbx" || extension == ".obj" || extension == ".glb" || extension == ".gltf";
        }

        private static string ResolveSelectedModelPath()
        {
            var selected = GetSelectedModelRoot();
            if (selected == null)
            {
                return string.Empty;
            }

            var path = AssetDatabase.GetAssetPath(selected);
            if (!string.IsNullOrWhiteSpace(path))
            {
                var resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            var prefabAsset = PrefabUtility.GetCorrespondingObjectFromSource(selected);
            if (prefabAsset != null)
            {
                path = AssetDatabase.GetAssetPath(prefabAsset);
                var resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            var prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(selected);
            if (prefabRoot != null)
            {
                path = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(prefabRoot);
                var resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            foreach (var renderer in selected.GetComponentsInChildren<Renderer>(true))
            {
                string meshAssetPath = string.Empty;
                if (renderer is SkinnedMeshRenderer skinnedMeshRenderer && skinnedMeshRenderer.sharedMesh != null)
                {
                    meshAssetPath = AssetDatabase.GetAssetPath(skinnedMeshRenderer.sharedMesh);
                }
                else
                {
                    var meshFilter = renderer.GetComponent<MeshFilter>();
                    if (meshFilter != null && meshFilter.sharedMesh != null)
                    {
                        meshAssetPath = AssetDatabase.GetAssetPath(meshFilter.sharedMesh);
                    }
                }

                var resolved = ResolveProjectModelPath(meshAssetPath);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            return string.Empty;
        }

        private static GameObject GetSelectedModelRoot()
        {
            var selected = Selection.activeGameObject;
            if (selected == null)
            {
                return null;
            }

            var prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(selected);
            return prefabRoot != null ? prefabRoot : selected;
        }

        private static string ResolveProjectModelPath(string assetPath)
        {
            if (string.IsNullOrWhiteSpace(assetPath) || !IsSupportedModel(assetPath))
            {
                return string.Empty;
            }

            var absolutePath = ToAbsolutePath(assetPath);
            return File.Exists(absolutePath)
                ? absolutePath
                : string.Empty;
        }

        private static string WriteBlenderScript()
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshBlender");
            Directory.CreateDirectory(folder);
            var scriptPath = Path.Combine(folder, "blender_decimate.py");
            File.WriteAllText(scriptPath, BlenderScript, Encoding.UTF8);
            return scriptPath;
        }

        private static string WriteSafeProcessBlenderScript()
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshBlender");
            Directory.CreateDirectory(folder);
            var scriptPath = Path.Combine(folder, "blender_safe_process.py");
            File.WriteAllText(scriptPath, SafeProcessBlenderScript, Encoding.UTF8);
            return scriptPath;
        }

        private static string WriteQuadRemeshBlenderScript()
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshBlender");
            Directory.CreateDirectory(folder);
            var scriptPath = Path.Combine(folder, "blender_quad_remesh.py");
            File.WriteAllText(scriptPath, QuadRemeshBlenderScript, Encoding.UTF8);
            return scriptPath;
        }

        private static string WriteProcessBlenderScript(ModelProcessMode mode)
        {
            switch (mode)
            {
                case ModelProcessMode.SafeProcess:
                    return WriteSafeProcessBlenderScript();
                case ModelProcessMode.QuadRemesh:
                    return WriteQuadRemeshBlenderScript();
                default:
                    return WriteBlenderScript();
            }
        }

        private const string SafeProcessBlenderScript = @"
import argparse
import bmesh
import math
import os
import sys
import bpy
import mathutils

def args():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--merge-distance', type=float, default=0.0001)
    parser.add_argument('--repair-non-manifold', action='store_true')
    return parser.parse_args(argv)

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

def import_model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise RuntimeError('Unsupported input: ' + ext)

def export_model(path):
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    bpy.ops.export_scene.fbx(filepath=path, use_selection=False, apply_unit_scale=True, bake_space_transform=False, axis_forward='-Z', axis_up='Y')

def meshes():
    return [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.data is not None]

def triangle_count():
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            total += sum(len(poly.vertices) - 2 for poly in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    return total

def vertex_count():
    return sum(len(obj.data.vertices) for obj in meshes())

def uv_status():
    total = 0
    with_uv = 0
    for obj in meshes():
        total += 1
        if len(obj.data.uv_layers) > 0:
            with_uv += 1
    return total, with_uv

def loose_count(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    try:
        loose = 0
        loose += sum(1 for vert in bm.verts if not vert.link_edges and not vert.link_faces)
        loose += sum(1 for edge in bm.edges if not edge.link_faces)
        loose += sum(1 for face in bm.faces if abs(face.calc_area()) <= 0.00000001)
        return loose
    finally:
        bm.free()

def degenerate_count(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    try:
        return sum(1 for face in bm.faces if abs(face.calc_area()) <= 0.00000001)
    finally:
        bm.free()

def non_manifold_edge_count(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    try:
        return sum(1 for edge in bm.edges if not edge.is_manifold)
    finally:
        bm.free()

def edit_mesh(obj):
    if bpy.context.object is not None and bpy.context.object.mode != 'OBJECT':
        bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')

def safe_cleanup(merge_distance, repair_non_manifold):
    warnings = []
    processed = 0
    total_loose_before = 0
    total_degenerate_before = 0
    total_non_manifold_before = 0
    total_non_manifold_after = 0
    for obj in meshes():
        try:
            loose_before = loose_count(obj.data)
            degenerate_before = degenerate_count(obj.data)
            non_manifold_before = non_manifold_edge_count(obj.data)
            edit_mesh(obj)
            before_vertices = len(obj.data.vertices)
            bpy.ops.mesh.remove_doubles(threshold=max(0.000001, merge_distance))
            bpy.ops.mesh.delete_loose()
            bpy.ops.mesh.dissolve_degenerate(threshold=0.0001)
            non_manifold_attempted = False
            if repair_non_manifold:
                non_manifold_attempted = True
                bpy.ops.mesh.select_all(action='DESELECT')
                bpy.ops.mesh.select_non_manifold()
                bpy.ops.mesh.fill_holes(sides=0)
            bpy.ops.mesh.select_all(action='SELECT')
            bpy.ops.mesh.normals_make_consistent(inside=False)
            bpy.ops.object.mode_set(mode='OBJECT')
            after_vertices = len(obj.data.vertices)
            non_manifold_after = non_manifold_edge_count(obj.data)
            total_loose_before += loose_before
            total_degenerate_before += degenerate_before
            total_non_manifold_before += non_manifold_before
            total_non_manifold_after += non_manifold_after
            processed += 1
            print('BLENDER_SAFE_RESULT object=' + obj.name + ',vertices_before=' + str(before_vertices) + ',vertices_after=' + str(after_vertices) + ',loose_before=' + str(loose_before) + ',degenerate_before=' + str(degenerate_before) + ',non_manifold_before=' + str(non_manifold_before) + ',non_manifold_after=' + str(non_manifold_after) + ',non_manifold_attempted=' + str(non_manifold_attempted))
        except Exception as exc:
            warnings.append(obj.name + ': ' + str(exc))
            try:
                bpy.ops.object.mode_set(mode='OBJECT')
            except Exception:
                pass
    return processed, warnings, total_loose_before, total_degenerate_before, total_non_manifold_before, total_non_manifold_after

def rotate_axis_apply():
    axis = 'X'
    degrees = -90.0
    rotation = mathutils.Matrix.Rotation(math.radians(degrees), 4, axis)
    rotated = 0
    for obj in meshes():
        obj.data.transform(rotation)
        obj.data.update()
        rotated += 1
    print('BLENDER_SAFE_RESULT rotate_axis_apply=' + axis + ',' + str(int(degrees)) + ',' + str(rotated))

def rename_meshes_for_output(output_path, log_prefix):
    base_name = os.path.splitext(os.path.basename(output_path))[0]
    renamed = []
    mesh_objects = meshes()
    for index, obj in enumerate(mesh_objects):
        new_name = base_name if index == 0 else base_name + '_' + str(index).zfill(2)
        old_object_name = obj.name
        old_mesh_name = obj.data.name
        obj.name = new_name
        obj.data.name = new_name
        renamed.append(old_object_name + '/' + old_mesh_name + '->' + new_name)
    if renamed:
        print(log_prefix + ' rename_meshes=' + ' | '.join(renamed))
    else:
        print(log_prefix + ' rename_meshes=none')

def main():
    parsed = args()
    clear_scene()
    import_model(os.path.abspath(parsed.input))
    before_meshes = len(meshes())
    before_vertices = vertex_count()
    before_triangles = triangle_count()
    if before_meshes <= 0 or before_triangles <= 0:
        raise RuntimeError('No mesh triangles found after import.')
    uv_total, uv_with = uv_status()
    processed, warnings, loose_before, degenerate_before, non_manifold_before, non_manifold_after = safe_cleanup(parsed.merge_distance, parsed.repair_non_manifold)
    rotate_axis_apply()
    rename_meshes_for_output(parsed.output, 'BLENDER_SAFE_RESULT')
    after_meshes = len(meshes())
    after_vertices = vertex_count()
    after_triangles = triangle_count()
    export_model(os.path.abspath(parsed.output))
    print('BLENDER_SAFE_RESULT input=' + os.path.abspath(parsed.input))
    print('BLENDER_SAFE_RESULT output=' + os.path.abspath(parsed.output))
    print('BLENDER_SAFE_RESULT meshes_before=' + str(before_meshes))
    print('BLENDER_SAFE_RESULT meshes_after=' + str(after_meshes))
    print('BLENDER_SAFE_RESULT vertices_before=' + str(before_vertices))
    print('BLENDER_SAFE_RESULT vertices_after=' + str(after_vertices))
    print('BLENDER_SAFE_RESULT triangles_before=' + str(before_triangles))
    print('BLENDER_SAFE_RESULT triangles_after=' + str(after_triangles))
    print('BLENDER_SAFE_RESULT merge_distance=' + ('%.8f' % parsed.merge_distance))
    print('BLENDER_SAFE_RESULT loose_before=' + str(loose_before))
    print('BLENDER_SAFE_RESULT degenerate_before=' + str(degenerate_before))
    print('BLENDER_SAFE_RESULT non_manifold_edges_before=' + str(non_manifold_before))
    print('BLENDER_SAFE_RESULT non_manifold_edges_after=' + str(non_manifold_after))
    print('BLENDER_SAFE_RESULT processed_meshes=' + str(processed))
    print('BLENDER_SAFE_RESULT uv_meshes=' + str(uv_with) + '/' + str(uv_total))
    print('BLENDER_SAFE_RESULT uv_note=' + ('existing_uv_preserved' if uv_with > 0 else 'no_uv_found_no_unwrap'))
    print('BLENDER_SAFE_RESULT non_manifold_repair=' + ('attempted' if parsed.repair_non_manifold else 'disabled'))
    if warnings:
        print('BLENDER_SAFE_RESULT warnings=' + ' | '.join(warnings))
    else:
        print('BLENDER_SAFE_RESULT warnings=none')

main()
";

        private const string QuadRemeshBlenderScript = @"
import argparse
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time
import bpy
import mathutils

def args():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--engine', required=True)
    parser.add_argument('--target-quad-count', type=int, default=5000)
    parser.add_argument('--adaptive-size', type=float, default=50.0)
    parser.add_argument('--adapt-quad-count', action='store_true')
    parser.add_argument('--use-vertex-color', action='store_true')
    parser.add_argument('--use-materials', action='store_true')
    parser.add_argument('--use-normals', action='store_true')
    parser.add_argument('--autodetect-hard-edges', action='store_true')
    parser.add_argument('--symmetry-x', action='store_true')
    parser.add_argument('--symmetry-y', action='store_true')
    parser.add_argument('--symmetry-z', action='store_true')
    return parser.parse_args(argv)

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

def import_model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise RuntimeError('Unsupported input: ' + ext)

def export_model(path):
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    bpy.ops.export_scene.fbx(filepath=path, use_selection=False, apply_unit_scale=True, bake_space_transform=False, axis_forward='-Z', axis_up='Y')

def meshes():
    return [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.data is not None]

def triangle_count():
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            total += sum(len(poly.vertices) - 2 for poly in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    return total

def quad_face_count():
    return sum(1 for obj in meshes() for poly in obj.data.polygons if len(poly.vertices) == 4)

def prepare_single_mesh():
    selected = []
    for obj in meshes():
        obj.select_set(True)
        selected.append(obj)
        bpy.context.view_layer.objects.active = obj
    if not selected:
        raise RuntimeError('No mesh objects found after import.')
    if len(selected) > 1:
        bpy.ops.object.join()
    bpy.ops.object.select_all(action='DESELECT')
    obj = meshes()[0]
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    return obj

def export_selected_mesh_fbx(path):
    bpy.ops.export_scene.fbx(filepath=path, use_selection=True)

def import_retopo_fbx(path):
    clear_scene()
    bpy.ops.import_scene.fbx(filepath=path)

def write_settings(path, input_fbx, output_fbx, progress_file, parsed):
    sym = ''
    if parsed.symmetry_x:
        sym += 'X'
    if parsed.symmetry_y:
        sym += 'Y'
    if parsed.symmetry_z:
        sym += 'Z'
    with open(path, 'w', encoding='utf-8') as writer:
        writer.write('HostApp=Blender\n')
        writer.write('FileIn=""{}""\n'.format(input_fbx.replace('\\', '/')))
        writer.write('FileOut=""{}""\n'.format(output_fbx.replace('\\', '/')))
        writer.write('ProgressFile=""{}""\n'.format(progress_file.replace('\\', '/')))
        writer.write('TargetQuadCount={}\n'.format(max(1, parsed.target_quad_count)))
        writer.write('CurvatureAdaptivness={}\n'.format(max(0.0, min(100.0, parsed.adaptive_size))))
        writer.write('ExactQuadCount={}\n'.format(0 if parsed.adapt_quad_count else 1))
        writer.write('UseVertexColorMap={}\n'.format(str(bool(parsed.use_vertex_color))))
        writer.write('UseMaterialIds={}\n'.format(1 if parsed.use_materials else 0))
        writer.write('UseIndexedNormals={}\n'.format(1 if parsed.use_normals else 0))
        writer.write('AutoDetectHardEdges={}\n'.format(1 if parsed.autodetect_hard_edges else 0))
        if sym:
            writer.write('SymAxis={}\n'.format(sym))
            writer.write('SymLocal=1\n')

def run_quad_remesher(engine_path, settings_path, retopo_path):
    if not os.path.exists(engine_path):
        raise RuntimeError('Quad Remesher engine not found: ' + engine_path)
    if os.path.exists(retopo_path):
        os.remove(retopo_path)
    process = subprocess.Popen([engine_path, '-s', settings_path], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    output, _ = process.communicate()
    if output:
        print(output)
    if process.returncode != 0:
        raise RuntimeError('Quad Remesher failed, ExitCode=' + str(process.returncode))
    if not os.path.exists(retopo_path):
        raise RuntimeError('Quad Remesher finished but retopo file was not created: ' + retopo_path)

def rotate_axis_apply():
    axis = 'X'
    degrees = -90.0
    rotation = mathutils.Matrix.Rotation(math.radians(degrees), 4, axis)
    rotated = 0
    for obj in meshes():
        obj.data.transform(rotation)
        obj.data.update()
        rotated += 1
    print('QUAD_REMESH_RESULT rotate_axis_apply=' + axis + ',' + str(int(degrees)) + ',' + str(rotated))

def rename_meshes_for_output(output_path, log_prefix):
    base_name = os.path.splitext(os.path.basename(output_path))[0]
    renamed = []
    mesh_objects = meshes()
    for index, obj in enumerate(mesh_objects):
        new_name = base_name if index == 0 else base_name + '_' + str(index).zfill(2)
        old_object_name = obj.name
        old_mesh_name = obj.data.name
        obj.name = new_name
        obj.data.name = new_name
        renamed.append(old_object_name + '/' + old_mesh_name + '->' + new_name)
    if renamed:
        print(log_prefix + ' rename_meshes=' + ' | '.join(renamed))
    else:
        print(log_prefix + ' rename_meshes=none')

def main():
    parsed = args()
    input_path = os.path.abspath(parsed.input)
    output_path = os.path.abspath(parsed.output)
    engine_path = os.path.abspath(parsed.engine)
    work_dir = os.path.join(tempfile.gettempdir(), 'TripoSmartMeshQuadRemesher', str(int(time.time() * 1000)))
    os.makedirs(work_dir, exist_ok=True)
    input_fbx = os.path.join(work_dir, 'inputMesh.fbx')
    retopo_fbx = os.path.join(work_dir, 'retopo.fbx')
    progress_file = os.path.join(work_dir, 'progress.txt')
    settings_file = os.path.join(work_dir, 'RetopoSettings.txt')
    try:
        clear_scene()
        import_model(input_path)
        prepare_single_mesh()
        before_triangles = triangle_count()
        if before_triangles <= 0:
            raise RuntimeError('No mesh triangles found after import.')
        export_selected_mesh_fbx(input_fbx)
        write_settings(settings_file, input_fbx, retopo_fbx, progress_file, parsed)
        run_quad_remesher(engine_path, settings_file, retopo_fbx)
        import_retopo_fbx(retopo_fbx)
        rotate_axis_apply()
        rename_meshes_for_output(output_path, 'QUAD_REMESH_RESULT')
        after_triangles = triangle_count()
        after_quads = quad_face_count()
        export_model(output_path)
        print('QUAD_REMESH_RESULT input=' + input_path)
        print('QUAD_REMESH_RESULT output=' + output_path)
        print('QUAD_REMESH_RESULT engine=' + engine_path)
        print('QUAD_REMESH_RESULT target_quad_count=' + str(parsed.target_quad_count))
        print('QUAD_REMESH_RESULT adaptive_size=' + ('%.3f' % parsed.adaptive_size))
        print('QUAD_REMESH_RESULT triangles_before=' + str(before_triangles))
        print('QUAD_REMESH_RESULT triangles_after=' + str(after_triangles))
        print('QUAD_REMESH_RESULT quad_faces_after=' + str(after_quads))
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)

main()
";

private const string BlenderScript = @"
import argparse
import math
import os
import sys
import bpy
import mathutils

def args():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--target-triangles', type=int, default=0)
    parser.add_argument('--ratio', type=float, default=0.5)
    parser.add_argument('--preserve-uvs', action='store_true')
    parser.add_argument('--axis-fix', choices=['x_minus_90', 'none'], default='x_minus_90')
    return parser.parse_args(argv)

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

def import_model(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == '.fbx':
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == '.obj':
        bpy.ops.wm.obj_import(filepath=path)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        raise RuntimeError('Unsupported input: ' + ext)

def export_model(path):
    ext = os.path.splitext(path)[1].lower()
    folder = os.path.dirname(path)
    if folder:
        os.makedirs(folder, exist_ok=True)
    if ext == '.fbx':
        bpy.ops.export_scene.fbx(filepath=path, use_selection=False, apply_unit_scale=True, bake_space_transform=False, axis_forward='-Z', axis_up='Y')
    elif ext == '.obj':
        bpy.ops.wm.obj_export(filepath=path, export_selected_objects=False)
    elif ext in {'.glb', '.gltf'}:
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB' if ext == '.glb' else 'GLTF_SEPARATE')
    else:
        raise RuntimeError('Unsupported output: ' + ext)

def meshes():
    return [obj for obj in bpy.context.scene.objects if obj.type == 'MESH' and obj.data is not None]

def triangle_count():
    total = 0
    depsgraph = bpy.context.evaluated_depsgraph_get()
    for obj in meshes():
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            total += sum(len(poly.vertices) - 2 for poly in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    return total

def decimate(ratio, preserve_uvs):
    ratio = max(0.01, min(1.0, ratio))
    for obj in meshes():
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        modifier = obj.modifiers.new('Codex_Background_Decimate', 'DECIMATE')
        modifier.decimate_type = 'COLLAPSE'
        modifier.ratio = ratio
        if hasattr(modifier, 'use_collapse_triangulate'):
            modifier.use_collapse_triangulate = True
        if hasattr(modifier, 'use_collapse_preserve_uvs'):
            modifier.use_collapse_preserve_uvs = preserve_uvs
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        obj.select_set(False)

def recalculate_normals():
    for obj in meshes():
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        obj.select_set(False)

def mesh_local_bounds(obj):
    verts = obj.data.vertices
    if not verts:
        return None
    mins = [min((v.co[i] for v in verts), default=0.0) for i in range(3)]
    maxs = [max((v.co[i] for v in verts), default=0.0) for i in range(3)]
    center = [(mins[i] + maxs[i]) * 0.5 for i in range(3)]
    size = [maxs[i] - mins[i] for i in range(3)]
    return center, size

def mesh_world_bounds_center(obj):
    corners = [obj.matrix_world @ mathutils.Vector(corner) for corner in obj.bound_box]
    if not corners:
        return obj.matrix_world.translation
    mins = [min((corner[i] for corner in corners), default=0.0) for i in range(3)]
    maxs = [max((corner[i] for corner in corners), default=0.0) for i in range(3)]
    return [(mins[i] + maxs[i]) * 0.5 for i in range(3)]

def vector_text(values):
    return '[' + ','.join(('%.6f' % float(v)) for v in values) + ']'

def is_transform_authored_mesh(obj):
    bounds = mesh_local_bounds(obj)
    if bounds is None:
        return False
    center, size = bounds
    has_object_offset = max(abs(float(v)) for v in obj.location) > 0.00001
    if not has_object_offset:
        return False
    max_dim = max(max(abs(float(v)) for v in size), 0.000001)
    center_ratio = max(abs(float(v)) for v in center) / max_dim
    return center_ratio <= 0.02

def log_axis_diagnostics():
    for obj in meshes():
        bounds = mesh_local_bounds(obj)
        if bounds is None:
            continue
        center, size = bounds
        world_center = mesh_world_bounds_center(obj)
        print('BLENDER_DECIMATE_RESULT axis_probe object=' + obj.name
              + ' location=' + vector_text(obj.location)
              + ' rotation=' + vector_text([math.degrees(v) for v in obj.rotation_euler])
              + ' scale=' + vector_text(obj.scale)
              + ' local_center=' + vector_text(center)
              + ' local_size=' + vector_text(size)
              + ' world_center=' + vector_text(world_center)
              + ' transform_authored=' + str(is_transform_authored_mesh(obj)).lower())

def rotate_axis_apply():
    axis = 'X'
    degrees = -90.0
    rotation = mathutils.Matrix.Rotation(math.radians(degrees), 4, axis)
    rotated = 0
    preserved = 0
    for obj in meshes():
        if is_transform_authored_mesh(obj):
            preserved += 1
            continue
        obj.data.transform(rotation)
        obj.data.update()
        rotated += 1
    print('BLENDER_DECIMATE_RESULT rotate_axis_apply=' + axis + ',' + str(int(degrees)) + ',' + str(rotated) + ',preserved=' + str(preserved))

def rename_meshes_for_output(output_path, log_prefix):
    base_name = os.path.splitext(os.path.basename(output_path))[0]
    renamed = []
    mesh_objects = meshes()
    for index, obj in enumerate(mesh_objects):
        new_name = base_name if index == 0 else base_name + '_' + str(index).zfill(2)
        old_object_name = obj.name
        old_mesh_name = obj.data.name
        obj.name = new_name
        obj.data.name = new_name
        renamed.append(old_object_name + '/' + old_mesh_name + '->' + new_name)
    if renamed:
        print(log_prefix + ' rename_meshes=' + ' | '.join(renamed))
    else:
        print(log_prefix + ' rename_meshes=none')

def main():
    parsed = args()
    clear_scene()
    import_model(os.path.abspath(parsed.input))
    before = triangle_count()
    if before <= 0:
        raise RuntimeError('No mesh triangles found after import.')
    ratio = parsed.target_triangles / before if parsed.target_triangles > 0 else parsed.ratio
    ratio = max(0.01, min(1.0, ratio))
    decimate(ratio, parsed.preserve_uvs)
    recalculate_normals()
    log_axis_diagnostics()
    if parsed.axis_fix == 'x_minus_90':
        rotate_axis_apply()
    else:
        print('BLENDER_DECIMATE_RESULT rotate_axis_apply=none,0,0')
    after = triangle_count()
    rename_meshes_for_output(parsed.output, 'BLENDER_DECIMATE_RESULT')
    export_model(os.path.abspath(parsed.output))
    print('BLENDER_DECIMATE_RESULT input=' + os.path.abspath(parsed.input))
    print('BLENDER_DECIMATE_RESULT output=' + os.path.abspath(parsed.output))
    print('BLENDER_DECIMATE_RESULT triangles_before=' + str(before))
    print('BLENDER_DECIMATE_RESULT axis_fix=' + parsed.axis_fix)
    print('BLENDER_DECIMATE_RESULT ratio=' + ('%.6f' % ratio))
    print('BLENDER_DECIMATE_RESULT triangles_after=' + str(after))

main()
";
    }
}

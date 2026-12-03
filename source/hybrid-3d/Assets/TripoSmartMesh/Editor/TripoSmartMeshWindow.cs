using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    public sealed class TripoSmartMeshWindow : EditorWindow
    {
        private const int BatchConcurrency = 5;

        private string apiKey;
        private string imagePath;
        private string outputFolder;
        private string batchFolder;
        private string modelVersion;
        private string outputFormat;
        private string status;
        private string batchStatus;
        private TripoApiProvider apiProvider;
        private int selectedProviderIndex;
        private int selectedModelVersionIndex;
        private int selectedOutputFormatIndex;
        private int selectedTaskRecordIndex;
        private int faceLimit;
        private int pollSeconds;
        private int timeoutMinutes;
        private int batchTotal;
        private int batchDone;
        private float downloadProgress = -1f;
        private string downloadProgressLabel;

        private bool proxyEnabled;
        private string proxyUrl;
        private bool autoDownload;
        private bool autoImport;
        private bool texture;
        private bool pbr;
        private bool quadMesh;
        private bool continueOnError;

        private TripoGenerationResult lastResult;
        private CancellationTokenSource cancellationTokenSource;
        private string[] taskRecords = Array.Empty<string>();

        private static readonly string[] FunctionOptions =
        {
            "图片生成模型"
        };

        private static readonly string[] ProviderLabels =
        {
            "Tripo Official",
            "PoyoAI Tripo"
        };

        private static readonly TripoApiProvider[] ProviderValues =
        {
            TripoApiProvider.TripoOfficial,
            TripoApiProvider.PoyoAi
        };

        private static readonly string[] ModelVersionLabels =
        {
            "P1 - 智能网格",
            "v3.1 - 最高质量（预计等待更久）",
            "v3.0 - 快速且均衡",
            "v2.5 - 经典版本",
            "自定义"
        };

        private static readonly string[] ModelVersionValues =
        {
            "P1-20260311",
            "v3.1-20260211",
            "v3.0-20250812",
            "v2.5-20250123",
            string.Empty
        };

        private static readonly string[] OutputFormatOptions =
        {
            "FBX",
            "GLB",
            "OBJ",
            "GLTF",
            "USDZ",
            "STL",
            "3MF"
        };

        [MenuItem("Tools/Xx工具箱/Tripo/智能网格生成器")]
        public static void Open()
        {
            GetWindow<TripoSmartMeshWindow>("Tripo 智能网格");
        }

        private void OnEnable()
        {
            apiKey = TripoSmartMeshSettings.ApiKey;
            apiProvider = TripoSmartMeshSettings.ApiProvider;
            selectedProviderIndex = Array.IndexOf(ProviderValues, apiProvider);
            if (selectedProviderIndex < 0)
            {
                selectedProviderIndex = 0;
                apiProvider = ProviderValues[selectedProviderIndex];
            }

            proxyEnabled = TripoSmartMeshSettings.ProxyEnabled;
            proxyUrl = TripoSmartMeshSettings.ProxyUrl;
            outputFolder = TripoSmartMeshSettings.DefaultOutputFolder;
            TripoSmartMeshSettings.OutputFolder = outputFolder;
            batchFolder = TripoSmartMeshSettings.BatchFolder;
            modelVersion = "P1-20260311";
            faceLimit = TripoSmartMeshSettings.FaceLimit;
            autoDownload = true;
            autoImport = true;
            outputFormat = "FBX";
            quadMesh = TripoSmartMeshSettings.QuadMesh;
            continueOnError = TripoSmartMeshSettings.ContinueOnError;
            pollSeconds = TripoSmartMeshSettings.PollSeconds;
            timeoutMinutes = TripoSmartMeshSettings.TimeoutMinutes;
            texture = false;
            pbr = false;
            TripoSmartMeshSettings.ModelVersion = modelVersion;
            TripoSmartMeshSettings.AutoDownload = true;
            TripoSmartMeshSettings.AutoImport = true;
            TripoSmartMeshSettings.OutputFormat = outputFormat;

            selectedOutputFormatIndex = Array.IndexOf(OutputFormatOptions, outputFormat);
            if (selectedOutputFormatIndex < 0)
            {
                selectedOutputFormatIndex = 0;
                outputFormat = "FBX";
            }

            selectedModelVersionIndex = Array.IndexOf(ModelVersionValues, modelVersion);
            if (selectedModelVersionIndex < 0)
            {
                selectedModelVersionIndex = ModelVersionLabels.Length - 1;
            }

            LoadTaskRecords();
            status = "就绪";
        }

        private void OnDisable()
        {
            cancellationTokenSource?.Cancel();
            cancellationTokenSource?.Dispose();
            cancellationTokenSource = null;
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("Tripo API 控制台", EditorStyles.boldLabel);
            EditorGUILayout.Space(6);

            DrawGlobalSettings();
            DrawSingleTask();
            DrawBatchTask();
            DrawStatus();
            DrawLastResult();
            DrawTaskRecords();
        }

        private void DrawGlobalSettings()
        {
            EditorGUI.BeginChangeCheck();

            selectedProviderIndex = Mathf.Clamp(selectedProviderIndex, 0, ProviderValues.Length - 1);
            selectedProviderIndex = EditorGUILayout.Popup("API Provider", selectedProviderIndex, ProviderLabels);
            apiProvider = ProviderValues[selectedProviderIndex];

            apiKey = EditorGUILayout.PasswordField("API 密钥", apiKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存密钥"))
                {
                    TripoSmartMeshSettings.ApiKey = apiKey;
                    status = "密钥已保存";
                }

                if (GUILayout.Button("清空密钥"))
                {
                    apiKey = string.Empty;
                    TripoSmartMeshSettings.ApiKey = string.Empty;
                    status = "密钥已清空";
                }
            }

            proxyEnabled = EditorGUILayout.Toggle("使用代理", proxyEnabled);
            using (new EditorGUI.DisabledScope(!proxyEnabled))
            {
                proxyUrl = EditorGUILayout.TextField("代理地址", proxyUrl);
            }

            using (new EditorGUILayout.HorizontalScope())
            {
                outputFolder = TripoSmartMeshSettings.DefaultOutputFolder;
                using (new EditorGUI.DisabledScope(true))
                {
                    EditorGUILayout.TextField("输出目录", outputFolder);
                    GUILayout.Button("固定", GUILayout.Width(72));
                }
            }

            using (new EditorGUI.DisabledScope(true))
            {
                autoDownload = EditorGUILayout.Toggle("完成后自动下载", true);
            }
            using (new EditorGUI.DisabledScope(true))
            {
                autoImport = EditorGUILayout.Toggle("完成后自动导入 Unity", true);
            }

            using (new EditorGUI.DisabledScope(true))
            {
                selectedOutputFormatIndex = 0;
                outputFormat = "FBX";
                EditorGUILayout.Popup("下载模型格式", selectedOutputFormatIndex, OutputFormatOptions);
            }

            selectedModelVersionIndex = EditorGUILayout.Popup("模型版本", selectedModelVersionIndex, ModelVersionLabels);
            if (selectedModelVersionIndex < ModelVersionLabels.Length - 1)
            {
                modelVersion = ModelVersionValues[selectedModelVersionIndex];
                EditorGUILayout.SelectableLabel(modelVersion, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
            else
            {
                modelVersion = EditorGUILayout.TextField("自定义模型版本", modelVersion);
            }

            using (new EditorGUI.DisabledScope(modelVersion == "P1-20260311"))
            {
                quadMesh = EditorGUILayout.Toggle("四边面", quadMesh);
            }

            var maxFaceLimit = GetMaxFaceLimit(modelVersion, quadMesh);
            faceLimit = Mathf.Clamp(faceLimit, 500, maxFaceLimit);
            faceLimit = EditorGUILayout.IntSlider("面数上限", faceLimit, 500, maxFaceLimit);
            pollSeconds = EditorGUILayout.IntSlider("轮询间隔/秒", pollSeconds, 3, 30);
            timeoutMinutes = EditorGUILayout.IntSlider("超时/分钟", timeoutMinutes, 5, 60);

            if (EditorGUI.EndChangeCheck())
            {
                SaveSettings();
            }
        }

        private void DrawSingleTask()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("创建任务", EditorStyles.boldLabel);
            EditorGUILayout.Popup("功能", 0, FunctionOptions);

            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.TextField("参考图片", string.IsNullOrWhiteSpace(imagePath) ? "无" : imagePath);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    imagePath = EditorUtility.OpenFilePanel("选择参考图", "", "png,jpg,jpeg,webp");
                }
            }

            EditorGUILayout.Space(6);
            EditorGUILayout.LabelField("积分选项", EditorStyles.boldLabel);
            texture = EditorGUILayout.ToggleLeft("生成贴图", texture);
            pbr = EditorGUILayout.ToggleLeft("生成 PBR", pbr);

            using (new EditorGUI.DisabledScope(IsRunning()))
            {
                if (GUILayout.Button("运行所选功能", GUILayout.Height(30)))
                {
                    _ = GenerateAsync();
                }
            }
        }

        private void DrawBatchTask()
        {
            EditorGUILayout.Space(10);
            EditorGUILayout.LabelField("批量生成", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                batchFolder = EditorGUILayout.TextField("批量图片目录", batchFolder);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selectedFolder = EditorUtility.OpenFolderPanel("选择批量图片目录", string.IsNullOrWhiteSpace(batchFolder) ? "" : batchFolder, "");
                    if (!string.IsNullOrWhiteSpace(selectedFolder))
                    {
                        batchFolder = selectedFolder;
                        SaveSettings();
                    }
                }
            }

            EditorGUILayout.LabelField("并发数量", BatchConcurrency.ToString());
            continueOnError = EditorGUILayout.Toggle("失败继续执行", continueOnError);

            var progressValue = batchTotal <= 0 ? 0f : (float)batchDone / batchTotal;
            EditorGUI.ProgressBar(EditorGUILayout.GetControlRect(false, 18), progressValue, batchTotal <= 0 ? "未开始" : $"{batchDone}/{batchTotal}");
            if (!string.IsNullOrWhiteSpace(batchStatus))
            {
                EditorGUILayout.HelpBox(batchStatus, MessageType.None);
            }

            using (new EditorGUI.DisabledScope(IsRunning()))
            {
                if (GUILayout.Button("开始批量生成", GUILayout.Height(28)))
                {
                    _ = GenerateBatchAsync();
                }
            }

            using (new EditorGUI.DisabledScope(!IsRunning()))
            {
                if (GUILayout.Button("取消"))
                {
                    cancellationTokenSource?.Cancel();
                }
            }
        }

        private void DrawStatus()
        {
            EditorGUILayout.Space(10);
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(status, MessageType.None);
            if (downloadProgress >= 0f)
            {
                var value = Mathf.Clamp01(downloadProgress);
                var label = string.IsNullOrWhiteSpace(downloadProgressLabel)
                    ? $"下载进度 {value * 100f:0}%"
                    : downloadProgressLabel.Contains("%")
                        ? downloadProgressLabel
                        : $"{downloadProgressLabel} {value * 100f:0}%";
                EditorGUI.ProgressBar(EditorGUILayout.GetControlRect(false, 18), value, label);
            }
        }

        private void DrawLastResult()
        {
            if (lastResult == null)
            {
                return;
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("最近结果", EditorStyles.boldLabel);
            SelectableField("任务 ID", lastResult.TaskId);
            SelectableField("模型路径", lastResult.ModelPath);
            SelectableField("预览图路径", lastResult.PreviewPath);
            using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(lastResult.ModelPath)))
            {
                if (GUILayout.Button("在项目中定位模型"))
                {
                    LocateLastResultInProject();
                }
            }
        }

        private void DrawTaskRecords()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("任务记录", EditorStyles.boldLabel);
            if (taskRecords.Length == 0)
            {
                EditorGUILayout.HelpBox("暂无任务记录", MessageType.None);
                return;
            }

            selectedTaskRecordIndex = Mathf.Clamp(selectedTaskRecordIndex, 0, taskRecords.Length - 1);
            selectedTaskRecordIndex = EditorGUILayout.Popup("选择记录", selectedTaskRecordIndex, taskRecords);
            SelectableField("记录内容", taskRecords[selectedTaskRecordIndex]);

            using (new EditorGUI.DisabledScope(IsRunning()))
            {
                if (GUILayout.Button("重新下载所选任务"))
                {
                    _ = RedownloadSelectedTaskAsync();
                }
            }
        }

        private async Task GenerateAsync()
        {
            SaveSettings();
            if (!ValidateApiKey() || !ValidateImagePath())
            {
                return;
            }

            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();
            ResetDownloadProgress();

            try
            {
                using var client = new TripoSmartMeshApiClient(apiKey, proxyEnabled, proxyUrl, apiProvider);
                var progress = new Progress<string>(message =>
                {
                    HandleStatusProgress(message);
                });

                lastResult = await client.GenerateSmartMeshFromImageAsync(
                    imagePath,
                    ToAbsolutePath(outputFolder),
                    modelVersion,
                    outputFormat,
                    faceLimit,
                    quadMesh,
                    texture,
                    pbr,
                    autoDownload,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationTokenSource.Token);

                FinishResult(lastResult);
                status = "完成";
            }
            catch (OperationCanceledException)
            {
                status = "已取消";
            }
            catch (Exception exception)
            {
                status = exception.Message;
                Debug.LogException(exception);
            }
            finally
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                Repaint();
            }
        }

        private async Task GenerateBatchAsync()
        {
            SaveSettings();
            if (!ValidateApiKey() || !ValidateBatchFolder())
            {
                return;
            }

            var images = GetBatchImages(batchFolder);
            if (images.Length == 0)
            {
                batchStatus = "目录内没有可用图片。";
                Repaint();
                return;
            }

            batchTotal = images.Length;
            batchDone = 0;
            batchStatus = "批量生成开始";
            ResetDownloadProgress();
            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();

            try
            {
                var semaphore = new SemaphoreSlim(BatchConcurrency);
                var tasks = new List<Task>();

                foreach (var currentImage in images)
                {
                    await semaphore.WaitAsync(cancellationTokenSource.Token);
                    tasks.Add(ProcessBatchImageAsync(currentImage, semaphore, cancellationTokenSource.Token));
                }

                await Task.WhenAll(tasks);
                batchStatus = "批量生成完成";
                status = "完成";
            }
            catch (OperationCanceledException)
            {
                batchStatus = "批量生成已取消";
                status = "已取消";
            }
            catch (Exception exception)
            {
                batchStatus = "批量生成中止: " + exception.Message;
                status = exception.Message;
                Debug.LogException(exception);
            }
            finally
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                AssetDatabase.Refresh();
                Repaint();
            }
        }

        private async Task ProcessBatchImageAsync(string currentImage, SemaphoreSlim semaphore, CancellationToken cancellationToken)
        {
            try
            {
                using var client = new TripoSmartMeshApiClient(apiKey, proxyEnabled, proxyUrl, apiProvider);
                var progress = new Progress<string>(message =>
                {
                    UpdateDownloadProgress(message);
                    status = message;
                    batchStatus = $"{Path.GetFileName(currentImage)} | {message}";
                    Repaint();
                });

                var result = await client.GenerateSmartMeshFromImageAsync(
                    currentImage,
                    ToAbsolutePath(outputFolder),
                    modelVersion,
                    outputFormat,
                    faceLimit,
                    quadMesh,
                    texture,
                    pbr,
                    autoDownload,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationToken);

                lastResult = result;
                FinishResult(result);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                batchStatus = $"{Path.GetFileName(currentImage)} 失败: {exception.Message}";
                if (!continueOnError)
                {
                    throw;
                }
            }
            finally
            {
                batchDone++;
                semaphore.Release();
                Repaint();
            }
        }

        private async Task RedownloadSelectedTaskAsync()
        {
            SaveSettings();
            if (!ValidateApiKey() || taskRecords.Length == 0)
            {
                return;
            }

            var taskId = ExtractTaskId(taskRecords[Mathf.Clamp(selectedTaskRecordIndex, 0, taskRecords.Length - 1)]);
            if (string.IsNullOrWhiteSpace(taskId))
            {
                status = "任务记录里没有找到任务 ID。";
                Repaint();
                return;
            }

            await RedownloadTaskByIdAsync(taskId);
        }

        private async Task RedownloadTaskByIdAsync(string taskId)
        {
            if (!ValidateApiKey())
            {
                return;
            }

            if (string.IsNullOrWhiteSpace(taskId))
            {
                status = "请输入任务 ID。";
                Repaint();
                return;
            }

            try
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = new CancellationTokenSource();
                ResetDownloadProgress();

                using var client = new TripoSmartMeshApiClient(apiKey, proxyEnabled, proxyUrl, apiProvider);
                var progress = new Progress<string>(message =>
                {
                    HandleStatusProgress(message);
                });

                lastResult = await client.RedownloadTaskAsync(
                    taskId,
                    ToAbsolutePath(outputFolder),
                    outputFormat,
                    true,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationTokenSource.Token);

                FinishResult(lastResult, false);
                status = "重新下载完成";
            }
            catch (OperationCanceledException)
            {
                status = "已取消";
            }
            catch (Exception exception)
            {
                status = exception.Message;
                Debug.LogException(exception);
            }
            finally
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                Repaint();
            }
        }

        private void FinishResult(TripoGenerationResult result, bool addRecord = true)
        {
            if (addRecord)
            {
                AddTaskRecord(result);
            }

            AssetDatabase.Refresh();
            if (!string.IsNullOrWhiteSpace(result?.ModelPath))
            {
                TripoUnityAssetImporter.ImportResult(result, texture);
            }
        }

        private void LocateLastResultInProject()
        {
            var candidates = new[]
            {
                lastResult?.UnityPrefabPath,
                FindGeneratedPrefabPath(lastResult?.TaskId),
                lastResult?.UnityModelAssetPath,
                ToProjectRelativePath(lastResult?.ModelPath)
            };

            foreach (var assetPath in candidates)
            {
                if (string.IsNullOrWhiteSpace(assetPath))
                {
                    continue;
                }

                var asset = AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(assetPath);
                if (asset != null)
                {
                    Selection.activeObject = asset;
                    EditorGUIUtility.PingObject(asset);
                    return;
                }
            }

            status = "没有找到已导入 Unity 的模型，请先重新下载所选任务。";
            Repaint();
        }

        private static string FindGeneratedPrefabPath(string taskId)
        {
            if (string.IsNullOrWhiteSpace(taskId))
            {
                return string.Empty;
            }

            var folder = "Assets/Res/Art/Maps/AIGenerated/TripoGenerated/" + taskId;
            if (!AssetDatabase.IsValidFolder(folder))
            {
                return string.Empty;
            }

            var prefabGuids = AssetDatabase.FindAssets("t:Prefab", new[] { folder });
            if (prefabGuids.Length > 0)
            {
                return AssetDatabase.GUIDToAssetPath(prefabGuids[0]);
            }

            return string.Empty;
        }

        private bool ValidateApiKey()
        {
            if (!string.IsNullOrWhiteSpace(apiKey))
            {
                return true;
            }

            status = "请先填写 Tripo API Key。";
            Repaint();
            return false;
        }

        private bool ValidateImagePath()
        {
            if (!string.IsNullOrWhiteSpace(imagePath) && File.Exists(imagePath))
            {
                return true;
            }

            status = "请选择有效图片。";
            Repaint();
            return false;
        }

        private bool ValidateBatchFolder()
        {
            if (!string.IsNullOrWhiteSpace(batchFolder) && Directory.Exists(batchFolder))
            {
                return true;
            }

            batchStatus = "请选择有效批量图片目录。";
            Repaint();
            return false;
        }

        private void SaveSettings()
        {
            TripoSmartMeshSettings.ApiKey = apiKey;
            TripoSmartMeshSettings.ApiProvider = apiProvider;
            TripoSmartMeshSettings.ProxyEnabled = proxyEnabled;
            TripoSmartMeshSettings.ProxyUrl = proxyUrl;
            TripoSmartMeshSettings.OutputFolder = outputFolder;
            TripoSmartMeshSettings.BatchFolder = batchFolder;
            TripoSmartMeshSettings.ModelVersion = modelVersion;
            TripoSmartMeshSettings.FaceLimit = faceLimit;
            TripoSmartMeshSettings.AutoDownload = true;
            TripoSmartMeshSettings.AutoImport = true;
            TripoSmartMeshSettings.OutputFormat = "FBX";
            TripoSmartMeshSettings.QuadMesh = quadMesh;
            TripoSmartMeshSettings.ContinueOnError = continueOnError;
            TripoSmartMeshSettings.PollSeconds = pollSeconds;
            TripoSmartMeshSettings.TimeoutMinutes = timeoutMinutes;
        }

        private bool IsRunning()
        {
            return cancellationTokenSource != null;
        }

        private void HandleStatusProgress(string message)
        {
            UpdateDownloadProgress(message);
            status = message;
            Repaint();
        }

        private void ResetDownloadProgress()
        {
            downloadProgress = -1f;
            downloadProgressLabel = string.Empty;
        }

        private void UpdateDownloadProgress(string message)
        {
            if (string.IsNullOrWhiteSpace(message) || !message.Contains("下载"))
            {
                return;
            }

            if (message.StartsWith("开始下载", StringComparison.Ordinal))
            {
                downloadProgress = 0f;
                downloadProgressLabel = message.TrimEnd('.');
                return;
            }

            if (message.EndsWith("下载完成", StringComparison.Ordinal))
            {
                downloadProgress = 1f;
                downloadProgressLabel = message;
                return;
            }

            var percentIndex = message.LastIndexOf('%');
            if (percentIndex <= 0)
            {
                if (message.StartsWith("下载", StringComparison.Ordinal))
                {
                    downloadProgressLabel = message;
                }

                return;
            }

            var start = percentIndex - 1;
            while (start >= 0 && (char.IsDigit(message[start]) || message[start] == '.'))
            {
                start--;
            }

            var percentText = message.Substring(start + 1, percentIndex - start - 1);
            if (float.TryParse(percentText, out var percent))
            {
                downloadProgress = Mathf.Clamp01(percent / 100f);
                downloadProgressLabel = message.Substring(0, percentIndex + 1);
            }
        }

        private static void SelectableField(string label, string value)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.PrefixLabel(label);
                EditorGUILayout.SelectableLabel(value ?? string.Empty, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
        }

        private static string ToAbsolutePath(string folder)
        {
            if (Path.IsPathRooted(folder))
            {
                return folder;
            }

            return Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), folder));
        }

        private static string ToProjectRelativePath(string absolutePath)
        {
            var project = Directory.GetCurrentDirectory().Replace("\\", "/");
            var normalized = absolutePath.Replace("\\", "/");
            if (normalized.StartsWith(project, StringComparison.OrdinalIgnoreCase))
            {
                return normalized.Substring(project.Length + 1);
            }

            return normalized;
        }

        private static string ToProjectRelativePathIfInsideProject(string absolutePath)
        {
            var project = Directory.GetCurrentDirectory().Replace("\\", "/");
            var normalized = absolutePath.Replace("\\", "/");
            if (normalized.StartsWith(project + "/", StringComparison.OrdinalIgnoreCase))
            {
                return normalized.Substring(project.Length + 1);
            }

            return absolutePath;
        }

        private static int GetMaxFaceLimit(string version, bool quad)
        {
            if (version == "P1-20260311")
            {
                return 20000;
            }

            return quad ? 50000 : 200000;
        }

        private static string[] GetBatchImages(string folder)
        {
            var images = Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly);
            return Array.FindAll(images, path =>
            {
                var ext = Path.GetExtension(path).ToLowerInvariant();
                return ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp";
            });
        }

        private void LoadTaskRecords()
        {
            var raw = TripoSmartMeshSettings.TaskRecords;
            taskRecords = string.IsNullOrWhiteSpace(raw)
                ? Array.Empty<string>()
                : raw.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries);
        }

        private void AddTaskRecord(TripoGenerationResult result)
        {
            if (result == null || string.IsNullOrWhiteSpace(result.TaskId))
            {
                return;
            }

            var record = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")
                         + " | " + result.TaskId
                         + " | " + result.ModelPath
                         + " | " + result.PreviewPath;
            var existingRecords = string.IsNullOrWhiteSpace(TripoSmartMeshSettings.TaskRecords)
                ? Array.Empty<string>()
                : TripoSmartMeshSettings.TaskRecords.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries);
            var filteredRecords = new List<string>();
            foreach (var existingRecord in existingRecords)
            {
                if (ExtractTaskId(existingRecord) != result.TaskId)
                {
                    filteredRecords.Add(existingRecord);
                }
            }

            var raw = record + "\n" + string.Join("\n", filteredRecords);
            var records = raw.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries);
            if (records.Length > 50)
            {
                Array.Resize(ref records, 50);
            }

            TripoSmartMeshSettings.TaskRecords = string.Join("\n", records);
            LoadTaskRecords();
            selectedTaskRecordIndex = 0;
        }

        private static string ExtractTaskId(string record)
        {
            if (string.IsNullOrWhiteSpace(record))
            {
                return string.Empty;
            }

            var parts = record.Split('|');
            return parts.Length >= 2 ? parts[1].Trim() : record.Trim();
        }
    }
}

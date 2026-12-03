using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    public sealed class Hunyuan3DWindow : EditorWindow
    {
        private const int BatchConcurrency = 3;

        private string apiKey;
        private string secretId;
        private string secretKey;
        private string imagePath;
        private string prompt;
        private string outputFolder;
        private string batchFolder;
        private string model;
        private string preferredFormat;
        private string generateType;
        private string polygonType;
        private string manualJobId;
        private string status;
        private string batchStatus;
        private int selectedModelIndex;
        private int selectedFormatIndex;
        private int selectedTaskRecordIndex;
        private int selectedInputModeIndex;
        private int selectedGenerateTypeIndex;
        private int selectedPolygonTypeIndex;
        private int selectedReduceFaceLevelIndex;
        private int pollSeconds;
        private int timeoutMinutes;
        private int faceCount;
        private int batchTotal;
        private int batchDone;
        private float downloadProgress = -1f;
        private float pollingProgress = -1f;
        private string downloadProgressLabel;
        private string pollingProgressLabel;
        private bool proxyEnabled;
        private string proxyUrl;
        private bool autoImport;
        private bool continueOnError;
        private bool enablePbr;
        private bool usePreferredFormat;
        private bool useFaceCount;
        private bool texturePaint;
        private bool lowPolyTopology;
        private bool uvUnwrap;

        private HunyuanGenerationResult lastResult;
        private CancellationTokenSource cancellationTokenSource;
        private string[] taskRecords = Array.Empty<string>();
        private readonly string[] multiViewPaths = new string[7];

        private static readonly string[] ModelLabels =
        {
            "3.1 - 混元生 3D",
            "3.0 - 混元生 3D",
            "自定义"
        };

        private static readonly string[] InputModeOptions =
        {
            "图生 3D",
            "文生 3D",
            "多视图生 3D",
            "草图生 3D"
        };

        private static readonly string[] ModelValues =
        {
            "3.1",
            "3.0",
            string.Empty
        };

        private static readonly string[] GenerateTypeLabels =
        {
            "Normal - 常规",
            "LowPoly - 低多边形",
            "Geometry - 白模",
            "Sketch - 草图"
        };

        private static readonly string[] GenerateTypeValues =
        {
            "Normal",
            "LowPoly",
            "Geometry",
            "Sketch"
        };

        private static readonly string[] PolygonTypeLabels =
        {
            "三角面",
            "四边面"
        };

        private static readonly string[] PolygonTypeValues =
        {
            "triangle",
            "quadrilateral"
        };

        private static readonly string[] MultiViewLabels =
        {
            "左侧",
            "右侧",
            "背面",
            "顶部",
            "底部",
            "左前",
            "右前"
        };

        private static readonly string[] MultiViewValues =
        {
            "left",
            "right",
            "back",
            "top",
            "bottom",
            "left_front",
            "right_front"
        };

        private static readonly string[] FormatOptions =
        {
            "GLB",
            "OBJ"
        };

        [MenuItem("Tools/Xx工具箱/Hunyuan/混元 3D 生成器")]
        public static void Open()
        {
            GetWindow<Hunyuan3DWindow>("混元 3D");
        }

        private void OnEnable()
        {
            apiKey = Hunyuan3DSettings.ApiKey;
            secretId = Hunyuan3DSettings.SecretId;
            secretKey = Hunyuan3DSettings.SecretKey;
            proxyEnabled = Hunyuan3DSettings.ProxyEnabled;
            proxyUrl = Hunyuan3DSettings.ProxyUrl;
            outputFolder = Hunyuan3DSettings.DefaultOutputFolder;
            Hunyuan3DSettings.OutputFolder = outputFolder;
            batchFolder = Hunyuan3DSettings.BatchFolder;
            model = Hunyuan3DSettings.Model;
            preferredFormat = Hunyuan3DSettings.NormalizePreferredFormat(Hunyuan3DSettings.PreferredFormat);
            generateType = Hunyuan3DSettings.GenerateType;
            polygonType = Hunyuan3DSettings.PolygonType;
            enablePbr = Hunyuan3DSettings.EnablePbr;
            usePreferredFormat = Hunyuan3DSettings.UsePreferredFormat;
            useFaceCount = Hunyuan3DSettings.UseFaceCount;
            faceCount = Hunyuan3DSettings.FaceCount;
            texturePaint = Hunyuan3DSettings.TexturePaint;
            lowPolyTopology = Hunyuan3DSettings.LowPolyTopology;
            uvUnwrap = Hunyuan3DSettings.UvUnwrap;
            autoImport = Hunyuan3DSettings.AutoImport;
            continueOnError = Hunyuan3DSettings.ContinueOnError;
            pollSeconds = Hunyuan3DSettings.PollSeconds;
            timeoutMinutes = Hunyuan3DSettings.TimeoutMinutes;

            selectedModelIndex = Array.IndexOf(ModelValues, model);
            if (selectedModelIndex < 0)
            {
                selectedModelIndex = ModelLabels.Length - 1;
            }

            selectedFormatIndex = Array.IndexOf(FormatOptions, preferredFormat);
            if (selectedFormatIndex < 0)
            {
                selectedFormatIndex = 0;
                preferredFormat = FormatOptions[0];
            }

            selectedGenerateTypeIndex = Array.IndexOf(GenerateTypeValues, generateType);
            if (selectedGenerateTypeIndex < 0)
            {
                selectedGenerateTypeIndex = 0;
                generateType = GenerateTypeValues[0];
            }

            selectedPolygonTypeIndex = Array.IndexOf(PolygonTypeValues, polygonType);
            if (selectedPolygonTypeIndex < 0)
            {
                selectedPolygonTypeIndex = 0;
                polygonType = PolygonTypeValues[0];
            }

            selectedReduceFaceLevelIndex = Array.IndexOf(Hunyuan3DEditorUi.ReduceFaceLevelValues, Hunyuan3DSettings.ReduceFaceLevel);
            if (selectedReduceFaceLevelIndex < 0)
            {
                selectedReduceFaceLevelIndex = 1;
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
            EditorGUILayout.LabelField("混元 3D API 控制台", EditorStyles.boldLabel);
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

            apiKey = EditorGUILayout.PasswordField("API 密钥", apiKey);
            secretId = EditorGUILayout.TextField("腾讯云 SecretId", secretId);
            secretKey = EditorGUILayout.PasswordField("腾讯云 SecretKey", secretKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存密钥"))
                {
                    Hunyuan3DSettings.ApiKey = apiKey;
                    Hunyuan3DSettings.SecretId = secretId;
                    Hunyuan3DSettings.SecretKey = secretKey;
                    status = "密钥已保存";
                }

                if (GUILayout.Button("清空密钥"))
                {
                    apiKey = string.Empty;
                    secretId = string.Empty;
                    secretKey = string.Empty;
                    Hunyuan3DSettings.ApiKey = string.Empty;
                    Hunyuan3DSettings.SecretId = string.Empty;
                    Hunyuan3DSettings.SecretKey = string.Empty;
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
                outputFolder = Hunyuan3DSettings.DefaultOutputFolder;
                using (new EditorGUI.DisabledScope(true))
                {
                    EditorGUILayout.TextField("输出目录", outputFolder);
                    GUILayout.Button("固定", GUILayout.Width(72));
                }
            }

            using (new EditorGUI.DisabledScope(true))
            {
                autoImport = EditorGUILayout.Toggle("完成后自动导入 Unity", true);
            }

            selectedModelIndex = EditorGUILayout.Popup("模型", selectedModelIndex, ModelLabels);
            if (selectedModelIndex < ModelLabels.Length - 1)
            {
                model = ModelValues[selectedModelIndex];
                EditorGUILayout.SelectableLabel(model, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
            else
            {
                model = EditorGUILayout.TextField("自定义模型", model);
            }

            var isModel31 = string.Equals(model, "3.1", StringComparison.OrdinalIgnoreCase);
            selectedGenerateTypeIndex = EditorGUILayout.Popup("生成类型", selectedGenerateTypeIndex, GenerateTypeLabels);

            if (isModel31
                && (GenerateTypeValues[Mathf.Clamp(selectedGenerateTypeIndex, 0, GenerateTypeValues.Length - 1)] == "LowPoly"
                    || GenerateTypeValues[Mathf.Clamp(selectedGenerateTypeIndex, 0, GenerateTypeValues.Length - 1)] == "Sketch"))
            {
                selectedGenerateTypeIndex = 0;
            }

            generateType = GenerateTypeValues[Mathf.Clamp(selectedGenerateTypeIndex, 0, GenerateTypeValues.Length - 1)];
            var isGeometry = generateType == "Geometry";
            usePreferredFormat = EditorGUILayout.Toggle("指定下载格式", usePreferredFormat);
            if (isGeometry && string.Equals(preferredFormat, "OBJ", System.StringComparison.OrdinalIgnoreCase))
            {
                preferredFormat = "GLB";
                selectedFormatIndex = 0;
            }

            using (new EditorGUI.DisabledScope(!usePreferredFormat || isGeometry))
            {
                selectedFormatIndex = EditorGUILayout.Popup("优先下载格式", selectedFormatIndex, FormatOptions);
            }
            preferredFormat = isGeometry
                ? "GLB"
                : FormatOptions[Mathf.Clamp(selectedFormatIndex, 0, FormatOptions.Length - 1)];
            EditorGUILayout.HelpBox(isGeometry
                ? "Geometry 白模指定格式时只支持 GLB；不开启指定下载格式则不提交 ResultFormat，避免额外积分。"
                : "开启指定下载格式会提交 ResultFormat，可能额外消耗积分；关闭时使用接口默认返回。", MessageType.Info);

            if (isModel31)
            {
                EditorGUILayout.HelpBox("混元 3.1 暂不支持 LowPoly 和 Sketch，选择这两项时会自动使用 Normal。", MessageType.Info);
            }

            var isLowPoly = generateType == "LowPoly";
            using (new EditorGUI.DisabledScope(isLowPoly))
            {
                useFaceCount = EditorGUILayout.Toggle("使用自定义面数", useFaceCount);
            }

            using (new EditorGUI.DisabledScope(isLowPoly || !useFaceCount))
            {
                faceCount = EditorGUILayout.IntSlider("面数", Mathf.Clamp(faceCount, 3000, 1500000), 3000, 1500000);
            }

            using (new EditorGUI.DisabledScope(!isLowPoly))
            {
                selectedPolygonTypeIndex = EditorGUILayout.Popup("多边形类型", selectedPolygonTypeIndex, PolygonTypeLabels);
            }
            polygonType = PolygonTypeValues[Mathf.Clamp(selectedPolygonTypeIndex, 0, PolygonTypeValues.Length - 1)];

            var reduceFaceLevel = Hunyuan3DEditorUi.ReduceFaceLevelValues[Mathf.Clamp(selectedReduceFaceLevelIndex, 0, Hunyuan3DEditorUi.ReduceFaceLevelValues.Length - 1)];
            Hunyuan3DEditorUi.DrawPostProcessControls(
                ref lowPolyTopology,
                ref selectedReduceFaceLevelIndex,
                ref reduceFaceLevel,
                ref uvUnwrap,
                ref texturePaint,
                ref enablePbr,
                isGeometry,
                isLowPoly);

            pollSeconds = EditorGUILayout.IntSlider("轮询间隔/秒", pollSeconds, 3, 30);
            timeoutMinutes = EditorGUILayout.IntSlider("超时/分钟", timeoutMinutes, 5, 90);

            if (EditorGUI.EndChangeCheck())
            {
                SaveSettings();
            }
        }

        private void DrawSingleTask()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("创建任务", EditorStyles.boldLabel);
            selectedInputModeIndex = EditorGUILayout.Popup("输入类型", selectedInputModeIndex, InputModeOptions);

            if (selectedInputModeIndex == 0 || selectedInputModeIndex == 4)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.TextField("参考图片", string.IsNullOrWhiteSpace(imagePath) ? "无" : imagePath);
                    if (GUILayout.Button("选择", GUILayout.Width(72)))
                    {
                        imagePath = EditorUtility.OpenFilePanel("选择参考图", "", "png,jpg,jpeg,webp");
                    }
                }
            }
            else if (selectedInputModeIndex == 1)
            {
                prompt = EditorGUILayout.TextField("提示词", prompt);
            }
            else if (selectedInputModeIndex == 2)
            {
                DrawMultiViewFields();
            }

            if (selectedInputModeIndex == 3)
            {
                prompt = EditorGUILayout.TextField("草图提示词", prompt);
            }

            using (new EditorGUI.DisabledScope(IsRunning()))
            {
                if (GUILayout.Button("生成混元 3D 模型", GUILayout.Height(30)))
                {
                    _ = GenerateAsync();
                }
            }
        }

        private void DrawMultiViewFields()
        {
            for (var i = 0; i < multiViewPaths.Length; i++)
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.TextField(MultiViewLabels[i], string.IsNullOrWhiteSpace(multiViewPaths[i]) ? "无" : multiViewPaths[i]);
                    if (GUILayout.Button("选择", GUILayout.Width(72)))
                    {
                        multiViewPaths[i] = EditorUtility.OpenFilePanel("选择" + MultiViewLabels[i] + "图", "", "png,jpg,jpeg,webp");
                    }
                    if (GUILayout.Button("清空", GUILayout.Width(72)))
                    {
                        multiViewPaths[i] = string.Empty;
                    }
                }
            }

            EditorGUILayout.HelpBox("多视图至少选择 1 张。建议提供正面/背面/左右侧图，插件会按 ViewType 提交。", MessageType.Info);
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
            if (pollingProgress >= 0f && downloadProgress < 0f)
            {
                EditorGUI.ProgressBar(EditorGUILayout.GetControlRect(false, 18), Mathf.Clamp01(pollingProgress), pollingProgressLabel);
            }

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
            SelectableField("任务 ID", lastResult.JobId);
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
            using (new EditorGUILayout.HorizontalScope())
            {
                manualJobId = EditorGUILayout.TextField("手动任务 ID", manualJobId);
                using (new EditorGUI.DisabledScope(IsRunning()))
                {
                    if (GUILayout.Button("重新下载", GUILayout.Width(90)))
                    {
                        _ = RedownloadTaskByIdAsync(manualJobId);
                    }
                }
            }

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
            if (!ValidateApiKey() || !ValidateCurrentInput())
            {
                return;
            }

            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();
            ResetDownloadProgress();

            try
            {
                using var client = new Hunyuan3DApiClient(apiKey, proxyEnabled, proxyUrl, secretId, secretKey);
                var progress = new Progress<string>(HandleStatusProgress);
                var options = BuildOptions();

                lastResult = await GenerateByInputModeAsync(client, options, progress, cancellationTokenSource.Token);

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
                using var client = new Hunyuan3DApiClient(apiKey, proxyEnabled, proxyUrl, secretId, secretKey);
                var progress = new Progress<string>(message =>
                {
                    UpdateDownloadProgress(message);
                    status = message;
                    batchStatus = $"{Path.GetFileName(currentImage)} | {message}";
                    Repaint();
                });

                var options = BuildBatchOptions();
                var result = await client.GenerateFromImageAsync(
                    currentImage,
                    ToAbsolutePath(outputFolder),
                    options,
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

        private async Task<HunyuanGenerationResult> GenerateByInputModeAsync(
            Hunyuan3DApiClient client,
            HunyuanGenerationOptions options,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var absoluteOutput = ToAbsolutePath(outputFolder);
            switch (selectedInputModeIndex)
            {
                case 0:
                    return await client.GenerateFromImageAsync(imagePath, absoluteOutput, options, pollSeconds, timeoutMinutes, progress, cancellationToken);
                case 1:
                    return await client.GenerateFromPromptAsync(prompt, absoluteOutput, options, pollSeconds, timeoutMinutes, progress, cancellationToken);
                case 2:
                    return await client.GenerateFromMultiViewImagesAsync(await BuildMultiViewInputsAsync(cancellationToken), absoluteOutput, options, pollSeconds, timeoutMinutes, progress, cancellationToken);
                case 3:
                    return await client.GenerateFromSketchAsync(imagePath, prompt, absoluteOutput, options, pollSeconds, timeoutMinutes, progress, cancellationToken);
                default:
                    return await client.GenerateFromImageAsync(imagePath, absoluteOutput, options, pollSeconds, timeoutMinutes, progress, cancellationToken);
            }
        }

        private HunyuanGenerationOptions BuildOptions()
        {
            var isModel31 = string.Equals(model, "3.1", StringComparison.OrdinalIgnoreCase);
            var effectiveGenerateType = selectedInputModeIndex == 3
                ? "Sketch"
                : generateType == "Sketch"
                    ? "Normal"
                    : generateType;
            effectiveGenerateType = isModel31 && (effectiveGenerateType == "LowPoly" || effectiveGenerateType == "Sketch")
                ? "Normal"
                : effectiveGenerateType;
            return new HunyuanGenerationOptions
            {
                Model = model,
                UsePreferredFormat = usePreferredFormat,
                PreferredFormat = Hunyuan3DSettings.NormalizePreferredFormat(preferredFormat),
                EnablePbr = Hunyuan3DEditorUi.NormalizeEnablePbr(texturePaint, enablePbr),
                UseFaceCount = useFaceCount,
                FaceCount = faceCount,
                GenerateType = effectiveGenerateType,
                PolygonType = polygonType,
                TexturePaint = texturePaint,
                LowPolyTopology = effectiveGenerateType != "LowPoly" && lowPolyTopology,
                UvUnwrap = uvUnwrap,
                ReduceFaceLevel = Hunyuan3DEditorUi.ReduceFaceLevelValues[Mathf.Clamp(selectedReduceFaceLevelIndex, 0, Hunyuan3DEditorUi.ReduceFaceLevelValues.Length - 1)]
            };
        }

        private HunyuanGenerationOptions BuildBatchOptions()
        {
            var options = BuildOptions();
            if (options.GenerateType == "Sketch")
            {
                options.GenerateType = "Normal";
            }

            return options;
        }

        private async Task<HunyuanViewImageInput[]> BuildMultiViewInputsAsync(CancellationToken cancellationToken)
        {
            var views = new List<HunyuanViewImageInput>();
            for (var i = 0; i < multiViewPaths.Length; i++)
            {
                var path = multiViewPaths[i];
                if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                {
                    continue;
                }

                views.Add(new HunyuanViewImageInput
                {
                    ViewType = MultiViewValues[i],
                    ViewImageBase64 = await Hunyuan3DApiClient.BuildImageBase64Async(path, cancellationToken)
                });
            }

            return views.ToArray();
        }

        private async Task RedownloadSelectedTaskAsync()
        {
            SaveSettings();
            if (!ValidateApiKey() || taskRecords.Length == 0)
            {
                return;
            }

            var jobId = ExtractJobId(taskRecords[Mathf.Clamp(selectedTaskRecordIndex, 0, taskRecords.Length - 1)]);
            if (string.IsNullOrWhiteSpace(jobId))
            {
                status = "任务记录里没有找到任务 ID。";
                Repaint();
                return;
            }

            await RedownloadTaskByIdAsync(jobId);
        }

        private async Task RedownloadTaskByIdAsync(string jobId)
        {
            SaveSettings();
            if (!ValidateApiKey())
            {
                return;
            }

            if (string.IsNullOrWhiteSpace(jobId))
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

                using var client = new Hunyuan3DApiClient(apiKey, proxyEnabled, proxyUrl, secretId, secretKey);
                var progress = new Progress<string>(HandleStatusProgress);
                lastResult = await client.RedownloadJobAsync(
                    jobId.Trim(),
                    ToAbsolutePath(outputFolder),
                    preferredFormat,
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

        private void FinishResult(HunyuanGenerationResult result, bool addRecord = true)
        {
            if (addRecord)
            {
                AddTaskRecord(result);
            }

            AssetDatabase.Refresh();
            if (!string.IsNullOrWhiteSpace(result?.ModelPath))
            {
                HunyuanUnityAssetImporter.ImportResult(result);
            }
        }

        private void LocateLastResultInProject()
        {
            var candidates = new[]
            {
                lastResult?.UnityPrefabPath,
                FindGeneratedPrefabPath(lastResult?.JobId),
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

        private static string FindGeneratedPrefabPath(string jobId)
        {
            if (string.IsNullOrWhiteSpace(jobId))
            {
                return string.Empty;
            }

            var folder = "Assets/Res/Art/Maps/AIGenerated/HunyuanGenerated/" + jobId;
            if (!AssetDatabase.IsValidFolder(folder))
            {
                return string.Empty;
            }

            var prefabGuids = AssetDatabase.FindAssets("t:Prefab", new[] { folder });
            return prefabGuids.Length > 0 ? AssetDatabase.GUIDToAssetPath(prefabGuids[0]) : string.Empty;
        }

        private bool ValidateApiKey()
        {
            if (!string.IsNullOrWhiteSpace(apiKey))
            {
                return true;
            }

            status = "请先填写混元 API Key。";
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

        private bool ValidatePrompt()
        {
            if (!string.IsNullOrWhiteSpace(prompt))
            {
                return true;
            }

            status = "请输入有效提示词。";
            Repaint();
            return false;
        }

        private bool ValidateMultiViewImages()
        {
            foreach (var path in multiViewPaths)
            {
                if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
                {
                    return true;
                }
            }

            status = "请至少选择一张有效的多视图图片。";
            Repaint();
            return false;
        }

        private bool ValidateCurrentInput()
        {
            switch (selectedInputModeIndex)
            {
                case 0:
                    return ValidateImagePath();
                case 1:
                    return ValidatePrompt();
                case 2:
                    return ValidateMultiViewImages();
                case 3:
                    if (string.Equals(model, "3.1", StringComparison.OrdinalIgnoreCase))
                    {
                        status = "混元 3.1 不支持 Sketch，请切换到 3.0 或使用普通图生 3D。";
                        Repaint();
                        return false;
                    }

                    return ValidateImagePath() && ValidatePrompt();
                default:
                    return ValidateImagePath();
            }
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
            Hunyuan3DSettings.ApiKey = apiKey;
            Hunyuan3DSettings.SecretId = secretId;
            Hunyuan3DSettings.SecretKey = secretKey;
            Hunyuan3DSettings.ProxyEnabled = proxyEnabled;
            Hunyuan3DSettings.ProxyUrl = proxyUrl;
            Hunyuan3DSettings.OutputFolder = outputFolder;
            Hunyuan3DSettings.BatchFolder = batchFolder;
            Hunyuan3DSettings.Model = model;
            Hunyuan3DSettings.UsePreferredFormat = usePreferredFormat;
            Hunyuan3DSettings.PreferredFormat = preferredFormat;
            Hunyuan3DSettings.GenerateType = generateType;
            Hunyuan3DSettings.PolygonType = polygonType;
            Hunyuan3DSettings.EnablePbr = Hunyuan3DEditorUi.NormalizeEnablePbr(texturePaint, enablePbr);
            Hunyuan3DSettings.UseFaceCount = useFaceCount;
            Hunyuan3DSettings.FaceCount = faceCount;
            Hunyuan3DSettings.TexturePaint = texturePaint;
            Hunyuan3DSettings.LowPolyTopology = generateType != "LowPoly" && lowPolyTopology;
            Hunyuan3DSettings.UvUnwrap = uvUnwrap;
            Hunyuan3DSettings.ReduceFaceLevel = Hunyuan3DEditorUi.ReduceFaceLevelValues[Mathf.Clamp(selectedReduceFaceLevelIndex, 0, Hunyuan3DEditorUi.ReduceFaceLevelValues.Length - 1)];
            Hunyuan3DSettings.AutoImport = true;
            Hunyuan3DSettings.ContinueOnError = continueOnError;
            Hunyuan3DSettings.PollSeconds = pollSeconds;
            Hunyuan3DSettings.TimeoutMinutes = timeoutMinutes;
        }

        private bool IsRunning()
        {
            return cancellationTokenSource != null;
        }

        private void HandleStatusProgress(string message)
        {
            UpdateDownloadProgress(message);
            if (string.IsNullOrWhiteSpace(pollingProgressLabel) || !message.StartsWith("POLL|", StringComparison.Ordinal))
            {
                status = message;
            }
            Repaint();
        }

        private void ResetDownloadProgress()
        {
            downloadProgress = -1f;
            pollingProgress = -1f;
            downloadProgressLabel = string.Empty;
            pollingProgressLabel = string.Empty;
        }

        private void UpdateDownloadProgress(string message)
        {
            if (UpdatePollingProgress(message))
            {
                return;
            }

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

        private bool UpdatePollingProgress(string message)
        {
            if (string.IsNullOrWhiteSpace(message) || !message.StartsWith("POLL|", StringComparison.Ordinal))
            {
                return false;
            }

            var parts = message.Split('|');
            if (parts.Length < 5)
            {
                return false;
            }

            var statusText = parts[1];
            var pollCountText = parts[2];
            var elapsedText = parts[3];
            var remainingText = parts[4];
            if (!float.TryParse(elapsedText, out var elapsedSeconds) || !float.TryParse(remainingText, out var remainingSeconds))
            {
                return false;
            }

            var totalSeconds = Mathf.Max(1f, elapsedSeconds + remainingSeconds);
            pollingProgress = Mathf.Clamp01(elapsedSeconds / totalSeconds);
            pollingProgressLabel = $"生成中: {statusText} | 已等待 {FormatSeconds(elapsedSeconds)} | 第 {pollCountText} 次查询";
            status = pollingProgressLabel;
            return true;
        }

        private static string FormatSeconds(float seconds)
        {
            var total = Mathf.Max(0, Mathf.FloorToInt(seconds));
            var minutes = total / 60;
            var remainSeconds = total % 60;
            return minutes > 0 ? $"{minutes}分{remainSeconds:00}秒" : $"{remainSeconds}秒";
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
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var project = Directory.GetCurrentDirectory().Replace("\\", "/");
            var normalized = absolutePath.Replace("\\", "/");
            if (normalized.StartsWith(project, StringComparison.OrdinalIgnoreCase))
            {
                return normalized.Substring(project.Length + 1);
            }

            return normalized;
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
            var raw = Hunyuan3DSettings.TaskRecords;
            taskRecords = string.IsNullOrWhiteSpace(raw)
                ? Array.Empty<string>()
                : raw.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries);
        }

        private void AddTaskRecord(HunyuanGenerationResult result)
        {
            if (result == null || string.IsNullOrWhiteSpace(result.JobId))
            {
                return;
            }

            var record = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")
                         + " | " + result.JobId
                         + " | " + result.ModelPath
                         + " | " + result.PreviewPath;
            var existingRecords = string.IsNullOrWhiteSpace(Hunyuan3DSettings.TaskRecords)
                ? Array.Empty<string>()
                : Hunyuan3DSettings.TaskRecords.Split(new[] { "\n" }, StringSplitOptions.RemoveEmptyEntries);
            var filteredRecords = new List<string>();
            foreach (var existingRecord in existingRecords)
            {
                if (ExtractJobId(existingRecord) != result.JobId)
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

            Hunyuan3DSettings.TaskRecords = string.Join("\n", records);
            LoadTaskRecords();
            selectedTaskRecordIndex = 0;
        }

        private static string ExtractJobId(string record)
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


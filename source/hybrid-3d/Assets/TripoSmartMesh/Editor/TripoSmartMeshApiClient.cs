using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Linq;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace TripoSmartMesh.Editor
{
    internal sealed class TripoSmartMeshApiClient : IDisposable
    {
        private const string BaseUrl = "https://api.tripo3d.ai/v2/openapi";
        private const string PoyoBaseUrl = "https://api.poyo.ai";
        private const int ParallelDownloadSegments = 6;
        private const int SegmentDownloadRetries = 3;
        private const long MinParallelDownloadBytes = 2L * 1024L * 1024L;
        private const string ExternalCurlPath = "curl.exe";
        private readonly HttpClient httpClient;
        private readonly TripoApiProvider provider;
        private readonly bool downloadProxyEnabled;
        private readonly string downloadProxyUrl;

        public TripoSmartMeshApiClient(string apiKey, bool proxyEnabled, string proxyUrl)
            : this(apiKey, proxyEnabled, proxyUrl, TripoApiProvider.TripoOfficial)
        {
        }

        public TripoSmartMeshApiClient(string apiKey, bool proxyEnabled, string proxyUrl, TripoApiProvider provider)
        {
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                throw new ArgumentException("Tripo API Key is empty.");
            }

            this.provider = provider;
            ServicePointManager.DefaultConnectionLimit = Math.Max(ServicePointManager.DefaultConnectionLimit, 32);
            downloadProxyEnabled = proxyEnabled && !string.IsNullOrWhiteSpace(proxyUrl);
            downloadProxyUrl = proxyUrl ?? string.Empty;
            var handler = CreateHandler(proxyEnabled, proxyUrl);

            httpClient = new HttpClient(handler)
            {
                Timeout = TimeSpan.FromSeconds(120)
            };
            httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", StripBearer(apiKey));

        }

        public async Task<TripoGenerationResult> GenerateSmartMeshFromImageAsync(
            string imagePath,
            string outputFolder,
            string modelVersion,
            string outputFormat,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (provider == TripoApiProvider.PoyoAi)
            {
                return await GeneratePoyoImageToModelAsync(
                    imagePath,
                    outputFolder,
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
            }

            if (!File.Exists(imagePath))
            {
                throw new FileNotFoundException("Image file not found.", imagePath);
            }

            Directory.CreateDirectory(outputFolder);

            progress?.Report("上传图片...");
            var fileToken = await UploadImageAsync(imagePath, cancellationToken);

            progress?.Report("创建智能网格任务...");
            var taskId = await CreateImageToModelTaskAsync(fileToken, modelVersion, faceLimit, quadMesh, texture, pbr, cancellationToken);
            HybridCloudTaskRegistry.RecordTask("Tripo 官方", "Tripo", taskId);
            return await FinalizeOfficialModelTaskAsync(taskId, outputFolder, outputFormat, faceLimit, quadMesh, autoDownload, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<TripoGenerationResult> GeneratePoyoMultiviewToModelAsync(
            string[] imagePaths,
            string outputFolder,
            string outputFormat,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (provider != TripoApiProvider.PoyoAi)
            {
                throw new InvalidOperationException("PoyoAI multiview generation is only available for PoyoAI.");
            }

            var paths = (imagePaths ?? Array.Empty<string>())
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Select(path => path.Trim())
                .ToArray();
            if (paths.Length < 2 || paths.Length > 4)
            {
                throw new ArgumentException("PoyoAI multiview requires 2-4 images.");
            }

            foreach (var path in paths)
            {
                if (!File.Exists(path))
                {
                    throw new FileNotFoundException("Image file not found.", path);
                }
            }

            Directory.CreateDirectory(outputFolder);
            var imageUrls = new string[paths.Length];
            for (var i = 0; i < paths.Length; i++)
            {
                progress?.Report("PoyoAI: uploading multiview image " + (i + 1) + "/" + paths.Length + "...");
                imageUrls[i] = await UploadPoyoFileAsync(paths[i], cancellationToken);
            }

            const string poyoModel = "tripo3d-h3.1-multiview-to-3d";
            progress?.Report("PoyoAI: creating " + poyoModel + " task...");
            var taskId = await SubmitPoyoTaskAsync(poyoModel, imageUrls, faceLimit, quadMesh, texture, pbr, cancellationToken);
            HybridCloudTaskRegistry.RecordTask("PoyoAI 多视图", "PoyoAI", taskId);
            var taskFolder = Path.Combine(outputFolder, taskId);
            Directory.CreateDirectory(taskFolder);

            progress?.Report("PoyoAI multiview task created: " + taskId);
            var finalResponse = await PollPoyoTaskAsync(taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (!IsPoyoSuccess(finalResponse?.data?.status))
            {
                throw new InvalidOperationException("PoyoAI task ended with status: " + (finalResponse?.data?.status ?? "unknown"));
            }

            WritePoyoTaskResponseFiles(taskFolder, finalResponse);

            var format = string.IsNullOrWhiteSpace(outputFormat) ? "GLB" : outputFormat.Trim().ToUpperInvariant();
            var modelUrl = GetPoyoModelUrl(finalResponse, format);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = GetPoyoModelUrl(finalResponse, "GLB");
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(finalResponse?.raw_json);
            }

            var previewUrl = GetPoyoPreviewUrl(finalResponse);
            if (string.IsNullOrWhiteSpace(previewUrl))
            {
                previewUrl = FindPreviewUrl(finalResponse?.raw_json);
            }

            var modelPath = string.Empty;
            var previewPath = string.Empty;
            if (autoDownload)
            {
                progress?.Report("PoyoAI: downloading multiview model...");
                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    throw new InvalidOperationException("PoyoAI task succeeded, but no model download url was found. See final-task-response-raw.json.");
                }

                modelPath = Path.Combine(taskFolder, "base_model." + GuessExtensionFromUrl(modelUrl, "glb"));
                await DownloadFileAsync(modelUrl, modelPath, "PoyoAI model", progress, cancellationToken);

                if (!string.IsNullOrWhiteSpace(previewUrl))
                {
                    previewPath = Path.Combine(taskFolder, "rendered_image." + GuessExtensionFromUrl(previewUrl, "png"));
                    await DownloadFileAsync(previewUrl, previewPath, "PoyoAI preview", progress, cancellationToken);
                }
            }

            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                ApiProvider = provider,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId, status = "success" },
                    raw_json = finalResponse?.raw_json
                }
            };
        }

        public async Task<TripoGenerationResult> GenerateOfficialMultiviewToModelAsync(
            string[] imagePaths,
            string outputFolder,
            string modelVersion,
            string outputFormat,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (provider != TripoApiProvider.TripoOfficial)
            {
                throw new InvalidOperationException("Official Tripo multiview generation is only available for Tripo official API.");
            }

            if (!IsOfficialP1Model(modelVersion) && !string.Equals(modelVersion, "v3.1-20260211", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Official Tripo multiview currently supports P1-20260311 and v3.1-20260211.");
            }

            var paths = NormalizeCoreMultiviewPaths(imagePaths);
            var validPaths = paths.Where(path => !string.IsNullOrWhiteSpace(path)).ToArray();
            if (string.IsNullOrWhiteSpace(paths[0]) || validPaths.Length < 2 || validPaths.Length > 4)
            {
                throw new ArgumentException("Official Tripo multiview requires a front image and 2-4 images total.");
            }

            foreach (var path in validPaths)
            {
                if (!File.Exists(path))
                {
                    throw new FileNotFoundException("Image file not found.", path);
                }
            }

            Directory.CreateDirectory(outputFolder);

            progress?.Report("上传 Tripo 官方多视图图片...");
            var fileTokens = new string[4];
            for (var i = 0; i < paths.Length; i++)
            {
                if (!string.IsNullOrWhiteSpace(paths[i]))
                {
                    fileTokens[i] = await UploadImageAsync(paths[i], cancellationToken);
                }
            }

            progress?.Report("创建 Tripo 官方多视图任务...");
            var taskId = await CreateOfficialMultiviewTaskAsync(fileTokens, modelVersion, faceLimit, quadMesh, texture, pbr, cancellationToken);
            HybridCloudTaskRegistry.RecordTask("Tripo 官方多视图", "Tripo", taskId);
            return await FinalizeOfficialModelTaskAsync(taskId, outputFolder, outputFormat, faceLimit, quadMesh, autoDownload, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<TripoGenerationResult> RedownloadTaskAsync(
            string taskId,
            string outputFolder,
            string outputFormat,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (provider == TripoApiProvider.PoyoAi)
            {
                return await RedownloadPoyoTaskAsync(
                    taskId,
                    outputFolder,
                    outputFormat,
                    autoDownload,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationToken);
            }

            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new ArgumentException("Task id is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            progress?.Report("查询任务: " + taskId);
            var taskResponse = await PollTaskAsync(taskId.Trim(), pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (taskResponse?.data == null || taskResponse.data.status != "success")
            {
                throw new InvalidOperationException("Task ended with status: " + (taskResponse?.data?.status ?? "unknown"));
            }

            var format = string.IsNullOrWhiteSpace(outputFormat) ? "FBX" : outputFormat.Trim().ToUpperInvariant();
            var taskFolder = Path.Combine(outputFolder, taskId.Trim());
            Directory.CreateDirectory(taskFolder);

            var modelUrl = GetModelUrl(taskResponse, format);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindUrlByExtension(taskResponse.raw_json, GetModelExtension(format));
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(taskResponse.raw_json);
            }

            var previewUrl = taskResponse.data.result?.rendered_image?.url ?? taskResponse.data.output?.rendered_image ?? taskResponse.data.thumbnail;
            if (string.IsNullOrWhiteSpace(previewUrl))
            {
                previewUrl = FindPreviewUrl(taskResponse.raw_json);
            }

            var modelPath = string.Empty;
            var previewPath = string.Empty;
            WriteTaskResponseFiles(taskFolder, taskResponse);
            if (autoDownload)
            {
                progress?.Report("重新下载模型和预览图...");
                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    throw new InvalidOperationException("Task succeeded, but no model download url was found. See final-task-response-raw.json.");
                }

                modelPath = Path.Combine(taskFolder, "base_model." + GuessExtensionFromUrl(modelUrl, GetModelExtension(format)));
                await DownloadFileAsync(modelUrl, modelPath, "model", progress, cancellationToken);

                if (!string.IsNullOrWhiteSpace(previewUrl))
                {
                    previewPath = Path.Combine(taskFolder, "rendered_image." + GuessExtensionFromUrl(previewUrl, "webp"));
                    await DownloadFileAsync(previewUrl, previewPath, "preview", progress, cancellationToken);
                }
            }

            return new TripoGenerationResult
            {
                TaskId = taskId.Trim(),
                SourceTaskId = taskId.Trim(),
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                ApiProvider = provider,
                FinalResponse = taskResponse
            };
        }

        private async Task<TripoGenerationResult> GeneratePoyoImageToModelAsync(
            string imagePath,
            string outputFolder,
            string modelVersion,
            string outputFormat,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (!File.Exists(imagePath))
            {
                throw new FileNotFoundException("Image file not found.", imagePath);
            }

            Directory.CreateDirectory(outputFolder);

            progress?.Report("PoyoAI: uploading image...");
            var imageUrl = await UploadPoyoFileAsync(imagePath, cancellationToken);

            var poyoModel = GetPoyoImageModelId(modelVersion);
            progress?.Report("PoyoAI: creating " + poyoModel + " task...");
            var taskId = await SubmitPoyoTaskAsync(poyoModel, imageUrl, faceLimit, quadMesh, texture, pbr, cancellationToken);
            HybridCloudTaskRegistry.RecordTask("PoyoAI", "PoyoAI", taskId);
            var taskFolder = Path.Combine(outputFolder, taskId);
            Directory.CreateDirectory(taskFolder);

            progress?.Report("PoyoAI task created: " + taskId);
            var finalResponse = await PollPoyoTaskAsync(taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (!IsPoyoSuccess(finalResponse?.data?.status))
            {
                throw new InvalidOperationException("PoyoAI task ended with status: " + (finalResponse?.data?.status ?? "unknown"));
            }

            WritePoyoTaskResponseFiles(taskFolder, finalResponse);

            var format = string.IsNullOrWhiteSpace(outputFormat) ? "GLB" : outputFormat.Trim().ToUpperInvariant();
            var modelUrl = GetPoyoModelUrl(finalResponse, format);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = GetPoyoModelUrl(finalResponse, "GLB");
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(finalResponse?.raw_json);
            }

            var previewUrl = GetPoyoPreviewUrl(finalResponse);
            if (string.IsNullOrWhiteSpace(previewUrl))
            {
                previewUrl = FindPreviewUrl(finalResponse?.raw_json);
            }

            var modelPath = string.Empty;
            var previewPath = string.Empty;
            if (autoDownload)
            {
                progress?.Report("PoyoAI: downloading model...");
                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    throw new InvalidOperationException("PoyoAI task succeeded, but no model download url was found. See final-task-response-raw.json.");
                }

                modelPath = Path.Combine(taskFolder, "base_model." + GuessExtensionFromUrl(modelUrl, "glb"));
                await DownloadFileAsync(modelUrl, modelPath, "PoyoAI model", progress, cancellationToken);

                if (!string.IsNullOrWhiteSpace(previewUrl))
                {
                    previewPath = Path.Combine(taskFolder, "rendered_image." + GuessExtensionFromUrl(previewUrl, "png"));
                    await DownloadFileAsync(previewUrl, previewPath, "PoyoAI preview", progress, cancellationToken);
                }
            }

            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                ApiProvider = provider,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId, status = "success" },
                    raw_json = finalResponse?.raw_json
                }
            };
        }

        private async Task<TripoGenerationResult> RedownloadPoyoTaskAsync(
            string taskId,
            string outputFolder,
            string outputFormat,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new ArgumentException("Task id is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            progress?.Report("PoyoAI: querying task " + taskId.Trim());
            var finalResponse = await PollPoyoTaskAsync(taskId.Trim(), pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (!IsPoyoSuccess(finalResponse?.data?.status))
            {
                throw new InvalidOperationException("PoyoAI task ended with status: " + (finalResponse?.data?.status ?? "unknown"));
            }

            var taskFolder = Path.Combine(outputFolder, taskId.Trim());
            Directory.CreateDirectory(taskFolder);
            WritePoyoTaskResponseFiles(taskFolder, finalResponse);

            var format = string.IsNullOrWhiteSpace(outputFormat) ? "GLB" : outputFormat.Trim().ToUpperInvariant();
            var modelUrl = GetPoyoModelUrl(finalResponse, format);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = GetPoyoModelUrl(finalResponse, "GLB");
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(finalResponse?.raw_json);
            }

            var previewUrl = GetPoyoPreviewUrl(finalResponse);
            if (string.IsNullOrWhiteSpace(previewUrl))
            {
                previewUrl = FindPreviewUrl(finalResponse?.raw_json);
            }

            var modelPath = string.Empty;
            var previewPath = string.Empty;
            if (autoDownload)
            {
                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    throw new InvalidOperationException("PoyoAI task succeeded, but no model download url was found. See final-task-response-raw.json.");
                }

                modelPath = Path.Combine(taskFolder, "base_model." + GuessExtensionFromUrl(modelUrl, "glb"));
                await DownloadFileAsync(modelUrl, modelPath, "PoyoAI model", progress, cancellationToken);

                if (!string.IsNullOrWhiteSpace(previewUrl))
                {
                    previewPath = Path.Combine(taskFolder, "rendered_image." + GuessExtensionFromUrl(previewUrl, "png"));
                    await DownloadFileAsync(previewUrl, previewPath, "PoyoAI preview", progress, cancellationToken);
                }
            }

            return new TripoGenerationResult
            {
                TaskId = taskId.Trim(),
                SourceTaskId = taskId.Trim(),
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                ApiProvider = provider,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId.Trim(), status = "success" },
                    raw_json = finalResponse?.raw_json
                }
            };
        }

        private async Task<string> UploadPoyoFileAsync(string imagePath, CancellationToken cancellationToken)
        {
            using var form = new MultipartFormDataContent();
            var bytes = await ReadAllBytesAsync(imagePath, cancellationToken);
            var fileContent = new ByteArrayContent(bytes);
            fileContent.Headers.ContentType = new MediaTypeHeaderValue(GetImageContentType(imagePath));
            form.Add(fileContent, "file", Path.GetFileName(imagePath));

            using var response = await httpClient.PostAsync(PoyoBaseUrl + "/api/common/upload/stream", form, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var upload = JsonUtility.FromJson<PoyoUploadResponse>(text);
            var fileUrl = upload?.data?.file_url;
            if (string.IsNullOrWhiteSpace(fileUrl))
            {
                fileUrl = upload?.data?.download_url;
            }

            if (string.IsNullOrWhiteSpace(fileUrl))
            {
                fileUrl = FindPreviewUrl(text);
            }

            if (string.IsNullOrWhiteSpace(fileUrl))
            {
                throw new InvalidOperationException("PoyoAI upload response did not include file_url.");
            }

            return fileUrl;
        }

        private async Task<string> SubmitPoyoTaskAsync(
            string model,
            string imageUrl,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            CancellationToken cancellationToken)
        {
            return await SubmitPoyoTaskAsync(model, new[] { imageUrl }, faceLimit, quadMesh, texture, pbr, cancellationToken);
        }

        private async Task<string> SubmitPoyoTaskAsync(
            string model,
            string[] imageUrls,
            int faceLimit,
            bool quadMesh,
            bool texture,
            bool pbr,
            CancellationToken cancellationToken)
        {
            var p1Model = model.IndexOf("-p1-", StringComparison.OrdinalIgnoreCase) >= 0;
            var imageUrlJson = string.Join(",", (imageUrls ?? Array.Empty<string>()).Select(url => "\"" + EscapeJson(url) + "\""));
            var payload =
                "{"
                + "\"model\":\"" + EscapeJson(model) + "\","
                + "\"input\":{"
                + "\"image_urls\":[" + imageUrlJson + "],"
                + "\"texture\":" + BoolJson(texture) + ","
                + "\"face_limit\":" + Math.Max(500, faceLimit)
                + (p1Model ? string.Empty : ",\"quad\":" + BoolJson(quadMesh) + ",\"pbr\":" + BoolJson(pbr))
                + "}"
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(PoyoBaseUrl + "/api/generate/submit", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var created = JsonUtility.FromJson<TripoTaskCreateResponse>(text);
            var taskId = created?.data?.task_id;
            if (string.IsNullOrWhiteSpace(taskId))
            {
                var poyo = JsonUtility.FromJson<PoyoTaskResponse>(text);
                taskId = poyo?.data?.task_id;
            }

            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("PoyoAI create task response did not include task_id.");
            }

            return taskId;
        }

        private async Task<PoyoTaskResponse> PollPoyoTaskAsync(
            string taskId,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            while (DateTime.UtcNow < deadline)
            {
                using var response = await httpClient.GetAsync(PoyoBaseUrl + "/api/generate/status/" + taskId, cancellationToken);
                var text = await response.Content.ReadAsStringAsync();
                EnsureSuccess(response, text);

                var task = JsonUtility.FromJson<PoyoTaskResponse>(text);
                if (task != null)
                {
                    task.raw_json = text;
                }

                var status = task?.data?.status ?? "unknown";
                var progressValue = task?.data?.progress ?? 0;
                progress?.Report($"PoyoAI status: {status} / {progressValue}%");

                if (IsPoyoSuccess(status) || IsPoyoTerminalFailure(status))
                {
                    return task;
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException("PoyoAI task polling timed out.");
        }

        private async Task<string> UploadImageAsync(string imagePath, CancellationToken cancellationToken)
        {
            using var form = new MultipartFormDataContent();
            var bytes = await ReadAllBytesAsync(imagePath, cancellationToken);
            var fileContent = new ByteArrayContent(bytes);
            fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            form.Add(fileContent, "file", Path.GetFileName(imagePath));

            using var response = await httpClient.PostAsync(BaseUrl + "/upload", form, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var upload = JsonUtility.FromJson<TripoUploadResponse>(text);
            var token = upload?.data?.file_token;
            if (string.IsNullOrWhiteSpace(token))
            {
                token = upload?.data?.image_token;
            }

            if (string.IsNullOrWhiteSpace(token))
            {
                throw new InvalidOperationException("Upload response did not include a file token.");
            }

            return token;
        }

        private async Task<string> CreateImageToModelTaskAsync(string fileToken, string modelVersion, int faceLimit, bool quadMesh, bool texture, bool pbr, CancellationToken cancellationToken)
        {
            var includeQuad = !IsOfficialP1Model(modelVersion);
            var payload =
                "{"
                + "\"type\":\"image_to_model\","
                + "\"file\":{\"type\":\"file_token\",\"file_token\":\"" + EscapeJson(fileToken) + "\"},"
                + "\"model_version\":\"" + EscapeJson(modelVersion) + "\","
                + "\"face_limit\":" + Math.Max(IsOfficialP1Model(modelVersion) ? 48 : 1000, faceLimit) + ","
                + (includeQuad ? "\"quad\":" + BoolJson(quadMesh) + "," : string.Empty)
                + "\"texture\":" + BoolJson(texture) + ","
                + "\"pbr\":" + BoolJson(pbr)
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/task", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var created = JsonUtility.FromJson<TripoTaskCreateResponse>(text);
            var taskId = created?.data?.task_id;
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("Create task response did not include task_id.");
            }

            return taskId;
        }

        private async Task<string> CreateOfficialMultiviewTaskAsync(string[] fileTokens, string modelVersion, int faceLimit, bool quadMesh, bool texture, bool pbr, CancellationToken cancellationToken)
        {
            var tokens = NormalizeCoreMultiviewPaths(fileTokens);
            var includeQuad = !IsOfficialP1Model(modelVersion);
            var payload =
                "{"
                + "\"type\":\"multiview_to_model\","
                + "\"model_version\":\"" + EscapeJson(modelVersion) + "\","
                + "\"front_view_url\":{\"type\":\"file_token\",\"file_token\":\"" + EscapeJson(tokens[0]) + "\"},"
                + BuildOptionalViewTokenJson("left_view_url", tokens[1])
                + BuildOptionalViewTokenJson("back_view_url", tokens[2])
                + BuildOptionalViewTokenJson("right_view_url", tokens[3])
                + "\"face_limit\":" + Math.Max(IsOfficialP1Model(modelVersion) ? 48 : 1000, faceLimit) + ","
                + (includeQuad ? "\"quad\":" + BoolJson(quadMesh) + "," : string.Empty)
                + "\"texture\":" + BoolJson(texture) + ","
                + "\"pbr\":" + BoolJson(pbr)
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/task", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var created = JsonUtility.FromJson<TripoTaskCreateResponse>(text);
            var taskId = created?.data?.task_id;
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("Create multiview task response did not include task_id.");
            }

            return taskId;
        }

        private async Task<TripoGenerationResult> FinalizeOfficialModelTaskAsync(
            string taskId,
            string outputFolder,
            string outputFormat,
            int faceLimit,
            bool quadMesh,
            bool autoDownload,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var taskFolder = Path.Combine(outputFolder, taskId);
            Directory.CreateDirectory(taskFolder);

            progress?.Report("任务已创建: " + taskId);
            var finalResponse = await PollTaskAsync(taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (finalResponse?.data == null || finalResponse.data.status != "success")
            {
                throw new InvalidOperationException("Task ended with status: " + (finalResponse?.data?.status ?? "unknown"));
            }

            var downloadTaskId = taskId;
            var downloadResponse = finalResponse;
            var format = string.IsNullOrWhiteSpace(outputFormat) ? "FBX" : outputFormat.Trim().ToUpperInvariant();
            if (format != "GLB")
            {
                progress?.Report("转换模型格式: " + format);
                downloadTaskId = await CreateConvertTaskAsync(taskId, format, faceLimit, quadMesh, cancellationToken);
                taskFolder = Path.Combine(outputFolder, downloadTaskId);
                Directory.CreateDirectory(taskFolder);

                progress?.Report("转换任务已创建: " + downloadTaskId);
                downloadResponse = await PollTaskAsync(downloadTaskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
                if (downloadResponse?.data == null || downloadResponse.data.status != "success")
                {
                    throw new InvalidOperationException("Convert task ended with status: " + (downloadResponse?.data?.status ?? "unknown"));
                }
            }

            var modelUrl = GetModelUrl(downloadResponse, format);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindUrlByExtension(downloadResponse.raw_json, GetModelExtension(format));
            }

            var previewUrl = downloadResponse.data.result?.rendered_image?.url ?? downloadResponse.data.output?.rendered_image ?? downloadResponse.data.thumbnail;
            if (string.IsNullOrWhiteSpace(previewUrl))
            {
                previewUrl = FindPreviewUrl(downloadResponse.raw_json);
            }

            var modelPath = string.Empty;
            var previewPath = string.Empty;
            WriteTaskResponseFiles(taskFolder, downloadResponse);
            if (autoDownload)
            {
                progress?.Report("下载模型和预览图...");
                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    throw new InvalidOperationException("Task succeeded, but no model download url was found. See final-task-response-raw.json.");
                }

                modelPath = Path.Combine(taskFolder, "base_model." + GetModelExtension(format));
                await DownloadFileAsync(modelUrl, modelPath, "model", progress, cancellationToken);

                if (!string.IsNullOrWhiteSpace(previewUrl))
                {
                    previewPath = Path.Combine(taskFolder, "rendered_image.webp");
                    await DownloadFileAsync(previewUrl, previewPath, "preview", progress, cancellationToken);
                }
            }

            return new TripoGenerationResult
            {
                TaskId = downloadTaskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                ApiProvider = provider,
                FinalResponse = downloadResponse
            };
        }

        private async Task<string> CreateConvertTaskAsync(string sourceTaskId, string format, int faceLimit, bool quadMesh, CancellationToken cancellationToken)
        {
            var payload =
                "{"
                + "\"type\":\"convert_model\","
                + "\"format\":\"" + EscapeJson(format) + "\","
                + "\"original_model_task_id\":\"" + EscapeJson(sourceTaskId) + "\","
                + "\"face_limit\":" + Math.Max(48, faceLimit) + ","
                + "\"quad\":" + BoolJson(quadMesh) + ","
                + "\"texture_format\":\"PNG\""
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/task", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var created = JsonUtility.FromJson<TripoTaskCreateResponse>(text);
            var taskId = created?.data?.task_id;
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("Convert task response did not include task_id.");
            }

            return taskId;
        }

        private async Task<TripoTaskResponse> PollTaskAsync(
            string taskId,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            while (DateTime.UtcNow < deadline)
            {
                using var response = await httpClient.GetAsync(BaseUrl + "/task/" + taskId, cancellationToken);
                var text = await response.Content.ReadAsStringAsync();
                EnsureSuccess(response, text);

                var task = JsonUtility.FromJson<TripoTaskResponse>(text);
                if (task != null)
                {
                    task.raw_json = text;
                }
                var status = task?.data?.status ?? "unknown";
                progress?.Report($"鐘舵€? {status} / {task?.data?.progress ?? 0}%");

                if (status == "success" || status == "failed" || status == "banned" || status == "expired" || status == "cancelled" || status == "unknown")
                {
                    return task;
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException("Tripo task polling timed out.");
        }

        private async Task DownloadFileAsync(string url, string destinationPath, string label, IProgress<string> progress, CancellationToken cancellationToken)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(destinationPath));
            var proxyLabel = downloadProxyEnabled ? "经代理 " + downloadProxyUrl : "直连";
            progress?.Report("开始下载" + label + "...（" + proxyLabel + "）");
            Debug.Log("Tripo/Poyo download " + label + " from " + url + " (" + proxyLabel + ")");
            var tempPath = GetTempDownloadPath(destinationPath);

            try
            {
                if (await TryDownloadFileWithExternalCurlAsync(url, tempPath, label, proxyLabel, progress, cancellationToken))
                {
                    ValidateDownloadedFile(tempPath, new FileInfo(tempPath).Length, label);
                    ReplaceDownloadedFile(tempPath, destinationPath);
                    progress?.Report(label + "下载完成");
                    return;
                }

                if (await TryDownloadFileInSegmentsAsync(url, tempPath, label, proxyLabel, progress, cancellationToken))
                {
                    ValidateDownloadedFile(tempPath, new FileInfo(tempPath).Length, label);
                    ReplaceDownloadedFile(tempPath, destinationPath);
                    progress?.Report(label + "下载完成");
                    return;
                }
            }
            catch (Exception ex) when (!(ex is OperationCanceledException))
            {
                TryDeleteFile(tempPath);
                progress?.Report("分段下载失败，切换普通下载: " + ex.Message);
                Debug.LogWarning("Tripo/Poyo segmented download failed, falling back to single stream: " + ex);
            }

            await DownloadFileSingleStreamAsync(url, tempPath, destinationPath, label, proxyLabel, progress, cancellationToken);
        }


        private async Task<bool> TryDownloadFileWithExternalCurlAsync(string url, string tempPath, string label, string proxyLabel, IProgress<string> progress, CancellationToken cancellationToken)
        {
            if (!IsCurlAvailable())
            {
                return false;
            }

            var info = await ProbeRangeDownloadAsync(url, cancellationToken);
            if (!info.SupportsRange || info.TotalBytes < MinParallelDownloadBytes)
            {
                return false;
            }

            var segmentCount = Mathf.Clamp((int)Math.Ceiling(info.TotalBytes / (double)MinParallelDownloadBytes), 2, ParallelDownloadSegments);
            var segmentSize = (long)Math.Ceiling(info.TotalBytes / (double)segmentCount);
            var segmentPaths = new string[segmentCount];
            var tasks = new Task[segmentCount];
            progress?.Report($"开始外部 curl 分段下载{label}: {segmentCount} 段（{proxyLabel}）");

            try
            {
                for (var i = 0; i < segmentCount; i++)
                {
                    var start = segmentSize * i;
                    var end = Math.Min(info.TotalBytes - 1, start + segmentSize - 1);
                    segmentPaths[i] = tempPath + ".curl.part" + i;
                    tasks[i] = DownloadCurlSegmentAsync(url, segmentPaths[i], start, end, cancellationToken);
                }

                var allTasks = Task.WhenAll(tasks);
                var lastProgressReport = DateTime.UtcNow;
                var lastProgressBytes = 0L;
                while (!allTasks.IsCompleted)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), cancellationToken);
                    var downloadedBytes = SumFileLengths(segmentPaths);
                    var elapsedSeconds = Math.Max(0.001, (DateTime.UtcNow - lastProgressReport).TotalSeconds);
                    var speedMb = (downloadedBytes - lastProgressBytes) / 1024d / 1024d / elapsedSeconds;
                    var percent = Mathf.Clamp((float)downloadedBytes / info.TotalBytes * 100f, 0f, 100f);
                    progress?.Report($"curl分段下载{label}: {percent:0}% / {speedMb:0.00} MB/s（{proxyLabel}）");
                    lastProgressReport = DateTime.UtcNow;
                    lastProgressBytes = downloadedBytes;
                }

                await allTasks;
                MergeSegmentFiles(segmentPaths, tempPath, info.TotalBytes);
                return true;
            }
            finally
            {
                foreach (var path in segmentPaths)
                {
                    TryDeleteFile(path);
                }
            }
        }
        private async Task DownloadFileSingleStreamAsync(string url, string tempPath, string destinationPath, string label, string proxyLabel, IProgress<string> progress, CancellationToken cancellationToken)
        {
            using var response = await GetWebResponseAsync(CreateDownloadRequest(url), cancellationToken);
            var totalBytes = response.ContentLength > 0 ? (long?)response.ContentLength : null;
            long downloadedBytes = 0;
            using (var source = response.GetResponseStream())
            using (var destination = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.Read))
            {
                var buffer = new byte[81920];
                var lastProgressReport = DateTime.UtcNow;
                var lastProgressBytes = 0L;

                while (true)
                {
                    var read = await source.ReadAsync(buffer, 0, buffer.Length, cancellationToken);
                    if (read == 0)
                    {
                        break;
                    }

                    await destination.WriteAsync(buffer, 0, read, cancellationToken);
                    downloadedBytes += read;

                    if (DateTime.UtcNow - lastProgressReport >= TimeSpan.FromSeconds(1))
                    {
                        var elapsedSeconds = Math.Max(0.001, (DateTime.UtcNow - lastProgressReport).TotalSeconds);
                        var speedMb = (downloadedBytes - lastProgressBytes) / 1024d / 1024d / elapsedSeconds;
                        if (totalBytes.HasValue && totalBytes.Value > 0)
                        {
                            var percent = Mathf.Clamp((float)downloadedBytes / totalBytes.Value * 100f, 0f, 100f);
                            progress?.Report($"下载{label}: {percent:0}% / {speedMb:0.00} MB/s（{proxyLabel}）");
                        }
                        else
                        {
                            progress?.Report($"下载{label}: {downloadedBytes / 1024 / 1024} MB / {speedMb:0.00} MB/s（{proxyLabel}）");
                        }

                        lastProgressReport = DateTime.UtcNow;
                        lastProgressBytes = downloadedBytes;
                    }
                }
            }

            ValidateDownloadedFile(tempPath, totalBytes, label);
            ReplaceDownloadedFile(tempPath, destinationPath);
            progress?.Report(label + "下载完成");
        }

        private async Task<bool> TryDownloadFileInSegmentsAsync(string url, string tempPath, string label, string proxyLabel, IProgress<string> progress, CancellationToken cancellationToken)
        {
            var info = await ProbeRangeDownloadAsync(url, cancellationToken);
            if (!info.SupportsRange || info.TotalBytes < MinParallelDownloadBytes)
            {
                return false;
            }

            var segmentCount = Mathf.Clamp((int)Math.Ceiling(info.TotalBytes / (double)MinParallelDownloadBytes), 2, ParallelDownloadSegments);
            var segmentSize = (long)Math.Ceiling(info.TotalBytes / (double)segmentCount);
            var segmentPaths = new string[segmentCount];
            var downloadedBytes = 0L;
            var lastProgressReport = DateTime.UtcNow;
            var lastProgressBytes = 0L;
            object progressLock = new object();

            progress?.Report($"开始分段下载{label}: {segmentCount} 段（{proxyLabel}）");

            try
            {
                var tasks = new Task[segmentCount];
                for (var i = 0; i < segmentCount; i++)
                {
                    var segmentIndex = i;
                    var start = segmentSize * i;
                    var end = Math.Min(info.TotalBytes - 1, start + segmentSize - 1);
                    segmentPaths[i] = tempPath + ".part" + i;
                    tasks[i] = DownloadSegmentAsync(
                        url,
                        segmentPaths[i],
                        start,
                        end,
                        () =>
                        {
                            var total = Interlocked.Add(ref downloadedBytes, 0);
                            lock (progressLock)
                            {
                                if (DateTime.UtcNow - lastProgressReport < TimeSpan.FromSeconds(1))
                                {
                                    return;
                                }

                                var elapsedSeconds = Math.Max(0.001, (DateTime.UtcNow - lastProgressReport).TotalSeconds);
                                var speedMb = (total - lastProgressBytes) / 1024d / 1024d / elapsedSeconds;
                                var percent = Mathf.Clamp((float)total / info.TotalBytes * 100f, 0f, 100f);
                                progress?.Report($"分段下载{label}: {percent:0}% / {speedMb:0.00} MB/s（{proxyLabel}）");
                                lastProgressReport = DateTime.UtcNow;
                                lastProgressBytes = total;
                            }
                        },
                        read => Interlocked.Add(ref downloadedBytes, read),
                        cancellationToken);
                }

                await Task.WhenAll(tasks);
                MergeSegmentFiles(segmentPaths, tempPath, info.TotalBytes);
                return true;
            }
            finally
            {
                foreach (var path in segmentPaths)
                {
                    TryDeleteFile(path);
                }
            }
        }

        private async Task<RangeDownloadInfo> ProbeRangeDownloadAsync(string url, CancellationToken cancellationToken)
        {
            using var response = await GetWebResponseAsync(CreateDownloadRequest(url, 0, 0), cancellationToken);
            if (response.StatusCode != HttpStatusCode.PartialContent)
            {
                return RangeDownloadInfo.NotSupported();
            }

            var contentRange = response.Headers["Content-Range"];
            var totalBytes = ParseContentRangeLength(contentRange);
            if (totalBytes <= 0)
            {
                return RangeDownloadInfo.NotSupported();
            }

            return new RangeDownloadInfo(true, totalBytes);
        }

        private async Task DownloadSegmentAsync(
            string url,
            string segmentPath,
            long start,
            long end,
            Action reportProgress,
            Action<long> addDownloadedBytes,
            CancellationToken cancellationToken)
        {
            var expectedBytes = end - start + 1;
            Exception lastError = null;
            for (var attempt = 1; attempt <= SegmentDownloadRetries; attempt++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                TryDeleteFile(segmentPath);

                try
                {
                    using var response = await GetWebResponseAsync(CreateDownloadRequest(url, start, end), cancellationToken);
                    if (response.StatusCode != HttpStatusCode.PartialContent)
                    {
                        throw new HttpRequestException("Server did not return partial content for range download.");
                    }

                    using (var source = response.GetResponseStream())
                    using (var destination = new FileStream(segmentPath, FileMode.Create, FileAccess.Write, FileShare.Read))
                    {
                        var buffer = new byte[81920];
                        long segmentBytes = 0;
                        while (true)
                        {
                            var read = await source.ReadAsync(buffer, 0, buffer.Length, cancellationToken);
                            if (read == 0)
                            {
                                break;
                            }

                            await destination.WriteAsync(buffer, 0, read, cancellationToken);
                            segmentBytes += read;
                            addDownloadedBytes(read);
                            reportProgress();
                        }

                        if (segmentBytes != expectedBytes)
                        {
                            throw new IOException("Range segment incomplete: " + segmentBytes + "/" + expectedBytes);
                        }
                    }

                    return;
                }
                catch (Exception ex) when (!(ex is OperationCanceledException))
                {
                    lastError = ex;
                    if (File.Exists(segmentPath))
                    {
                        var rollbackBytes = new FileInfo(segmentPath).Length;
                        if (rollbackBytes > 0)
                        {
                            addDownloadedBytes(-rollbackBytes);
                        }
                    }

                    await Task.Delay(TimeSpan.FromSeconds(attempt), cancellationToken);
                }
            }

            throw new IOException("分段下载失败: " + start + "-" + end, lastError);
        }


        private async Task DownloadCurlSegmentAsync(string url, string segmentPath, long start, long end, CancellationToken cancellationToken)
        {
            var expectedBytes = end - start + 1;
            Exception lastError = null;
            for (var attempt = 1; attempt <= SegmentDownloadRetries; attempt++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                TryDeleteFile(segmentPath);

                try
                {
                    var arguments = BuildCurlArguments(url, segmentPath, start, end);
                    var exitCode = await RunProcessAsync(ExternalCurlPath, arguments, cancellationToken);
                    if (exitCode != 0)
                    {
                        throw new IOException("curl exited with code " + exitCode);
                    }

                    var actualBytes = File.Exists(segmentPath) ? new FileInfo(segmentPath).Length : 0;
                    if (actualBytes != expectedBytes)
                    {
                        throw new IOException("curl range segment incomplete: " + actualBytes + "/" + expectedBytes);
                    }

                    return;
                }
                catch (Exception ex) when (!(ex is OperationCanceledException))
                {
                    lastError = ex;
                    await Task.Delay(TimeSpan.FromSeconds(attempt), cancellationToken);
                }
            }

            throw new IOException("curl分段下载失败: " + start + "-" + end, lastError);
        }
        private static void MergeSegmentFiles(string[] segmentPaths, string tempPath, long expectedBytes)
        {
            TryDeleteFile(tempPath);
            using (var destination = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.Read))
            {
                var buffer = new byte[81920];
                foreach (var segmentPath in segmentPaths)
                {
                    using (var source = File.OpenRead(segmentPath))
                    {
                        while (true)
                        {
                            var read = source.Read(buffer, 0, buffer.Length);
                            if (read == 0)
                            {
                                break;
                            }

                            destination.Write(buffer, 0, read);
                        }
                    }
                }
            }

            var actualBytes = new FileInfo(tempPath).Length;
            if (actualBytes != expectedBytes)
            {
                throw new IOException("分段下载合并失败: 已下载 " + actualBytes + " 字节，服务端声明 " + expectedBytes + " 字节。");
            }
        }

        private static void TryDeleteFile(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return;
            }

            try
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
            catch
            {
                // Ignore cleanup failures. The next download uses a unique temp path.
            }
        }

        private HttpWebRequest CreateDownloadRequest(string url)
        {
            return CreateDownloadRequest(url, null, null);
        }

        private HttpWebRequest CreateDownloadRequest(string url, long? rangeStart, long? rangeEnd)
        {
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.Method = "GET";
            request.Timeout = 60000;
            request.ReadWriteTimeout = 60000;
            request.KeepAlive = true;
            request.AllowAutoRedirect = true;
            request.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";
            request.Accept = "*/*";
            request.Headers["Accept-Encoding"] = "identity";
            if (downloadProxyEnabled)
            {
                request.Proxy = new WebProxy(downloadProxyUrl);
            }

            if (rangeStart.HasValue && rangeEnd.HasValue)
            {
                request.AddRange(rangeStart.Value, rangeEnd.Value);
            }

            return request;
        }

        private static async Task<HttpWebResponse> GetWebResponseAsync(HttpWebRequest request, CancellationToken cancellationToken)
        {
            using var registration = cancellationToken.Register(() => request.Abort());
            try
            {
                return (HttpWebResponse)await request.GetResponseAsync();
            }
            catch (WebException ex) when (ex.Response is HttpWebResponse errorResponse)
            {
                using (errorResponse)
                {
                    var text = ReadWebResponseError(errorResponse);
                    throw new HttpRequestException($"Download failed ({(int)errorResponse.StatusCode}): {text}", ex);
                }
            }
            catch (WebException) when (cancellationToken.IsCancellationRequested)
            {
                throw new OperationCanceledException(cancellationToken);
            }
        }

        private static string ReadWebResponseError(HttpWebResponse response)
        {
            try
            {
                using var stream = response.GetResponseStream();
                if (stream == null)
                {
                    return response.StatusDescription;
                }

                using var memory = new MemoryStream();
                var buffer = new byte[8192];
                while (memory.Length < 500)
                {
                    var read = stream.Read(buffer, 0, Math.Min(buffer.Length, 500 - (int)memory.Length));
                    if (read == 0)
                    {
                        break;
                    }

                    memory.Write(buffer, 0, read);
                }

                return Encoding.UTF8.GetString(memory.ToArray());
            }
            catch
            {
                return response.StatusDescription;
            }
        }

        private static long ParseContentRangeLength(string contentRange)
        {
            if (string.IsNullOrWhiteSpace(contentRange))
            {
                return 0;
            }

            var slashIndex = contentRange.LastIndexOf('/');
            if (slashIndex < 0 || slashIndex >= contentRange.Length - 1)
            {
                return 0;
            }

            return long.TryParse(contentRange.Substring(slashIndex + 1), out var length) ? length : 0;
        }


        private string BuildCurlArguments(string url, string segmentPath, long start, long end)
        {
            var builder = new StringBuilder();
            builder.Append("--location --fail --silent --show-error ");
            builder.Append("--retry 2 --retry-delay 1 --connect-timeout 30 --max-time 600 ");
            builder.Append("--header ").Append(QuoteProcessArgument("User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36")).Append(' ');
            builder.Append("--header ").Append(QuoteProcessArgument("Accept: */*")).Append(' ');
            builder.Append("--header ").Append(QuoteProcessArgument("Accept-Encoding: identity")).Append(' ');
            if (downloadProxyEnabled)
            {
                builder.Append("--proxy ").Append(QuoteProcessArgument(downloadProxyUrl)).Append(' ');
            }

            builder.Append("--range ").Append(QuoteProcessArgument(start + "-" + end)).Append(' ');
            builder.Append("--output ").Append(QuoteProcessArgument(segmentPath)).Append(' ');
            builder.Append(QuoteProcessArgument(url));
            return builder.ToString();
        }

        private static bool IsCurlAvailable()
        {
            try
            {
                using (var process = new Process())
                {
                    process.StartInfo = new ProcessStartInfo
                    {
                        FileName = ExternalCurlPath,
                        Arguments = "--version",
                        CreateNoWindow = true,
                        UseShellExecute = false,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };
                    process.Start();
                    process.WaitForExit(5000);
                    return process.HasExited && process.ExitCode == 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private static async Task<int> RunProcessAsync(string fileName, string arguments, CancellationToken cancellationToken)
        {
            using (var process = new Process())
            {
                process.StartInfo = new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = arguments,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };

                process.Start();
                using var registration = cancellationToken.Register(() =>
                {
                    try
                    {
                        if (!process.HasExited)
                        {
                            process.Kill();
                        }
                    }
                    catch
                    {
                    }
                });

                await Task.Run(() => process.WaitForExit(), cancellationToken);
                return process.ExitCode;
            }
        }

        private static long SumFileLengths(string[] paths)
        {
            long total = 0;
            foreach (var path in paths)
            {
                if (!string.IsNullOrWhiteSpace(path) && File.Exists(path))
                {
                    total += new FileInfo(path).Length;
                }
            }

            return total;
        }

        private static string QuoteProcessArgument(string value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return "\"\"";
            }

            return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }
        private static string GetTempDownloadPath(string destinationPath)
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshDownloads");
            Directory.CreateDirectory(folder);
            return Path.Combine(folder, Path.GetFileName(destinationPath) + "." + Guid.NewGuid().ToString("N") + ".download");
        }

        private static void ReplaceDownloadedFile(string tempPath, string destinationPath)
        {
            AssetDatabase.StartAssetEditing();
            try
            {
                if (File.Exists(destinationPath))
                {
                    File.Delete(destinationPath);
                }

                File.Move(tempPath, destinationPath);
            }
            finally
            {
                AssetDatabase.StopAssetEditing();
            }
        }

        private static void ValidateDownloadedFile(string path, long? expectedBytes, string label)
        {
            var actualBytes = new FileInfo(path).Length;
            if (expectedBytes.HasValue && expectedBytes.Value > 0 && actualBytes != expectedBytes.Value)
            {
                throw new IOException(label + "下载不完整: 已下载 " + actualBytes + " 字节，服务端声明 " + expectedBytes.Value + " 字节。请重试下载。");
            }

            if (IsGlbFile(path))
            {
                ValidateGlbLength(path, actualBytes, label);
            }
        }

        private static bool IsGlbFile(string path)
        {
            return string.Equals(Path.GetExtension(path), ".glb", StringComparison.OrdinalIgnoreCase);
        }

        private readonly struct RangeDownloadInfo
        {
            public RangeDownloadInfo(bool supportsRange, long totalBytes)
            {
                SupportsRange = supportsRange;
                TotalBytes = totalBytes;
            }

            public bool SupportsRange { get; }
            public long TotalBytes { get; }

            public static RangeDownloadInfo NotSupported()
            {
                return new RangeDownloadInfo(false, 0);
            }
        }

        private static void ValidateGlbLength(string path, long actualBytes, string label)
        {
            if (actualBytes < 12)
            {
                throw new IOException(label + "下载不完整: 无法读取 GLB 文件头。");
            }

            var header = new byte[12];
            using (var stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (stream.Read(header, 0, header.Length) != header.Length)
                {
                    throw new IOException(label + "下载不完整: 无法读取 GLB 文件头。");
                }
            }

            var magic = BitConverter.ToUInt32(header, 0);
            if (magic != 0x46546C67)
            {
                throw new IOException(label + "下载的 GLB 文件头无效，请重试下载。");
            }

            var declaredBytes = BitConverter.ToUInt32(header, 8);
            if (declaredBytes != actualBytes)
            {
                throw new IOException(label + "下载不完整: GLB 文件头声明 " + declaredBytes + " 字节，实际 " + actualBytes + " 字节。请重试下载。");
            }
        }

        private static HttpClientHandler CreateHandler(bool proxyEnabled, string proxyUrl)
        {
            var handler = new HttpClientHandler();
            if (proxyEnabled && !string.IsNullOrWhiteSpace(proxyUrl))
            {
                handler.Proxy = new WebProxy(proxyUrl);
                handler.UseProxy = true;
            }

            return handler;
        }

        private static void WriteTaskResponseFiles(string taskFolder, TripoTaskResponse response)
        {
            if (string.IsNullOrWhiteSpace(taskFolder) || response == null)
            {
                return;
            }

            Directory.CreateDirectory(taskFolder);
            File.WriteAllText(Path.Combine(taskFolder, "final-task-response.json"), JsonUtility.ToJson(response, true), Encoding.UTF8);
            if (!string.IsNullOrWhiteSpace(response.raw_json))
            {
                File.WriteAllText(Path.Combine(taskFolder, "final-task-response-raw.json"), response.raw_json, Encoding.UTF8);
            }
        }

        private static async Task<byte[]> ReadAllBytesAsync(string path, CancellationToken cancellationToken)
        {
            using var stream = File.OpenRead(path);
            var bytes = new byte[stream.Length];
            var offset = 0;
            while (offset < bytes.Length)
            {
                var read = await stream.ReadAsync(bytes, offset, bytes.Length - offset, cancellationToken);
                if (read == 0)
                {
                    break;
                }

                offset += read;
            }

            return bytes;
        }

        private static void EnsureSuccess(HttpResponseMessage response, string body)
        {
            if (response.IsSuccessStatusCode)
            {
                return;
            }

            throw new HttpRequestException($"HTTP {(int)response.StatusCode}: {body}");
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string BoolJson(bool value)
        {
            return value ? "true" : "false";
        }

        private static string BuildOptionalViewTokenJson(string fieldName, string fileToken)
        {
            if (string.IsNullOrWhiteSpace(fileToken))
            {
                return string.Empty;
            }

            return "\"" + EscapeJson(fieldName) + "\":{\"type\":\"file_token\",\"file_token\":\"" + EscapeJson(fileToken) + "\"},";
        }

        private static string[] NormalizeCoreMultiviewPaths(string[] values)
        {
            var normalized = new string[4];
            for (var i = 0; i < normalized.Length && i < (values?.Length ?? 0); i++)
            {
                normalized[i] = string.IsNullOrWhiteSpace(values[i]) ? string.Empty : values[i].Trim();
            }

            return normalized;
        }

        private static string GetModelExtension(string format)
        {
            return format switch
            {
                "FBX" => "fbx",
                "OBJ" => "obj",
                "STL" => "stl",
                "USDZ" => "usdz",
                "GLTF" => "gltf",
                "3MF" => "3mf",
                _ => "glb"
            };
        }

        private static string GetModelUrl(TripoTaskResponse response, string format)
        {
            if (response?.data == null)
            {
                return string.Empty;
            }

            var extension = GetModelExtension(format);
            var resultModel = response.data.result?.model;
            if (resultModel != null && IsPreferredModelUrl(resultModel.url, resultModel.type, extension))
            {
                return resultModel.url;
            }

            var resultBaseModel = response.data.result?.base_model;
            if (resultBaseModel != null && IsPreferredModelUrl(resultBaseModel.url, resultBaseModel.type, extension))
            {
                return resultBaseModel.url;
            }

            if (IsPreferredModelUrl(response.data.output?.model, string.Empty, extension))
            {
                return response.data.output.model;
            }

            if (IsPreferredModelUrl(response.data.output?.base_model, string.Empty, extension))
            {
                return response.data.output.base_model;
            }

            return response.data.result?.model?.url
                   ?? response.data.result?.base_model?.url
                   ?? response.data.output?.model
                   ?? response.data.output?.base_model
                   ?? string.Empty;
        }

        private static bool IsPreferredModelUrl(string url, string type, string extension)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return false;
            }

            if (!string.IsNullOrWhiteSpace(type) && string.Equals(type, extension, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            return GuessExtensionFromUrl(url, string.Empty).Equals(extension, StringComparison.OrdinalIgnoreCase);
        }

        private static string FindUrlByExtension(string json, string extension)
        {
            if (string.IsNullOrWhiteSpace(json) || string.IsNullOrWhiteSpace(extension))
            {
                return string.Empty;
            }

            var pattern = "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\." + Regex.Escape(extension) + "[^\\\"\\s]*";
            var match = Regex.Match(json, pattern, RegexOptions.IgnoreCase);
            return match.Success ? match.Value.Replace("\\/", "/") : string.Empty;
        }

        private static string FindPreviewUrl(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return string.Empty;
            }

            var match = Regex.Match(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(webp|png|jpg|jpeg)[^\\\"\\s]*", RegexOptions.IgnoreCase);
            return match.Success ? match.Value.Replace("\\/", "/") : string.Empty;
        }

        private static string FindAnyModelUrl(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return string.Empty;
            }

            var match = Regex.Match(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(fbx|glb|obj|gltf|usdz|stl|3mf)[^\\\"\\s]*", RegexOptions.IgnoreCase);
            return match.Success ? match.Value.Replace("\\/", "/") : string.Empty;
        }

        private static string GuessExtensionFromUrl(string url, string fallback)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return fallback;
            }

            var clean = url.Split('?')[0].ToLowerInvariant();
            foreach (var extension in new[] { "fbx", "glb", "obj", "gltf", "usdz", "stl", "3mf", "webp", "png", "jpg", "jpeg" })
            {
                if (clean.EndsWith("." + extension))
                {
                    return extension;
                }
            }

            return fallback;
        }

        private static void WritePoyoTaskResponseFiles(string taskFolder, PoyoTaskResponse response)
        {
            if (string.IsNullOrWhiteSpace(taskFolder) || response == null)
            {
                return;
            }

            Directory.CreateDirectory(taskFolder);
            File.WriteAllText(Path.Combine(taskFolder, "final-task-response.json"), JsonUtility.ToJson(response, true), Encoding.UTF8);
            if (!string.IsNullOrWhiteSpace(response.raw_json))
            {
                File.WriteAllText(Path.Combine(taskFolder, "final-task-response-raw.json"), response.raw_json, Encoding.UTF8);
            }
        }

        private static string GetPoyoModelUrl(PoyoTaskResponse response, string format)
        {
            var files = response?.data?.files;
            if (files == null || files.Length == 0)
            {
                return string.Empty;
            }

            var preferredExtension = GetModelExtension(format);
            foreach (var file in files)
            {
                var url = file?.file_url;
                if (string.IsNullOrWhiteSpace(url))
                {
                    continue;
                }

                if (IsPreferredPoyoFile(file, preferredExtension))
                {
                    return url;
                }
            }

            foreach (var file in files)
            {
                var url = file?.file_url;
                if (string.IsNullOrWhiteSpace(url))
                {
                    continue;
                }

                var extension = GuessExtensionFromUrl(url, string.Empty);
                if (!string.IsNullOrWhiteSpace(extension) && IsModelExtension(extension))
                {
                    return url;
                }
            }

            return string.Empty;
        }

        private static string GetPoyoPreviewUrl(PoyoTaskResponse response)
        {
            var files = response?.data?.files;
            if (files == null)
            {
                return string.Empty;
            }

            foreach (var file in files)
            {
                var url = file?.file_url;
                if (string.IsNullOrWhiteSpace(url))
                {
                    continue;
                }

                var extension = GuessExtensionFromUrl(url, string.Empty);
                if (extension == "webp" || extension == "png" || extension == "jpg" || extension == "jpeg")
                {
                    return url;
                }
            }

            return string.Empty;
        }

        private static string GetPoyoImageModelId(string modelVersion)
        {
            var value = (modelVersion ?? string.Empty).Trim();
            if (value.StartsWith("tripo3d-", StringComparison.OrdinalIgnoreCase))
            {
                return value;
            }

            switch (value)
            {
                case "P1-20260311":
                case "P1":
                    return "tripo3d-p1-image-to-3d";
                case "v3.1-20260211":
                case "H3.1":
                case "h3.1":
                    return "tripo3d-h3.1-image-to-3d";
                default:
                    throw new NotSupportedException(
                        "PoyoAI Tripo currently supports P1 and H3.1 in this plugin. "
                        + "Select P1/v3.1, or enter a custom Poyo model id such as tripo3d-p1-image-to-3d.");
            }
        }

        private static bool IsOfficialP1Model(string modelVersion)
        {
            var value = (modelVersion ?? string.Empty).Trim();
            return string.Equals(value, "P1", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(value, "P1-20260311", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsPreferredPoyoFile(PoyoTaskFile file, string extension)
        {
            if (file == null || string.IsNullOrWhiteSpace(file.file_url))
            {
                return false;
            }

            if (!string.IsNullOrWhiteSpace(file.format) && file.format.Equals(extension, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (!string.IsNullOrWhiteSpace(file.file_type) && file.file_type.Equals(extension, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }

            if (!string.IsNullOrWhiteSpace(file.label) && file.label.IndexOf(extension, StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return true;
            }

            return GuessExtensionFromUrl(file.file_url, string.Empty).Equals(extension, StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsModelExtension(string extension)
        {
            return extension == "fbx"
                   || extension == "glb"
                   || extension == "obj"
                   || extension == "gltf"
                   || extension == "usdz"
                   || extension == "stl"
                   || extension == "3mf";
        }

        private static bool IsPoyoSuccess(string status)
        {
            return string.Equals(status, "success", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "succeeded", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "completed", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "finished", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsPoyoTerminalFailure(string status)
        {
            return string.Equals(status, "failed", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "error", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "cancelled", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "canceled", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "expired", StringComparison.OrdinalIgnoreCase);
        }

        private static string GetImageContentType(string imagePath)
        {
            var extension = Path.GetExtension(imagePath).ToLowerInvariant();
            return extension switch
            {
                ".jpg" => "image/jpeg",
                ".jpeg" => "image/jpeg",
                ".png" => "image/png",
                ".webp" => "image/webp",
                _ => "application/octet-stream"
            };
        }

        private static string StripBearer(string apiKey)
        {
            var value = (apiKey ?? string.Empty).Trim();
            return value.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                ? value.Substring("Bearer ".Length).Trim()
                : value;
        }

        public void Dispose()
        {
            httpClient?.Dispose();
        }
    }
}

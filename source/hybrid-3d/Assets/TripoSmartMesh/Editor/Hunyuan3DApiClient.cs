using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal sealed class Hunyuan3DApiClient : IDisposable
    {
        private const string BaseUrl = "https://api.example.invalid/";
        private const string TencentCloudEndpoint = "https://ai3d.tencentcloudapi.com";
        private const string TencentCloudHost = "ai3d.tencentcloudapi.com";
        private const string TencentCloudService = "ai3d";
        private const string TencentCloudVersion = "2025-05-13";
        private const string TencentCloudRegion = "ap-guangzhou";
        private readonly HttpClient httpClient;
        private readonly HttpClient downloadHttpClient;
        private readonly HttpClient tencentCloudHttpClient;
        private readonly HybridAssetDownloader assetDownloader;
        private readonly string secretId;
        private readonly string secretKey;

        public Hunyuan3DApiClient(string apiKey, bool proxyEnabled, string proxyUrl, string secretId = "", string secretKey = "")
        {
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                throw new ArgumentException("Hunyuan API Key is empty.");
            }

            httpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl))
            {
                Timeout = TimeSpan.FromSeconds(120)
            };
            httpClient.DefaultRequestHeaders.TryAddWithoutValidation("Authorization", NormalizeApiKey(apiKey));

            downloadHttpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl))
            {
                Timeout = TimeSpan.FromMinutes(20)
            };
            assetDownloader = new HybridAssetDownloader(proxyEnabled, proxyUrl);

            tencentCloudHttpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl))
            {
                Timeout = TimeSpan.FromSeconds(120)
            };
            this.secretId = (secretId ?? string.Empty).Trim();
            this.secretKey = (secretKey ?? string.Empty).Trim();
        }
        public async Task<HunyuanGenerationResult> GenerateFromImageAsync(
            string imagePath,
            string outputFolder,
            HunyuanGenerationOptions options,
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
            progress?.Report("读取图片...");
            options.ImageBase64 = await BuildImageBase64Async(imagePath, cancellationToken);
            options.ImageUrl = string.Empty;
            options.Prompt = string.Empty;

            return await GenerateAsync(options, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<HunyuanGenerationResult> GenerateFromPromptAsync(
            string prompt,
            string outputFolder,
            HunyuanGenerationOptions options,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(prompt))
            {
                throw new ArgumentException("Prompt is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            options.Prompt = prompt;
            options.ImageBase64 = string.Empty;
            options.ImageUrl = string.Empty;
            options.MultiViewImages = Array.Empty<HunyuanViewImageInput>();
            return await GenerateAsync(options, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<HunyuanGenerationResult> GenerateFromImageUrlAsync(
            string imageUrl,
            string outputFolder,
            HunyuanGenerationOptions options,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(imageUrl))
            {
                throw new ArgumentException("Image url is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            options.ImageBase64 = string.Empty;
            options.ImageUrl = imageUrl.Trim();
            options.Prompt = string.Empty;
            return await GenerateAsync(options, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<HunyuanGenerationResult> GenerateFromMultiViewImagesAsync(
            HunyuanViewImageInput[] views,
            string outputFolder,
            HunyuanGenerationOptions options,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (views == null || views.Length == 0)
            {
                throw new ArgumentException("Multi view images are empty.");
            }

            Directory.CreateDirectory(outputFolder);
            options.MultiViewImages = views;
            options.ImageBase64 = string.Empty;
            options.ImageUrl = string.Empty;
            options.Prompt = string.Empty;
            return await GenerateAsync(options, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        public async Task<HunyuanGenerationResult> GenerateFromSketchAsync(
            string imagePath,
            string prompt,
            string outputFolder,
            HunyuanGenerationOptions options,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (!File.Exists(imagePath))
            {
                throw new FileNotFoundException("Image file not found.", imagePath);
            }

            if (string.IsNullOrWhiteSpace(prompt))
            {
                throw new ArgumentException("Prompt is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            progress?.Report("读取图片...");
            options.ImageBase64 = await BuildImageBase64Async(imagePath, cancellationToken);
            options.ImageUrl = string.Empty;
            options.Prompt = prompt;
            options.GenerateType = "Sketch";
            options.MultiViewImages = Array.Empty<HunyuanViewImageInput>();
            return await GenerateAsync(options, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        private async Task<HunyuanGenerationResult> GenerateAsync(
            HunyuanGenerationOptions options,
            string outputFolder,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            options ??= new HunyuanGenerationOptions();
            if (NeedsPostProcess(options))
            {
                options.PreferredFormat = "GLB";
            }
            else
            {
                options.PreferredFormat = NormalizeFormat(options.PreferredFormat).ToUpperInvariant();
            }

            progress?.Report("创建混元 3D 任务...");
            var submitResult = await SubmitJobAsync(options, cancellationToken);
            var jobId = submitResult.JobId;
            var submitPayload = submitResult.Payload;
            var jobFolder = Path.Combine(outputFolder, jobId);
            Directory.CreateDirectory(jobFolder);
            File.WriteAllText(Path.Combine(jobFolder, "submit-payload.json"), submitPayload, Encoding.UTF8);

            progress?.Report("任务已创建: " + jobId);
            HybridCloudTaskRegistry.RecordTask("混元 3D 生成", "Hunyuan", jobId);
            var finalResponse = await PollJobAsync(jobId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (!IsDone(finalResponse))
            {
                throw new InvalidOperationException("Hunyuan job ended with status: " + GetStatus(finalResponse) + GetErrorText(finalResponse));
            }

            WriteJobResponseFiles(jobFolder, finalResponse);

            var modelUrl = GetModelUrl(finalResponse, options.PreferredFormat);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(finalResponse.raw_json);
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                throw new InvalidOperationException("Job finished, but no model file url was found. See final-job-response-raw.json.");
            }

            modelUrl = await RunPostProcessAsync(modelUrl, options, pollSeconds, timeoutMinutes, progress, cancellationToken);

            var previewUrl = GetPreviewUrl(finalResponse);
            var modelExtension = GuessExtensionFromUrl(modelUrl, NormalizeFormat(options.PreferredFormat).ToLowerInvariant());
            var modelPath = Path.Combine(jobFolder, "hunyuan_model." + modelExtension);
            var previewPath = string.Empty;

            progress?.Report("下载模型和预览图...");
            await DownloadFileAsync(modelUrl, modelPath, "模型", progress, cancellationToken);
            if (!string.IsNullOrWhiteSpace(previewUrl))
            {
                previewPath = Path.Combine(jobFolder, "preview." + GuessExtensionFromUrl(previewUrl, "png"));
                await DownloadFileAsync(previewUrl, previewPath, "预览图", progress, cancellationToken);
            }

            return new HunyuanGenerationResult
            {
                JobId = jobId,
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                SubmitPayload = submitPayload,
                FinalResponse = finalResponse
            };
        }

        public async Task<HunyuanGenerationResult> RedownloadJobAsync(
            string jobId,
            string outputFolder,
            string preferredFormat,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(jobId))
            {
                throw new ArgumentException("Job id is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            progress?.Report("查询任务: " + jobId.Trim());
            var finalResponse = await PollJobAsync(jobId.Trim(), pollSeconds, timeoutMinutes, progress, cancellationToken);
            if (!IsDone(finalResponse))
            {
                throw new InvalidOperationException("Hunyuan job ended with status: " + GetStatus(finalResponse) + GetErrorText(finalResponse));
            }

            var jobFolder = Path.Combine(outputFolder, jobId.Trim());
            Directory.CreateDirectory(jobFolder);
            WriteJobResponseFiles(jobFolder, finalResponse);

            var modelUrl = GetModelUrl(finalResponse, preferredFormat);
            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                modelUrl = FindAnyModelUrl(finalResponse.raw_json);
            }

            if (string.IsNullOrWhiteSpace(modelUrl))
            {
                throw new InvalidOperationException("Job finished, but no model file url was found. See final-job-response-raw.json.");
            }

            var previewUrl = GetPreviewUrl(finalResponse);
            var modelPath = Path.Combine(jobFolder, "hunyuan_model." + GuessExtensionFromUrl(modelUrl, NormalizeFormat(preferredFormat).ToLowerInvariant()));
            var previewPath = string.Empty;

            progress?.Report("重新下载模型和预览图...");
            await DownloadFileAsync(modelUrl, modelPath, "模型", progress, cancellationToken);
            if (!string.IsNullOrWhiteSpace(previewUrl))
            {
                previewPath = Path.Combine(jobFolder, "preview." + GuessExtensionFromUrl(previewUrl, "png"));
                await DownloadFileAsync(previewUrl, previewPath, "预览图", progress, cancellationToken);
            }

            return new HunyuanGenerationResult
            {
                JobId = jobId.Trim(),
                ModelPath = modelPath,
                PreviewPath = previewPath,
                ModelUrl = modelUrl,
                FinalResponse = finalResponse
            };
        }

        private async Task<string> RunPostProcessAsync(
            string modelUrl,
            HunyuanGenerationOptions options,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (options == null || (!options.TexturePaint && !options.LowPolyTopology && !options.UvUnwrap))
            {
                return modelUrl;
            }

            EnsureTencentCloudCredentials();
            const string postProcessFormat = "GLB";
            var currentUrl = modelUrl;
            if (options.LowPolyTopology)
            {
                currentUrl = await RunTencentCloudJobAsync(
                    "低模拓扑",
                    "SubmitReduceFaceJob",
                    "DescribeReduceFaceJob",
                    BuildReduceFacePayload(currentUrl, options),
                    postProcessFormat,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationToken);
            }

            if (options.UvUnwrap)
            {
                currentUrl = await RunTencentCloudJobAsync(
                    "UV 展开",
                    "SubmitHunyuanTo3DUVJob",
                    "DescribeHunyuanTo3DUVJob",
                    BuildUvPayload(currentUrl),
                    postProcessFormat,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationToken);
            }

            if (options.TexturePaint)
            {
                currentUrl = await RunTencentCloudJobAsync(
                    "纹理绘制",
                    "SubmitTextureTo3DJob",
                    "DescribeTextureTo3DJob",
                    BuildTexturePayload(currentUrl, options),
                    postProcessFormat,
                    pollSeconds,
                    timeoutMinutes,
                    progress,
                    cancellationToken);
            }

            return currentUrl;
        }

        private async Task<string> RunTencentCloudJobAsync(
            string label,
            string submitAction,
            string describeAction,
            string submitPayload,
            string preferredFormat,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            progress?.Report("提交" + label + "任务...");
            var submitText = await PostTencentCloudAsync(submitAction, submitPayload, cancellationToken);
            var submitted = JsonUtility.FromJson<HunyuanSubmitResponse>(submitText);
            ThrowTencentCloudErrorIfAny(submitted?.Response?.Error, submitText);
            var jobId = submitted?.Response?.JobId ?? submitted?.JobId ?? submitted?.job_id;
            if (string.IsNullOrWhiteSpace(jobId))
            {
                throw new InvalidOperationException(label + "任务没有返回 JobId: " + submitText);
            }

            HybridCloudTaskRegistry.RecordTask("混元" + label, "Hunyuan", jobId);
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            var pollStart = DateTime.UtcNow;
            var pollCount = 0;
            while (DateTime.UtcNow < deadline)
            {
                var queryText = await PostTencentCloudAsync(describeAction, "{\"JobId\":\"" + EscapeJson(jobId) + "\"}", cancellationToken);
                var response = JsonUtility.FromJson<HunyuanQueryResponse>(queryText);
                if (response != null)
                {
                    response.raw_json = queryText;
                }

                var status = GetStatus(response);
                pollCount++;
                var elapsed = DateTime.UtcNow - pollStart;
                var remaining = deadline - DateTime.UtcNow;
                progress?.Report($"POLL|混元{label}中|{status}|{pollCount}|{elapsed.TotalSeconds:0}|{Math.Max(0, remaining.TotalSeconds):0}");
                if (IsDoneStatus(status))
                {
                    var url = GetModelUrl(response, preferredFormat);
                    if (string.IsNullOrWhiteSpace(url))
                    {
                        url = FindAnyModelUrl(queryText);
                    }

                    if (string.IsNullOrWhiteSpace(url))
                    {
                        throw new InvalidOperationException(label + "完成但没有模型 URL。");
                    }

                    return url;
                }

                if (IsFailedStatus(status))
                {
                    throw new InvalidOperationException(label + "失败: " + GetErrorText(response));
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException(label + "任务轮询超时。");
        }

        private async Task<SubmitJobResult> SubmitJobAsync(HunyuanGenerationOptions options, CancellationToken cancellationToken)
        {
            var payload = BuildSubmitPayload(options);

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/submit", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var submitted = JsonUtility.FromJson<HunyuanSubmitResponse>(text);
            var jobId = submitted?.JobId;
            if (string.IsNullOrWhiteSpace(jobId))
            {
                jobId = submitted?.job_id;
            }
            if (string.IsNullOrWhiteSpace(jobId))
            {
                jobId = submitted?.Response?.JobId ?? submitted?.Response?.job_id;
            }
            if (string.IsNullOrWhiteSpace(jobId))
            {
                throw new InvalidOperationException("Submit response did not include JobId: " + text);
            }

            return new SubmitJobResult
            {
                JobId = jobId,
                Payload = payload
            };
        }

        private sealed class SubmitJobResult
        {
            public string JobId;
            public string Payload;
        }

        private static string BuildSubmitPayload(HunyuanGenerationOptions options)
        {
            options ??= new HunyuanGenerationOptions();
            var fields = new System.Collections.Generic.List<string>
            {
                "\"Model\":\"" + EscapeJson(string.IsNullOrWhiteSpace(options.Model) ? "3.1" : options.Model.Trim()) + "\"",
                "\"GenerateType\":\"" + EscapeJson(NormalizeGenerateType(options.GenerateType, options.Model)) + "\""
            };

            var generateType = NormalizeGenerateType(options.GenerateType, options.Model);
            if (options.UseFaceCount && !string.Equals(generateType, "LowPoly", StringComparison.OrdinalIgnoreCase))
            {
                fields.Add("\"FaceCount\":" + Math.Max(3000, Math.Min(1500000, options.FaceCount)));
            }

            if (options.EnablePbr && !string.Equals(generateType, "Geometry", StringComparison.OrdinalIgnoreCase))
            {
                fields.Add("\"EnablePBR\":" + BoolJson(options.EnablePbr));
            }

            if (string.Equals(generateType, "LowPoly", StringComparison.OrdinalIgnoreCase))
            {
                fields.Add("\"PolygonType\":\"" + EscapeJson(NormalizePolygonType(options.PolygonType)) + "\"");
            }

            var resultFormatJson = options.UsePreferredFormat ? GetResultFormatJson(options.PreferredFormat) : string.Empty;
            if (options.UsePreferredFormat && string.Equals(generateType, "Geometry", StringComparison.OrdinalIgnoreCase))
            {
                resultFormatJson = GetResultFormatJson("GLB");
            }

            if (!string.IsNullOrWhiteSpace(resultFormatJson))
            {
                fields.Add(resultFormatJson.TrimStart(','));
            }

            if (options.MultiViewImages != null && options.MultiViewImages.Length > 0)
            {
                fields.Add("\"MultiViewImages\":[" + BuildMultiViewJson(options.MultiViewImages) + "]");
            }
            else
            {
                if (!string.IsNullOrWhiteSpace(options.ImageUrl))
                {
                    fields.Add("\"ImageUrl\":{\"Url\":\"" + EscapeJson(options.ImageUrl.Trim()) + "\"}");
                }
                else if (!string.IsNullOrWhiteSpace(options.ImageBase64))
                {
                    fields.Add("\"ImageBase64\":\"" + EscapeJson(options.ImageBase64.Trim()) + "\"");
                }

                if (!string.IsNullOrWhiteSpace(options.Prompt))
                {
                    fields.Add("\"Prompt\":\"" + EscapeJson(options.Prompt.Trim()) + "\"");
                }
            }

            return "{" + string.Join(",", fields) + "}";
        }

        private static string BuildMultiViewJson(HunyuanViewImageInput[] views)
        {
            var items = new System.Collections.Generic.List<string>();
            foreach (var view in views)
            {
                if (view == null || (string.IsNullOrWhiteSpace(view.ViewImageBase64) && string.IsNullOrWhiteSpace(view.ViewImageUrl)))
                {
                    continue;
                }

                var imageField = !string.IsNullOrWhiteSpace(view.ViewImageUrl)
                    ? "\"ViewImageUrl\":{\"Url\":\"" + EscapeJson(view.ViewImageUrl) + "\"}"
                    : "\"ViewImageBase64\":\"" + EscapeJson(view.ViewImageBase64) + "\"";
                items.Add("{\"ViewType\":\"" + EscapeJson(view.ViewType) + "\"," + imageField + "}");
            }

            return string.Join(",", items);
        }

        private async Task<string> PostTencentCloudAsync(string action, string payload, CancellationToken cancellationToken)
        {
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var date = DateTimeOffset.FromUnixTimeSeconds(timestamp).UtcDateTime.ToString("yyyy-MM-dd");
            var hashedPayload = Sha256Hex(payload);
            var canonicalHeaders = "content-type:application/json; charset=utf-8\nhost:" + TencentCloudHost + "\nx-tc-action:" + action.ToLowerInvariant() + "\n";
            const string signedHeaders = "content-type;host;x-tc-action";
            var canonicalRequest = "POST\n/\n\n" + canonicalHeaders + "\n" + signedHeaders + "\n" + hashedPayload;
            var credentialScope = date + "/" + TencentCloudService + "/tc3_request";
            var stringToSign = "TC3-HMAC-SHA256\n" + timestamp + "\n" + credentialScope + "\n" + Sha256Hex(canonicalRequest);
            var secretDate = HmacSha256(Encoding.UTF8.GetBytes("TC3" + secretKey), date);
            var secretService = HmacSha256(secretDate, TencentCloudService);
            var secretSigning = HmacSha256(secretService, "tc3_request");
            var signature = BytesToHex(HmacSha256(secretSigning, stringToSign));
            var authorization = "TC3-HMAC-SHA256 Credential=" + secretId + "/" + credentialScope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;

            using var request = new HttpRequestMessage(HttpMethod.Post, TencentCloudEndpoint);
            request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            request.Headers.TryAddWithoutValidation("Authorization", authorization);
            request.Headers.Host = TencentCloudHost;
            request.Headers.TryAddWithoutValidation("X-TC-Action", action);
            request.Headers.TryAddWithoutValidation("X-TC-Timestamp", timestamp.ToString());
            request.Headers.TryAddWithoutValidation("X-TC-Version", TencentCloudVersion);
            request.Headers.TryAddWithoutValidation("X-TC-Region", TencentCloudRegion);

            using var response = await tencentCloudHttpClient.SendAsync(request, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);
            return text;
        }

        private static string BuildTexturePayload(string modelUrl, HunyuanGenerationOptions options)
        {
            var prompt = string.IsNullOrWhiteSpace(options.Prompt) ? "生成模型纹理" : options.Prompt;
            return "{"
                   + "\"File3D\":" + BuildFile3DJson(modelUrl) + ","
                   + "\"Prompt\":\"" + EscapeJson(prompt) + "\""
                   + "}";
        }

        private static string BuildReduceFacePayload(string modelUrl, HunyuanGenerationOptions options)
        {
            return "{"
                   + "\"File3D\":" + BuildFile3DJson(modelUrl) + ","
                   + "\"PolygonType\":\"" + EscapeJson(NormalizePolygonType(options.PolygonType)) + "\","
                   + "\"ReduceFaceLevel\":\"" + EscapeJson(NormalizeReduceFaceLevel(options.ReduceFaceLevel)) + "\""
                   + "}";
        }

        private static string BuildUvPayload(string modelUrl)
        {
            return "{\"File\":" + BuildFile3DJson(modelUrl) + "}";
        }

        private static string BuildFile3DJson(string modelUrl)
        {
            var type = GuessExtensionFromUrl(modelUrl, "glb").ToUpperInvariant();
            if (type != "OBJ" && type != "GLB")
            {
                type = "GLB";
            }

            return "{"
                   + "\"Type\":\"" + EscapeJson(type) + "\","
                   + "\"Url\":\"" + EscapeJson(modelUrl) + "\""
                   + "}";
        }

        private async Task<HunyuanQueryResponse> PollJobAsync(
            string jobId,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            var startedAt = DateTime.UtcNow;
            var pollCount = 0;
            while (DateTime.UtcNow < deadline)
            {
                pollCount++;
                var payload = "{\"JobId\":\"" + EscapeJson(jobId) + "\"}";
                using var content = new StringContent(payload, Encoding.UTF8, "application/json");
                using var response = await httpClient.PostAsync(BaseUrl + "/query", content, cancellationToken);
                var text = await response.Content.ReadAsStringAsync();
                EnsureSuccess(response, text);

                var queried = JsonUtility.FromJson<HunyuanQueryResponse>(text);
                if (queried != null)
                {
                    queried.raw_json = text;
                }

                var status = GetStatus(queried);
                var elapsed = DateTime.UtcNow - startedAt;
                var remaining = deadline - DateTime.UtcNow;
                progress?.Report($"POLL|混元生成中|{status}|{pollCount}|{elapsed.TotalSeconds:0}|{Math.Max(0, remaining.TotalSeconds):0}");
                if (IsDoneStatus(status) || IsFailedStatus(status))
                {
                    return queried;
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException("Hunyuan job polling timed out.");
        }

        private async Task DownloadFileAsync(string url, string destinationPath, string label, IProgress<string> progress, CancellationToken cancellationToken)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(destinationPath));
            var tempPath = GetTempDownloadPath(destinationPath);
            await assetDownloader.DownloadAsync(
                url,
                tempPath,
                destinationPath,
                label,
                (path, expectedBytes, actualBytes) => ValidateDownloadedFile(path, expectedBytes, label),
                ReplaceDownloadedFile,
                progress,
                cancellationToken);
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
            using var stream = File.OpenRead(path);
            if (stream.Length < 4)
            {
                return false;
            }

            var header = new byte[4];
            return stream.Read(header, 0, header.Length) == header.Length && BitConverter.ToUInt32(header, 0) == 0x46546C67;
        }

        private static void ValidateGlbLength(string path, long actualBytes, string label)
        {
            using var stream = File.OpenRead(path);
            if (stream.Length < 12)
            {
                throw new IOException(label + "下载不完整: GLB 文件头不足 12 字节。");
            }

            var header = new byte[12];
            var read = stream.Read(header, 0, header.Length);
            if (read != header.Length)
            {
                throw new IOException(label + "下载不完整: 无法读取 GLB 文件头。");
            }

            var magic = BitConverter.ToUInt32(header, 0);
            if (magic != 0x46546C67)
            {
                return;
            }

            var declaredBytes = BitConverter.ToUInt32(header, 8);
            if (declaredBytes != actualBytes)
            {
                throw new IOException(label + "下载不完整: GLB 文件头声明 " + declaredBytes + " 字节，实际 " + actualBytes + " 字节。请重试下载。");
            }
        }

        public static async Task<string> BuildImageBase64Async(string imagePath, CancellationToken cancellationToken)
        {
            var bytes = await ReadAllBytesAsync(imagePath, cancellationToken);
            return Convert.ToBase64String(bytes);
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

        private static string NormalizeApiKey(string apiKey)
        {
            var trimmed = (apiKey ?? string.Empty).Trim();
            return trimmed.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                ? trimmed.Substring("Bearer ".Length).Trim()
                : trimmed;
        }

        private static void EnsureSuccess(HttpResponseMessage response, string body)
        {
            if (response.IsSuccessStatusCode)
            {
                return;
            }

            throw new HttpRequestException($"HTTP {(int)response.StatusCode}: {body}");
        }

        private static void ThrowTencentCloudErrorIfAny(HunyuanError error, string rawResponse)
        {
            if (error == null || string.IsNullOrWhiteSpace(error.Code))
            {
                return;
            }

            throw new InvalidOperationException("腾讯云接口错误: " + error.Code + " - " + error.Message + "\n" + rawResponse);
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string BoolJson(bool value)
        {
            return value ? "true" : "false";
        }

        private static string GetStatus(HunyuanQueryResponse response)
        {
            return response?.Status ?? response?.Response?.Status ?? "unknown";
        }

        private static bool IsDone(HunyuanQueryResponse response)
        {
            return IsDoneStatus(GetStatus(response));
        }

        private static bool IsDoneStatus(string status)
        {
            return string.Equals(status, "DONE", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "SUCCESS", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsFailedStatus(string status)
        {
            return string.Equals(status, "FAIL", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "FAILED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "ERROR", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "CANCELLED", StringComparison.OrdinalIgnoreCase);
        }

        private static string GetErrorText(HunyuanQueryResponse response)
        {
            var error = response?.ErrorMessage ?? response?.Response?.ErrorMessage ?? response?.Response?.Error?.Message;
            return string.IsNullOrWhiteSpace(error) ? string.Empty : " / " + error;
        }

        private static HunyuanFile3D[] GetFiles(HunyuanQueryResponse response)
        {
            return response?.ResultFile3Ds ?? response?.Response?.ResultFile3Ds ?? Array.Empty<HunyuanFile3D>();
        }

        private static string GetModelUrl(HunyuanQueryResponse response, string preferredFormat)
        {
            var preferredExtension = NormalizeFormat(preferredFormat).ToLowerInvariant();
            var files = GetFiles(response);
            foreach (var file in files)
            {
                var url = file?.FileUrl ?? file?.Url;
                if (string.IsNullOrWhiteSpace(url))
                {
                    continue;
                }

                var fileType = string.IsNullOrWhiteSpace(file.Type) ? file.FileType : file.Type;
                if (string.Equals(fileType, preferredExtension, StringComparison.OrdinalIgnoreCase)
                    || GuessExtensionFromUrl(url, string.Empty).Equals(preferredExtension, StringComparison.OrdinalIgnoreCase))
                {
                    return url;
                }
            }

            foreach (var file in files)
            {
                var url = file?.FileUrl ?? file?.Url;
                if (!string.IsNullOrWhiteSpace(url) && IsDirectModelUrl(url))
                {
                    return url;
                }
            }

            return string.Empty;
        }

        private static bool IsDirectModelUrl(string url)
        {
            var extension = GuessExtensionFromUrl(url, string.Empty);
            return extension == "fbx" || extension == "glb" || extension == "obj" || extension == "gltf";
        }

        private static string GetPreviewUrl(HunyuanQueryResponse response)
        {
            var images = response?.ResultImage3Ds ?? response?.Response?.ResultImage3Ds;
            if (images != null)
            {
                foreach (var image in images)
                {
                    if (!string.IsNullOrWhiteSpace(image))
                    {
                        return image;
                    }
                }
            }

            foreach (var file in GetFiles(response))
            {
                if (!string.IsNullOrWhiteSpace(file?.PreviewImageUrl))
                {
                    return file.PreviewImageUrl;
                }
            }

            return FindPreviewUrl(response?.raw_json);
        }

        private static void WriteJobResponseFiles(string jobFolder, HunyuanQueryResponse response)
        {
            if (string.IsNullOrWhiteSpace(jobFolder) || response == null)
            {
                return;
            }

            Directory.CreateDirectory(jobFolder);
            File.WriteAllText(Path.Combine(jobFolder, "final-job-response.json"), JsonUtility.ToJson(response, true), Encoding.UTF8);
            if (!string.IsNullOrWhiteSpace(response.raw_json))
            {
                File.WriteAllText(Path.Combine(jobFolder, "final-job-response-raw.json"), response.raw_json, Encoding.UTF8);
            }
        }

        private static string NormalizeFormat(string format)
        {
            var normalized = string.IsNullOrWhiteSpace(format) ? "glb" : format.Trim().ToLowerInvariant();
            return normalized switch
            {
                "obj" => "obj",
                "glb" => "glb",
                _ => "glb"
            };
        }

        private static string NormalizeGenerateType(string generateType, string model)
        {
            if (string.Equals(model, "3.1", StringComparison.OrdinalIgnoreCase)
                && (string.Equals(generateType, "LowPoly", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(generateType, "Sketch", StringComparison.OrdinalIgnoreCase)))
            {
                return "Normal";
            }

            if (string.Equals(generateType, "LowPoly", StringComparison.OrdinalIgnoreCase))
            {
                return "LowPoly";
            }

            if (string.Equals(generateType, "Sketch", StringComparison.OrdinalIgnoreCase))
            {
                return "Sketch";
            }

            if (string.Equals(generateType, "Geometry", StringComparison.OrdinalIgnoreCase))
            {
                return "Geometry";
            }

            return "Normal";
        }

        private static string NormalizePolygonType(string polygonType)
        {
            return string.Equals(polygonType, "quadrilateral", StringComparison.OrdinalIgnoreCase) ? "quadrilateral" : "triangle";
        }

        private static string NormalizeReduceFaceLevel(string reduceFaceLevel)
        {
            if (string.Equals(reduceFaceLevel, "low", StringComparison.OrdinalIgnoreCase))
            {
                return "low";
            }

            if (string.Equals(reduceFaceLevel, "high", StringComparison.OrdinalIgnoreCase))
            {
                return "high";
            }

            return "medium";
        }

        private static bool NeedsPostProcess(HunyuanGenerationOptions options)
        {
            return options != null && (options.TexturePaint || options.LowPolyTopology || options.UvUnwrap);
        }

        private static string GetResultFormatJson(string preferredFormat)
        {
            var format = NormalizeFormat(preferredFormat).ToUpperInvariant();
            if (format == "GLB" || format == "OBJ")
            {
                return ",\"ResultFormat\":\"" + format + "\"";
            }

            return string.Empty;
        }

        private static string GuessExtensionFromUrl(string url, string fallback)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return fallback;
            }

            var clean = url.Split('?')[0].ToLowerInvariant();
            foreach (var extension in new[] { "fbx", "glb", "obj", "gltf", "usdz", "stl", "zip", "png", "jpg", "jpeg", "webp" })
            {
                if (clean.EndsWith("." + extension))
                {
                    return extension;
                }
            }

            return fallback;
        }

        private static string FindAnyModelUrl(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return string.Empty;
            }

            var match = Regex.Match(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(fbx|glb|obj|gltf|usdz|stl|zip)[^\\\"\\s]*", RegexOptions.IgnoreCase);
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

        private void EnsureTencentCloudCredentials()
        {
            if (string.IsNullOrWhiteSpace(secretId) || string.IsNullOrWhiteSpace(secretKey))
            {
                throw new InvalidOperationException("启用纹理绘制、低模拓扑或 UV 展开时，需要填写腾讯云 SecretId 和 SecretKey。");
            }
        }

        private static string Sha256Hex(string text)
        {
            using var sha256 = SHA256.Create();
            return BytesToHex(sha256.ComputeHash(Encoding.UTF8.GetBytes(text ?? string.Empty)));
        }

        private static byte[] HmacSha256(byte[] key, string text)
        {
            using var hmac = new HMACSHA256(key);
            return hmac.ComputeHash(Encoding.UTF8.GetBytes(text ?? string.Empty));
        }

        private static string BytesToHex(byte[] bytes)
        {
            var builder = new StringBuilder(bytes.Length * 2);
            foreach (var b in bytes)
            {
                builder.Append(b.ToString("x2"));
            }

            return builder.ToString();
        }

        public void Dispose()
        {
            httpClient?.Dispose();
            downloadHttpClient?.Dispose();
            tencentCloudHttpClient?.Dispose();
        }
    }
}


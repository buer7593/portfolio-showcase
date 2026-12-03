using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal sealed class MeshyRetextureApiClient : IDisposable
    {
        private const string BaseUrl = "https://api.meshy.ai";
        private readonly HttpClient httpClient;
        private readonly HttpClient downloadHttpClient;

        public MeshyRetextureApiClient(string apiKey, bool proxyEnabled, string proxyUrl)
        {
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                throw new ArgumentException("Meshy API Key is empty.");
            }

            httpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl))
            {
                Timeout = TimeSpan.FromSeconds(120)
            };
            httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", StripBearer(apiKey));

            downloadHttpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl))
            {
                Timeout = TimeSpan.FromMinutes(20)
            };
        }

        public async Task<TripoGenerationResult> RetextureModelAsync(
            string modelUrl,
            string inputModelPath,
            string textureImagePath,
            bool keepUv,
            bool removeLighting,
            bool enablePbr,
            bool hdTexture,
            string outputFolder,
            string modelVersion,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(modelUrl) && string.IsNullOrWhiteSpace(inputModelPath))
            {
                throw new ArgumentException("Meshy input model is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            var inputModel = !string.IsNullOrWhiteSpace(inputModelPath)
                ? await BuildFileDataUriAsync(inputModelPath, cancellationToken)
                : modelUrl;

            var imageStyle = string.Empty;
            var textStylePrompt = string.Empty;
            if (!string.IsNullOrWhiteSpace(textureImagePath))
            {
                imageStyle = await BuildFileDataUriAsync(textureImagePath, cancellationToken);
            }

            progress?.Report("Meshy: creating retexture task...");
            var taskId = await SubmitRetextureTaskAsync(
                inputModel,
                imageStyle,
                textStylePrompt,
                keepUv,
                removeLighting,
                enablePbr,
                hdTexture,
                modelVersion,
                cancellationToken);
            HybridCloudTaskRegistry.RecordTask("Meshy 贴图", "Meshy", taskId);

            var taskFolder = Path.Combine(outputFolder, "meshy_" + taskId);
            Directory.CreateDirectory(taskFolder);
            var finalJson = await PollTaskAsync(taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            WriteTaskResponseFiles(taskFolder, finalJson);

            var finalModelUrl = ExtractModelUrl(finalJson, "fbx");
            if (string.IsNullOrWhiteSpace(finalModelUrl))
            {
                throw new InvalidOperationException("Meshy retexture task succeeded, but no model url was found. See final-task-response-raw.json.");
            }

            var modelPath = Path.Combine(taskFolder, "meshy_textured." + GuessExtensionFromUrl(finalModelUrl, "fbx"));
            await DownloadFileAsync(finalModelUrl, modelPath, "Meshy textured model", progress, cancellationToken);
            await DownloadTextureFilesAsync(finalJson, taskFolder, progress, cancellationToken);

            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                ModelUrl = finalModelUrl,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId, status = "success" },
                    raw_json = finalJson
                }
            };
        }

        public async Task<TripoGenerationResult> RedownloadTaskAsync(
            string taskId,
            string outputFolder,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new ArgumentException("Meshy task id is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            var taskFolder = Path.Combine(outputFolder, "meshy_" + taskId.Trim());
            Directory.CreateDirectory(taskFolder);
            progress?.Report("查询 Meshy 任务: " + taskId.Trim());
            var finalJson = await PollTaskAsync(taskId.Trim(), pollSeconds, timeoutMinutes, progress, cancellationToken);
            WriteTaskResponseFiles(taskFolder, finalJson);

            var finalModelUrl = ExtractModelUrl(finalJson, "fbx");
            if (string.IsNullOrWhiteSpace(finalModelUrl))
            {
                throw new InvalidOperationException("Meshy task succeeded, but no model url was found. See final-task-response-raw.json.");
            }

            var modelPath = Path.Combine(taskFolder, "meshy_textured." + GuessExtensionFromUrl(finalModelUrl, "fbx"));
            await DownloadFileAsync(finalModelUrl, modelPath, "Meshy textured model", progress, cancellationToken);
            await DownloadTextureFilesAsync(finalJson, taskFolder, progress, cancellationToken);

            return new TripoGenerationResult
            {
                TaskId = taskId.Trim(),
                SourceTaskId = taskId.Trim(),
                ModelPath = modelPath,
                ModelUrl = finalModelUrl,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId.Trim(), status = "success" },
                    raw_json = finalJson
                }
            };
        }

        public async Task<TripoGenerationResult> GenerateMultiImageTo3DAsync(
            string[] imagePaths,
            bool shouldTexture,
            string textureImagePath,
            bool enablePbr,
            bool hdTexture,
            string outputFolder,
            string modelVersion,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var paths = (imagePaths ?? Array.Empty<string>())
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Select(path => path.Trim())
                .ToArray();
            if (paths.Length < 1 || paths.Length > 4)
            {
                throw new ArgumentException("Meshy multi-image generation requires 1-4 images.");
            }

            foreach (var path in paths)
            {
                if (!File.Exists(path))
                {
                    throw new FileNotFoundException("Meshy multi-image input not found.", path);
                }
            }

            Directory.CreateDirectory(outputFolder);
            var imageDataUris = new string[paths.Length];
            for (var i = 0; i < paths.Length; i++)
            {
                progress?.Report("Meshy: preparing multi-image input " + (i + 1) + "/" + paths.Length + "...");
                imageDataUris[i] = await BuildFileDataUriAsync(paths[i], cancellationToken);
            }

            var textureImageUrl = string.Empty;
            if (shouldTexture && !string.IsNullOrWhiteSpace(textureImagePath))
            {
                progress?.Report("Meshy: preparing texture reference image...");
                textureImageUrl = await BuildFileDataUriAsync(textureImagePath, cancellationToken);
            }

            progress?.Report("Meshy: creating multi-image-to-3d task...");
            var taskId = await SubmitMultiImageTo3DTaskAsync(
                imageDataUris,
                shouldTexture,
                textureImageUrl,
                enablePbr,
                hdTexture,
                modelVersion,
                cancellationToken);
            HybridCloudTaskRegistry.RecordTask("Meshy 多图生成", "Meshy", taskId);

            var taskFolder = Path.Combine(outputFolder, "meshy_" + taskId);
            Directory.CreateDirectory(taskFolder);
            var finalJson = await PollTaskAsync("multi-image-to-3d", taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
            WriteTaskResponseFiles(taskFolder, finalJson);

            var finalModelUrl = ExtractModelUrl(finalJson, "fbx");
            if (string.IsNullOrWhiteSpace(finalModelUrl))
            {
                throw new InvalidOperationException("Meshy multi-image task succeeded, but no model url was found. See final-task-response-raw.json.");
            }

            var modelPath = Path.Combine(taskFolder, "meshy_multi_image." + GuessExtensionFromUrl(finalModelUrl, "fbx"));
            await DownloadFileAsync(finalModelUrl, modelPath, "Meshy multi-image model", progress, cancellationToken);
            await DownloadTextureFilesAsync(finalJson, taskFolder, progress, cancellationToken);

            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                ModelUrl = finalModelUrl,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId, status = "success" },
                    raw_json = finalJson
                }
            };
        }

        private async Task<string> SubmitRetextureTaskAsync(
            string modelUrl,
            string imageStyleUrl,
            string textStylePrompt,
            bool keepUv,
            bool removeLighting,
            bool enablePbr,
            bool hdTexture,
            string modelVersion,
            CancellationToken cancellationToken)
        {
            var version = NormalizeAiModel(modelVersion);
            var payload =
                "{"
                + "\"model_url\":\"" + EscapeJson(modelUrl) + "\","
                + BuildOptionalStringJson("image_style_url", imageStyleUrl)
                + BuildOptionalStringJson("text_style_prompt", textStylePrompt)
                + "\"enable_original_uv\":" + BoolJson(keepUv) + ","
                + "\"remove_lighting\":" + BoolJson(removeLighting) + ","
                + "\"enable_pbr\":" + BoolJson(enablePbr) + ","
                + "\"hd_texture\":" + BoolJson(hdTexture) + ","
                + "\"ai_model\":\"" + EscapeJson(version) + "\","
                + "\"target_formats\":[\"fbx\"]"
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/openapi/v1/retexture", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var taskId = ExtractString(text, "result")
                         ?? ExtractString(text, "id")
                         ?? ExtractString(text, "task_id");
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("Meshy create task response did not include task id: " + text);
            }

            return taskId;
        }

        private async Task<string> SubmitMultiImageTo3DTaskAsync(
            string[] imageDataUris,
            bool shouldTexture,
            string textureImageUrl,
            bool enablePbr,
            bool hdTexture,
            string modelVersion,
            CancellationToken cancellationToken)
        {
            var version = NormalizeAiModel(modelVersion);
            var imageUrlsJson = string.Join(",", imageDataUris.Select(uri => "\"" + EscapeJson(uri) + "\""));
            var payload =
                "{"
                + "\"image_urls\":[" + imageUrlsJson + "],"
                + "\"ai_model\":\"" + EscapeJson(version) + "\","
                + "\"should_texture\":" + BoolJson(shouldTexture) + ","
                + (shouldTexture ? BuildOptionalStringJson("texture_image_url", textureImageUrl) : string.Empty)
                + "\"enable_pbr\":" + BoolJson(enablePbr) + ","
                + "\"hd_texture\":" + BoolJson(hdTexture) + ","
                + "\"target_formats\":[\"fbx\"]"
                + "}";

            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var response = await httpClient.PostAsync(BaseUrl + "/openapi/v1/multi-image-to-3d", content, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            EnsureSuccess(response, text);

            var taskId = ExtractString(text, "result")
                         ?? ExtractString(text, "id")
                         ?? ExtractString(text, "task_id");
            if (string.IsNullOrWhiteSpace(taskId))
            {
                throw new InvalidOperationException("Meshy multi-image create task response did not include task id: " + text);
            }

            return taskId;
        }

        private async Task<string> PollTaskAsync(
            string taskId,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            return await PollTaskAsync("retexture", taskId, pollSeconds, timeoutMinutes, progress, cancellationToken);
        }

        private async Task<string> PollTaskAsync(
            string endpoint,
            string taskId,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            while (DateTime.UtcNow < deadline)
            {
                using var response = await httpClient.GetAsync(BaseUrl + "/openapi/v1/" + endpoint + "/" + Uri.EscapeDataString(taskId), cancellationToken);
                var text = await response.Content.ReadAsStringAsync();
                EnsureSuccess(response, text);

                var status = ExtractString(text, "status") ?? "unknown";
                progress?.Report("Meshy status: " + status);

                if (IsSuccess(status))
                {
                    return text;
                }

                if (IsTerminalFailure(status))
                {
                    throw new InvalidOperationException("Meshy retexture task failed: " + text);
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException("Meshy retexture task polling timed out.");
        }

        private async Task DownloadFileAsync(string url, string destinationPath, string label, IProgress<string> progress, CancellationToken cancellationToken)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(destinationPath));
            progress?.Report("开始下载" + label + "...");
            using var response = await downloadHttpClient.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                var bytes = await response.Content.ReadAsByteArrayAsync();
                var text = Encoding.UTF8.GetString(bytes, 0, Math.Min(bytes.Length, 500));
                throw new HttpRequestException($"Download failed ({(int)response.StatusCode}): {text}");
            }

            using var source = await response.Content.ReadAsStreamAsync();
            using var destination = new FileStream(destinationPath, FileMode.Create, FileAccess.Write, FileShare.None);
            await source.CopyToAsync(destination, 81920, cancellationToken);
            progress?.Report(label + "下载完成");
        }

        private static async Task<string> BuildFileDataUriAsync(string path, CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
            {
                throw new FileNotFoundException("File not found.", path);
            }

            var bytes = await ReadAllBytesAsync(path, cancellationToken);
            return "data:" + GetContentType(path) + ";base64," + Convert.ToBase64String(bytes);
        }

        private static void WriteTaskResponseFiles(string taskFolder, string json)
        {
            Directory.CreateDirectory(taskFolder);
            var response = new TripoTaskResponse
            {
                data = new TripoTaskData
                {
                    task_id = ExtractString(json, "id") ?? ExtractString(json, "result") ?? ExtractString(json, "task_id"),
                    status = ExtractString(json, "status") ?? "success"
                },
                raw_json = json ?? string.Empty
            };
            File.WriteAllText(Path.Combine(taskFolder, "final-task-response.json"), JsonUtility.ToJson(response, true), Encoding.UTF8);
            File.WriteAllText(Path.Combine(taskFolder, "final-task-response-raw.json"), json ?? string.Empty, Encoding.UTF8);
        }

        private async Task DownloadTextureFilesAsync(string json, string taskFolder, IProgress<string> progress, CancellationToken cancellationToken)
        {
            var textureUrls = ExtractTextureUrls(json);
            for (var i = 0; i < textureUrls.Count; i++)
            {
                var url = textureUrls[i];
                var extension = GuessImageExtensionFromUrl(url, "png");
                var name = GuessTextureName(url, i, extension);
                await DownloadFileAsync(url, Path.Combine(taskFolder, name), "Meshy texture " + (i + 1), progress, cancellationToken);
            }
        }

        private static System.Collections.Generic.List<string> ExtractTextureUrls(string json)
        {
            var urls = new System.Collections.Generic.List<string>();
            if (string.IsNullOrWhiteSpace(json))
            {
                return urls;
            }

            foreach (Match match in Regex.Matches(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(png|jpg|jpeg|webp)[^\\\"\\s]*", RegexOptions.IgnoreCase))
            {
                var value = match.Value.Replace("\\/", "/");
                if (!urls.Contains(value))
                {
                    urls.Add(value);
                }
            }

            return urls;
        }

        private static string ExtractModelUrl(string json, string preferredExtension)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return string.Empty;
            }

            var preferred = (preferredExtension ?? string.Empty).Trim().ToLowerInvariant();
            if (!string.IsNullOrWhiteSpace(preferred))
            {
                var preferredUrl = ExtractString(json, preferred);
                if (!string.IsNullOrWhiteSpace(preferredUrl) && IsModelExtension(GuessExtensionFromUrl(preferredUrl, string.Empty)))
                {
                    return preferredUrl;
                }
            }

            var fields = new[] { "model_url", "modelUrl", "model", "result" };
            foreach (var field in fields)
            {
                var value = ExtractString(json, field);
                if (!string.IsNullOrWhiteSpace(value) && IsModelExtension(GuessExtensionFromUrl(value, string.Empty)))
                {
                    return value;
                }
            }

            var match = Regex.Match(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(fbx|glb|obj|gltf|usdz|stl|3mf)[^\\\"\\s]*", RegexOptions.IgnoreCase);
            return match.Success ? match.Value.Replace("\\/", "/") : string.Empty;
        }

        private static string ExtractString(string json, string field)
        {
            if (string.IsNullOrWhiteSpace(json) || string.IsNullOrWhiteSpace(field))
            {
                return string.Empty;
            }

            var match = Regex.Match(json, "\\\"" + Regex.Escape(field) + "\\\"\\s*:\\s*\\\"(?<value>(?:\\\\.|[^\\\"])*)\\\"", RegexOptions.IgnoreCase);
            return match.Success ? UnescapeJson(match.Groups["value"].Value) : string.Empty;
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

        private static void EnsureSuccess(HttpResponseMessage response, string body)
        {
            if (!response.IsSuccessStatusCode)
            {
                if (response.StatusCode == HttpStatusCode.Unauthorized)
                {
                    throw new HttpRequestException("Meshy 鉴权失败：API Key 无效或已失效，请检查顶部 Meshy Key 是否填错、包含多余空格/换行，或是否使用了非 Meshy 官方 API Key。");
                }

                throw new HttpRequestException($"HTTP {(int)response.StatusCode}: {body}");
            }
        }

        private static string BuildOptionalStringJson(string field, string value)
        {
            return string.IsNullOrWhiteSpace(value)
                ? string.Empty
                : "\"" + EscapeJson(field) + "\":\"" + EscapeJson(value) + "\",";
        }

        private static string GetContentType(string filePath)
        {
            var extension = Path.GetExtension(filePath).ToLowerInvariant();
            return extension switch
            {
                ".jpg" => "image/jpeg",
                ".jpeg" => "image/jpeg",
                ".png" => "image/png",
                ".webp" => "image/webp",
                ".glb" => "application/octet-stream",
                ".gltf" => "application/octet-stream",
                ".obj" => "application/octet-stream",
                ".stl" => "application/octet-stream",
                ".fbx" => "application/octet-stream",
                ".3mf" => "application/octet-stream",
                ".usdz" => "application/octet-stream",
                _ => "application/octet-stream"
            };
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

        private static string GuessExtensionFromUrl(string url, string fallback)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return fallback;
            }

            var clean = url.Split('?')[0].ToLowerInvariant();
            foreach (var extension in new[] { "fbx", "glb", "obj", "gltf", "usdz", "stl", "3mf" })
            {
                if (clean.EndsWith("." + extension))
                {
                    return extension;
                }
            }

            return fallback;
        }

        private static string GuessImageExtensionFromUrl(string url, string fallback)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                return fallback;
            }

            var clean = url.Split('?')[0].ToLowerInvariant();
            foreach (var extension in new[] { "png", "jpg", "jpeg", "webp" })
            {
                if (clean.EndsWith("." + extension))
                {
                    return extension;
                }
            }

            return fallback;
        }

        private static string GuessTextureName(string url, int index, string extension)
        {
            var clean = (url ?? string.Empty).Split('?')[0].Replace("\\", "/");
            var fileName = Path.GetFileName(clean);
            if (!string.IsNullOrWhiteSpace(fileName) && fileName.IndexOfAny(Path.GetInvalidFileNameChars()) < 0)
            {
                return fileName;
            }

            return "texture_" + index + "." + (string.IsNullOrWhiteSpace(extension) ? "png" : extension);
        }

        private static bool IsModelExtension(string extension)
        {
            return extension == "fbx" || extension == "glb" || extension == "obj" || extension == "gltf" || extension == "usdz" || extension == "stl" || extension == "3mf";
        }

        private static bool IsSuccess(string status)
        {
            return string.Equals(status, "SUCCEEDED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "SUCCESS", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "COMPLETED", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsTerminalFailure(string status)
        {
            return string.Equals(status, "FAILED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "ERROR", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "EXPIRED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "CANCELED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "CANCELLED", StringComparison.OrdinalIgnoreCase);
        }

        private static string NormalizeAiModel(string modelVersion)
        {
            var value = string.IsNullOrWhiteSpace(modelVersion) ? "meshy-6" : modelVersion.Trim();
            if (string.Equals(value, "meshy-6-latest", StringComparison.OrdinalIgnoreCase)
                || string.Equals(value, "meshy-6-retexture", StringComparison.OrdinalIgnoreCase))
            {
                return "meshy-6";
            }

            return value;
        }

        private static string BoolJson(bool value)
        {
            return value ? "true" : "false";
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string UnescapeJson(string value)
        {
            return Regex.Unescape(value ?? string.Empty);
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
            downloadHttpClient?.Dispose();
        }
    }
}


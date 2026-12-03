using System;
using System.IO;
using System.Linq;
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
    internal sealed class HybridHunyuanUvClient : IDisposable
    {
        private const string Endpoint = "https://ai3d.tencentcloudapi.com";
        private const string Host = "ai3d.tencentcloudapi.com";
        private const string Service = "ai3d";
        private const string Version = "2025-05-13";
        private const string Region = "ap-guangzhou";
        private const string CamEndpoint = "https://cam.tencentcloudapi.com";
        private const string CamHost = "cam.tencentcloudapi.com";
        private const string CamService = "cam";
        private const string CamVersion = "2019-01-16";
        private readonly HttpClient httpClient;
        private readonly HttpClient downloadHttpClient;
        private readonly HybridAssetDownloader assetDownloader;
        private readonly string secretId;
        private readonly string secretKey;
        private string cosBucket;
        private string cosRegion;
        private string cosPrefix;

        public HybridHunyuanUvClient(
            string secretId,
            string secretKey,
            bool proxyEnabled,
            string proxyUrl,
            string cosBucket = "",
            string cosRegion = "",
            string cosPrefix = "")
        {
            if (string.IsNullOrWhiteSpace(secretId) || string.IsNullOrWhiteSpace(secretKey))
            {
                throw new ArgumentException("Tencent Cloud SecretId / SecretKey is empty.");
            }

            this.secretId = secretId.Trim();
            this.secretKey = secretKey.Trim();
            this.cosBucket = (cosBucket ?? string.Empty).Trim();
            this.cosRegion = string.IsNullOrWhiteSpace(cosRegion) ? "ap-guangzhou" : cosRegion.Trim();
            this.cosPrefix = string.IsNullOrWhiteSpace(cosPrefix) ? "hybrid-hunyuan-uv" : cosPrefix.Trim().Trim('/');
            httpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl)) { Timeout = TimeSpan.FromSeconds(120) };
            downloadHttpClient = new HttpClient(CreateHandler(proxyEnabled, proxyUrl)) { Timeout = TimeSpan.FromMinutes(20) };
            assetDownloader = new HybridAssetDownloader(proxyEnabled, proxyUrl);
        }

        public async Task<HunyuanGenerationResult> UvUnwrapModelUrlAsync(
            string modelUrl,
            string inputModelPath,
            string outputFolder,
            string preferredFormat,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(modelUrl) && string.IsNullOrWhiteSpace(inputModelPath))
            {
                throw new ArgumentException("Model url is empty.");
            }

            Directory.CreateDirectory(outputFolder);
            if (!string.IsNullOrWhiteSpace(inputModelPath))
            {
                if (!File.Exists(inputModelPath))
                {
                    throw new FileNotFoundException("Hunyuan UV input model file not found.", inputModelPath);
                }

                if (string.IsNullOrWhiteSpace(modelUrl))
                {
                    progress?.Report("上传混元 UV 输入模型到腾讯 COS...");
                    modelUrl = await UploadModelToCosAsync(inputModelPath, progress, cancellationToken);
                }
            }

            progress?.Report("提交混元 UV 任务...");
            var submitText = await PostTencentCloudAsync("SubmitHunyuanTo3DUVJob", BuildUvPayload(modelUrl), cancellationToken);
            var submitted = JsonUtility.FromJson<HunyuanSubmitResponse>(submitText);
            ThrowTencentCloudErrorIfAny(submitted?.Response?.Error, submitText);
            var jobId = submitted?.Response?.JobId ?? submitted?.JobId ?? submitted?.job_id;
            if (string.IsNullOrWhiteSpace(jobId))
            {
                throw new InvalidOperationException("混元 UV 任务没有返回 JobId: " + submitText);
            }

            HybridCloudTaskRegistry.RecordTask("混元 UV", "Hunyuan", jobId);
            var resultUrl = await PollUvJobAsync(jobId, preferredFormat, pollSeconds, timeoutMinutes, progress, cancellationToken);
            var taskFolder = Path.Combine(outputFolder, "uv_" + jobId);
            Directory.CreateDirectory(taskFolder);
            var extension = GuessExtensionFromUrl(resultUrl, NormalizeFormat(preferredFormat).ToLowerInvariant());
            var modelPath = Path.Combine(taskFolder, "uv_model." + extension);
            await DownloadFileAsync(resultUrl, modelPath, "UV 模型", progress, cancellationToken);

            return new HunyuanGenerationResult
            {
                JobId = jobId,
                ModelPath = modelPath,
                ModelUrl = resultUrl
            };
        }

        public async Task<HunyuanGenerationResult> RedownloadUvJobAsync(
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
            progress?.Report("查询混元 UV 任务: " + jobId.Trim());
            var resultUrl = await PollUvJobAsync(jobId.Trim(), preferredFormat, pollSeconds, timeoutMinutes, progress, cancellationToken);
            var taskFolder = Path.Combine(outputFolder, "uv_" + jobId.Trim());
            Directory.CreateDirectory(taskFolder);
            var extension = GuessExtensionFromUrl(resultUrl, NormalizeFormat(preferredFormat).ToLowerInvariant());
            var modelPath = Path.Combine(taskFolder, "uv_model." + extension);
            await DownloadFileAsync(resultUrl, modelPath, "UV 模型", progress, cancellationToken);

            return new HunyuanGenerationResult
            {
                JobId = jobId.Trim(),
                ModelPath = modelPath,
                ModelUrl = resultUrl
            };
        }

        private async Task<string> PollUvJobAsync(
            string jobId,
            string preferredFormat,
            int pollSeconds,
            int timeoutMinutes,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var deadline = DateTime.UtcNow.AddMinutes(timeoutMinutes);
            var pollStart = DateTime.UtcNow;
            var pollCount = 0;
            while (DateTime.UtcNow < deadline)
            {
                var queryText = await PostTencentCloudAsync("DescribeHunyuanTo3DUVJob", "{\"JobId\":\"" + EscapeJson(jobId) + "\"}", cancellationToken);
                var response = JsonUtility.FromJson<HunyuanQueryResponse>(queryText);
                ThrowTencentCloudErrorIfAny(response?.Response?.Error, queryText);
                var status = response?.Response?.Status ?? response?.Status ?? "unknown";
                pollCount++;
                var elapsed = DateTime.UtcNow - pollStart;
                var remaining = deadline - DateTime.UtcNow;
                progress?.Report($"POLL|混元 UV 展开中|{status}|{pollCount}|{elapsed.TotalSeconds:0}|{Math.Max(0, remaining.TotalSeconds):0}");

                if (IsDoneStatus(status))
                {
                    var url = GetModelUrl(response, preferredFormat);
                    if (string.IsNullOrWhiteSpace(url))
                    {
                        url = FindAnyModelUrl(queryText);
                    }

                    if (string.IsNullOrWhiteSpace(url))
                    {
                        throw new InvalidOperationException("混元 UV 完成但没有模型 URL。请确认任务 ID 是混元 UV 的 JobId；如果填的是混元 3D 生成目录 ID，请在云端任务找回里选择“混元 3D 生成”。");
                    }

                    return url;
                }

                if (IsFailedStatus(status))
                {
                    throw new InvalidOperationException("混元 UV 失败: " + queryText);
                }

                await Task.Delay(TimeSpan.FromSeconds(Math.Max(3, pollSeconds)), cancellationToken);
            }

            throw new TimeoutException("混元 UV 任务轮询超时。");
        }

        private async Task<string> PostTencentCloudAsync(string action, string payload, CancellationToken cancellationToken)
        {
            return await PostTencentCloudApiAsync(Endpoint, Host, Service, Version, Region, action, payload, cancellationToken);
        }

        private async Task<string> PostTencentCloudApiAsync(
            string endpoint,
            string host,
            string service,
            string version,
            string region,
            string action,
            string payload,
            CancellationToken cancellationToken)
        {
            var timestamp = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var date = DateTimeOffset.FromUnixTimeSeconds(timestamp).UtcDateTime.ToString("yyyy-MM-dd");
            var hashedPayload = Sha256Hex(payload);
            var canonicalHeaders = "content-type:application/json; charset=utf-8\nhost:" + host + "\nx-tc-action:" + action.ToLowerInvariant() + "\n";
            var signedHeaders = "content-type;host;x-tc-action";
            var canonicalRequest = "POST\n/\n\n" + canonicalHeaders + "\n" + signedHeaders + "\n" + hashedPayload;
            var credentialScope = date + "/" + service + "/tc3_request";
            var stringToSign = "TC3-HMAC-SHA256\n" + timestamp + "\n" + credentialScope + "\n" + Sha256Hex(canonicalRequest);
            var secretDate = HmacSha256(Encoding.UTF8.GetBytes("TC3" + secretKey), date);
            var secretService = HmacSha256(secretDate, service);
            var secretSigning = HmacSha256(secretService, "tc3_request");
            var signature = BytesToHex(HmacSha256(secretSigning, stringToSign));
            var authorization = "TC3-HMAC-SHA256 Credential=" + secretId + "/" + credentialScope + ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;

            using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
            request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            request.Headers.TryAddWithoutValidation("Authorization", authorization);
            request.Headers.Host = host;
            request.Headers.TryAddWithoutValidation("X-TC-Action", action);
            request.Headers.TryAddWithoutValidation("X-TC-Timestamp", timestamp.ToString());
            request.Headers.TryAddWithoutValidation("X-TC-Version", version);
            if (!string.IsNullOrWhiteSpace(region))
            {
                request.Headers.TryAddWithoutValidation("X-TC-Region", region);
            }

            using var response = await httpClient.SendAsync(request, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException($"HTTP {(int)response.StatusCode}: {text}");
            }

            return text;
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

        private static string GetTempDownloadPath(string destinationPath)
        {
            var folder = Path.Combine(Directory.GetCurrentDirectory(), "Library", "TripoSmartMeshDownloads");
            Directory.CreateDirectory(folder);
            return Path.Combine(folder, Path.GetFileName(destinationPath) + "." + Guid.NewGuid().ToString("N") + ".download");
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

        private async Task<string> UploadModelToCosAsync(string filePath, IProgress<string> progress, CancellationToken cancellationToken)
        {
            await EnsureCosBucketAsync(progress, cancellationToken);

            var objectKey = BuildCosObjectKey(filePath);
            var host = cosBucket + ".cos." + cosRegion + ".myqcloud.com";
            var encodedObjectKey = EncodeCosPath(objectKey);
            var url = "https://" + host + "/" + encodedObjectKey;
            var bytes = await ReadAllBytesAsync(filePath, cancellationToken);
            using var request = new HttpRequestMessage(HttpMethod.Put, url);
            request.Headers.Host = host;
            request.Content = new ByteArrayContent(bytes);
            request.Content.Headers.TryAddWithoutValidation("Content-Type", "application/octet-stream");
            request.Headers.TryAddWithoutValidation("Authorization", BuildCosAuthorization(
                "put",
                encodedObjectKey,
                string.Empty,
                new[] { ("host", host.ToLowerInvariant()) },
                Array.Empty<(string, string)>()));

            using var response = await httpClient.SendAsync(request, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException($"腾讯 COS 上传失败 HTTP {(int)response.StatusCode}: {text}");
            }

            progress?.Report("混元 UV 输入模型已上传到腾讯 COS。");
            return url + "?sign=" + Uri.EscapeDataString(BuildCosAuthorization(
                "get",
                encodedObjectKey,
                string.Empty,
                new[] { ("host", host.ToLowerInvariant()) },
                Array.Empty<(string, string)>()));
        }

        private async Task EnsureCosBucketAsync(IProgress<string> progress, CancellationToken cancellationToken)
        {
            if (!string.IsNullOrWhiteSpace(cosBucket))
            {
                return;
            }

            progress?.Report("准备混元 UV 临时模型存储...");
            var appId = await GetUserAppIdAsync(cancellationToken);
            if (string.IsNullOrWhiteSpace(appId))
            {
                throw new InvalidOperationException("无法自动获取腾讯云 AppId，不能创建混元 UV 临时模型存储。");
            }

            cosBucket = "hybrid-hunyuan-uv-" + appId;
            var host = cosBucket + ".cos." + cosRegion + ".myqcloud.com";
            using var request = new HttpRequestMessage(HttpMethod.Put, "https://" + host + "/");
            var date = DateTime.UtcNow.ToString("r");
            request.Headers.Host = host;
            request.Headers.TryAddWithoutValidation("Date", date);
            request.Headers.TryAddWithoutValidation("x-cos-acl", "private");
            request.Content = new ByteArrayContent(Array.Empty<byte>());
            request.Content.Headers.ContentLength = 0;
            request.Headers.TryAddWithoutValidation("Authorization", BuildCosAuthorization(
                "put",
                string.Empty,
                string.Empty,
                new[] { ("date", date), ("host", host.ToLowerInvariant()), ("x-cos-acl", "private") },
                Array.Empty<(string, string)>()));
            using var response = await httpClient.SendAsync(request, cancellationToken);
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode && response.StatusCode != HttpStatusCode.Conflict)
            {
                if (response.StatusCode == HttpStatusCode.Forbidden && text.IndexOf("AccessDenied", StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    throw new UnauthorizedAccessException("腾讯 COS 临时存储准备失败：当前 SecretId / SecretKey 没有创建或访问 COS Bucket 的权限。混元 UV 本地模型需要先上传为腾讯云可读取的临时 URL，请给密钥增加 cos:PutBucket / cos:PutObject / cos:GetObject 权限，或使用已有云端模型 URL。");
                }

                throw new HttpRequestException($"腾讯 COS 临时 Bucket 准备失败 HTTP {(int)response.StatusCode}: {text}");
            }

            progress?.Report("混元 UV 临时模型存储已准备。");
        }

        private async Task<string> GetUserAppIdAsync(CancellationToken cancellationToken)
        {
            var text = await PostTencentCloudApiAsync(
                CamEndpoint,
                CamHost,
                CamService,
                CamVersion,
                string.Empty,
                "GetUserAppId",
                "{}",
                cancellationToken);
            var match = Regex.Match(text, "\\\"AppId\\\"\\s*:\\s*\\\"?(?<value>\\d+)\\\"?", RegexOptions.IgnoreCase);
            if (match.Success)
            {
                return match.Groups["value"].Value;
            }

            match = Regex.Match(text, "\\\"OwnerUin\\\"\\s*:\\s*\\\"?(?<value>\\d+)\\\"?", RegexOptions.IgnoreCase);
            return match.Success ? match.Groups["value"].Value : string.Empty;
        }

        private string BuildCosObjectKey(string filePath)
        {
            var extension = Path.GetExtension(filePath).ToLowerInvariant();
            if (!IsSupportedModelExtension(extension))
            {
                throw new InvalidOperationException("混元 UV 仅支持 FBX / OBJ / GLB 模型。");
            }

            var fileName = Path.GetFileNameWithoutExtension(filePath);
            var safeName = Regex.Replace(fileName ?? "model", "[^a-zA-Z0-9._-]+", "_").Trim('_');
            if (string.IsNullOrWhiteSpace(safeName))
            {
                safeName = "model";
            }

            return cosPrefix + "/" + DateTime.UtcNow.ToString("yyyyMMdd_HHmmss") + "_" + safeName + extension;
        }

        private static bool IsSupportedModelExtension(string extension)
        {
            return string.Equals(extension, ".fbx", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(extension, ".obj", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(extension, ".glb", StringComparison.OrdinalIgnoreCase);
        }

        private static string BuildUvPayload(string modelUrl)
        {
            return "{\"File\":" + BuildFileJson(modelUrl) + "}";
        }

        private static string BuildFileJson(string modelUrl)
        {
            return "{\"Type\":\"" + EscapeJson(GuessExtensionFromUrl(modelUrl, "glb").ToUpperInvariant()) + "\",\"Url\":\"" + EscapeJson(modelUrl) + "\"}";
        }

        private static string GetModelUrl(HunyuanQueryResponse response, string preferredFormat)
        {
            var files = response?.Response?.ResultFile3Ds ?? response?.ResultFile3Ds ?? Array.Empty<HunyuanFile3D>();
            var preferredExtension = NormalizeFormat(preferredFormat).ToLowerInvariant();
            foreach (var file in files)
            {
                var url = file?.Url ?? file?.FileUrl;
                if (!string.IsNullOrWhiteSpace(url) && GuessExtensionFromUrl(url, string.Empty).Equals(preferredExtension, StringComparison.OrdinalIgnoreCase))
                {
                    return url;
                }
            }

            foreach (var file in files)
            {
                var url = file?.Url ?? file?.FileUrl;
                if (!string.IsNullOrWhiteSpace(url))
                {
                    return url;
                }
            }

            return string.Empty;
        }

        private static bool IsDoneStatus(string status)
        {
            return string.Equals(status, "DONE", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "SUCCESS", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "SUCCEEDED", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsFailedStatus(string status)
        {
            return string.Equals(status, "FAIL", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "FAILED", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(status, "ERROR", StringComparison.OrdinalIgnoreCase);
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

        private static void ThrowTencentCloudErrorIfAny(HunyuanError error, string rawResponse)
        {
            if (error == null || string.IsNullOrWhiteSpace(error.Code))
            {
                return;
            }

            throw new InvalidOperationException("腾讯云接口错误: " + error.Code + " - " + error.Message + "\n" + rawResponse);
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
            foreach (var extension in new[] { "fbx", "glb", "obj", "gltf", "usdz", "stl", "3mf" })
            {
                if (clean.EndsWith("." + extension))
                {
                    return extension;
                }
            }

            return fallback;
        }

        private static string NormalizeFormat(string format)
        {
            return string.IsNullOrWhiteSpace(format) ? "GLB" : format.Trim().ToUpperInvariant();
        }

        private string BuildCosAuthorization(string method, string host, string objectKey, string query)
        {
            return BuildCosAuthorization(
                method,
                objectKey,
                query,
                new[] { ("host", host.ToLowerInvariant()) },
                Array.Empty<(string, string)>());
        }

        private string BuildCosAuthorization(
            string method,
            string objectKey,
            string query,
            (string Name, string Value)[] headers,
            (string Name, string Value)[] queryParams)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var end = now + 3600;
            var keyTime = now + ";" + end;
            var signKey = HmacSha1Hex(Encoding.UTF8.GetBytes(secretKey), keyTime);
            var headerItems = headers
                .Select(item => (Name: item.Name.ToLowerInvariant(), Value: UrlEncodeCos(item.Value ?? string.Empty)))
                .OrderBy(item => item.Name)
                .ToArray();
            var queryItems = queryParams
                .Select(item => (Name: item.Name.ToLowerInvariant(), Value: UrlEncodeCos(item.Value ?? string.Empty)))
                .OrderBy(item => item.Name)
                .ToArray();
            var headerList = string.Join(";", headerItems.Select(item => item.Name));
            var urlParamList = string.Join(";", queryItems.Select(item => item.Name));
            var httpHeaders = string.Join("&", headerItems.Select(item => item.Name + "=" + item.Value));
            var httpQuery = queryItems.Length > 0
                ? string.Join("&", queryItems.Select(item => item.Name + "=" + item.Value))
                : (query ?? string.Empty);
            var httpString =
                method.ToLowerInvariant() + "\n"
                + "/" + objectKey + "\n"
                + httpQuery + "\n"
                + httpHeaders + "\n";
            var stringToSign =
                "sha1\n"
                + keyTime + "\n"
                + Sha1Hex(httpString) + "\n";
            var signature = HmacSha1Hex(Encoding.UTF8.GetBytes(signKey), stringToSign);
            return "q-sign-algorithm=sha1"
                   + "&q-ak=" + Uri.EscapeDataString(secretId)
                   + "&q-sign-time=" + keyTime
                   + "&q-key-time=" + keyTime
                   + "&q-header-list=" + headerList
                   + "&q-url-param-list=" + urlParamList
                   + "&q-signature=" + signature;
        }

        private static string UrlEncodeCos(string value)
        {
            return Uri.EscapeDataString(value ?? string.Empty);
        }

        private static string EncodeCosPath(string objectKey)
        {
            return string.Join("/", (objectKey ?? string.Empty).Split('/').Select(Uri.EscapeDataString));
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

        private static string Sha256Hex(string text)
        {
            using var sha256 = SHA256.Create();
            return BytesToHex(sha256.ComputeHash(Encoding.UTF8.GetBytes(text)));
        }

        private static string Sha1Hex(string text)
        {
            using var sha1 = SHA1.Create();
            return BytesToHex(sha1.ComputeHash(Encoding.UTF8.GetBytes(text)));
        }

        private static byte[] HmacSha256(byte[] key, string text)
        {
            using var hmac = new HMACSHA256(key);
            return hmac.ComputeHash(Encoding.UTF8.GetBytes(text));
        }

        private static string HmacSha1Hex(byte[] key, string text)
        {
            using var hmac = new HMACSHA1(key);
            return BytesToHex(hmac.ComputeHash(Encoding.UTF8.GetBytes(text)));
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

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        public void Dispose()
        {
            httpClient?.Dispose();
            downloadHttpClient?.Dispose();
        }
    }
}

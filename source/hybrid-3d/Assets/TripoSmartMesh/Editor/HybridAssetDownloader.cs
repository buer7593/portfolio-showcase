using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace TripoSmartMesh.Editor
{
    internal sealed class HybridAssetDownloader
    {
        private const int ParallelDownloadSegments = 6;
        private const int SegmentDownloadRetries = 3;
        private const long MinParallelDownloadBytes = 2L * 1024L * 1024L;
        private const string ExternalCurlPath = "curl.exe";

        private readonly bool proxyEnabled;
        private readonly string proxyUrl;

        public HybridAssetDownloader(bool proxyEnabled, string proxyUrl)
        {
            this.proxyEnabled = proxyEnabled && !string.IsNullOrWhiteSpace(proxyUrl);
            this.proxyUrl = proxyUrl ?? string.Empty;
        }

        public async Task DownloadAsync(
            string url,
            string tempPath,
            string destinationPath,
            string label,
            Action<string, long?, long> validateDownloadedFile,
            Action<string, string> replaceDownloadedFile,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(url))
            {
                throw new ArgumentException("Download url is empty.");
            }

            Directory.CreateDirectory(Path.GetDirectoryName(destinationPath));
            TryDeleteFile(tempPath);

            var directPlan = new DownloadPlan(false, string.Empty, "直连");
            try
            {
                await DownloadWithPlanAsync(url, tempPath, destinationPath, label, directPlan, validateDownloadedFile, replaceDownloadedFile, progress, cancellationToken);
                return;
            }
            catch (Exception ex) when (!(ex is OperationCanceledException) && proxyEnabled)
            {
                TryDeleteFile(tempPath);
                progress?.Report("直连下载失败，切换代理重试" + label + ": " + ex.Message);
                Debug.LogWarning("Hybrid asset direct download failed, retrying with proxy. " + BuildSafeUrlLog(url) + "\n" + ex);
            }

            var proxyPlan = new DownloadPlan(proxyEnabled, proxyUrl, "经代理 " + proxyUrl);
            await DownloadWithPlanAsync(url, tempPath, destinationPath, label, proxyPlan, validateDownloadedFile, replaceDownloadedFile, progress, cancellationToken);
        }

        private async Task DownloadWithPlanAsync(
            string url,
            string tempPath,
            string destinationPath,
            string label,
            DownloadPlan plan,
            Action<string, long?, long> validateDownloadedFile,
            Action<string, string> replaceDownloadedFile,
            IProgress<string> progress,
            CancellationToken cancellationToken)
        {
            var startedAt = DateTime.UtcNow;
            progress?.Report("开始下载" + label + "...（" + plan.Label + "）");
            Debug.Log("Hybrid asset download " + label + " from " + BuildSafeUrlLog(url) + " (" + plan.Label + ")");

            long? expectedBytes = null;
            try
            {
                if (await TryDownloadFileWithExternalCurlAsync(url, tempPath, label, plan, progress, cancellationToken))
                {
                    expectedBytes = new FileInfo(tempPath).Length;
                }
                else if (await TryDownloadFileInSegmentsAsync(url, tempPath, label, plan, progress, cancellationToken))
                {
                    expectedBytes = new FileInfo(tempPath).Length;
                }
            }
            catch (Exception ex) when (!(ex is OperationCanceledException))
            {
                TryDeleteFile(tempPath);
                progress?.Report("分段下载失败，切换普通下载: " + ex.Message);
                Debug.LogWarning("Hybrid asset segmented download failed, falling back to single stream. " + BuildSafeUrlLog(url) + "\n" + ex);
            }

            if (!File.Exists(tempPath))
            {
                expectedBytes = await DownloadFileSingleStreamAsync(url, tempPath, label, plan, progress, cancellationToken);
            }

            var actualBytes = File.Exists(tempPath) ? new FileInfo(tempPath).Length : 0L;
            validateDownloadedFile(tempPath, expectedBytes, actualBytes);
            replaceDownloadedFile(tempPath, destinationPath);
            var elapsedSeconds = Math.Max(0.001, (DateTime.UtcNow - startedAt).TotalSeconds);
            var avgSpeedMb = actualBytes / 1024d / 1024d / elapsedSeconds;
            progress?.Report($"{label}下载完成: {FormatBytes(actualBytes)} / {FormatSeconds(elapsedSeconds)} / {avgSpeedMb:0.00} MB/s（{plan.Label}）");
            Debug.Log($"Hybrid asset download completed {label}: {FormatBytes(actualBytes)}, {elapsedSeconds:0.0}s, {avgSpeedMb:0.00} MB/s ({plan.Label})");
        }

        private async Task<bool> TryDownloadFileWithExternalCurlAsync(string url, string tempPath, string label, DownloadPlan plan, IProgress<string> progress, CancellationToken cancellationToken)
        {
            if (!IsCurlAvailable())
            {
                return false;
            }

            var info = await ProbeRangeDownloadAsync(url, plan, cancellationToken);
            if (!info.SupportsRange || info.TotalBytes < MinParallelDownloadBytes)
            {
                Debug.Log($"Hybrid asset range probe {label}: range={info.SupportsRange}, bytes={info.TotalBytes}, plan={plan.Label}");
                return false;
            }

            var segmentCount = Mathf.Clamp((int)Math.Ceiling(info.TotalBytes / (double)MinParallelDownloadBytes), 2, ParallelDownloadSegments);
            var segmentSize = (long)Math.Ceiling(info.TotalBytes / (double)segmentCount);
            var segmentPaths = new string[segmentCount];
            var tasks = new Task[segmentCount];
            progress?.Report($"开始 curl 分段下载{label}: {segmentCount} 段 / {FormatBytes(info.TotalBytes)}（{plan.Label}）");
            Debug.Log($"Hybrid asset curl range download {label}: {segmentCount} segments, {FormatBytes(info.TotalBytes)}, {plan.Label}");

            try
            {
                for (var i = 0; i < segmentCount; i++)
                {
                    var start = segmentSize * i;
                    var end = Math.Min(info.TotalBytes - 1, start + segmentSize - 1);
                    segmentPaths[i] = tempPath + ".curl.part" + i;
                    tasks[i] = DownloadCurlSegmentAsync(url, segmentPaths[i], start, end, plan, cancellationToken);
                }

                var allTasks = Task.WhenAll(tasks);
                var lastProgressReport = DateTime.UtcNow;
                var lastProgressBytes = 0L;
                while (!allTasks.IsCompleted)
                {
                    await Task.Delay(TimeSpan.FromSeconds(1), cancellationToken);
                    var downloadedBytes = SumFileLengths(segmentPaths);
                    ReportDownloadProgress(progress, "curl分段下载" + label, downloadedBytes, info.TotalBytes, ref lastProgressReport, ref lastProgressBytes, plan.Label);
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

        private async Task<bool> TryDownloadFileInSegmentsAsync(string url, string tempPath, string label, DownloadPlan plan, IProgress<string> progress, CancellationToken cancellationToken)
        {
            var info = await ProbeRangeDownloadAsync(url, plan, cancellationToken);
            if (!info.SupportsRange || info.TotalBytes < MinParallelDownloadBytes)
            {
                Debug.Log($"Hybrid asset range probe {label}: range={info.SupportsRange}, bytes={info.TotalBytes}, plan={plan.Label}");
                return false;
            }

            var segmentCount = Mathf.Clamp((int)Math.Ceiling(info.TotalBytes / (double)MinParallelDownloadBytes), 2, ParallelDownloadSegments);
            var segmentSize = (long)Math.Ceiling(info.TotalBytes / (double)segmentCount);
            var segmentPaths = new string[segmentCount];
            var downloadedBytes = 0L;
            var lastProgressReport = DateTime.UtcNow;
            var lastProgressBytes = 0L;
            object progressLock = new object();

            progress?.Report($"开始分段下载{label}: {segmentCount} 段 / {FormatBytes(info.TotalBytes)}（{plan.Label}）");
            Debug.Log($"Hybrid asset range download {label}: {segmentCount} segments, {FormatBytes(info.TotalBytes)}, {plan.Label}");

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
                        plan,
                        () =>
                        {
                            var total = Interlocked.Add(ref downloadedBytes, 0);
                            lock (progressLock)
                            {
                                ReportDownloadProgress(progress, "分段下载" + label, total, info.TotalBytes, ref lastProgressReport, ref lastProgressBytes, plan.Label);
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

        private async Task<long?> DownloadFileSingleStreamAsync(string url, string tempPath, string label, DownloadPlan plan, IProgress<string> progress, CancellationToken cancellationToken)
        {
            using var response = await GetWebResponseAsync(CreateDownloadRequest(url, plan), cancellationToken);
            var totalBytes = response.ContentLength > 0 ? (long?)response.ContentLength : null;
            Debug.Log($"Hybrid asset single stream {label}: bytes={(totalBytes.HasValue ? totalBytes.Value.ToString() : "unknown")}, {plan.Label}");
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
                    ReportDownloadProgress(progress, "下载" + label, downloadedBytes, totalBytes, ref lastProgressReport, ref lastProgressBytes, plan.Label);
                }
            }

            return totalBytes;
        }

        private async Task<RangeDownloadInfo> ProbeRangeDownloadAsync(string url, DownloadPlan plan, CancellationToken cancellationToken)
        {
            using var response = await GetWebResponseAsync(CreateDownloadRequest(url, plan, 0, 0), cancellationToken);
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
            DownloadPlan plan,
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
                    using var response = await GetWebResponseAsync(CreateDownloadRequest(url, plan, start, end), cancellationToken);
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

        private async Task DownloadCurlSegmentAsync(string url, string segmentPath, long start, long end, DownloadPlan plan, CancellationToken cancellationToken)
        {
            var expectedBytes = end - start + 1;
            Exception lastError = null;
            for (var attempt = 1; attempt <= SegmentDownloadRetries; attempt++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                TryDeleteFile(segmentPath);

                try
                {
                    var arguments = BuildCurlArguments(url, segmentPath, start, end, plan);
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

        private HttpWebRequest CreateDownloadRequest(string url, DownloadPlan plan)
        {
            return CreateDownloadRequest(url, plan, null, null);
        }

        private HttpWebRequest CreateDownloadRequest(string url, DownloadPlan plan, long? rangeStart, long? rangeEnd)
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
            if (plan.UseProxy)
            {
                request.Proxy = new WebProxy(plan.ProxyUrl);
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

        private static string BuildCurlArguments(string url, string segmentPath, long start, long end, DownloadPlan plan)
        {
            var builder = new StringBuilder();
            builder.Append("--location --fail --silent --show-error ");
            builder.Append("--retry 2 --retry-delay 1 --connect-timeout 30 --max-time 600 ");
            builder.Append("--header ").Append(QuoteProcessArgument("User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36")).Append(' ');
            builder.Append("--header ").Append(QuoteProcessArgument("Accept: */*")).Append(' ');
            builder.Append("--header ").Append(QuoteProcessArgument("Accept-Encoding: identity")).Append(' ');
            if (plan.UseProxy)
            {
                builder.Append("--proxy ").Append(QuoteProcessArgument(plan.ProxyUrl)).Append(' ');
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
                        // Ignore process cleanup failures during cancellation.
                    }
                });

                while (!process.HasExited)
                {
                    await Task.Delay(200, cancellationToken);
                }

                return process.ExitCode;
            }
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

        private static void ReportDownloadProgress(IProgress<string> progress, string label, long downloadedBytes, long? totalBytes, ref DateTime lastProgressReport, ref long lastProgressBytes, string planLabel)
        {
            if (DateTime.UtcNow - lastProgressReport < TimeSpan.FromSeconds(1))
            {
                return;
            }

            var elapsedSeconds = Math.Max(0.001, (DateTime.UtcNow - lastProgressReport).TotalSeconds);
            var speedMb = (downloadedBytes - lastProgressBytes) / 1024d / 1024d / elapsedSeconds;
            if (totalBytes.HasValue && totalBytes.Value > 0)
            {
                var percent = Mathf.Clamp((float)downloadedBytes / totalBytes.Value * 100f, 0f, 100f);
                progress?.Report($"{label}: {percent:0}% / {FormatBytes(downloadedBytes)}/{FormatBytes(totalBytes.Value)} / {speedMb:0.00} MB/s（{planLabel}）");
            }
            else
            {
                progress?.Report($"{label}: {FormatBytes(downloadedBytes)} / {speedMb:0.00} MB/s（{planLabel}）");
            }

            lastProgressReport = DateTime.UtcNow;
            lastProgressBytes = downloadedBytes;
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

        private static string BuildSafeUrlLog(string url)
        {
            try
            {
                var uri = new Uri(url);
                return uri.Scheme + "://" + uri.Host + uri.AbsolutePath;
            }
            catch
            {
                return "(invalid url)";
            }
        }

        private static string QuoteProcessArgument(string value)
        {
            return "\"" + (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }

        private static string FormatBytes(long bytes)
        {
            if (bytes >= 1024L * 1024L * 1024L)
            {
                return (bytes / 1024d / 1024d / 1024d).ToString("0.00") + " GB";
            }

            if (bytes >= 1024L * 1024L)
            {
                return (bytes / 1024d / 1024d).ToString("0.00") + " MB";
            }

            if (bytes >= 1024L)
            {
                return (bytes / 1024d).ToString("0.00") + " KB";
            }

            return bytes + " B";
        }

        private static string FormatSeconds(double seconds)
        {
            var span = TimeSpan.FromSeconds(Math.Max(0, seconds));
            if (span.TotalHours >= 1)
            {
                return $"{(int)span.TotalHours}小时{span.Minutes}分{span.Seconds}秒";
            }

            if (span.TotalMinutes >= 1)
            {
                return $"{span.Minutes}分{span.Seconds}秒";
            }

            return $"{span.Seconds}秒";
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
                // The next download uses a unique temp path.
            }
        }

        private readonly struct DownloadPlan
        {
            public readonly bool UseProxy;
            public readonly string ProxyUrl;
            public readonly string Label;

            public DownloadPlan(bool useProxy, string proxyUrl, string label)
            {
                UseProxy = useProxy;
                ProxyUrl = proxyUrl ?? string.Empty;
                Label = label;
            }
        }

        private readonly struct RangeDownloadInfo
        {
            public readonly bool SupportsRange;
            public readonly long TotalBytes;

            public RangeDownloadInfo(bool supportsRange, long totalBytes)
            {
                SupportsRange = supportsRange;
                TotalBytes = totalBytes;
            }

            public static RangeDownloadInfo NotSupported()
            {
                return new RangeDownloadInfo(false, 0);
            }
        }
    }
}

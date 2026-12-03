using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal sealed class ReferenceLayoutVisionClient
    {
        private readonly string apiEndpoint;
        private readonly string apiKey;
        private readonly string apiModel;
        private readonly bool proxyEnabled;
        private readonly string proxyUrl;

        public ReferenceLayoutVisionClient(string apiEndpoint, string apiKey, string apiModel, bool proxyEnabled, string proxyUrl)
        {
            this.apiEndpoint = NormalizeChatCompletionsEndpoint(apiEndpoint);
            this.apiKey = (apiKey ?? string.Empty).Trim();
            this.apiModel = string.IsNullOrWhiteSpace(apiModel) ? "gpt-5.5" : apiModel.Trim();
            this.proxyEnabled = proxyEnabled;
            this.proxyUrl = proxyUrl ?? string.Empty;
        }

        public async Task<string> AnalyzeAsync(string imagePath, IEnumerable<string> modelNames, CancellationToken cancellationToken)
        {
            if (string.IsNullOrWhiteSpace(apiKey))
            {
                throw new InvalidOperationException("API 密钥为空。");
            }

            if (string.IsNullOrWhiteSpace(imagePath) || !File.Exists(imagePath))
            {
                throw new FileNotFoundException("参考布局图不存在。", imagePath);
            }

            var prompt = BuildPrompt(modelNames);
            var body = BuildRequestBody(prompt, imagePath);
            using var client = CreateHttpClient();
            using var request = new HttpRequestMessage(HttpMethod.Post, apiEndpoint);
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey);
            request.Content = new StringContent(body, Encoding.UTF8, "application/json");

            using var response = await client.SendAsync(request, cancellationToken);
            var raw = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
            {
                var message = "参考图识别服务失败：" + (int)response.StatusCode + " " + response.ReasonPhrase;
                if (response.StatusCode == HttpStatusCode.Unauthorized)
                {
                    message += "\n请检查 API 端点、布局识别模型、API 密钥是否属于同一服务商。";
                }

                throw new InvalidOperationException(message + "\n" + raw);
            }

            var text = ExtractResponseText(raw);
            var json = ExtractJsonObject(text);
            var parsed = JsonUtility.FromJson<ReferenceLayoutPlacer.ReferenceLayoutResponse>(json);
            if (parsed == null || parsed.objects == null)
            {
                throw new InvalidOperationException("参考图识别服务返回内容不是可解析的布局 JSON。\n" + text);
            }

            return json;
        }

        private HttpClient CreateHttpClient()
        {
            var handler = new HttpClientHandler();
            if (proxyEnabled && !string.IsNullOrWhiteSpace(proxyUrl))
            {
                handler.Proxy = new WebProxy(proxyUrl);
                handler.UseProxy = true;
            }

            return new HttpClient(handler)
            {
                Timeout = TimeSpan.FromMinutes(3)
            };
        }

        private static string BuildPrompt(IEnumerable<string> modelNames)
        {
            var names = (modelNames ?? Enumerable.Empty<string>())
                .Where(name => !string.IsNullOrWhiteSpace(name))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Take(120)
                .ToArray();
            var nameList = names.Length == 0 ? "无" : "- " + string.Join("\n- ", names);
            return
                "你是 Unity 场景摆放助手。请根据参考图识别平面地面上的物体布局，并把每个物体匹配到可用模型列表中的一个模型。\n" +
                "可用模型列表：\n" + nameList + "\n\n" +
                "重要规则：\n" +
                "1. asset_name 必须填写可用模型列表里的完整模型名，不能自己编造。\n" +
                "2. 如果参考图中的物体无法对应任何可用模型，请不要输出这个物体；如果不确定但仍输出，asset_name 留空且 confidence 低于 0.4。\n" +
                "3. 模型名可能是拼音、英文或缩写，请做语义匹配。例如：zhangpeng=帐篷/tent，weizhang=围障/围栏/fence，huopen=火盆/brazier/fire，mutou=木头/log，shuipen=水盆/basin。\n" +
                "4. 草、草丛、地表细碎植被、刷草对象不要输出；这些通常由后续刷草流程处理，除非它们明确出现在可用模型列表中。\n" +
                "5. 同类模型有多个时，可以根据画面中多个实例重复使用同一个 asset_name，或选择最相近的编号。\n\n" +
                "只返回 JSON，不要 markdown，不要解释。格式必须是：\n" +
                "{\"objects\":[{\"name\":\"帐篷\",\"category\":\"tent\",\"asset_name\":\"Models_ZD_HML1_xbxlcyc_zhangpeng01\",\"x\":0.5,\"y\":0.5,\"width\":0.1,\"height\":0.1,\"count\":1,\"yaw\":0,\"confidence\":0.8}]}\n" +
                "字段说明：x/y 是物体中心在图片中的归一化坐标，左上角为 0,0；width/height 是图片归一化尺寸；yaw 是平面朝向角度，无法判断填 0；confidence 为 0 到 1。";
        }

        private string BuildRequestBody(string prompt, string imagePath)
        {
            var dataUrl = "data:" + GetMimeType(imagePath) + ";base64," + Convert.ToBase64String(File.ReadAllBytes(imagePath));
            return
                "{\"model\":\"" + EscapeJson(apiModel) + "\",\"temperature\":0,\"messages\":[{\"role\":\"user\",\"content\":[" +
                "{\"type\":\"text\",\"text\":\"" + EscapeJson(prompt) + "\"}," +
                "{\"type\":\"image_url\",\"image_url\":{\"url\":\"" + dataUrl + "\"}}" +
                "]}]}";
        }

        private static string GetMimeType(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".png":
                    return "image/png";
                case ".webp":
                    return "image/webp";
                default:
                    return "image/jpeg";
            }
        }

        private static string ExtractResponseText(string raw)
        {
            var chatContent = Regex.Match(raw ?? string.Empty, "\"content\"\\s*:\\s*\"(?<text>(?:\\\\.|[^\"])*)\"");
            if (chatContent.Success)
            {
                return UnescapeJsonString(chatContent.Groups["text"].Value);
            }

            foreach (Match match in Regex.Matches(raw ?? string.Empty, "\"text\"\\s*:\\s*\"(?<text>(?:\\\\.|[^\"])*)\""))
            {
                var value = UnescapeJsonString(match.Groups["text"].Value);
                if (value.Contains("\"objects\""))
                {
                    return value;
                }
            }

            var outputText = Regex.Match(raw ?? string.Empty, "\"output_text\"\\s*:\\s*\"(?<text>(?:\\\\.|[^\"])*)\"");
            if (outputText.Success)
            {
                return UnescapeJsonString(outputText.Groups["text"].Value);
            }

            return raw ?? string.Empty;
        }

        private static string NormalizeChatCompletionsEndpoint(string endpoint)
        {
            var value = string.IsNullOrWhiteSpace(endpoint) ? "https://api.example.invalid/" : endpoint.Trim();
            value = value.TrimEnd('/');
            if (value.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase))
            {
                return value;
            }

            if (value.EndsWith("/v1", StringComparison.OrdinalIgnoreCase))
            {
                return value + "/chat/completions";
            }

            return value + "/v1/chat/completions";
        }

        private static string ExtractJsonObject(string text)
        {
            var value = (text ?? string.Empty).Trim();
            value = value.Replace("```json", string.Empty).Replace("```", string.Empty).Trim();
            var start = value.IndexOf('{');
            var end = value.LastIndexOf('}');
            if (start < 0 || end <= start)
            {
                throw new InvalidOperationException("未找到 JSON 对象：" + text);
            }

            return value.Substring(start, end - start + 1);
        }

        private static string EscapeJson(string value)
        {
            return (value ?? string.Empty)
                .Replace("\\", "\\\\")
                .Replace("\"", "\\\"")
                .Replace("\r", "\\r")
                .Replace("\n", "\\n");
        }

        private static string UnescapeJsonString(string value)
        {
            return Regex.Unescape((value ?? string.Empty).Replace("\\/", "/"));
        }
    }
}

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace XxTools.TextureStyleTool.Editor
{
    public sealed class TextureStyleWindow : EditorWindow
    {
        private const string WindowName = "AI贴图风格化工具";
        private const string DefaultComfyUrl = "http://127.0.0.1:8188";
        private const string DefaultCheckpoint = "v1-5-pruned-emaonly-fp16.safetensors";
        private const string DefaultPositive = "hand-painted stylized game texture, preserve original UV layout, preserve material identity, clean color blocks, painterly brush texture, readable surface detail, soft stylized lighting";
        private const string DefaultNegative = "different layout, extra objects, seams, text, watermark, distorted UV, noisy detail, photorealistic clutter, broken texture, artifacts";

        private UnityEngine.Object previewObject;
        private Material sourceMaterial;
        private Texture2D baseColorTexture;
        private Texture2D lastResultTexture;
        private Renderer previewRenderer;
        private int previewMaterialSlot;
        private bool previewApplied;
        private bool running;
        private Vector2 scroll;
        private string status = "就绪";

        private string comfyUrl = DefaultComfyUrl;
        private string checkpointName = DefaultCheckpoint;
        private string positivePrompt = DefaultPositive;
        private string negativePrompt = DefaultNegative;
        private float denoise = 0.32f;
        private float cfg = 5.5f;
        private int steps = 22;
        private int seed = -1;
        private readonly List<PreviewState> previewStates = new List<PreviewState>();

        [MenuItem("Tools/Xx工具箱/材质贴图风格化工具")]
        public static void Open()
        {
            GetWindow<TextureStyleWindow>(WindowName);
        }

        private void OnEnable()
        {
            titleContent = new GUIContent(WindowName);
            comfyUrl = EditorPrefs.GetString("XxTools.TextureStyleTool.ComfyUrl", DefaultComfyUrl);
            checkpointName = EditorPrefs.GetString("XxTools.TextureStyleTool.Checkpoint", DefaultCheckpoint);
            positivePrompt = EditorPrefs.GetString("XxTools.TextureStyleTool.Positive", DefaultPositive);
            negativePrompt = EditorPrefs.GetString("XxTools.TextureStyleTool.Negative", DefaultNegative);
            denoise = EditorPrefs.GetFloat("XxTools.TextureStyleTool.Denoise", 0.32f);
            cfg = EditorPrefs.GetFloat("XxTools.TextureStyleTool.Cfg", 5.5f);
            steps = EditorPrefs.GetInt("XxTools.TextureStyleTool.Steps", 22);
        }

        private void OnDisable()
        {
            SavePrefs();
            ClearPreview();
        }

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField(WindowName, EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("Unity 负责选材质和回写预览，ComfyUI 负责把 BaseColor 做成保形手绘风格化贴图。默认输出新 PNG，不覆盖原贴图、不修改原材质。", MessageType.Info);

            using (new EditorGUI.DisabledScope(running))
            {
                DrawComfySection();
                EditorGUILayout.Space(8);
                DrawInputSection();
                EditorGUILayout.Space(8);
                DrawStyleSection();
                EditorGUILayout.Space(8);
                DrawActionSection();
            }

            if (running)
                EditorGUILayout.HelpBox("ComfyUI 正在处理贴图，请等待任务完成。", MessageType.Info);

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            var style = new GUIStyle(EditorStyles.textArea) { wordWrap = true };
            EditorGUILayout.TextArea(status, style, GUILayout.MinHeight(150));
            EditorGUILayout.EndScrollView();
        }

        private void DrawComfySection()
        {
            EditorGUILayout.LabelField("ComfyUI 本地服务", EditorStyles.boldLabel);
            comfyUrl = EditorGUILayout.TextField("服务地址", comfyUrl);
            checkpointName = EditorGUILayout.TextField("Checkpoint", checkpointName);
            DrawWrappedPath(GetExternalRootPath());

            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("检测服务", GUILayout.Height(28)))
                _ = CheckComfyAsync();
            if (GUILayout.Button("启动 ComfyUI", GUILayout.Height(28)))
                StartComfyUi();
            if (GUILayout.Button("运行安装脚本", GUILayout.Height(28)))
                RunInstaller();
            EditorGUILayout.EndHorizontal();
        }

        private void DrawInputSection()
        {
            EditorGUILayout.LabelField("输入", EditorStyles.boldLabel);
            EditorGUI.BeginChangeCheck();
            previewObject = DrawObjectFieldWithPath("预览对象/Prefab", previewObject, typeof(UnityEngine.Object), true);
            sourceMaterial = (Material)DrawObjectFieldWithPath("原材质", sourceMaterial, typeof(Material), false);
            baseColorTexture = (Texture2D)DrawObjectFieldWithPath("BaseColor", baseColorTexture, typeof(Texture2D), false);
            if (EditorGUI.EndChangeCheck())
            {
                TryFillBaseColorFromMaterial();
                AutoPickPreviewSlot();
            }
        }

        private void DrawStyleSection()
        {
            EditorGUILayout.LabelField("保形手绘参数", EditorStyles.boldLabel);
            positivePrompt = EditorGUILayout.TextField("正向提示词", positivePrompt);
            negativePrompt = EditorGUILayout.TextField("负向提示词", negativePrompt);
            denoise = EditorGUILayout.Slider("风格强度", denoise, 0.15f, 0.65f);
            cfg = EditorGUILayout.Slider("提示词强度", cfg, 2f, 9f);
            steps = EditorGUILayout.IntSlider("采样步数", steps, 8, 40);
            seed = EditorGUILayout.IntField("Seed（-1随机）", seed);
        }

        private void DrawActionSection()
        {
            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("生成 AI 风格化贴图", GUILayout.Height(34)))
                _ = GenerateAsync();
            if (GUILayout.Button("预览结果", GUILayout.Height(34)))
                ApplyResultPreview();
            if (GUILayout.Button("恢复原效果", GUILayout.Height(34)))
                ClearPreviewWithStatus();
            EditorGUILayout.EndHorizontal();

            if (lastResultTexture != null)
            {
                EditorGUILayout.Space(6);
                EditorGUILayout.ObjectField("最近结果", lastResultTexture, typeof(Texture2D), false);
            }
        }

        private async Task CheckComfyAsync()
        {
            SavePrefs();
            status = "正在检测 ComfyUI...\n";
            Repaint();
            try
            {
                using (var client = NewHttpClient())
                {
                    var text = await client.GetStringAsync(JoinUrl(comfyUrl, "/system_stats"));
                    status += "ComfyUI 已连接。\n" + TrimForStatus(text, 1200);
                }
            }
            catch (Exception ex)
            {
                status += "ComfyUI 未连接：" + ex.Message + "\n请先运行安装脚本并启动 ComfyUI。";
            }
            Repaint();
        }

        private async Task GenerateAsync()
        {
            running = true;
            status = "开始 AI 风格化 BaseColor...\n";
            SavePrefs();
            Repaint();

            try
            {
                ValidateInputs();
                var texturePath = ResolveAssetFullPath(baseColorTexture);
                var outputPath = ResolveOutputPath(baseColorTexture);
                using (var client = NewHttpClient())
                {
                    var uploadedName = await UploadImageAsync(client, texturePath);
                    status += "已上传输入贴图：" + uploadedName + "\n";
                    Repaint();

                    var promptId = await QueuePromptAsync(client, uploadedName);
                    status += "ComfyUI 任务已提交：" + promptId + "\n";
                    Repaint();

                    var outputInfo = await WaitForOutputAsync(client, promptId);
                    status += "ComfyUI 已生成：" + outputInfo.FileName + "\n";
                    Repaint();

                    await DownloadOutputAsync(client, outputInfo, outputPath);
                    AssetDatabase.ImportAsset(ToAssetPath(outputPath), ImportAssetOptions.ForceUpdate);
                    lastResultTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(ToAssetPath(outputPath));
                    Selection.activeObject = lastResultTexture;
                    status += "已导入 Unity：" + outputPath + "\n";
                }
            }
            catch (Exception ex)
            {
                status += "生成失败：\n" + ex.Message;
            }
            finally
            {
                running = false;
                Repaint();
            }
        }

        private void StartComfyUi()
        {
            var scriptPath = GetStartScriptPath();
            if (!File.Exists(scriptPath))
            {
                status += "\n找不到启动脚本：" + scriptPath + "\n请先运行安装脚本。";
                return;
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -ExecutionPolicy Bypass -File " + Quote(scriptPath),
                UseShellExecute = false,
                CreateNoWindow = false,
                WorkingDirectory = Path.GetDirectoryName(scriptPath)
            });
            status += "\n已请求启动 ComfyUI，请等待浏览器/控制台服务就绪后点击“检测服务”。";
        }

        private void RunInstaller()
        {
            var scriptPath = GetInstallerScriptPath();
            if (!File.Exists(scriptPath))
            {
                status += "\n找不到安装脚本：" + scriptPath;
                return;
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -ExecutionPolicy Bypass -File " + Quote(scriptPath),
                UseShellExecute = false,
                CreateNoWindow = false,
                WorkingDirectory = Path.GetDirectoryName(scriptPath)
            });
            status += "\n已打开安装脚本窗口。安装 ComfyUI 和模型可能需要较长时间。";
        }

        private async Task<string> UploadImageAsync(HttpClient client, string texturePath)
        {
            using (var form = new MultipartFormDataContent())
            {
                var bytes = File.ReadAllBytes(texturePath);
                var content = new ByteArrayContent(bytes);
                content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(GuessMime(texturePath));
                form.Add(content, "image", Path.GetFileName(texturePath));
                form.Add(new StringContent("input"), "type");
                form.Add(new StringContent("true"), "overwrite");

                var response = await client.PostAsync(JoinUrl(comfyUrl, "/upload/image"), form);
                var text = await response.Content.ReadAsStringAsync();
                if (!response.IsSuccessStatusCode)
                    throw new InvalidOperationException("上传失败：" + response.StatusCode + "\n" + text);

                return ExtractJsonString(text, "name") ?? Path.GetFileName(texturePath);
            }
        }

        private async Task<string> QueuePromptAsync(HttpClient client, string uploadedName)
        {
            var payload = BuildPromptPayload(uploadedName);
            var response = await client.PostAsync(JoinUrl(comfyUrl, "/prompt"), new StringContent(payload, Encoding.UTF8, "application/json"));
            var text = await response.Content.ReadAsStringAsync();
            if (!response.IsSuccessStatusCode)
                throw new InvalidOperationException("提交任务失败：" + response.StatusCode + "\n" + text);

            var promptId = ExtractJsonString(text, "prompt_id");
            if (string.IsNullOrEmpty(promptId))
                throw new InvalidOperationException("ComfyUI 未返回 prompt_id：\n" + text);
            return promptId;
        }

        private async Task<ComfyOutputInfo> WaitForOutputAsync(HttpClient client, string promptId)
        {
            var historyUrl = JoinUrl(comfyUrl, "/history/" + promptId);
            var started = DateTime.UtcNow;
            while ((DateTime.UtcNow - started).TotalMinutes < 20)
            {
                await Task.Delay(1500);
                var text = await client.GetStringAsync(historyUrl);
                var output = TryExtractOutput(text);
                if (!string.IsNullOrEmpty(output.FileName))
                    return output;
                status = "等待 ComfyUI 生成中...\n任务：" + promptId + "\n已等待 " + Mathf.RoundToInt((float)(DateTime.UtcNow - started).TotalSeconds) + " 秒";
                Repaint();
            }
            throw new TimeoutException("等待 ComfyUI 输出超时。");
        }

        private async Task DownloadOutputAsync(HttpClient client, ComfyOutputInfo outputInfo, string outputPath)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(outputPath) ?? Application.dataPath);
            var url = JoinUrl(comfyUrl, "/view?filename=" + Uri.EscapeDataString(outputInfo.FileName)
                + "&subfolder=" + Uri.EscapeDataString(outputInfo.Subfolder ?? "")
                + "&type=" + Uri.EscapeDataString(string.IsNullOrEmpty(outputInfo.Type) ? "output" : outputInfo.Type));
            var bytes = await client.GetByteArrayAsync(url);
            File.WriteAllBytes(outputPath, bytes);
        }

        private string BuildPromptPayload(string uploadedName)
        {
            var actualSeed = seed < 0 ? UnityEngine.Random.Range(1, int.MaxValue) : seed;
            var prefix = "AIStylized_" + SanitizeName(sourceMaterial != null ? sourceMaterial.name : Path.GetFileNameWithoutExtension(uploadedName));
            var prompt = "{"
                + "\"4\":{\"class_type\":\"CheckpointLoaderSimple\",\"inputs\":{\"ckpt_name\":\"" + Json(checkpointName) + "\"}},"
                + "\"11\":{\"class_type\":\"LoadImage\",\"inputs\":{\"image\":\"" + Json(uploadedName) + "\"}},"
                + "\"6\":{\"class_type\":\"CLIPTextEncode\",\"inputs\":{\"text\":\"" + Json(positivePrompt) + "\",\"clip\":[\"4\",1]}},"
                + "\"7\":{\"class_type\":\"CLIPTextEncode\",\"inputs\":{\"text\":\"" + Json(negativePrompt) + "\",\"clip\":[\"4\",1]}},"
                + "\"10\":{\"class_type\":\"VAEEncode\",\"inputs\":{\"pixels\":[\"11\",0],\"vae\":[\"4\",2]}},"
                + "\"3\":{\"class_type\":\"KSampler\",\"inputs\":{\"seed\":" + actualSeed + ",\"steps\":" + steps + ",\"cfg\":" + cfg.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + ",\"sampler_name\":\"euler\",\"scheduler\":\"normal\",\"denoise\":" + denoise.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture) + ",\"model\":[\"4\",0],\"positive\":[\"6\",0],\"negative\":[\"7\",0],\"latent_image\":[\"10\",0]}},"
                + "\"8\":{\"class_type\":\"VAEDecode\",\"inputs\":{\"samples\":[\"3\",0],\"vae\":[\"4\",2]}},"
                + "\"9\":{\"class_type\":\"SaveImage\",\"inputs\":{\"filename_prefix\":\"" + Json(prefix) + "\",\"images\":[\"8\",0]}}"
                + "}";
            return "{\"client_id\":\"" + Guid.NewGuid().ToString("N") + "\",\"prompt\":" + prompt + "}";
        }

        private void ApplyResultPreview()
        {
            if (lastResultTexture == null)
            {
                status += "\n没有可预览的 AI 输出，请先生成。";
                Repaint();
                return;
            }

            try
            {
                ResolvePreviewTargetFromReference();
                ValidatePreviewInputs(lastResultTexture);
                ClearPreview();
                AutoPickPreviewSlot();

                var material = previewRenderer.sharedMaterials[previewMaterialSlot];
                var originalBlock = new MaterialPropertyBlock();
                previewRenderer.GetPropertyBlock(originalBlock, previewMaterialSlot);
                previewStates.Add(new PreviewState(previewRenderer, previewMaterialSlot, originalBlock));

                var previewBlock = new MaterialPropertyBlock();
                previewRenderer.GetPropertyBlock(previewBlock, previewMaterialSlot);
                if (material.HasProperty("_BaseMap"))
                    previewBlock.SetTexture("_BaseMap", lastResultTexture);
                if (material.HasProperty("_MainTex"))
                    previewBlock.SetTexture("_MainTex", lastResultTexture);
                previewRenderer.SetPropertyBlock(previewBlock, previewMaterialSlot);

                previewApplied = true;
                status += "\nAI 贴图预览已应用到：" + previewRenderer.name + " / 材质槽 " + previewMaterialSlot;
                SceneView.RepaintAll();
            }
            catch (Exception ex)
            {
                status += "\n预览失败：\n" + ex.Message;
            }
            Repaint();
        }

        private void ValidateInputs()
        {
            if (sourceMaterial == null)
                throw new InvalidOperationException("请先选择原材质。");
            TryFillBaseColorFromMaterial();
            if (baseColorTexture == null)
                throw new InvalidOperationException("请先选择 BaseColor，或选择包含 _BaseMap/_MainTex 的材质。");
            var assetPath = AssetDatabase.GetAssetPath(baseColorTexture);
            if (string.IsNullOrEmpty(assetPath))
                throw new InvalidOperationException("BaseColor 必须是项目内贴图资产。");
            if (string.IsNullOrWhiteSpace(checkpointName))
                throw new InvalidOperationException("请填写 ComfyUI checkpoint 文件名。");
        }

        private void ResolvePreviewTargetFromReference()
        {
            previewRenderer = null;
            previewMaterialSlot = 0;

            if (previewObject == null)
                throw new InvalidOperationException("请先选择预览对象/Prefab。");

            var sceneObject = previewObject as GameObject;
            if (sceneObject != null && string.IsNullOrEmpty(AssetDatabase.GetAssetPath(sceneObject)))
            {
                previewRenderer = sceneObject.GetComponentInChildren<Renderer>(true);
                AutoPickPreviewSlot();
                return;
            }

            var referenceName = previewObject.name;
            var selected = Selection.activeGameObject;
            if (selected != null && IsSameOrChildName(selected, referenceName))
            {
                previewRenderer = selected.GetComponentInChildren<Renderer>(true);
                AutoPickPreviewSlot();
                return;
            }

            var candidates = UnityEngine.Object.FindObjectsOfType<Renderer>(true);
            foreach (var candidate in candidates)
            {
                if (IsSameOrChildName(candidate.gameObject, referenceName))
                {
                    previewRenderer = candidate;
                    AutoPickPreviewSlot();
                    return;
                }
            }

            throw new InvalidOperationException("没有找到预览对象对应的场景实例。请在场景中选中同名对象后再预览。");
        }

        private void AutoPickPreviewSlot()
        {
            if (previewRenderer == null || sourceMaterial == null)
                return;
            var materials = previewRenderer.sharedMaterials;
            for (var i = 0; i < materials.Length; i++)
            {
                if (materials[i] == sourceMaterial)
                {
                    previewMaterialSlot = i;
                    return;
                }
            }
            previewMaterialSlot = Mathf.Clamp(previewMaterialSlot, 0, Mathf.Max(0, materials.Length - 1));
        }

        private void ValidatePreviewInputs(Texture2D resultTexture)
        {
            if (resultTexture == null)
                throw new InvalidOperationException("AI 输出贴图未导入成功。");
            if (previewRenderer == null)
                throw new InvalidOperationException("没有找到可预览的 Renderer。");
            var materials = previewRenderer.sharedMaterials;
            if (materials == null || materials.Length == 0)
                throw new InvalidOperationException("目标 Renderer 没有材质槽。");
            if (previewMaterialSlot < 0 || previewMaterialSlot >= materials.Length)
                throw new InvalidOperationException("材质槽索引无效。");
            if (materials[previewMaterialSlot] == null)
                throw new InvalidOperationException("目标材质槽为空。");
        }

        private void ClearPreviewWithStatus()
        {
            var count = previewStates.Count;
            ClearPreview();
            status += count > 0 ? "\n已恢复原效果。" : "\n当前没有需要恢复的预览。";
            Repaint();
        }

        private void ClearPreview()
        {
            for (var i = 0; i < previewStates.Count; i++)
            {
                var state = previewStates[i];
                if (state.Renderer == null)
                    continue;
                state.Renderer.SetPropertyBlock(state.PropertyBlock, state.MaterialSlot);
            }
            previewStates.Clear();
            previewApplied = false;
            SceneView.RepaintAll();
        }

        private void TryFillBaseColorFromMaterial()
        {
            if (sourceMaterial == null || baseColorTexture != null)
                return;
            if (sourceMaterial.HasProperty("_BaseMap"))
                baseColorTexture = sourceMaterial.GetTexture("_BaseMap") as Texture2D;
            else if (sourceMaterial.HasProperty("_MainTex"))
                baseColorTexture = sourceMaterial.GetTexture("_MainTex") as Texture2D;
        }

        private void SavePrefs()
        {
            EditorPrefs.SetString("XxTools.TextureStyleTool.ComfyUrl", comfyUrl ?? DefaultComfyUrl);
            EditorPrefs.SetString("XxTools.TextureStyleTool.Checkpoint", checkpointName ?? DefaultCheckpoint);
            EditorPrefs.SetString("XxTools.TextureStyleTool.Positive", positivePrompt ?? DefaultPositive);
            EditorPrefs.SetString("XxTools.TextureStyleTool.Negative", negativePrompt ?? DefaultNegative);
            EditorPrefs.SetFloat("XxTools.TextureStyleTool.Denoise", denoise);
            EditorPrefs.SetFloat("XxTools.TextureStyleTool.Cfg", cfg);
            EditorPrefs.SetInt("XxTools.TextureStyleTool.Steps", steps);
        }

        private static UnityEngine.Object DrawObjectFieldWithPath(string label, UnityEngine.Object value, Type type, bool allowSceneObjects)
        {
            EditorGUILayout.LabelField(label);
            var next = EditorGUILayout.ObjectField(value, type, allowSceneObjects);
            DrawObjectPath(next);
            return next;
        }

        private static void DrawObjectPath(UnityEngine.Object value)
        {
            var path = GetDisplayPath(value);
            if (!string.IsNullOrEmpty(path))
                DrawWrappedPath(path);
        }

        private static void DrawWrappedPath(string path)
        {
            if (!string.IsNullOrEmpty(path))
                EditorGUILayout.LabelField(path, EditorStyles.wordWrappedMiniLabel);
        }

        private static string ResolveOutputPath(Texture2D texture)
        {
            var assetPath = AssetDatabase.GetAssetPath(texture);
            var folder = Path.GetDirectoryName(assetPath)?.Replace("\\", "/");
            if (string.IsNullOrEmpty(folder))
                folder = "Assets";
            if (folder.EndsWith("/Mats", StringComparison.OrdinalIgnoreCase))
                folder = folder.Substring(0, folder.Length - 5) + "/Texs";
            else if (!folder.EndsWith("/Texs", StringComparison.OrdinalIgnoreCase))
            {
                var fullFolder = ToFullPath(folder);
                var sibling = Path.Combine(Path.GetDirectoryName(fullFolder) ?? string.Empty, "Texs");
                if (Directory.Exists(sibling))
                    folder = ToAssetPath(sibling);
            }

            var originalName = Path.GetFileNameWithoutExtension(assetPath);
            return ToFullPath(folder + "/" + originalName + "_AIStylized.png");
        }

        private static string ResolveAssetFullPath(UnityEngine.Object asset)
        {
            var assetPath = AssetDatabase.GetAssetPath(asset);
            if (string.IsNullOrEmpty(assetPath))
                throw new InvalidOperationException("请选择项目内资产。");
            return ToFullPath(assetPath);
        }

        private static string GetDisplayPath(UnityEngine.Object asset)
        {
            if (asset == null)
                return string.Empty;
            var assetPath = AssetDatabase.GetAssetPath(asset);
            if (!string.IsNullOrEmpty(assetPath))
                return assetPath;
            if (asset is GameObject gameObject)
                return GetHierarchyPath(gameObject.transform);
            if (asset is Component component)
                return GetHierarchyPath(component.transform);
            return asset.name;
        }

        private static string GetHierarchyPath(Transform transform)
        {
            if (transform == null)
                return string.Empty;
            var builder = new StringBuilder(transform.name);
            while (transform.parent != null)
            {
                transform = transform.parent;
                builder.Insert(0, transform.name + "/");
            }
            return "Scene: " + builder;
        }

        private static bool IsSameOrChildName(GameObject gameObject, string referenceName)
        {
            if (gameObject == null || string.IsNullOrEmpty(referenceName))
                return false;
            var current = gameObject.transform;
            while (current != null)
            {
                if (string.Equals(current.name, referenceName, StringComparison.OrdinalIgnoreCase))
                    return true;
                current = current.parent;
            }
            return gameObject.name.IndexOf(referenceName, StringComparison.OrdinalIgnoreCase) >= 0
                || referenceName.IndexOf(gameObject.name, StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static HttpClient NewHttpClient()
        {
            return new HttpClient { Timeout = TimeSpan.FromMinutes(20) };
        }

        private static ComfyOutputInfo TryExtractOutput(string historyJson)
        {
            var matches = Regex.Matches(historyJson, "\\{\\s*\"filename\"\\s*:\\s*\"(?<filename>[^\"]+)\"\\s*,\\s*\"subfolder\"\\s*:\\s*\"(?<subfolder>[^\"]*)\"\\s*,\\s*\"type\"\\s*:\\s*\"(?<type>[^\"]+)\"");
            if (matches.Count == 0)
                return default;
            var match = matches[matches.Count - 1];
            return new ComfyOutputInfo
            {
                FileName = UnescapeJson(match.Groups["filename"].Value),
                Subfolder = UnescapeJson(match.Groups["subfolder"].Value),
                Type = UnescapeJson(match.Groups["type"].Value)
            };
        }

        private static string ExtractJsonString(string json, string key)
        {
            var match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"(?<value>(?:\\\\.|[^\"])*)\"");
            return match.Success ? UnescapeJson(match.Groups["value"].Value) : null;
        }

        private static string JoinUrl(string baseUrl, string path)
        {
            return baseUrl.TrimEnd('/') + "/" + path.TrimStart('/');
        }

        private static string Json(string value)
        {
            return (value ?? string.Empty).Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "");
        }

        private static string UnescapeJson(string value)
        {
            return Regex.Unescape(value ?? string.Empty);
        }

        private static string TrimForStatus(string value, int maxLength)
        {
            if (string.IsNullOrEmpty(value) || value.Length <= maxLength)
                return value;
            return value.Substring(0, maxLength) + "...";
        }

        private static string GuessMime(string path)
        {
            var ext = Path.GetExtension(path).ToLowerInvariant();
            if (ext == ".jpg" || ext == ".jpeg")
                return "image/jpeg";
            if (ext == ".tga")
                return "image/x-tga";
            return "image/png";
        }

        private static string GetExternalRootPath()
        {
            return @"public-example/project";
        }

        private static string GetInstallerScriptPath()
        {
            return Path.Combine(GetExternalRootPath(), "Install-ComfyTextureStylizer.ps1");
        }

        private static string GetStartScriptPath()
        {
            return Path.Combine(GetExternalRootPath(), "Start-ComfyTextureStylizer.ps1");
        }

        private static string ToFullPath(string assetPath)
        {
            if (Path.IsPathRooted(assetPath))
                return assetPath;
            return Path.GetFullPath(Path.Combine(Application.dataPath, "..", assetPath));
        }

        private static string ToAssetPath(string fullPath)
        {
            var normalized = fullPath.Replace("\\", "/");
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, "..")).Replace("\\", "/");
            if (!normalized.StartsWith(projectRoot + "/", StringComparison.OrdinalIgnoreCase))
                return "";
            return normalized.Substring(projectRoot.Length + 1);
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static string SanitizeName(string value)
        {
            var builder = new StringBuilder();
            foreach (var ch in value)
                builder.Append(char.IsLetterOrDigit(ch) || ch == '_' || ch == '-' || ch == '.' ? ch : '_');
            return builder.Length == 0 ? "Texture" : builder.ToString();
        }

        private struct ComfyOutputInfo
        {
            public string FileName;
            public string Subfolder;
            public string Type;
        }

        private sealed class PreviewState
        {
            public PreviewState(Renderer renderer, int materialSlot, MaterialPropertyBlock propertyBlock)
            {
                Renderer = renderer;
                MaterialSlot = materialSlot;
                PropertyBlock = propertyBlock;
            }

            public Renderer Renderer { get; }
            public int MaterialSlot { get; }
            public MaterialPropertyBlock PropertyBlock { get; }
        }
    }
}

using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.Callbacks;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    public sealed class ReferenceLayoutPlacementWindow : EditorWindow
    {
        private const string WindowTitle = "参考图自动摆放";

        private string openAIApiKey;
        private string apiEndpoint;
        private string apiModel;
        private string referenceImagePath;
        private string modelFolderPath;
        private string recognitionJson;
        private string status = "就绪";
        private string report;
        private string proxyUrl;
        private float planeWidth = 30f;
        private float planeDepth = 30f;
        private float groundY;
        private bool proxyEnabled;
        private bool running;
        private Vector2 scrollPosition;

        [MenuItem("Tools/Xx工具箱/Hybrid/参考图自动摆放")]
        public static void Open()
        {
            var window = GetWindow<ReferenceLayoutPlacementWindow>(WindowTitle);
            window.minSize = new Vector2(420f, 560f);
        }

        [DidReloadScripts]
        private static void RefreshOpenWindowsAfterScriptsReload()
        {
            foreach (var window in Resources.FindObjectsOfTypeAll<ReferenceLayoutPlacementWindow>())
            {
                if (window == null)
                {
                    continue;
                }

                window.ReloadSettings();
                window.ClearLayoutState();
                window.Repaint();
            }
        }

        private void OnEnable()
        {
            ReloadSettings();
        }

        private void OnFocus()
        {
            ClearLayoutState();
            Repaint();
        }

        private void ReloadSettings()
        {
            openAIApiKey = ReferenceLayoutPlacementSettings.OpenAIApiKey;
            apiEndpoint = ReferenceLayoutPlacementSettings.ApiEndpoint;
            apiModel = ReferenceLayoutPlacementSettings.ApiModel;
            referenceImagePath = ReferenceLayoutPlacementSettings.ReferenceImagePath;
            modelFolderPath = ReferenceLayoutPlacementSettings.ModelFolderPath;
            planeWidth = ReferenceLayoutPlacementSettings.PlaneWidth;
            planeDepth = ReferenceLayoutPlacementSettings.PlaneDepth;
            groundY = ReferenceLayoutPlacementSettings.GroundY;
            proxyEnabled = ReferenceLayoutPlacementSettings.ProxyEnabled;
            proxyUrl = ReferenceLayoutPlacementSettings.ProxyUrl;
        }

        private void ClearLayoutState()
        {
            GUIUtility.keyboardControl = 0;
            GUIUtility.hotControl = 0;
        }

        private void OnGUI()
        {
            scrollPosition = GUILayout.BeginScrollView(
                scrollPosition,
                false,
                true,
                GUIStyle.none,
                GUI.skin.verticalScrollbar);
            try
            {
                EditorGUILayout.LabelField("参考图自动摆放", EditorStyles.boldLabel);
                EditorGUILayout.HelpBox("选择参考布局图和已生成模型所在目录。可以调用识别服务生成 JSON，也可以直接粘贴 JSON 后生成平面摆放草稿。", MessageType.Info);
                DrawCredentials();
                DrawInputs();
                DrawPlacementSettings();
                DrawActions();
                DrawOutputs();
            }
            finally
            {
                EditorGUILayout.EndScrollView();
            }
        }

        private void DrawCredentials()
        {
            EditorGUILayout.Space(6);
            EditorGUILayout.LabelField("识别服务", EditorStyles.boldLabel);
            EditorGUI.BeginChangeCheck();
            apiEndpoint = EditorGUILayout.TextField("API 端点", apiEndpoint ?? string.Empty);
            apiModel = EditorGUILayout.TextField("布局识别模型", apiModel ?? string.Empty);
            openAIApiKey = EditorGUILayout.PasswordField("API 密钥", openAIApiKey ?? string.Empty);
            proxyEnabled = EditorGUILayout.Toggle("使用代理", proxyEnabled);
            using (new EditorGUI.DisabledScope(!proxyEnabled))
            {
                proxyUrl = EditorGUILayout.TextField("代理地址", proxyUrl ?? string.Empty);
            }

            if (EditorGUI.EndChangeCheck())
            {
                SaveSettings();
            }
        }

        private void DrawInputs()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("输入", EditorStyles.boldLabel);
            DrawPathField(
                "参考布局图",
                referenceImagePath,
                "选择参考布局图",
                "png,jpg,jpeg,webp",
                value => referenceImagePath = value);
            DrawFolderField(
                "模型目录",
                modelFolderPath,
                "选择已生成模型目录",
                value => modelFolderPath = value);

            var assets = ReferenceLayoutPlacer.LoadAssetsFromFolder(modelFolderPath);
            EditorGUILayout.LabelField("可用模型", assets.Length + " 个");
        }

        private void DrawPlacementSettings()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("平面参数", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("摆放位置按当前主相机 Game 视图投射到地面 Y；模型比例默认保留原模型比例，宽度/深度仅作为避让间距参考。", MessageType.Info);
            EditorGUI.BeginChangeCheck();
            planeWidth = Mathf.Max(0.1f, EditorGUILayout.FloatField("尺寸参考宽度 X", planeWidth));
            planeDepth = Mathf.Max(0.1f, EditorGUILayout.FloatField("尺寸参考深度 Z", planeDepth));
            groundY = EditorGUILayout.FloatField("投射地面 Y", groundY);
            if (EditorGUI.EndChangeCheck())
            {
                SaveSettings();
            }

            if (GUILayout.Button("从选中场景实例获取", GUILayout.Height(24)))
            {
                ApplyPlaneSettingsFromSelection();
            }
        }

        private void DrawActions()
        {
            EditorGUILayout.Space(8);
            using (new EditorGUI.DisabledScope(running))
            {
                if (GUILayout.Button("识别参考图布局", GUILayout.Height(28)))
                {
                    _ = RunRecognitionAsync();
                }
            }

            using (new EditorGUI.DisabledScope(running || string.IsNullOrWhiteSpace(recognitionJson)))
            {
                if (GUILayout.Button("生成平面摆放草稿", GUILayout.Height(28)))
                {
                    GeneratePlacementDraft();
                }
            }
        }

        private void DrawOutputs()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(status, MessageType.None);

            if (!string.IsNullOrWhiteSpace(report))
            {
                EditorGUILayout.LabelField("匹配报告", EditorStyles.boldLabel);
                var messageType = report.Contains("未匹配") || report.Contains("失败") || report.Contains("无法")
                    ? MessageType.Warning
                    : MessageType.Info;
                EditorGUILayout.HelpBox(report, messageType);
            }

            EditorGUILayout.LabelField("识别 JSON / 本地测试 JSON", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("可以调用识别服务自动填入，也可以手动粘贴 JSON 后直接生成摆放草稿。JSON 格式：{\"objects\":[{\"name\":\"帐篷\",\"asset_name\":\"模型名\",\"x\":0.5,\"y\":0.5,\"width\":0.1,\"height\":0.1,\"yaw\":0,\"confidence\":0.8}]}", MessageType.None);
            var jsonRect = GUILayoutUtility.GetRect(
                0f,
                120f,
                GUILayout.ExpandWidth(true),
                GUILayout.Height(120f));
            recognitionJson = EditorGUI.TextArea(
                jsonRect,
                recognitionJson ?? string.Empty,
                EditorStyles.textArea);

            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("填入示例 JSON", GUILayout.Width(110)))
                {
                    recognitionJson = "{\"objects\":[{\"name\":\"帐篷\",\"category\":\"tent\",\"asset_name\":\"\",\"x\":0.5,\"y\":0.5,\"width\":0.12,\"height\":0.12,\"count\":1,\"yaw\":0,\"confidence\":0.8}]}";
                    GUI.changed = true;
                }

                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(recognitionJson)))
                {
                    if (GUILayout.Button("清空 JSON", GUILayout.Width(90)))
                    {
                        recognitionJson = string.Empty;
                        GUI.changed = true;
                    }
                }
            }
        }

        private void DrawPathField(string label, string value, string pickerTitle, string extension, Action<string> assign)
        {
            EditorGUILayout.LabelField(label);
            using (new EditorGUILayout.HorizontalScope())
            {
                DrawCompactPathLabel(value, "无");
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var folder = string.IsNullOrWhiteSpace(value) ? string.Empty : Path.GetDirectoryName(value);
                    var selected = EditorUtility.OpenFilePanel(pickerTitle, folder ?? string.Empty, extension);
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        assign(selected);
                        SaveSettings();
                    }
                }

                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(value)))
                {
                    if (GUILayout.Button("清空", GUILayout.Width(72)))
                    {
                        assign(string.Empty);
                        SaveSettings();
                    }
                }
            }
        }

        private void DrawFolderField(string label, string value, string pickerTitle, Action<string> assign)
        {
            EditorGUILayout.LabelField(label);
            using (new EditorGUILayout.HorizontalScope())
            {
                var pathRect = DrawCompactPathLabel(value, "无（可拖入 Unity Project 文件夹或模型文件）");
                HandleFolderDragAndDrop(pathRect, assign);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selected = EditorUtility.OpenFolderPanel(pickerTitle, string.IsNullOrWhiteSpace(value) ? string.Empty : value, string.Empty);
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        assign(selected);
                        SaveSettings();
                    }
                }

                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(value)))
                {
                    if (GUILayout.Button("清空", GUILayout.Width(72)))
                    {
                        assign(string.Empty);
                        SaveSettings();
                    }
                }
            }
        }

        private Rect DrawCompactPathLabel(string value, string emptyText)
        {
            var rect = EditorGUILayout.GetControlRect(
                false,
                EditorGUIUtility.singleLineHeight,
                EditorStyles.textField,
                GUILayout.ExpandWidth(true),
                GUILayout.MinWidth(80f));
            var fullText = string.IsNullOrWhiteSpace(value) ? emptyText : value;
            var content = new GUIContent(CompactPath(fullText, rect.width), fullText);
            EditorGUI.SelectableLabel(rect, content.text, EditorStyles.textField);
            return rect;
        }

        private static string CompactPath(string value, float width)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return string.Empty;
            }

            var maxChars = Mathf.Clamp(Mathf.FloorToInt(width / 7f), 12, 160);
            if (value.Length <= maxChars)
            {
                return value;
            }

            var normalized = value.Replace('/', Path.DirectorySeparatorChar);
            var fileName = Path.GetFileName(normalized);
            var parent = Path.GetFileName(Path.GetDirectoryName(normalized) ?? string.Empty);
            var suffix = string.IsNullOrWhiteSpace(parent) ? fileName : parent + Path.DirectorySeparatorChar + fileName;
            if (string.IsNullOrWhiteSpace(suffix))
            {
                suffix = normalized.Substring(Math.Max(0, normalized.Length - maxChars + 3));
            }

            var compact = "..." + Path.DirectorySeparatorChar + suffix;
            if (compact.Length <= maxChars)
            {
                return compact;
            }

            return "..." + compact.Substring(Math.Max(0, compact.Length - maxChars + 3));
        }

        private void HandleFolderDragAndDrop(Rect dropRect, Action<string> assign)
        {
            var current = Event.current;
            if (current == null || !dropRect.Contains(current.mousePosition))
            {
                return;
            }

            if (current.type != EventType.DragUpdated && current.type != EventType.DragPerform)
            {
                return;
            }

            if (!TryResolveDraggedFolder(out var folderPath))
            {
                DragAndDrop.visualMode = DragAndDropVisualMode.Rejected;
                if (current.type == EventType.DragPerform)
                {
                    status = "拖拽失败：请拖入 Unity Project 文件夹、模型文件、系统文件夹或系统文件。";
                    Repaint();
                }

                current.Use();
                return;
            }

            DragAndDrop.visualMode = DragAndDropVisualMode.Copy;
            if (current.type == EventType.DragPerform)
            {
                DragAndDrop.AcceptDrag();
                assign(folderPath);
                SaveSettings();
                status = "已设置模型目录：" + folderPath;
                GUI.changed = true;
                Repaint();
            }

            current.Use();
        }

        private static bool TryResolveDraggedFolder(out string folderPath)
        {
            folderPath = string.Empty;

            foreach (var path in DragAndDrop.paths ?? Array.Empty<string>())
            {
                if (TryNormalizeFolderPath(path, out folderPath))
                {
                    return true;
                }
            }

            foreach (var reference in DragAndDrop.objectReferences ?? Array.Empty<UnityEngine.Object>())
            {
                if (reference == null)
                {
                    continue;
                }

                var assetPath = AssetDatabase.GetAssetPath(reference);
                if (TryNormalizeFolderPath(assetPath, out folderPath))
                {
                    return true;
                }
            }

            return false;
        }

        private static bool TryNormalizeFolderPath(string rawPath, out string folderPath)
        {
            folderPath = string.Empty;
            if (string.IsNullOrWhiteSpace(rawPath))
            {
                return false;
            }

            var fullPath = rawPath;
            if (!Path.IsPathRooted(fullPath))
            {
                var projectRoot = Directory.GetParent(Application.dataPath)?.FullName;
                if (string.IsNullOrWhiteSpace(projectRoot))
                {
                    return false;
                }

                fullPath = Path.Combine(projectRoot, rawPath);
            }

            fullPath = Path.GetFullPath(fullPath);
            if (Directory.Exists(fullPath))
            {
                folderPath = fullPath;
                return true;
            }

            if (File.Exists(fullPath))
            {
                var parent = Path.GetDirectoryName(fullPath);
                if (!string.IsNullOrWhiteSpace(parent) && Directory.Exists(parent))
                {
                    folderPath = parent;
                    return true;
                }
            }

            return false;
        }

        private void ApplyPlaneSettingsFromSelection()
        {
            var selected = Selection.activeGameObject;
            if (!TryCalculateRendererBounds(selected, out var bounds))
            {
                status = "请先在场景中选中带 Renderer 的地面或平面实例。";
                Repaint();
                return;
            }

            planeWidth = Mathf.Max(0.1f, bounds.size.x);
            planeDepth = Mathf.Max(0.1f, bounds.size.z);
            groundY = bounds.min.y;
            SaveSettings();
            status = string.Format(
                "已从选中实例读取平面参数：宽度 X {0:0.###}，深度 Z {1:0.###}，地面 Y {2:0.###}。",
                planeWidth,
                planeDepth,
                groundY);
            Repaint();
        }

        private static bool TryCalculateRendererBounds(GameObject root, out Bounds bounds)
        {
            bounds = default;
            var renderers = root == null ? Array.Empty<Renderer>() : root.GetComponentsInChildren<Renderer>(true);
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

        private async Task RunRecognitionAsync()
        {
            SaveSettings();
            running = true;
            status = "正在识别参考图布局...";
            report = string.Empty;
            Repaint();

            try
            {
                var assets = ReferenceLayoutPlacer.LoadAssetsFromFolder(modelFolderPath);
                if (assets.Length == 0)
                {
                    throw new InvalidOperationException("模型目录中没有找到可用模型。");
                }

                using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(3));
                var client = new ReferenceLayoutVisionClient(apiEndpoint, openAIApiKey, apiModel, proxyEnabled, proxyUrl);
                recognitionJson = await client.AnalyzeAsync(referenceImagePath, assets.Select(asset => asset.Name), timeout.Token);
                var preview = ReferenceLayoutPlacer.PreviewMatches(recognitionJson, assets);
                status = "参考图布局识别完成：识别到 " + preview.ObjectCount + " 个，可匹配 "
                         + preview.MatchedCount + " 个，未匹配 " + preview.UnmatchedCount + " 个。";
                report = preview.Report;
            }
            catch (Exception exception)
            {
                status = "参考图布局识别失败：" + FriendlyErrorMessage(exception);
                Debug.LogException(exception);
            }
            finally
            {
                running = false;
                Repaint();
            }
        }

        private void GeneratePlacementDraft()
        {
            try
            {
                SaveSettings();
                var assets = ReferenceLayoutPlacer.LoadAssetsFromFolder(modelFolderPath);
                var result = ReferenceLayoutPlacer.Place(
                    recognitionJson,
                    assets,
                    new ReferenceLayoutPlacer.PlacementSettings
                    {
                        PlaneWidth = planeWidth,
                        PlaneDepth = planeDepth,
                        GroundY = groundY
                    });
                status = "已生成平面摆放草稿：" + (result.Parent == null ? string.Empty : result.Parent.name)
                         + "，已摆放 " + result.PlacedCount + " 个，未匹配 " + result.UnmatchedCount + " 个。";
                report = result.Report;
                Repaint();
            }
            catch (Exception exception)
            {
                status = "生成平面摆放草稿失败：" + FriendlyErrorMessage(exception);
                Debug.LogException(exception);
                Repaint();
            }
        }

        private void SaveSettings()
        {
            ReferenceLayoutPlacementSettings.OpenAIApiKey = openAIApiKey;
            ReferenceLayoutPlacementSettings.ApiEndpoint = apiEndpoint;
            ReferenceLayoutPlacementSettings.ApiModel = apiModel;
            ReferenceLayoutPlacementSettings.ReferenceImagePath = referenceImagePath;
            ReferenceLayoutPlacementSettings.ModelFolderPath = modelFolderPath;
            ReferenceLayoutPlacementSettings.PlaneWidth = planeWidth;
            ReferenceLayoutPlacementSettings.PlaneDepth = planeDepth;
            ReferenceLayoutPlacementSettings.GroundY = groundY;
            ReferenceLayoutPlacementSettings.ProxyEnabled = proxyEnabled;
            ReferenceLayoutPlacementSettings.ProxyUrl = proxyUrl;
        }

        private static string FriendlyErrorMessage(Exception exception)
        {
            if (exception == null)
            {
                return string.Empty;
            }

            return string.IsNullOrWhiteSpace(exception.Message) ? exception.GetType().Name : exception.Message;
        }
    }
}

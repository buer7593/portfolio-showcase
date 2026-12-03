using System;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal static class GlobalColorGradingPreviewState
    {
        public static event Action Changed;

        public static Texture SourceTexture { get; private set; }
        public static Texture AdjustedTexture { get; private set; }
        public static string SourceDescription { get; private set; }
        public static string Message { get; private set; }
        public static bool IsSelfTest { get; private set; }

        public static bool HasPreview
        {
            get { return SourceTexture != null && AdjustedTexture != null; }
        }

        public static void Publish(Texture source, Texture adjusted, string sourceDescription, bool isSelfTest, string message)
        {
            SourceTexture = source;
            AdjustedTexture = adjusted;
            SourceDescription = sourceDescription ?? string.Empty;
            IsSelfTest = isSelfTest;
            Message = message ?? string.Empty;
            NotifyChanged();
        }

        public static void Clear(string message)
        {
            SourceTexture = null;
            AdjustedTexture = null;
            SourceDescription = string.Empty;
            IsSelfTest = false;
            Message = message ?? string.Empty;
            NotifyChanged();
        }

        private static void NotifyChanged()
        {
            if (Changed != null)
            {
                Changed();
            }

            GlobalColorGradingPreviewWindow.RepaintAll();
        }
    }

    internal static class GlobalColorGradingPreviewGui
    {
        private const float Aspect = 1.777f;

        public static void DrawPreviewStack(float minHeight, float maxHeight)
        {
            if (!GlobalColorGradingPreviewState.HasPreview)
            {
                var message = string.IsNullOrEmpty(GlobalColorGradingPreviewState.Message)
                    ? "暂无预览。请在主工具窗口收集贴图后点击刷新预览，或保持实时预览开启并调整参数。"
                    : GlobalColorGradingPreviewState.Message;
                EditorGUILayout.HelpBox(message, MessageType.None);
                return;
            }

            if (GlobalColorGradingPreviewState.IsSelfTest)
            {
                EditorGUILayout.HelpBox("预览自检已启用：GPU透传自检时上下应一致；GPU调色自检时下方应保留细节并出现明显调色变化。自检不会修改材质或贴图。", MessageType.Warning);
            }

            EditorGUILayout.LabelField("预览源", GlobalColorGradingPreviewState.SourceDescription);
            var characterProtectionLine = GetStatusLine("角色保护");
            if (!string.IsNullOrEmpty(characterProtectionLine))
            {
                EditorGUILayout.LabelField("角色保护", characterProtectionLine, EditorStyles.miniLabel);
            }
            DrawPreviewTexture("原始", GlobalColorGradingPreviewState.SourceTexture, minHeight, maxHeight);
            EditorGUILayout.Space(6);
            DrawPreviewTexture("调色后", GlobalColorGradingPreviewState.AdjustedTexture, minHeight, maxHeight);
        }

        private static string GetStatusLine(string prefix)
        {
            var message = GlobalColorGradingPreviewState.Message;
            if (string.IsNullOrEmpty(message))
            {
                return string.Empty;
            }

            var lines = message.Split('\n');
            for (var i = 0; i < lines.Length; i++)
            {
                var line = lines[i].Trim();
                if (line.StartsWith(prefix, StringComparison.Ordinal))
                {
                    return line;
                }
            }

            return string.Empty;
        }

        private static void DrawPreviewTexture(string label, Texture texture, float minHeight, float maxHeight)
        {
            EditorGUILayout.BeginVertical(EditorStyles.helpBox);
            EditorGUILayout.LabelField(label, EditorStyles.boldLabel);
            var rect = GUILayoutUtility.GetAspectRect(Aspect, GUILayout.MinHeight(minHeight), GUILayout.MaxHeight(maxHeight));
            EditorGUI.DrawRect(rect, new Color(0.12f, 0.12f, 0.12f, 1f));
            if (texture != null)
            {
                GUI.DrawTexture(rect, texture, ScaleMode.ScaleToFit, false);
            }
            DrawResolutionInfo(texture, rect);
            EditorGUILayout.EndVertical();
        }

        private static void DrawResolutionInfo(Texture texture, Rect rect)
        {
            if (texture == null)
            {
                EditorGUILayout.LabelField("RT -，显示 -，缩放 -", EditorStyles.miniLabel);
                EditorGUILayout.LabelField(string.Empty, EditorStyles.miniLabel);
                return;
            }

            var displayWidth = Mathf.RoundToInt(rect.width * EditorGUIUtility.pixelsPerPoint);
            var displayHeight = Mathf.RoundToInt(rect.height * EditorGUIUtility.pixelsPerPoint);
            var scale = Mathf.Min(
                displayWidth / Mathf.Max(1f, texture.width),
                displayHeight / Mathf.Max(1f, texture.height));
            EditorGUILayout.LabelField(
                "RT " + texture.width + "x" + texture.height
                + "，显示 " + displayWidth + "x" + displayHeight
                + "，缩放 " + scale.ToString("0.00") + "x",
                EditorStyles.miniLabel);

            EditorGUILayout.LabelField(
                scale > 1.02f
                    ? "当前在放大显示，画面会变软；建议提高预览分辨率或使用跟随窗口后刷新高清预览。"
                    : string.Empty,
                EditorStyles.miniLabel);
        }
    }

    public sealed class GlobalColorGradingPreviewWindow : EditorWindow
    {
        private const string WindowName = "全局调色预览";
        private Vector2 scroll;

        public static void OpenWindow()
        {
            var window = GetOrCreateSingleWindow();
            window.minSize = new Vector2(360f, 360f);
            window.Show();
            window.Focus();
            window.Repaint();
            GlobalColorGradingWindow.RepaintAll();
        }

        public static int GetFollowWindowMaxSize(int fallback)
        {
            var windows = Resources.FindObjectsOfTypeAll<GlobalColorGradingPreviewWindow>();
            if (windows.Length == 0 || windows[0] == null)
            {
                return Mathf.Clamp(fallback, 512, GlobalColorGradingWindow.MaxPreviewResolution);
            }

            var usableWidth = Mathf.Max(512f, windows[0].position.width - 32f);
            var pixelWidth = Mathf.CeilToInt(usableWidth * EditorGUIUtility.pixelsPerPoint);
            return Mathf.Clamp(pixelWidth, 512, GlobalColorGradingWindow.MaxPreviewResolution);
        }

        public static bool IsOpen
        {
            get { return Resources.FindObjectsOfTypeAll<GlobalColorGradingPreviewWindow>().Length > 0; }
        }

        public static void CloseAll()
        {
            var windows = Resources.FindObjectsOfTypeAll<GlobalColorGradingPreviewWindow>();
            for (var i = 0; i < windows.Length; i++)
            {
                if (windows[i] != null)
                {
                    windows[i].Close();
                }
            }

            GlobalColorGradingWindow.RepaintAll();
        }

        public static void RepaintAll()
        {
            var windows = Resources.FindObjectsOfTypeAll<GlobalColorGradingPreviewWindow>();
            for (var i = 0; i < windows.Length; i++)
            {
                if (windows[i] != null)
                {
                    windows[i].Repaint();
                }
            }
        }

        private static GlobalColorGradingPreviewWindow GetOrCreateSingleWindow()
        {
            var windows = Resources.FindObjectsOfTypeAll<GlobalColorGradingPreviewWindow>();
            if (windows.Length > 0 && windows[0] != null)
            {
                for (var i = 1; i < windows.Length; i++)
                {
                    if (windows[i] != null)
                    {
                        windows[i].Close();
                    }
                }

                return windows[0];
            }

            return GetWindow<GlobalColorGradingPreviewWindow>(WindowName);
        }

        private void OnEnable()
        {
            titleContent = new GUIContent(WindowName);
            GlobalColorGradingPreviewState.Changed += Repaint;
        }

        private void OnDisable()
        {
            GlobalColorGradingPreviewState.Changed -= Repaint;
            GlobalColorGradingWindow.RepaintAll();
        }

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField(WindowName, EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("此窗口只显示主工具窗口生成的 GPU 预览结果，可拖出、浮动或停靠。调色参数、收集和保存仍在主工具窗口操作。", MessageType.None);
            DrawPreviewControls();
            GlobalColorGradingPreviewGui.DrawPreviewStack(220f, 520f);
            EditorGUILayout.EndScrollView();
        }

        private static void DrawPreviewControls()
        {
            EditorGUILayout.BeginHorizontal();
            using (new EditorGUI.DisabledScope(GlobalColorGradingWindow.IsSaveInProgress))
            {
                if (GUILayout.Button("刷新高清预览", GUILayout.Height(26)))
                {
                    GlobalColorGradingWindow.SetPreviewResolutionAndRefresh(GlobalColorGradingWindow.CurrentPreviewResolution);
                }

                EditorGUI.BeginChangeCheck();
                var nextResolution = EditorGUILayout.IntPopup(
                    "预览分辨率",
                    GlobalColorGradingWindow.CurrentPreviewResolution,
                    GlobalColorGradingWindow.GetPreviewResolutionLabels(),
                    GlobalColorGradingWindow.GetPreviewResolutionValues(),
                    GUILayout.MinWidth(220f));
                if (EditorGUI.EndChangeCheck())
                {
                    GlobalColorGradingWindow.SetPreviewResolutionAndRefresh(nextResolution);
                }
            }
            EditorGUILayout.EndHorizontal();

            if (GlobalColorGradingWindow.CurrentPreviewResolution == GlobalColorGradingWindow.FollowPreviewWindowResolution)
            {
                EditorGUILayout.LabelField("跟随窗口当前最长边：" + GetFollowWindowMaxSize(GlobalColorGradingWindow.DefaultPreviewResolution), EditorStyles.miniLabel);
            }
        }
    }
}

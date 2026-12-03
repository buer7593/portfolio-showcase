using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Compilation;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public sealed partial class GlobalColorGradingWindow : EditorWindow
    {
        private const string WindowName = "Unity全局调色工具";
        internal const int FollowPreviewWindowResolution = -1;
        internal const int DefaultPreviewResolution = 2048;
        internal const int MaxPreviewResolution = 4096;
        private const string RealtimePreviewPrefKey = "XxTools.GlobalColorGrading.RealtimePreview";
        private const string PreviewDelayPrefKey = "XxTools.GlobalColorGrading.PreviewDelayMs";
        private const string PreviewMaxSizePrefKey = "XxTools.GlobalColorGrading.PreviewMaxSize";
        private const string PreviewMemoryBudgetPrefKey = "XxTools.GlobalColorGrading.PreviewMemoryBudgetMb";
        private const string PreviewDefaultUpgradePrefKey = "XxTools.GlobalColorGrading.PreviewDefaultUpgradedTo2048";
        private const string ProtectCharactersPreviewPrefKey = "XxTools.GlobalColorGrading.ProtectCharactersInPreview";
        private const int InteractivePreviewMaxSize = 768;
        private const double HighQualityPreviewIdleSeconds = 0.45d;
        private static readonly string[] ColorTextureProperties = { "_BaseMap", "_MainTex", "_BaseColorMap" };
        private static readonly int[] PreviewResolutionValues = { 512, 1024, 1280, 2048, 2560, 3840, FollowPreviewWindowResolution };
        private static readonly string[] PreviewResolutionLabels = { "512", "1024", "1280", "2048", "2560", "3840", "跟随窗口" };
        private static readonly int[] PreviewMemoryBudgetValues = { 128, 256, 384, 512 };
        private static readonly string[] PreviewMemoryBudgetLabels = { "128 MB", "256 MB", "384 MB", "512 MB" };

        private readonly List<TextureTarget> targets = new List<TextureTarget>();
        private readonly List<TextureSaveUndoState> saveUndoStates = new List<TextureSaveUndoState>();
        private readonly List<RenderPreviewRestoreState> renderPreviewRestoreStates = new List<RenderPreviewRestoreState>();
        private readonly List<UnityEngine.Object> renderPreviewObjects = new List<UnityEngine.Object>();
        private readonly List<UnityEngine.Object> pendingRenderPreviewObjects = new List<UnityEngine.Object>();
        private readonly List<PendingPreviewTexture> pendingPreviewTextures = new List<PendingPreviewTexture>();
        private readonly Dictionary<PreviewMaterialKey, Material> renderPreviewMaterialCache = new Dictionary<PreviewMaterialKey, Material>();

        private GlobalColorAdjustmentState adjustmentState;
        private TextureSaveUndoState lastSaveState;
        private TextureSaveTransaction pendingSaveTransaction;
        private TextureSaveOperation saveOperation;
        private TextureImportConsistencyReport consistencyReport;
        private IndependentColorGradingPreview independentPreview;
        private Material renderPreviewGpuMaterial;
        private TextureGpuPreviewProcessor.PreviewReadback renderPreviewReadback;
        private TextureTarget renderPreviewReadbackTarget;
        private List<TextureTarget> renderPreviewQueue;
        private GlobalColorGradingSettings renderPreviewSettings;
        private Vector2 scroll;
        private string status = "就绪";
        private bool realtimePreview = true;
        private bool protectCharactersInPreview = true;
        private int previewDelayMs = 120;
        private int previewMaxSize = 1280;
        private int previewMemoryBudgetMb = 256;
        private bool previewDirty;
        private bool previewSelfTestActive;
        private bool renderPreviewRunning;
        private double previewDueTime;
        private double lastPreviewInputTime;
        private double nextPreviewUiRepaintTime;
        private int previewRequestVersion;
        private int renderPreviewVersion;
        private int renderPreviewEffectiveMaxSize;
        private bool renderPreviewHighQuality;
        private bool highQualityPreviewPending;
        private int renderPreviewIndex;
        private int renderPreviewAppliedCount;
        private int renderPreviewSkippedCount;
        private int renderPreviewUnsafeBindingCount;
        private int saveSkippedNonPng;
        private int saveSkippedProtected;
        private bool lastKnownSaveApplied;
        private static GlobalColorGradingWindow activeWindow;

        [MenuItem("Tools/Xx工具箱/Unity全局调色工具", false, 180)]
        public static void Open()
        {
            GetWindow<GlobalColorGradingWindow>(WindowName);
        }

        public static void RunPreviewSelfTest()
        {
            var window = GetWindow<GlobalColorGradingWindow>(WindowName);
            window.RunPreviewColorSelfTestInPanel();
        }

        public static void ClearSceneViewPreviewMenu()
        {
            var window = GetWindow<GlobalColorGradingWindow>(WindowName);
            window.ClearPreview();
            window.status = "已清除实时渲染预览；场景已恢复原材质。";
            window.Repaint();
        }

        private void OnEnable()
        {
            activeWindow = this;
            titleContent = new GUIContent(WindowName);
            adjustmentState = CreateInstance<GlobalColorAdjustmentState>();
            adjustmentState.hideFlags = HideFlags.HideAndDontSave;
            independentPreview = new IndependentColorGradingPreview();
            realtimePreview = EditorPrefs.GetBool(RealtimePreviewPrefKey, true);
            protectCharactersInPreview = EditorPrefs.GetBool(ProtectCharactersPreviewPrefKey, true);
            previewDelayMs = Mathf.Max(120, EditorPrefs.GetInt(PreviewDelayPrefKey, 120));
            previewMaxSize = EditorPrefs.GetInt(PreviewMaxSizePrefKey, DefaultPreviewResolution);
            previewMemoryBudgetMb = NormalizePreviewMemoryBudget(EditorPrefs.GetInt(PreviewMemoryBudgetPrefKey, 256));
            UpgradeOldPreviewDefault();
            var recovery = MaterialPreviewRecoveryJournal.TryRecoverPending();
            pendingSaveTransaction = TextureSaveTransaction.FindLatestIncomplete();
            if (recovery.Restored > 0)
            {
                status = "已从崩溃恢复清单修复临时材质槽：" + recovery.Restored + " 个。";
            }
            if (pendingSaveTransaction != null)
            {
                status += "\n检测到未完成的贴图保存事务，请在操作区选择恢复或忽略。";
            }
            EditorApplication.update += OnEditorUpdate;
            Undo.undoRedoPerformed += OnUndoRedoPerformed;
            AssemblyReloadEvents.beforeAssemblyReload += OnBeforeAssemblyReload;
            CompilationPipeline.compilationStarted += OnCompilationStarted;
            EditorApplication.playModeStateChanged += OnPlayModeStateChanged;
            EditorApplication.quitting += OnEditorQuitting;
            EditorSceneManager.sceneSaving += OnSceneSaving;
        }

        private void OnDisable()
        {
            SavePreviewPrefs();
            CancelActiveSaveOperationImmediately("工具窗口关闭，保存任务已取消并恢复。", false);
            EditorApplication.update -= OnEditorUpdate;
            Undo.undoRedoPerformed -= OnUndoRedoPerformed;
            AssemblyReloadEvents.beforeAssemblyReload -= OnBeforeAssemblyReload;
            CompilationPipeline.compilationStarted -= OnCompilationStarted;
            EditorApplication.playModeStateChanged -= OnPlayModeStateChanged;
            EditorApplication.quitting -= OnEditorQuitting;
            EditorSceneManager.sceneSaving -= OnSceneSaving;
            ClearPreview();
            if (independentPreview != null)
            {
                independentPreview.Dispose();
                independentPreview = null;
            }
            if (adjustmentState != null)
            {
                DestroyImmediate(adjustmentState);
            }
            ClearSaveUndoStates();
            if (activeWindow == this)
            {
                activeWindow = null;
            }
        }

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField(WindowName, EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("从当前选中的场景物体收集 MeshRenderer 的颜色贴图。实时预览使用临时克隆材质和 GPU 临时贴图，让 Game/Scene 近实时显示调色效果；点击保存后才写回 PNG。SkinnedMeshRenderer 默认跳过，用于保护角色贴图。", MessageType.Info);

            using (new EditorGUI.DisabledScope(saveOperation != null))
            {
                DrawCollectionSection();
                EditorGUILayout.Space(8);
                DrawProtectionSection();
                EditorGUILayout.Space(8);
                DrawAdjustmentSection();
            }
            EditorGUILayout.Space(8);
            DrawActionSection();
            EditorGUILayout.Space(8);
            DrawPreviewSection();
            EditorGUILayout.Space(8);
            using (new EditorGUI.DisabledScope(saveOperation != null))
            {
                DrawTargetsSection();
            }
            EditorGUILayout.Space(8);
            DrawStatusSection();
            EditorGUILayout.EndScrollView();
        }

        private void DrawCollectionSection()
        {
            EditorGUILayout.LabelField("收集范围", EditorStyles.boldLabel);
            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("从当前选择收集场景贴图", GUILayout.Height(30)))
            {
                CollectFromSelection();
            }
            if (GUILayout.Button("清空列表", GUILayout.Height(30)))
            {
                ClearPreview();
                targets.Clear();
                consistencyReport = null;
                status = "已清空。";
            }
            EditorGUILayout.EndHorizontal();
        }

        private void DrawProtectionSection()
        {
            var selectedTexture = Selection.activeObject as Texture2D;
            var selectedAssetPath = selectedTexture != null ? AssetDatabase.GetAssetPath(selectedTexture) : string.Empty;
            var hasSelectedProjectTexture = selectedTexture != null && !string.IsNullOrEmpty(selectedAssetPath);

            EditorGUILayout.LabelField("保存保护", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("手动保护贴图", ProtectedTextureRegistry.Count.ToString());
            EditorGUILayout.LabelField("Project 当前选择", hasSelectedProjectTexture ? selectedTexture.name : "未选择贴图");
            EditorGUILayout.BeginHorizontal();
            using (new EditorGUI.DisabledScope(!hasSelectedProjectTexture))
            {
                if (GUILayout.Button("保护 Project 窗口当前选中的贴图"))
                {
                    var wasProtected = ProtectedTextureRegistry.IsProtected(selectedAssetPath);
                    ProtectedTextureRegistry.SetProtected(selectedAssetPath, true);
                    status = wasProtected
                        ? "该贴图已在保存保护列表中：" + selectedAssetPath
                        : "已加入保存保护：" + selectedAssetPath;
                    ShowNotification(new GUIContent(wasProtected
                        ? "该贴图已在保护列表中"
                        : "已加入保护：" + selectedTexture.name));
                    Repaint();
                }
            }
            if (GUILayout.Button("清理失效保护项"))
            {
                var removed = ProtectedTextureRegistry.RemoveMissingAssets();
                status = "已清理失效保护项：" + removed + " 个。";
                ShowNotification(new GUIContent("已清理 " + removed + " 个失效保护项"));
                Repaint();
            }
            EditorGUILayout.EndHorizontal();
            if (!hasSelectedProjectTexture)
            {
                EditorGUILayout.HelpBox("请先在 Project 窗口单击一张贴图资源。选中 Hierarchy 场景物体或只查看下方缩略图，都不会成为 Project 当前选择。", MessageType.Info);
            }
            EditorGUILayout.HelpBox("手动保护列表保存在项目 Library 中。受保护贴图仍可参与临时预览，但保存时绝不会覆盖。", MessageType.None);
        }

        private void DrawAdjustmentSection()
        {
            if (adjustmentState == null)
            {
                return;
            }

            var settings = adjustmentState.Settings;
            EditorGUI.BeginChangeCheck();
            EditorGUILayout.LabelField("专业基础调色", EditorStyles.boldLabel);
            settings.Brightness = EditorGUILayout.Slider("亮度", settings.Brightness, -0.5f, 0.5f);
            settings.Contrast = EditorGUILayout.Slider("对比", settings.Contrast, -1f, 1f);
            settings.Saturation = EditorGUILayout.Slider("饱和", settings.Saturation, -1f, 1f);
            settings.Hue = EditorGUILayout.Slider("色相", settings.Hue, -180f, 180f);
            settings.Temperature = EditorGUILayout.Slider("色温", settings.Temperature, -1f, 1f);
            settings.Tint = EditorGUILayout.Slider("色调", settings.Tint, -1f, 1f);
            settings.Gamma = EditorGUILayout.Slider("Gamma", settings.Gamma, -0.75f, 0.75f);
            settings.Shadows = EditorGUILayout.Slider("阴影", settings.Shadows, -0.5f, 0.5f);
            settings.Midtones = EditorGUILayout.Slider("中间调", settings.Midtones, -0.5f, 0.5f);
            settings.Highlights = EditorGUILayout.Slider("高光", settings.Highlights, -0.5f, 0.5f);
            if (EditorGUI.EndChangeCheck())
            {
                Undo.RecordObject(adjustmentState, "Change global color grading");
                adjustmentState.Settings = settings;
                previewSelfTestActive = false;
                if (realtimePreview && targets.Count > 0)
                {
                    if (settings.HasAdjustments)
                    {
                        SchedulePreview("参数已改变，等待实时渲染预览刷新。");
                    }
                    else
                    {
                        ClearPreview();
                        status = "参数已回到默认值，实时预览已清除并恢复原材质。";
                    }
                }
            }

            if (GUILayout.Button("重置参数"))
            {
                Undo.RecordObject(adjustmentState, "Reset global color grading");
                adjustmentState.ResetDefaults();
                ClearPreview();
                status = "参数已重置为默认值，实时预览已清除并恢复原材质。";
            }
        }

        private void DrawActionSection()
        {
            EditorGUILayout.LabelField("操作", EditorStyles.boldLabel);
            if (saveOperation != null)
            {
                DrawSaveOperationControls();
                return;
            }

            DrawPendingSaveTransactionControls();
            var previousRealtimePreview = realtimePreview;
            EditorGUI.BeginChangeCheck();
            realtimePreview = EditorGUILayout.Toggle("实时预览", realtimePreview);
            protectCharactersInPreview = EditorGUILayout.Toggle("预览保护角色", protectCharactersInPreview);
            previewDelayMs = EditorGUILayout.IntSlider("预览延迟(ms)", previewDelayMs, 120, 1200);
            previewMaxSize = EditorGUILayout.IntPopup("预览分辨率", previewMaxSize, PreviewResolutionLabels, PreviewResolutionValues);
            previewMemoryBudgetMb = EditorGUILayout.IntPopup("预览显存预算", previewMemoryBudgetMb, PreviewMemoryBudgetLabels, PreviewMemoryBudgetValues);
            if (previewMaxSize == FollowPreviewWindowResolution && !GlobalColorGradingPreviewWindow.IsOpen)
            {
                EditorGUILayout.HelpBox("跟随窗口模式会按独立预览窗口宽度生成 RT；独立窗口未打开时按 2048 生成。", MessageType.None);
            }
            EditorGUILayout.HelpBox("拖动参数时先生成最高 768 的快速预览，停手约 0.45 秒后自动补高清预览。显存预算会按贴图数量限制实际预览尺寸；保存仍按原图尺寸写入。", MessageType.None);
            EditorGUILayout.HelpBox("实时预览使用临时克隆材质，不写 PNG、不触发 Import。工具会在清除、保存、关闭、进入 PlayMode、保存场景和脚本重载前自动恢复原材质。", MessageType.Warning);
            if (EditorGUI.EndChangeCheck())
            {
                SavePreviewPrefs();
                if (!realtimePreview && previousRealtimePreview)
                {
                    ClearPreview();
                    status = "实时预览已关闭，已恢复原材质。";
                }
                else if (realtimePreview && targets.Count > 0)
                {
                    SchedulePreview("预览设置已改变，等待实时渲染预览刷新。");
                }
            }

            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("刷新预览", GUILayout.Height(34)))
            {
                previewDirty = false;
                ApplyPreview(true);
            }
            if (GUILayout.Button("清除预览", GUILayout.Height(34)))
            {
                ClearPreview();
                status = "已清除实时渲染预览，场景已恢复原材质。";
            }
            if (GUILayout.Button("打开独立预览窗口", GUILayout.Height(34)))
            {
                GlobalColorGradingPreviewWindow.OpenWindow();
                status = "独立预览窗口已打开，可拖出、浮动或停靠。";
            }
            EditorGUILayout.EndHorizontal();

            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("GPU透传自检", GUILayout.Height(30)))
            {
                RunPreviewPassthroughSelfTestInPanel();
            }
            if (GUILayout.Button("GPU调色自检", GUILayout.Height(30)))
            {
                RunPreviewColorSelfTestInPanel();
            }
            EditorGUILayout.EndHorizontal();

            if (GUILayout.Button("检查预览/保存一致性", GUILayout.Height(28)))
            {
                RunTextureImportConsistencyCheck();
            }
            if (consistencyReport != null)
            {
                EditorGUILayout.HelpBox(
                    "一致性检查：压缩 " + consistencyReport.CompressedCount
                    + "，尺寸缩小 " + consistencyReport.DownscaledCount
                    + "，线性导入 " + consistencyReport.LinearColorCount
                    + "，无效 " + consistencyReport.MissingOrInvalidCount + "。详细结果见状态区。",
                    consistencyReport.HasWarnings ? MessageType.Warning : MessageType.Info);
            }

            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("保存到颜色贴图", GUILayout.Height(34)))
            {
                SaveToOriginalTextures();
            }
            using (new EditorGUI.DisabledScope(lastSaveState == null))
            {
                if (GUILayout.Button("撤回上次保存", GUILayout.Height(34)))
                {
                    lastSaveState.RestoreBefore();
                    lastKnownSaveApplied = false;
                    status = "已恢复上次保存前的贴图。";
                    ClearPreview();
                }
            }
            EditorGUILayout.EndHorizontal();
        }

        private void DrawTargetsSection()
        {
            EditorGUILayout.LabelField("已收集贴图", EditorStyles.boldLabel);
            EditorGUILayout.LabelField("数量", targets.Count.ToString());
            for (var i = 0; i < targets.Count; i++)
            {
                var target = targets[i];
                EditorGUILayout.BeginVertical(EditorStyles.helpBox);
                EditorGUILayout.ObjectField("贴图", target.Texture, typeof(Texture2D), false);
                EditorGUILayout.LabelField("路径", target.AssetPath);
                EditorGUILayout.LabelField("引用槽", target.Bindings.Count.ToString());
                var wasProtected = ProtectedTextureRegistry.IsProtected(target.AssetPath);
                var isProtected = EditorGUILayout.Toggle("保护此已收集贴图", wasProtected);
                if (isProtected != wasProtected)
                {
                    ProtectedTextureRegistry.SetProtected(target.AssetPath, isProtected);
                    status = (isProtected ? "已保护：" : "已取消保护：") + target.AssetPath;
                    ShowNotification(new GUIContent(isProtected
                        ? "已保护：" + target.Texture.name
                        : "已取消保护：" + target.Texture.name));
                    Repaint();
                }
                if (!target.IsPng)
                {
                    EditorGUILayout.HelpBox("保存阶段会跳过：第一版只覆盖 PNG。", MessageType.Warning);
                }
                EditorGUILayout.EndVertical();
            }
        }

        private void DrawPreviewSection()
        {
            EditorGUILayout.LabelField("独立预览窗口/面板", EditorStyles.boldLabel);
            if (GlobalColorGradingPreviewWindow.IsOpen)
            {
                EditorGUILayout.HelpBox("预览已在独立窗口显示，主窗口预览已隐藏以减少重复绘制。GPU 预览仍只生成一份，独立窗口只读取共享结果。", MessageType.None);
                EditorGUILayout.BeginHorizontal();
                if (GUILayout.Button("聚焦独立预览窗口", GUILayout.Height(28)))
                {
                    GlobalColorGradingPreviewWindow.OpenWindow();
                }
                if (GUILayout.Button("在主窗口显示预览", GUILayout.Height(28)))
                {
                    GlobalColorGradingPreviewWindow.CloseAll();
                    Repaint();
                }
                EditorGUILayout.EndHorizontal();
                return;
            }

            GlobalColorGradingPreviewGui.DrawPreviewStack(140f, 240f);
        }

        internal static void RepaintAll()
        {
            var windows = Resources.FindObjectsOfTypeAll<GlobalColorGradingWindow>();
            for (var i = 0; i < windows.Length; i++)
            {
                if (windows[i] != null)
                {
                    windows[i].Repaint();
                }
            }
        }

        internal static int[] GetPreviewResolutionValues()
        {
            return PreviewResolutionValues;
        }

        internal static string[] GetPreviewResolutionLabels()
        {
            return PreviewResolutionLabels;
        }

        internal static int CurrentPreviewResolution
        {
            get { return activeWindow != null ? activeWindow.previewMaxSize : EditorPrefs.GetInt(PreviewMaxSizePrefKey, DefaultPreviewResolution); }
        }

        internal static bool IsSaveInProgress
        {
            get { return activeWindow != null && activeWindow.saveOperation != null; }
        }

        internal static void SetPreviewResolutionAndRefresh(int resolution)
        {
            var window = activeWindow != null ? activeWindow : GetWindow<GlobalColorGradingWindow>(WindowName);
            if (window.saveOperation != null)
            {
                window.status = "保存任务进行中，高清预览刷新已暂缓。";
                window.Repaint();
                return;
            }
            window.previewMaxSize = NormalizePreviewResolutionValue(resolution);
            window.SavePreviewPrefs();
            window.previewDirty = false;
            window.ApplyPreview(true);
            window.Repaint();
            GlobalColorGradingPreviewWindow.RepaintAll();
        }

        private void DrawStatusSection()
        {
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            var style = new GUIStyle(EditorStyles.textArea) { wordWrap = true };
            EditorGUILayout.TextArea(status, style, GUILayout.MinHeight(120));
        }

        private void CollectFromSelection()
        {
            ClearPreview();
            targets.Clear();
            consistencyReport = null;
            var map = new Dictionary<string, TextureTarget>(StringComparer.OrdinalIgnoreCase);
            var selected = Selection.gameObjects;
            if (selected == null || selected.Length == 0)
            {
                status = "请先在 Hierarchy 里选择一个或多个场景物体。";
                return;
            }

            var collectedRendererIds = new HashSet<int>();
            var skippedSkinnedIds = new HashSet<int>();
            foreach (var root in selected)
            {
                if (root == null || !string.IsNullOrEmpty(AssetDatabase.GetAssetPath(root)))
                {
                    continue;
                }

                var skinnedRenderers = root.GetComponentsInChildren<SkinnedMeshRenderer>(true);
                for (var i = 0; i < skinnedRenderers.Length; i++)
                {
                    skippedSkinnedIds.Add(skinnedRenderers[i].GetInstanceID());
                }

                var renderers = root.GetComponentsInChildren<MeshRenderer>(true);
                foreach (var renderer in renderers)
                {
                    if (collectedRendererIds.Add(renderer.GetInstanceID()))
                    {
                        CollectRenderer(renderer, map);
                    }
                }
            }

            targets.AddRange(map.Values.OrderBy(item => item.AssetPath, StringComparer.OrdinalIgnoreCase));
            status = "收集完成：颜色贴图 " + targets.Count + " 张。";
            if (skippedSkinnedIds.Count > 0)
            {
                status += "\n已跳过 SkinnedMeshRenderer：" + skippedSkinnedIds.Count + " 个。";
            }

            if (realtimePreview && targets.Count > 0)
            {
                SchedulePreview(status + "\n等待实时渲染预览刷新。");
            }
            else if (targets.Count > 0)
            {
                status += "\n实时预览关闭时，可点击刷新预览生成独立预览窗口/面板对比图。";
            }
        }

        private static void CollectRenderer(Renderer renderer, IDictionary<string, TextureTarget> map)
        {
            if (renderer == null)
            {
                return;
            }

            var materials = renderer.sharedMaterials;
            for (var slot = 0; slot < materials.Length; slot++)
            {
                var material = materials[slot];
                if (material == null)
                {
                    continue;
                }

                var property = FindColorTextureProperty(material);
                if (string.IsNullOrEmpty(property))
                {
                    continue;
                }

                var texture = material.GetTexture(property) as Texture2D;
                var assetPath = texture != null ? AssetDatabase.GetAssetPath(texture) : string.Empty;
                if (texture == null || string.IsNullOrEmpty(assetPath))
                {
                    continue;
                }

                if (!map.TryGetValue(assetPath, out var target))
                {
                    target = new TextureTarget(texture, assetPath);
                    map.Add(assetPath, target);
                }
                target.Bindings.Add(new MaterialBinding(renderer, slot, property));
            }
        }

        private void ApplyPreview(bool highQuality)
        {
            if (targets.Count == 0)
            {
                status = "没有可预览的贴图，请先收集。";
                return;
            }

            if (adjustmentState == null)
            {
                status = "调色状态未初始化，无法预览。";
                return;
            }

            previewDirty = false;
            previewSelfTestActive = false;
            if (adjustmentState.Settings.IsDefault)
            {
                ClearPreview();
                status = "当前参数为默认值，实时预览已清除并恢复原材质。";
                Repaint();
                return;
            }

            StartRenderPreview(adjustmentState.Settings, highQuality);
            Repaint();
        }

        private void ClearPreview()
        {
            previewDirty = false;
            previewSelfTestActive = false;
            CancelRenderPreview();
            if (independentPreview != null)
            {
                independentPreview.Clear();
            }
            GlobalColorGradingPreviewState.Clear("暂无预览。请在主工具窗口收集贴图后点击刷新预览，或保持实时预览开启并调整参数。");
        }

        private void ClearIndependentPreviewOnly(string message)
        {
            if (independentPreview != null)
            {
                independentPreview.Clear();
            }
            GlobalColorGradingPreviewState.Clear(message);
        }

        private void StartRenderPreview(GlobalColorGradingSettings settings, bool highQuality)
        {
            if (renderPreviewRunning)
            {
                previewDirty = true;
                return;
            }

            ClearPendingRenderPreviewObjects();
            renderPreviewMaterialCache.Clear();
            renderPreviewSettings = settings;
            renderPreviewQueue = new List<TextureTarget>(targets);
            renderPreviewIndex = 0;
            renderPreviewAppliedCount = 0;
            renderPreviewSkippedCount = 0;
            renderPreviewUnsafeBindingCount = 0;
            renderPreviewVersion = previewRequestVersion;
            renderPreviewHighQuality = highQuality;
            renderPreviewEffectiveMaxSize = ResolveRealtimePreviewMaxSize(highQuality);
            renderPreviewRunning = renderPreviewQueue.Count > 0;
            renderPreviewGpuMaterial = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            status = "正在生成" + (highQuality ? "高清" : "快速") + "实时预览 0/" + renderPreviewQueue.Count
                + "\n异步 GPU 回读，实际最长边上限 " + renderPreviewEffectiveMaxSize + "，显存预算 " + previewMemoryBudgetMb + " MB。"
                + (highQuality ? "\n高清预览从原始 PNG 解码，与最终保存使用同一源数据。" : string.Empty);
            Repaint();
        }

        private void ProcessRenderPreviewStep()
        {
            if (!renderPreviewRunning || renderPreviewQueue == null)
            {
                return;
            }

            if (renderPreviewVersion != previewRequestVersion)
            {
                if (renderPreviewReadback != null && !renderPreviewReadback.IsDone)
                {
                    return;
                }

                StopRenderPreviewGeneration(false);
                return;
            }

            if (renderPreviewReadback != null)
            {
                if (!renderPreviewReadback.IsDone)
                {
                    return;
                }

                try
                {
                    if (renderPreviewReadback.HasError)
                    {
                        throw new InvalidOperationException("GPU 异步回读失败。");
                    }

                    var adjustedTexture = renderPreviewReadback.Complete();
                    pendingRenderPreviewObjects.Add(adjustedTexture);
                    pendingPreviewTextures.Add(new PendingPreviewTexture(renderPreviewReadbackTarget, adjustedTexture));
                    renderPreviewAppliedCount++;
                }
                catch (Exception ex)
                {
                    renderPreviewSkippedCount++;
                    Debug.LogException(ex);
                }
                finally
                {
                    renderPreviewReadback.Dispose();
                    renderPreviewReadback = null;
                    renderPreviewReadbackTarget = null;
                }
            }

            while (renderPreviewIndex < renderPreviewQueue.Count)
            {
                var target = renderPreviewQueue[renderPreviewIndex++];
                if (target == null || !target.IsPng)
                {
                    renderPreviewSkippedCount++;
                    continue;
                }

                try
                {
                    var ownsSourceTexture = false;
                    var sourceTexture = LoadRenderPreviewSource(target, out ownsSourceTexture);
                    try
                    {
                        if (TextureGpuPreviewProcessor.SupportsAsyncReadback)
                        {
                            renderPreviewReadbackTarget = target;
                            renderPreviewReadback = TextureGpuPreviewProcessor.BeginPreviewTextureReadback(
                                sourceTexture,
                                renderPreviewSettings,
                                renderPreviewEffectiveMaxSize,
                                renderPreviewGpuMaterial);
                            break;
                        }

                        var adjustedTexture = TextureGpuPreviewProcessor.CreatePreviewTexture(
                            sourceTexture,
                            renderPreviewSettings,
                            renderPreviewEffectiveMaxSize,
                            renderPreviewGpuMaterial);
                        pendingRenderPreviewObjects.Add(adjustedTexture);
                        pendingPreviewTextures.Add(new PendingPreviewTexture(target, adjustedTexture));
                        renderPreviewAppliedCount++;
                        break;
                    }
                    finally
                    {
                        if (ownsSourceTexture)
                        {
                            DestroyImmediate(sourceTexture);
                        }
                    }
                }
                catch (Exception ex)
                {
                    renderPreviewSkippedCount++;
                    Debug.LogException(ex);
                }
            }

            status = "正在生成" + (renderPreviewHighQuality ? "高清" : "快速") + "实时预览 "
                + Mathf.Min(renderPreviewIndex, renderPreviewQueue.Count) + "/" + renderPreviewQueue.Count
                + "\n已生成 " + renderPreviewAppliedCount + " 张，跳过 " + renderPreviewSkippedCount + " 张；场景保持上一版画面直到整批完成。";

            if (renderPreviewIndex >= renderPreviewQueue.Count && renderPreviewReadback == null)
            {
                FinishRenderPreview();
            }
        }

        private Texture2D LoadRenderPreviewSource(TextureTarget target, out bool ownsSourceTexture)
        {
            ownsSourceTexture = false;
            if (renderPreviewHighQuality && target.IsPng)
            {
                var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(target.AssetPath);
                var source = TextureFileUtility.LoadOriginalPngTexture(target.AssetPath, File.ReadAllBytes(absolutePath));
                ownsSourceTexture = true;
                return source;
            }

            var importedTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(target.AssetPath);
            return importedTexture != null ? importedTexture : target.Texture;
        }

        private void FinishRenderPreview()
        {
            var expectedPngCount = renderPreviewQueue.Count(target => target != null && target.IsPng);
            if (pendingPreviewTextures.Count != expectedPngCount)
            {
                ClearPendingRenderPreviewObjects();
                renderPreviewMaterialCache.Clear();
                renderPreviewRunning = false;
                DestroyRenderPreviewGpuMaterial();
                status = "本轮预览未完整生成，已保留上一版有效画面。成功 " + renderPreviewAppliedCount
                    + "/" + expectedPngCount + " 张；请查看 Console 后重试。";
                GlobalColorGradingPreviewState.Clear(status);
                return;
            }

            ApplyPendingPreviewTexturesBatch();
            if (renderPreviewUnsafeBindingCount == 0)
            {
                DestroyObjects(renderPreviewObjects);
            }
            renderPreviewObjects.AddRange(pendingRenderPreviewObjects);
            pendingRenderPreviewObjects.Clear();
            pendingPreviewTextures.Clear();
            renderPreviewMaterialCache.Clear();
            renderPreviewRunning = false;
            DestroyRenderPreviewGpuMaterial();

            var highQualityNeeded = !renderPreviewHighQuality && ResolveRealtimePreviewMaxSize(true) > renderPreviewEffectiveMaxSize;
            highQualityPreviewPending = highQualityPreviewPending && highQualityNeeded;
            status = (renderPreviewHighQuality ? "高清" : "快速") + "实时预览完成：应用 " + renderPreviewAppliedCount + " 张，跳过 " + renderPreviewSkippedCount + " 张。"
                + (renderPreviewUnsafeBindingCount > 0 ? "\n为保证可恢复性，跳过未持久化材质槽：" + renderPreviewUnsafeBindingCount + " 个。" : string.Empty)
                + (highQualityPreviewPending ? "\n参数停止变化后将自动补一轮高清预览。" : string.Empty)
                + (renderPreviewHighQuality ? "\n本轮使用原始 PNG 与匹配的 sRGB/Linear 输出。" : string.Empty)
                + "\n预览不写 PNG；点击保存后才按原图尺寸写入颜色贴图。";
            GlobalColorGradingPreviewState.Clear(status);
            SceneView.RepaintAll();
        }

        private void CancelRenderPreview()
        {
            StopRenderPreviewGeneration(true);

            RestoreRenderPreviewMaterials();
            DestroyObjects(renderPreviewObjects);
            ClearPendingRenderPreviewObjects();
            renderPreviewMaterialCache.Clear();
            SceneView.RepaintAll();
        }

        private void StopRenderPreviewGeneration(bool waitForReadback)
        {
            if (renderPreviewReadback != null)
            {
                if (!renderPreviewReadback.IsDone && !waitForReadback)
                {
                    renderPreviewVersion = -1;
                    return;
                }

                renderPreviewReadback.Dispose();
                renderPreviewReadback = null;
                renderPreviewReadbackTarget = null;
            }

            renderPreviewRunning = false;
            renderPreviewQueue = null;
            renderPreviewIndex = 0;
            renderPreviewAppliedCount = 0;
            renderPreviewSkippedCount = 0;
            renderPreviewUnsafeBindingCount = 0;
            DestroyRenderPreviewGpuMaterial();
            ClearPendingRenderPreviewObjects();
            renderPreviewMaterialCache.Clear();
        }

        private void RestoreRenderPreviewMaterials()
        {
            for (var i = 0; i < renderPreviewRestoreStates.Count; i++)
            {
                var state = renderPreviewRestoreStates[i];
                try
                {
                    state.RestoreOwnedSlots();
                    MaterialPreviewRecoveryJournal.RemoveRenderer(state.RendererId);
                }
                catch (Exception ex)
                {
                    Debug.LogError("Unity全局调色工具恢复临时材质失败：" + ex.Message);
                }
            }
            renderPreviewRestoreStates.Clear();
        }

        private void ApplyPendingPreviewTexturesBatch()
        {
            var rendererMaterials = new Dictionary<Renderer, Material[]>();
            for (var resultIndex = 0; resultIndex < pendingPreviewTextures.Count; resultIndex++)
            {
                var result = pendingPreviewTextures[resultIndex];
                var target = result.Target;
                var adjustedTexture = result.Texture;
                if (target == null || adjustedTexture == null)
                {
                    continue;
                }

                foreach (var binding in target.Bindings)
                {
                    var renderer = binding.Renderer;
                    if (renderer == null)
                    {
                        continue;
                    }

                    var restoreState = CaptureRenderPreviewOriginal(renderer);
                    if (binding.MaterialSlot < 0 || binding.MaterialSlot >= restoreState.OriginalMaterials.Length)
                    {
                        continue;
                    }

                    var baseMaterial = restoreState.OriginalMaterials[binding.MaterialSlot];
                    if (baseMaterial == null || !baseMaterial.HasProperty(binding.PropertyName))
                    {
                        continue;
                    }

                    if (!rendererMaterials.TryGetValue(renderer, out var previewMaterials))
                    {
                        previewMaterials = renderer.sharedMaterials;
                        rendererMaterials.Add(renderer, previewMaterials);
                    }
                    if (binding.MaterialSlot >= previewMaterials.Length)
                    {
                        continue;
                    }

                    var previewMaterial = GetOrCreatePreviewMaterial(baseMaterial, adjustedTexture, binding.PropertyName);
                    if (!MaterialPreviewRecoveryJournal.Record(renderer, binding.MaterialSlot, baseMaterial))
                    {
                        renderPreviewUnsafeBindingCount++;
                        Debug.LogWarning("Unity全局调色工具跳过无法持久恢复的临时材质槽：" + renderer.name);
                        continue;
                    }
                    restoreState.RecordOwnedSlot(binding.MaterialSlot, previewMaterial);
                    previewMaterials[binding.MaterialSlot] = previewMaterial;
                }
            }

            foreach (var pair in rendererMaterials)
            {
                if (pair.Key != null)
                {
                    pair.Key.sharedMaterials = pair.Value;
                }
            }
        }

        private Material GetOrCreatePreviewMaterial(Material baseMaterial, Texture2D adjustedTexture, string propertyName)
        {
            var key = new PreviewMaterialKey(baseMaterial, adjustedTexture, propertyName);
            if (renderPreviewMaterialCache.TryGetValue(key, out var cachedMaterial) && cachedMaterial != null)
            {
                return cachedMaterial;
            }

            var previewMaterial = new Material(baseMaterial)
                {
                    name = baseMaterial.name + "_GlobalColorPreview",
                    hideFlags = HideFlags.HideAndDontSave
                };
            previewMaterial.SetTexture(propertyName, adjustedTexture);
            renderPreviewMaterialCache.Add(key, previewMaterial);
            pendingRenderPreviewObjects.Add(previewMaterial);
            return previewMaterial;
        }

        private void ClearPendingRenderPreviewObjects()
        {
            DestroyObjects(pendingRenderPreviewObjects);
            pendingPreviewTextures.Clear();
        }

        private void DestroyRenderPreviewGpuMaterial()
        {
            if (renderPreviewGpuMaterial == null)
            {
                return;
            }

            UnityEngine.Object.DestroyImmediate(renderPreviewGpuMaterial);
            renderPreviewGpuMaterial = null;
        }

        private static void DestroyObjects(List<UnityEngine.Object> objects)
        {
            for (var i = 0; i < objects.Count; i++)
            {
                if (objects[i] != null)
                {
                    UnityEngine.Object.DestroyImmediate(objects[i]);
                }
            }
            objects.Clear();
        }

        private RenderPreviewRestoreState CaptureRenderPreviewOriginal(Renderer renderer)
        {
            for (var i = 0; i < renderPreviewRestoreStates.Count; i++)
            {
                if (renderPreviewRestoreStates[i].Renderer == renderer)
                {
                    return renderPreviewRestoreStates[i];
                }
            }

            var originalMaterials = renderer.sharedMaterials;
            var copy = new Material[originalMaterials.Length];
            Array.Copy(originalMaterials, copy, originalMaterials.Length);
            var restoreState = new RenderPreviewRestoreState(renderer, copy);
            renderPreviewRestoreStates.Add(restoreState);
            return restoreState;
        }

        private void RunPreviewPassthroughSelfTestInPanel()
        {
            CancelRenderPreview();
            previewDirty = false;
            previewSelfTestActive = true;
            RebuildIndependentPreview(GlobalColorGradingSettings.Default, IndependentPreviewMode.Passthrough, "GPU透传自检已刷新。");
            Repaint();
        }

        private void RunPreviewColorSelfTestInPanel()
        {
            CancelRenderPreview();
            previewDirty = false;
            previewSelfTestActive = true;
            var selfTestSettings = new GlobalColorGradingSettings
            {
                Brightness = 0.35f,
                Contrast = 0.75f,
                Saturation = -0.8f,
                Hue = 35f,
                Temperature = 0.6f,
                Tint = -0.4f,
                Gamma = 0f,
                Shadows = 0.2f,
                Midtones = 0.15f,
                Highlights = -0.1f
            };
            RebuildIndependentPreview(selfTestSettings, IndependentPreviewMode.ColorGrading, "GPU调色自检已刷新。");
            Repaint();
        }

        private void RebuildIndependentPreview(GlobalColorGradingSettings settings, IndependentPreviewMode mode, string prefix)
        {
            if (independentPreview == null)
            {
                independentPreview = new IndependentColorGradingPreview();
            }

            var textures = targets.Select(item => item.Texture);
            var effectivePreviewMaxSize = ResolvePreviewMaxSize();
            if (!independentPreview.Rebuild(textures, settings, effectivePreviewMaxSize, mode, protectCharactersInPreview, out var previewMessage))
            {
                status = prefix + "\n" + previewMessage;
                GlobalColorGradingPreviewState.Clear(status);
                return;
            }

            status = prefix
                + "\n" + previewMessage
                + "\n这是 GPU Shader 自检/参考窗口；Game/Scene 实时预览使用临时克隆材质，独立窗口本身不修改材质或 PNG。";
            if (mode == IndependentPreviewMode.Passthrough)
            {
                status += "\n请确认上方源图和下方透传输出一致；如果下方变灰，说明 GPU 输入/采样失败。";
            }
            else if (settings.IsDefault)
            {
                status += "\n当前参数为默认值，上下预览应基本一致。";
            }
            else
            {
                status += "\n请确认下方保留画面细节并出现调色变化；如果透传正常但调色变灰，说明调色 Shader 失败。实时预览和保存会使用同一套 GPU 调色公式。";
            }
            GlobalColorGradingPreviewState.Publish(
                independentPreview.SourceTexture,
                independentPreview.AdjustedTexture,
                independentPreview.SourceDescription,
                previewSelfTestActive,
                status);
        }

        private void OnUndoRedoPerformed()
        {
            CancelActiveSaveOperationImmediately("Undo/Redo 前已取消进行中的保存并恢复。", false);
            CancelRenderPreview();
            if (lastSaveState != null && lastSaveState.HasAppliedStateChanged(lastKnownSaveApplied))
            {
                lastSaveState.RestoreCurrent();
                lastKnownSaveApplied = lastSaveState.Applied;
                status = lastKnownSaveApplied ? "已重做全局调色贴图保存。" : "已撤回全局调色贴图保存。";
            }
            ClearPreview();
            Repaint();
        }

        private void OnBeforeAssemblyReload()
        {
            RestoreTransientStateBeforeEditorTransition("脚本域重载前已取消保存并恢复。");
        }

        private void OnCompilationStarted(object context)
        {
            RestoreTransientStateBeforeEditorTransition(
                "脚本编译前已取消保存并恢复。",
                "脚本开始编译前已恢复实时预览临时材质，并取消进行中的保存。");
        }

        private void OnEditorQuitting()
        {
            RestoreTransientStateBeforeEditorTransition("Unity 退出前已取消保存并恢复。");
        }

        private void OnPlayModeStateChanged(PlayModeStateChange state)
        {
            if (state == PlayModeStateChange.ExitingEditMode)
            {
                RestoreTransientStateBeforeEditorTransition(
                    "进入 PlayMode 前已取消保存并恢复。",
                    "进入 PlayMode 前已恢复实时预览临时材质，并取消进行中的保存。");
            }
        }

        private void OnSceneSaving(Scene scene, string path)
        {
            RestoreTransientStateBeforeEditorTransition(
                "保存场景前已取消贴图保存并恢复。",
                "保存场景前已恢复实时预览临时材质，并取消贴图保存，避免临时状态写入工程。");
        }

        private void RestoreTransientStateBeforeEditorTransition(string saveReason, string nextStatus = null)
        {
            CancelActiveSaveOperationImmediately(saveReason, false);
            CancelRenderPreview();
            if (!string.IsNullOrEmpty(nextStatus))
            {
                status = nextStatus;
            }
        }

        private void OnEditorUpdate()
        {
            if (saveOperation != null)
            {
                ProcessSaveOperationStep();
                return;
            }

            var now = EditorApplication.timeSinceStartup;
            if (renderPreviewRunning)
            {
                ProcessRenderPreviewStep();
                if (now >= nextPreviewUiRepaintTime)
                {
                    nextPreviewUiRepaintTime = now + 0.1d;
                    Repaint();
                }
            }

            if (realtimePreview && previewDirty && !renderPreviewRunning && now >= previewDueTime)
            {
                previewDirty = false;
                if (adjustmentState == null)
                {
                    status = "调色状态未初始化，无法预览。";
                    Repaint();
                    return;
                }

                var highQuality = now - lastPreviewInputTime >= HighQualityPreviewIdleSeconds;
                if (highQuality)
                {
                    highQualityPreviewPending = false;
                }
                ApplyPreview(highQuality);
                Repaint();
            }

            if (!realtimePreview
                || previewDirty
                || renderPreviewRunning
                || !highQualityPreviewPending
                || adjustmentState == null
                || !adjustmentState.Settings.HasAdjustments
                || now - lastPreviewInputTime < HighQualityPreviewIdleSeconds)
            {
                return;
            }

            highQualityPreviewPending = false;
            StartRenderPreview(adjustmentState.Settings, true);
            Repaint();
        }

        private void SchedulePreview(string nextStatus)
        {
            var now = EditorApplication.timeSinceStartup;
            var wasDirty = previewDirty;
            previewRequestVersion++;
            previewDirty = true;
            lastPreviewInputTime = now;
            highQualityPreviewPending = true;
            if (!wasDirty)
            {
                previewDueTime = now + Mathf.Max(0.12f, previewDelayMs / 1000f);
            }
            status = nextStatus;
            Repaint();
        }

        private void SavePreviewPrefs()
        {
            EditorPrefs.SetBool(RealtimePreviewPrefKey, realtimePreview);
            EditorPrefs.SetInt(PreviewDelayPrefKey, previewDelayMs);
            EditorPrefs.SetBool(ProtectCharactersPreviewPrefKey, protectCharactersInPreview);
            EditorPrefs.SetInt(PreviewMaxSizePrefKey, previewMaxSize);
            EditorPrefs.SetInt(PreviewMemoryBudgetPrefKey, previewMemoryBudgetMb);
        }

        private void UpgradeOldPreviewDefault()
        {
            if (previewMaxSize != 1280 || EditorPrefs.GetBool(PreviewDefaultUpgradePrefKey, false))
            {
                return;
            }

            previewMaxSize = DefaultPreviewResolution;
            EditorPrefs.SetInt(PreviewMaxSizePrefKey, previewMaxSize);
            EditorPrefs.SetBool(PreviewDefaultUpgradePrefKey, true);
        }

        private int ResolvePreviewMaxSize()
        {
            if (previewMaxSize == FollowPreviewWindowResolution)
            {
                return GlobalColorGradingPreviewWindow.GetFollowWindowMaxSize(DefaultPreviewResolution);
            }

            return NormalizePreviewResolutionValue(previewMaxSize);
        }

        private int ResolveRealtimePreviewMaxSize(bool highQuality)
        {
            var requestedMaxSize = highQuality
                ? ResolvePreviewMaxSize()
                : Mathf.Min(ResolvePreviewMaxSize(), InteractivePreviewMaxSize);
            var pngCount = targets.Count(target => target != null && target.IsPng);
            return TextureGpuPreviewProcessor.CalculateBudgetedMaxSize(
                requestedMaxSize,
                pngCount,
                previewMemoryBudgetMb,
                2);
        }

        private static int NormalizePreviewMemoryBudget(int value)
        {
            var best = PreviewMemoryBudgetValues[0];
            var bestDistance = Mathf.Abs(value - best);
            for (var i = 1; i < PreviewMemoryBudgetValues.Length; i++)
            {
                var distance = Mathf.Abs(value - PreviewMemoryBudgetValues[i]);
                if (distance < bestDistance)
                {
                    best = PreviewMemoryBudgetValues[i];
                    bestDistance = distance;
                }
            }
            return best;
        }

        private static int NormalizePreviewResolutionValue(int value)
        {
            if (value == FollowPreviewWindowResolution)
            {
                return FollowPreviewWindowResolution;
            }

            return Mathf.Clamp(value <= 0 ? DefaultPreviewResolution : value, 512, MaxPreviewResolution);
        }

        private static string FindColorTextureProperty(Material material)
        {
            for (var i = 0; i < ColorTextureProperties.Length; i++)
            {
                if (material.HasProperty(ColorTextureProperties[i]))
                {
                    return ColorTextureProperties[i];
                }
            }
            return null;
        }

        private sealed class TextureTarget
        {
            public TextureTarget(Texture2D texture, string assetPath)
            {
                Texture = texture;
                AssetPath = assetPath;
                Bindings = new List<MaterialBinding>();
            }

            public Texture2D Texture { get; private set; }
            public string AssetPath { get; private set; }
            public List<MaterialBinding> Bindings { get; private set; }
            public bool IsPng { get { return string.Equals(Path.GetExtension(AssetPath), ".png", StringComparison.OrdinalIgnoreCase); } }
        }

        private sealed class PendingPreviewTexture
        {
            public PendingPreviewTexture(TextureTarget target, Texture2D texture)
            {
                Target = target;
                Texture = texture;
            }

            public TextureTarget Target { get; private set; }
            public Texture2D Texture { get; private set; }
        }

        private struct MaterialBinding
        {
            public MaterialBinding(Renderer renderer, int materialSlot, string propertyName)
            {
                Renderer = renderer;
                MaterialSlot = materialSlot;
                PropertyName = propertyName;
            }

            public Renderer Renderer { get; private set; }
            public int MaterialSlot { get; private set; }
            public string PropertyName { get; private set; }
        }

        private sealed class RenderPreviewRestoreState
        {
            private readonly Dictionary<int, Material> ownedPreviewMaterials = new Dictionary<int, Material>();

            public RenderPreviewRestoreState(Renderer renderer, Material[] originalMaterials)
            {
                Renderer = renderer;
                OriginalMaterials = originalMaterials;
                RendererId = MaterialPreviewRecoveryJournal.GetRendererId(renderer);
            }

            public Renderer Renderer { get; private set; }
            public string RendererId { get; private set; }
            public Material[] OriginalMaterials { get; private set; }

            public void RecordOwnedSlot(int materialSlot, Material previewMaterial)
            {
                ownedPreviewMaterials[materialSlot] = previewMaterial;
            }

            public void RestoreOwnedSlots()
            {
                if (Renderer == null || ownedPreviewMaterials.Count == 0)
                {
                    return;
                }

                var currentMaterials = Renderer.sharedMaterials;
                var changed = false;
                foreach (var pair in ownedPreviewMaterials)
                {
                    var slot = pair.Key;
                    if (slot < 0 || slot >= currentMaterials.Length || slot >= OriginalMaterials.Length)
                    {
                        continue;
                    }
                    if (currentMaterials[slot] != pair.Value)
                    {
                        continue;
                    }

                    currentMaterials[slot] = OriginalMaterials[slot];
                    changed = true;
                }

                if (changed)
                {
                    Renderer.sharedMaterials = currentMaterials;
                }
            }
        }

        private struct PreviewMaterialKey : IEquatable<PreviewMaterialKey>
        {
            private readonly int materialId;
            private readonly int textureId;
            private readonly string propertyName;

            public PreviewMaterialKey(Material material, Texture texture, string propertyName)
            {
                materialId = material != null ? material.GetInstanceID() : 0;
                textureId = texture != null ? texture.GetInstanceID() : 0;
                this.propertyName = propertyName ?? string.Empty;
            }

            public bool Equals(PreviewMaterialKey other)
            {
                return materialId == other.materialId
                    && textureId == other.textureId
                    && string.Equals(propertyName, other.propertyName, StringComparison.Ordinal);
            }

            public override bool Equals(object obj)
            {
                return obj is PreviewMaterialKey other && Equals(other);
            }

            public override int GetHashCode()
            {
                unchecked
                {
                    var hashCode = materialId;
                    hashCode = (hashCode * 397) ^ textureId;
                    hashCode = (hashCode * 397) ^ propertyName.GetHashCode();
                    return hashCode;
                }
            }
        }

    }
}

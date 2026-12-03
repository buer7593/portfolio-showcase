using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    public sealed class Hybrid3DWindow : EditorWindow
    {
        private string poyoApiKey;
        private string tripoApiKey;
        private string meshyApiKey;
        private string hunyuanSecretId;
        private string hunyuanSecretKey;
        private string proxyUrl;
        private string imagePath;
        private readonly string[] poyoMultiviewImagePaths = new string[8];
        private string singleMultiviewFolder;
        private string simplifyInputModelPath;
        private string hunyuanUvInputModelPath;
        private string meshyInputModelPath;
        private string textureImagePath;
        private string batchRootFolder;
        private string batchStatus;
        private string batchCurrentTask;
        private string batchFailures;
        private string batchManifestPath;
        private string meshyModel;
        private string tripoModel;
        private string hunyuan3DApiKey;
        private string hunyuan3DModel;
        private string hunyuan3DPreferredFormat;
        private string hunyuan3DGenerateType;
        private string hunyuan3DPolygonType;
        private string hunyuan3DReduceFaceLevel;
        private string status;
        private int selectedTripoModelIndex;
        private int selectedMeshyModelIndex;
        private int selectedHunyuan3DModelIndex;
        private int selectedHunyuan3DFormatIndex;
        private int selectedHunyuan3DGenerateTypeIndex;
        private int selectedHunyuan3DPolygonTypeIndex;
        private int selectedHunyuan3DReduceFaceLevelIndex;
        private int recoverStageIndex;
        private int recoverHistoryIndex;
        private int faceLimit;
        private int pollSeconds;
        private int timeoutMinutes;
        private int hunyuan3DFaceCount;
        private int hunyuan3DPollSeconds;
        private int hunyuan3DTimeoutMinutes;
        private int selectedGenerationSourceIndex;
        private int batchConcurrency = 2;
        private int batchTotal;
        private int batchDone;
        private int simplifyTargetTriangles;
        private float simplifyRatio = 0.5f;
        private bool proxyEnabled;
        private bool hunyuan3DEnablePbr;
        private bool hunyuan3DUsePreferredFormat;
        private bool hunyuan3DUseFaceCount;
        private bool hunyuan3DTexturePaint;
        private bool hunyuan3DLowPolyTopology;
        private bool hunyuan3DUvUnwrap;
        private bool runSimplify;
        private bool simplifyUseTargetTriangles = true;
        private bool simplifyFastMode = true;
        private bool runHunyuanUv;
        private bool runMeshyTexture = true;
        private bool meshyKeepUv = true;
        private bool meshyRemoveLighting = true;
        private bool meshyEnablePbr = true;
        private bool meshyHdTexture;
        private bool meshyGenerateTexture = true;
        private bool meshyGeneratePbr = true;
        private bool meshyGenerateHdTexture;
        private bool tripoTexture;
        private bool tripoPbr;
        private bool tripoQuad;
        private bool tripoContinueOnError;
        private bool poyoMultiviewEnabled;
        private bool batchRunning;
        private Vector2 scrollPosition;
        private TripoGenerationResult lastResult;
        private TripoGenerationResult tripoStageResult;
        private TripoGenerationResult simplifyStageResult;
        private HunyuanGenerationResult hunyuanUvStageResult;
        private TripoGenerationResult meshyStageResult;
        private string stageGenerationSourceLabel;
        private string recoverTaskId;
        private string recoverStatus;
        private string scanStatus;
        private string simplifySceneGlobalObjectId;
        private HybridUnityAssetImporter.SceneModelContext simplifySceneContext;
        private HybridCloudTaskRegistry.Record[] recoverHistory = Array.Empty<HybridCloudTaskRegistry.Record>();
        private const int BatchPreviewTaskDisplayLimit = 50;
        private readonly object batchManifestLock = new object();
        private readonly Dictionary<string, BatchManifestItem> batchManifestItems = new Dictionary<string, BatchManifestItem>(StringComparer.OrdinalIgnoreCase);

        private static readonly string[] RecoverStageLabels =
        {
            "混元 3D 生成",
            "混元 UV",
            "Tripo 官方",
            "PoyoAI",
            "Meshy 贴图"
        };

        private readonly struct PipelineInputState
        {
            public readonly bool UseMeshyInputModel;
            public readonly bool UseSimplifyInputModel;
            public readonly bool UseHunyuanInputModel;

            public PipelineInputState(bool useMeshyInputModel, bool useSimplifyInputModel, bool useHunyuanInputModel)
            {
                UseMeshyInputModel = useMeshyInputModel;
                UseSimplifyInputModel = useSimplifyInputModel;
                UseHunyuanInputModel = useHunyuanInputModel;
            }

            public bool SkipsModelGeneration => UseMeshyInputModel || UseSimplifyInputModel || UseHunyuanInputModel;
        }
        private CancellationTokenSource cancellationTokenSource;

        private static readonly string[] GenerationSourceLabels =
        {
            "PoyoAI",
            "Tripo 官方",
            "Hunyuan 3D",
            "Meshy"
        };

        private static readonly string[] Hunyuan3DModelLabels =
        {
            "3.1 - 混元生 3D",
            "3.0 - 混元生 3D",
            "自定义"
        };

        private static readonly string[] Hunyuan3DModelValues =
        {
            "3.1",
            "3.0",
            string.Empty
        };

        private static readonly string[] Hunyuan3DFormatOptions =
        {
            "GLB",
            "OBJ"
        };

        private static readonly string[] Hunyuan3DGenerateTypeLabels =
        {
            "Normal - 常规",
            "LowPoly - 低多边形",
            "Geometry - 白模",
            "Sketch - 草图"
        };

        private static readonly string[] Hunyuan3DGenerateTypeValues =
        {
            "Normal",
            "LowPoly",
            "Geometry",
            "Sketch"
        };

        private static readonly string[] Hunyuan3DPolygonTypeLabels =
        {
            "三角面",
            "四边面"
        };

        private static readonly string[] Hunyuan3DPolygonTypeValues =
        {
            "triangle",
            "quadrilateral"
        };

        private static readonly string[] TripoModelLabels =
        {
            "P1 - 智能网格",
            "H3.1 - 最高质量",
            "自定义 Model ID"
        };

        private static readonly string[] TripoModelValues =
        {
            "P1-20260311",
            "v3.1-20260211",
            string.Empty
        };

        private static readonly string[] MeshyModelValues =
        {
            "meshy-6",
            "latest",
            "meshy-5",
            "meshy-4"
        };

        private static readonly ViewSlot[] CoreViewSlots =
        {
            new ViewSlot("front", "正面", "正面", "正视图", "主视图", "front", "main", "reference"),
            new ViewSlot("left", "左侧", "左侧", "左视图", "left"),
            new ViewSlot("back", "背面", "背面", "背视图", "后视图", "back"),
            new ViewSlot("right", "右侧", "右侧", "右视图", "right")
        };

        private static readonly ViewSlot[] ExtendedViewSlots =
        {
            new ViewSlot("top", "顶部", "顶部", "顶视图", "top"),
            new ViewSlot("bottom", "底部", "底部", "底视图", "bottom"),
            new ViewSlot("left_front", "左前 45 度", "左前", "左前45", "左前45度", "左前 45 度", "left_front", "front_left"),
            new ViewSlot("right_front", "右前 45 度", "右前", "右前45", "右前45度", "右前 45 度", "right_front", "front_right")
        };

        private static readonly ViewSlot[] AllViewSlots = CoreViewSlots.Concat(ExtendedViewSlots).ToArray();

        private sealed class ViewSlot
        {
            public readonly string Type;
            public readonly string Label;
            public readonly string[] Aliases;

            public ViewSlot(string type, string label, params string[] aliases)
            {
                Type = type;
                Label = label;
                Aliases = aliases ?? Array.Empty<string>();
            }
        }

        [Serializable]
        private sealed class ViewInputRecord
        {
            public string view_type;
            public string label;
            public string path;
        }

        private sealed class PipelineRequest
        {
            public string Name;
            public string ImagePath;
            public string InputMode;
            public string[] MultiViewPaths = Array.Empty<string>();
            public ViewInputRecord[] ViewInputs = Array.Empty<ViewInputRecord>();
            public string TextureImagePath;
            public string StatusFilePath;
            public bool IsBatch;
            public bool TextureImageUsedForMeshyGeneration;
            public bool TextureImageUsedForMeshy;
        }

        private sealed class PipelineRunResult
        {
            public PipelineRequest Request;
            public TripoGenerationResult FinalResult;
            public TripoGenerationResult TripoResult;
            public TripoGenerationResult SimplifyResult;
            public HunyuanGenerationResult HunyuanUvResult;
            public TripoGenerationResult MeshyResult;
            public double ElapsedSeconds;
        }

        private sealed class BatchJob
        {
            public string Name;
            public string Folder;
            public string ImagePath;
            public string InputMode;
            public string[] MultiViewPaths = Array.Empty<string>();
            public ViewInputRecord[] ViewInputs = Array.Empty<ViewInputRecord>();
            public string TextureImagePath;
            public string StatusFilePath;
        }

        private sealed class FolderImageInputSet
        {
            public string[] Images = Array.Empty<string>();
            public string[] SingleImagePaths = Array.Empty<string>();
            public string TextureImagePath;
            public ViewInputRecord[] ViewInputs = Array.Empty<ViewInputRecord>();
            public bool HasMultiview => ViewInputs != null && ViewInputs.Length > 0;
        }

        private sealed class BatchPreviewSummary
        {
            public string RootFolder;
            public int FolderCount;
            public int TaskCount;
            public int MultiviewTaskCount;
            public int SingleImageTaskCount;
            public int TextureReferenceCount;
            public BatchPreviewFolder[] Folders = Array.Empty<BatchPreviewFolder>();
        }

        private sealed class BatchPreviewFolder
        {
            public string Folder;
            public FolderImageInputSet InputSet;
            public BatchJob[] Jobs = Array.Empty<BatchJob>();
            public string Warning;
        }

        [Serializable]
        private sealed class BatchJobStatus
        {
            public string job_name;
            public string folder;
            public string provider;
            public string input_mode;
            public string status;
            public string error;
            public string input_image;
            public string texture_image;
            public bool texture_image_used_for_meshy;
            public string meshy_texture_image;
            public string meshy_generation_texture_image;
            public string meshy_retexture_image;
            public string[] multiview_images;
            public ViewInputRecord[] view_inputs;
            public string tripo_task_id;
            public string simplify_task_id;
            public string hunyuan_uv_task_id;
            public string meshy_task_id;
            public string model_path;
            public string model_asset_path;
            public string prefab_path;
            public double elapsed_seconds;
            public string elapsed_time;
        }

        [Serializable]
        private sealed class BatchManifest
        {
            public string batch_root;
            public string provider;
            public string status;
            public string updated_at;
            public int total;
            public int success;
            public int failed;
            public int cancelled;
            public int import_failed;
            public BatchManifestItem[] tasks;
        }

        [Serializable]
        private sealed class BatchManifestItem
        {
            public string job_name;
            public string source_folder;
            public string input_mode;
            public string input_image;
            public string[] input_images;
            public ViewInputRecord[] view_inputs;
            public string texture_reference_image;
            public string status_file_path;
            public string status;
            public string error;
            public string model_path;
            public string model_asset_path;
            public string prefab_path;
            public double elapsed_seconds;
            public string elapsed_time;
        }

        [MenuItem("Tools/Xx工具箱/Hybrid/混合3D生成器")]
        public static void Open()
        {
            GetWindow<Hybrid3DWindow>("Hybrid 3D");
        }

        private void OnEnable()
        {
            poyoApiKey = Hybrid3DSettings.PoyoApiKey;
            tripoApiKey = Hybrid3DSettings.TripoApiKey;
            meshyApiKey = Hybrid3DSettings.MeshyApiKey;
            hunyuan3DApiKey = Hunyuan3DSettings.ApiKey;
            hunyuanSecretId = Hybrid3DSettings.HunyuanSecretId;
            hunyuanSecretKey = Hybrid3DSettings.HunyuanSecretKey;
            proxyEnabled = Hybrid3DSettings.ProxyEnabled;
            proxyUrl = Hybrid3DSettings.ProxyUrl;
            poyoMultiviewEnabled = Hybrid3DSettings.PoyoMultiviewEnabled;
            for (var i = 0; i < poyoMultiviewImagePaths.Length; i++)
            {
                poyoMultiviewImagePaths[i] = Hybrid3DSettings.GetPoyoMultiviewImagePath(i);
            }

            singleMultiviewFolder = Hybrid3DSettings.SingleMultiviewFolder;
            simplifyInputModelPath = Hybrid3DSettings.SimplifyInputModelPath;
            simplifySceneGlobalObjectId = Hybrid3DSettings.SimplifySceneGlobalObjectId;
            hunyuanUvInputModelPath = Hybrid3DSettings.HunyuanUvInputModelPath;
            LoadTripoSmartMeshSettings();
            meshyModel = Hybrid3DSettings.MeshyModel;
            meshyInputModelPath = Hybrid3DSettings.MeshyInputModelPath;
            textureImagePath = Hybrid3DSettings.TextureImagePath;
            batchRootFolder = Hybrid3DSettings.BatchRootFolder;
            batchConcurrency = Hybrid3DSettings.BatchConcurrency;
            LoadHunyuan3DSettings();
            meshyKeepUv = Hybrid3DSettings.MeshyKeepUv;
            meshyRemoveLighting = Hybrid3DSettings.MeshyRemoveLighting;
            meshyEnablePbr = Hybrid3DSettings.MeshyEnablePbr;
            meshyHdTexture = Hybrid3DSettings.MeshyHdTexture;
            meshyGenerateTexture = Hybrid3DSettings.MeshyGenerateTexture;
            meshyGeneratePbr = Hybrid3DSettings.MeshyGeneratePbr;
            meshyGenerateHdTexture = Hybrid3DSettings.MeshyGenerateHdTexture;
            runSimplify = Hybrid3DSettings.RunSimplify;
            simplifyUseTargetTriangles = Hybrid3DSettings.SimplifyUseTargetTriangles;
            simplifyTargetTriangles = Hybrid3DSettings.SimplifyTargetTriangles;
            simplifyRatio = Hybrid3DSettings.SimplifyRatio;
            simplifyFastMode = Hybrid3DSettings.SimplifyFastMode;
            runHunyuanUv = Hybrid3DSettings.RunHunyuanUv;
            runMeshyTexture = Hybrid3DSettings.RunMeshyTexture;
            selectedGenerationSourceIndex = ResolveGenerationSourceIndex();
            recoverHistory = HybridCloudTaskRegistry.LoadRecent(50);
            selectedMeshyModelIndex = Array.IndexOf(MeshyModelValues, meshyModel);
            if (selectedMeshyModelIndex < 0)
            {
                selectedMeshyModelIndex = 0;
                meshyModel = MeshyModelValues[selectedMeshyModelIndex];
            }

            status = "就绪";
        }

        private void LoadTripoSmartMeshSettings()
        {
            tripoApiKey = TripoSmartMeshSettings.ApiKey;
            tripoModel = TripoSmartMeshSettings.ModelVersion;
            faceLimit = TripoSmartMeshSettings.FaceLimit;
            tripoQuad = TripoSmartMeshSettings.QuadMesh;
            tripoContinueOnError = TripoSmartMeshSettings.ContinueOnError;
            pollSeconds = TripoSmartMeshSettings.PollSeconds;
            timeoutMinutes = TripoSmartMeshSettings.TimeoutMinutes;
            TripoSmartMeshSettings.OutputFolder = TripoSmartMeshSettings.DefaultOutputFolder;
            TripoSmartMeshSettings.AutoDownload = true;
            TripoSmartMeshSettings.AutoImport = true;
            TripoSmartMeshSettings.OutputFormat = "FBX";

            selectedTripoModelIndex = Array.IndexOf(TripoModelValues, tripoModel);
            if (selectedTripoModelIndex < 0)
            {
                selectedTripoModelIndex = TripoModelLabels.Length - 1;
            }
        }

        private void LoadHunyuan3DSettings()
        {
            hunyuan3DApiKey = Hunyuan3DSettings.ApiKey;
            hunyuan3DModel = Hunyuan3DSettings.Model;
            hunyuan3DPreferredFormat = Hunyuan3DSettings.NormalizePreferredFormat(Hunyuan3DSettings.PreferredFormat);
            hunyuan3DGenerateType = Hunyuan3DSettings.GenerateType;
            hunyuan3DPolygonType = Hunyuan3DSettings.PolygonType;
            hunyuan3DEnablePbr = Hunyuan3DSettings.EnablePbr;
            hunyuan3DUsePreferredFormat = Hunyuan3DSettings.UsePreferredFormat;
            hunyuan3DUseFaceCount = Hunyuan3DSettings.UseFaceCount;
            hunyuan3DFaceCount = Hunyuan3DSettings.FaceCount;
            hunyuan3DTexturePaint = Hunyuan3DSettings.TexturePaint;
            hunyuan3DLowPolyTopology = Hunyuan3DSettings.LowPolyTopology;
            hunyuan3DUvUnwrap = Hunyuan3DSettings.UvUnwrap;
            hunyuan3DReduceFaceLevel = Hunyuan3DSettings.ReduceFaceLevel;
            hunyuan3DPollSeconds = Hunyuan3DSettings.PollSeconds;
            hunyuan3DTimeoutMinutes = Hunyuan3DSettings.TimeoutMinutes;

            selectedHunyuan3DModelIndex = Array.IndexOf(Hunyuan3DModelValues, hunyuan3DModel);
            if (selectedHunyuan3DModelIndex < 0)
            {
                selectedHunyuan3DModelIndex = Hunyuan3DModelLabels.Length - 1;
            }

            selectedHunyuan3DFormatIndex = Array.IndexOf(Hunyuan3DFormatOptions, hunyuan3DPreferredFormat);
            if (selectedHunyuan3DFormatIndex < 0)
            {
                selectedHunyuan3DFormatIndex = 0;
                hunyuan3DPreferredFormat = Hunyuan3DFormatOptions[0];
            }

            selectedHunyuan3DGenerateTypeIndex = Array.IndexOf(Hunyuan3DGenerateTypeValues, hunyuan3DGenerateType);
            if (selectedHunyuan3DGenerateTypeIndex < 0)
            {
                selectedHunyuan3DGenerateTypeIndex = 0;
                hunyuan3DGenerateType = Hunyuan3DGenerateTypeValues[0];
            }

            selectedHunyuan3DPolygonTypeIndex = Array.IndexOf(Hunyuan3DPolygonTypeValues, hunyuan3DPolygonType);
            if (selectedHunyuan3DPolygonTypeIndex < 0)
            {
                selectedHunyuan3DPolygonTypeIndex = 0;
                hunyuan3DPolygonType = Hunyuan3DPolygonTypeValues[0];
            }

            selectedHunyuan3DReduceFaceLevelIndex = Array.IndexOf(Hunyuan3DEditorUi.ReduceFaceLevelValues, hunyuan3DReduceFaceLevel);
            if (selectedHunyuan3DReduceFaceLevelIndex < 0)
            {
                selectedHunyuan3DReduceFaceLevelIndex = 1;
                hunyuan3DReduceFaceLevel = Hunyuan3DEditorUi.ReduceFaceLevelValues[selectedHunyuan3DReduceFaceLevelIndex];
            }
        }

        private void OnDisable()
        {
            cancellationTokenSource?.Cancel();
            cancellationTokenSource?.Dispose();
            cancellationTokenSource = null;
        }

        private void OnGUI()
        {
            scrollPosition = EditorGUILayout.BeginScrollView(scrollPosition);
            try
            {
                EditorGUILayout.LabelField("Tripo + Hunyuan UV + Meshy", EditorStyles.boldLabel);
                EditorGUILayout.Space(6);
                DrawCredentials();
                DrawPipeline();
                DrawStatus();
                DrawRecoverPanel();
                DrawStageResults();
                DrawLastResult();
            }
            finally
            {
                EditorGUILayout.EndScrollView();
            }
        }

        private void DrawCredentials()
        {
            EditorGUI.BeginChangeCheck();
            poyoApiKey = EditorGUILayout.PasswordField("PoyoAI Key", poyoApiKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存"))
                {
                    Hybrid3DSettings.PoyoApiKey = poyoApiKey;
                    status = "已保存";
                }

                if (GUILayout.Button("清空"))
                {
                    poyoApiKey = string.Empty;
                    Hybrid3DSettings.PoyoApiKey = string.Empty;
                    status = "已清空";
                }
            }

            tripoApiKey = EditorGUILayout.PasswordField("Tripo 官方 Key", tripoApiKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存"))
                {
                    Hybrid3DSettings.TripoApiKey = tripoApiKey;
                    status = "已保存";
                }

                if (GUILayout.Button("清空"))
                {
                    tripoApiKey = string.Empty;
                    Hybrid3DSettings.TripoApiKey = string.Empty;
                    status = "已清空";
                }
            }

            meshyApiKey = EditorGUILayout.PasswordField("Meshy Key", meshyApiKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存"))
                {
                    meshyApiKey = (meshyApiKey ?? string.Empty).Trim();
                    Hybrid3DSettings.MeshyApiKey = meshyApiKey;
                    status = "已保存";
                }

                if (GUILayout.Button("清空"))
                {
                    meshyApiKey = string.Empty;
                    Hybrid3DSettings.MeshyApiKey = string.Empty;
                    status = "已清空";
                }
            }

            hunyuan3DApiKey = EditorGUILayout.PasswordField("混元 3D Key", hunyuan3DApiKey);
            hunyuanSecretId = EditorGUILayout.PasswordField("腾讯云 SecretId", hunyuanSecretId);
            hunyuanSecretKey = EditorGUILayout.PasswordField("腾讯云 SecretKey", hunyuanSecretKey);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("保存"))
                {
                    Hunyuan3DSettings.ApiKey = hunyuan3DApiKey;
                    Hunyuan3DSettings.SecretId = hunyuanSecretId;
                    Hunyuan3DSettings.SecretKey = hunyuanSecretKey;
                    Hybrid3DSettings.HunyuanSecretId = hunyuanSecretId;
                    Hybrid3DSettings.HunyuanSecretKey = hunyuanSecretKey;
                    status = "已保存";
                }

                if (GUILayout.Button("清空"))
                {
                    hunyuan3DApiKey = string.Empty;
                    hunyuanSecretId = string.Empty;
                    hunyuanSecretKey = string.Empty;
                    Hunyuan3DSettings.ApiKey = string.Empty;
                    Hunyuan3DSettings.SecretId = string.Empty;
                    Hunyuan3DSettings.SecretKey = string.Empty;
                    Hybrid3DSettings.HunyuanSecretId = string.Empty;
                    Hybrid3DSettings.HunyuanSecretKey = string.Empty;
                    status = "已清空";
                }
            }

            proxyEnabled = EditorGUILayout.Toggle("使用代理", proxyEnabled);
            using (new EditorGUI.DisabledScope(!proxyEnabled))
            {
                proxyUrl = EditorGUILayout.TextField("代理地址", proxyUrl);
            }

            pollSeconds = EditorGUILayout.IntSlider("轮询间隔/秒", pollSeconds, 3, 30);
            timeoutMinutes = EditorGUILayout.IntSlider("超时/分钟", timeoutMinutes, 5, 90);

            if (EditorGUI.EndChangeCheck())
            {
                SaveSettings();
            }
        }

        private void DrawPipeline()
        {
            var directHunyuanUvInput = !string.IsNullOrWhiteSpace(hunyuanUvInputModelPath);
            var directMeshyInput = !IsMeshyGenerationSource() && !string.IsNullOrWhiteSpace(meshyInputModelPath);
            var directSimplifyInput = !directHunyuanUvInput && !directMeshyInput && !string.IsNullOrWhiteSpace(simplifyInputModelPath);
            var inputState = GetPipelineInputState();
            var useMeshyInputModel = inputState.UseMeshyInputModel;
            var useHunyuanInputModelForUi = inputState.UseHunyuanInputModel;
            var skipTripoForInputModel = directHunyuanUvInput || directMeshyInput || directSimplifyInput;
            var hunyuanTexturedGenerationForUi = !skipTripoForInputModel && IsHunyuanGenerationSource() && hunyuan3DTexturePaint;
            var hunyuanUvGenerationForUi = !skipTripoForInputModel && IsHunyuanGenerationSource() && hunyuan3DUvUnwrap;
            var meshyTexturedGenerationForUi = !skipTripoForInputModel && IsMeshyGenerationSource() && meshyGenerateTexture;
            var hasActiveBatchInput = HasActiveBatchInput();

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("输入", EditorStyles.boldLabel);
            if (hasActiveBatchInput)
            {
                EditorGUILayout.HelpBox("已识别到批量任务，上方单任务输入已锁定；批量会使用下方批量目录识别结果。", MessageType.Info);
            }

            var useMultiviewInput = IsMultiviewInputEnabled();
            if (!skipTripoForInputModel)
            {
                var canUseMultiview = CanUseMultiviewForCurrentSource();
                using (new EditorGUI.DisabledScope(!canUseMultiview || hasActiveBatchInput))
                {
                    poyoMultiviewEnabled = EditorGUILayout.Toggle("多视图输入", canUseMultiview && poyoMultiviewEnabled);
                }

                if (!canUseMultiview && poyoMultiviewEnabled)
                {
                    EditorGUILayout.HelpBox(GetMultiviewUnavailableMessage(), MessageType.Info);
                }
                else if (IsMultiviewInputEnabled())
                {
                    EditorGUILayout.HelpBox(GetMultiviewHelpText(), MessageType.Info);
                    using (new EditorGUI.DisabledScope(hasActiveBatchInput))
                    {
                        DrawSingleMultiviewFolderInput(GetVisibleViewSlotsForCurrentSource());
                    }
                }
            }

            using (new EditorGUI.DisabledScope(useMultiviewInput || hasActiveBatchInput))
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.TextField("参考图片", string.IsNullOrWhiteSpace(imagePath) ? "无" : imagePath);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    imagePath = EditorUtility.OpenFilePanel("选择参考图", "", "png,jpg,jpeg,webp");
                }
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("1. 生成模型", EditorStyles.boldLabel);
            using (new EditorGUI.DisabledScope(skipTripoForInputModel))
            {
                selectedGenerationSourceIndex = EditorGUILayout.Popup("生成来源", selectedGenerationSourceIndex, GenerationSourceLabels);
                var useHunyuanGeneration = IsHunyuanGenerationSource();
                var useMeshyGeneration = IsMeshyGenerationSource();
                if (useHunyuanGeneration)
                {
                    tripoTexture = false;
                    tripoPbr = false;
                    tripoQuad = false;
                    DrawHunyuanGenerationControls();
                    hunyuanTexturedGenerationForUi = !skipTripoForInputModel && hunyuan3DTexturePaint;
                    if (hunyuanTexturedGenerationForUi)
                    {
                        EditorGUILayout.HelpBox("混元 3D 已启用纹理绘制，生成完成后会直接结束流程，不再执行智能减面、混元 UV 和 Meshy 贴图。", MessageType.Info);
                    }
                }

                if (useMeshyGeneration)
                {
                    tripoTexture = false;
                    tripoPbr = false;
                    tripoQuad = false;
                    DrawMeshyGenerationControls();
                    meshyTexturedGenerationForUi = !skipTripoForInputModel && IsMeshyGenerationSource() && meshyGenerateTexture;
                }
                else if (!useHunyuanGeneration)
                {
                    DrawTripoLikeGenerationControls(GetSelectedGenerationProvider());
                }
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("2. 智能减面", EditorStyles.boldLabel);
            var skipSimplifyForUi = tripoTexture || directMeshyInput || directHunyuanUvInput || hunyuanTexturedGenerationForUi || hunyuanUvGenerationForUi || meshyTexturedGenerationForUi;
            if (skipSimplifyForUi)
            {
                using (new EditorGUI.DisabledScope(true))
                {
                    EditorGUILayout.Toggle("执行智能减面", false);
                    EditorGUILayout.LabelField("减面参数", EditorStyles.boldLabel);
                    EditorGUILayout.Toggle("使用目标三角面数", simplifyUseTargetTriangles);
                    EditorGUILayout.IntField("目标三角面数", Mathf.Max(1, simplifyTargetTriangles));
                    EditorGUILayout.Slider("减面比例", simplifyRatio, 0.01f, 1f);
                    EditorGUILayout.Toggle("尽量保留 UV", !simplifyFastMode);
                }
                var reason = directHunyuanUvInput
                    ? "混元 UV 已设置单独上传模型，将从第 3 步开始，跳过智能减面。"
                    : useMeshyInputModel
                        ? "Meshy 已设置单独上传模型，将从第 4 步开始，跳过智能减面。"
                    : meshyTexturedGenerationForUi
                        ? "Meshy 已在第 1 步生成贴图，后续跳过智能减面。"
                        : hunyuanUvGenerationForUi
                            ? "混元 3D 已勾选 UV 展开，后续跳过智能减面。"
                            : "当前流程会跳过智能减面。";
                EditorGUILayout.HelpBox(reason, MessageType.Info);
            }
            else
            {
                runSimplify = EditorGUILayout.Toggle("执行智能减面", runSimplify);
                DrawModelUploadField(
                    "单独上传模型",
                    "使用 Tripo 模型",
                    ref simplifyInputModelPath,
                    "选择智能减面模型",
                    AssignSimplifyModelFromFile,
                    "当前模型",
                    AssignSelectedSimplifyModel);

                EditorGUILayout.LabelField("减面参数", EditorStyles.boldLabel);
                simplifyUseTargetTriangles = EditorGUILayout.Toggle("使用目标三角面数", simplifyUseTargetTriangles);
                using (new EditorGUI.DisabledScope(!simplifyUseTargetTriangles))
                {
                    simplifyTargetTriangles = EditorGUILayout.IntField("目标三角面数", Mathf.Max(1, simplifyTargetTriangles));
                }

                using (new EditorGUI.DisabledScope(simplifyUseTargetTriangles))
                {
                    simplifyRatio = EditorGUILayout.Slider("减面比例", simplifyRatio, 0.01f, 1f);
                }

                simplifyFastMode = !EditorGUILayout.Toggle("尽量保留 UV", !simplifyFastMode);
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("3. 混元 UV", EditorStyles.boldLabel);
            using (new EditorGUI.DisabledScope(tripoTexture || useMeshyInputModel || hunyuanTexturedGenerationForUi || hunyuanUvGenerationForUi || meshyTexturedGenerationForUi))
            {
                if (tripoTexture || useMeshyInputModel || hunyuanTexturedGenerationForUi || hunyuanUvGenerationForUi || meshyTexturedGenerationForUi)
                {
                    EditorGUILayout.Toggle("执行混元 UV", false);
                }
                else
                {
                    runHunyuanUv = EditorGUILayout.Toggle("执行混元 UV", runHunyuanUv);
                }

                DrawModelUploadField(
                    "单独上传模型",
                    "使用上一步模型",
                    ref hunyuanUvInputModelPath,
                    "选择混元 UV 模型",
                    () => runHunyuanUv = true);
                EditorGUILayout.HelpBox("本地模型会在后台自动转为混元 UV 可读取的临时文件 URL。支持 FBX / OBJ / GLB。", MessageType.Info);
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("4. Meshy 官方贴图", EditorStyles.boldLabel);
            using (new EditorGUI.DisabledScope(tripoTexture || hunyuanTexturedGenerationForUi || meshyTexturedGenerationForUi))
            {
                if (tripoTexture || hunyuanTexturedGenerationForUi || meshyTexturedGenerationForUi)
                {
                    EditorGUILayout.Toggle("执行 Meshy 贴图", false);
                }
                else
                {
                    runMeshyTexture = EditorGUILayout.Toggle("执行 Meshy 贴图", runMeshyTexture);
                }

                DrawModelUploadField(
                    "单独上传模型",
                    "使用上一步模型",
                    ref meshyInputModelPath,
                    "选择 Meshy 贴图模型",
                    () => runMeshyTexture = true);

                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.TextField("Meshy 贴图参考图", string.IsNullOrWhiteSpace(textureImagePath) ? "无（默认使用模型参考图）" : textureImagePath);
                    if (GUILayout.Button("选择", GUILayout.Width(72)))
                    {
                        textureImagePath = EditorUtility.OpenFilePanel("选择 Meshy 贴图参考图", "", "png,jpg,jpeg,webp");
                        SaveSettings();
                    }

                    using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(textureImagePath)))
                    {
                        if (GUILayout.Button("清空", GUILayout.Width(72)))
                        {
                            textureImagePath = string.Empty;
                            SaveSettings();
                        }
                    }
                }

                selectedMeshyModelIndex = EditorGUILayout.Popup("Meshy 模型", selectedMeshyModelIndex, MeshyModelValues);
                meshyModel = MeshyModelValues[Mathf.Clamp(selectedMeshyModelIndex, 0, MeshyModelValues.Length - 1)];
                meshyKeepUv = EditorGUILayout.Toggle("保留 UV", meshyKeepUv);
                meshyRemoveLighting = EditorGUILayout.Toggle("去除光照", meshyRemoveLighting);
                meshyEnablePbr = EditorGUILayout.Toggle("生成 PBR 贴图", meshyEnablePbr);
                meshyHdTexture = EditorGUILayout.Toggle("HD 贴图", meshyHdTexture);
            }
            if (meshyTexturedGenerationForUi)
            {
                EditorGUILayout.HelpBox("Meshy 已在第 1 步生成贴图，模型生成后会直接结束流程，不再执行智能减面、混元 UV 和第 4 步 Meshy 贴图。", MessageType.Info);
            }

            EditorGUILayout.Space(10);
            var preflight = BuildPipelinePreflight();
            EditorGUILayout.HelpBox(preflight.Message, preflight.HasError ? MessageType.Error : MessageType.Info);
            using (new EditorGUI.DisabledScope(IsRunning() || hasActiveBatchInput))
            {
                if (GUILayout.Button("开始三段式生成", GUILayout.Height(32)))
                {
                    _ = RunPipelineAsync();
                }
            }

            using (new EditorGUI.DisabledScope(!IsRunning()))
            {
                if (GUILayout.Button("取消", GUILayout.Height(24)))
                {
                    cancellationTokenSource?.Cancel();
                }
            }

            DrawBatchPipeline();
        }

        private void DrawMeshyGenerationControls()
        {
            EditorGUILayout.HelpBox("Meshy 作为生成来源时会使用 multi-image-to-3d；批量目录中 1-4 张图片会作为 image_urls 提交。", MessageType.Info);
            selectedMeshyModelIndex = EditorGUILayout.Popup("Meshy 模型", selectedMeshyModelIndex, MeshyModelValues);
            meshyModel = MeshyModelValues[Mathf.Clamp(selectedMeshyModelIndex, 0, MeshyModelValues.Length - 1)];
            meshyGenerateTexture = EditorGUILayout.Toggle("生成贴图", meshyGenerateTexture);
            using (new EditorGUI.DisabledScope(!meshyGenerateTexture))
            {
                using (new EditorGUILayout.HorizontalScope())
                {
                    EditorGUILayout.TextField("Meshy 生成贴图参考图", string.IsNullOrWhiteSpace(textureImagePath) ? "无（Meshy 使用默认贴图生成）" : textureImagePath);
                    if (GUILayout.Button("选择", GUILayout.Width(72)))
                    {
                        textureImagePath = EditorUtility.OpenFilePanel("选择 Meshy 生成贴图参考图", "", "png,jpg,jpeg,webp");
                        SaveSettings();
                    }

                    using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(textureImagePath)))
                    {
                        if (GUILayout.Button("清空", GUILayout.Width(72)))
                        {
                            textureImagePath = string.Empty;
                            SaveSettings();
                        }
                    }
                }

                meshyGeneratePbr = EditorGUILayout.Toggle("生成 PBR 贴图", meshyGeneratePbr);
                meshyGenerateHdTexture = EditorGUILayout.Toggle("HD 贴图", meshyGenerateHdTexture);
            }
        }

        private void DrawBatchPipeline()
        {
            EditorGUILayout.Space(12);
            EditorGUILayout.LabelField("批量生成", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("批量根目录下每个子文件夹是一条任务；可识别 front/main/reference 主图，left/right/back/top/bottom/left_front/right_front 多视图，以及 texture/style/albedo/basecolor Meshy 贴图参考图。Meshy 来源勾选生成贴图时用于第 1 步 texture_image_url，否则仅在第 4 步 Meshy 贴图开启时使用；未识别到贴图参考图时，第 4 步默认使用该任务模型参考图。", MessageType.Info);
            using (new EditorGUILayout.HorizontalScope())
            {
                batchRootFolder = EditorGUILayout.TextField("批量根目录", batchRootFolder ?? string.Empty);
                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selected = EditorUtility.OpenFolderPanel("选择批量根目录", string.IsNullOrWhiteSpace(batchRootFolder) ? string.Empty : batchRootFolder, string.Empty);
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        batchRootFolder = selected;
                        SaveSettings();
                    }
                }
            }

            DrawBatchInputPreview();

            if (!string.IsNullOrWhiteSpace(batchManifestPath))
            {
                using (new EditorGUI.DisabledScope(true))
                {
                    EditorGUILayout.TextField("任务清单", batchManifestPath);
                }
            }

            var maxBatchConcurrency = GetCurrentProviderBatchConcurrencyMax();
            batchConcurrency = Mathf.Clamp(batchConcurrency, 1, maxBatchConcurrency);
            batchConcurrency = EditorGUILayout.IntSlider("并发上限", batchConcurrency, 1, maxBatchConcurrency);
            EditorGUILayout.HelpBox(GetBatchConcurrencyLimitMessage(maxBatchConcurrency), MessageType.Info);
            var progressValue = batchTotal <= 0 ? 0f : (float)batchDone / batchTotal;
            EditorGUI.ProgressBar(EditorGUILayout.GetControlRect(false, 18), progressValue, batchTotal <= 0 ? "未开始" : batchDone + "/" + batchTotal);
            if (!string.IsNullOrWhiteSpace(batchCurrentTask))
            {
                EditorGUILayout.LabelField("当前任务", batchCurrentTask);
            }

            if (!string.IsNullOrWhiteSpace(batchStatus))
            {
                EditorGUILayout.HelpBox(batchStatus, MessageType.None);
            }

            if (!string.IsNullOrWhiteSpace(batchFailures))
            {
                EditorGUILayout.HelpBox(batchFailures, MessageType.Warning);
            }

            using (new EditorGUI.DisabledScope(IsRunning() || batchRunning))
            {
                if (GUILayout.Button("开始批量生成", GUILayout.Height(28)))
                {
                    _ = RunBatchPipelineAsync();
                }
            }

            using (new EditorGUI.DisabledScope(!IsRunning() && !batchRunning))
            {
                if (GUILayout.Button("取消批量", GUILayout.Height(24)))
                {
                    cancellationTokenSource?.Cancel();
                }
            }
        }

        private void DrawModelUploadField(
            string label,
            string emptyText,
            ref string modelPath,
            string pickerTitle,
            Action onModelAssigned,
            string extraButtonLabel = null,
            Action extraButtonAction = null)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                var display = string.IsNullOrWhiteSpace(modelPath) ? emptyText : modelPath;
                var rect = EditorGUILayout.GetControlRect(false, EditorGUIUtility.singleLineHeight);
                EditorGUI.TextField(rect, label, display);
                if (HandleModelDragAndDrop(rect, ref modelPath))
                {
                    onModelAssigned?.Invoke();
                    SaveSettings();
                }

                if (GUILayout.Button("选择", GUILayout.Width(72)))
                {
                    var selectedPath = EditorUtility.OpenFilePanel(pickerTitle, "", "fbx,glb,gltf,obj,stl,3mf,usdz");
                    if (!string.IsNullOrWhiteSpace(selectedPath))
                    {
                        modelPath = selectedPath;
                        onModelAssigned?.Invoke();
                    }

                    SaveSettings();
                }

                if (!string.IsNullOrWhiteSpace(extraButtonLabel) && extraButtonAction != null)
                {
                    if (GUILayout.Button(extraButtonLabel, GUILayout.Width(88)))
                    {
                        extraButtonAction.Invoke();
                    }
                }

                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(modelPath)))
                {
                    if (GUILayout.Button("清空", GUILayout.Width(72)))
                    {
                        modelPath = string.Empty;
                        onModelAssigned?.Invoke();
                        SaveSettings();
                    }
                }
            }
        }

        private void AssignSimplifyModelFromFile()
        {
            simplifySceneGlobalObjectId = string.Empty;
            simplifySceneContext = null;
            runSimplify = true;
        }

        private void AssignSelectedSimplifyModel()
        {
            var selectedModelPath = ResolveSelectedSceneModelPath();
            if (string.IsNullOrWhiteSpace(selectedModelPath))
            {
                status = "当前场景选中物体没有找到 FBX / OBJ / GLB / GLTF / STL / 3MF / USDZ 源模型。";
                Repaint();
                return;
            }

            simplifyInputModelPath = selectedModelPath;
            simplifySceneGlobalObjectId = CaptureSelectedSceneGlobalObjectId();
            simplifySceneContext = CaptureSelectedSceneContext();
            runSimplify = true;
            SaveSettings();
            status = "已设置当前场景模型用于智能减面：" + selectedModelPath;
            Repaint();
        }

        private bool HandleModelDragAndDrop(Rect dropRect, ref string modelPath)
        {
            var currentEvent = Event.current;
            if (currentEvent == null || !dropRect.Contains(currentEvent.mousePosition))
            {
                return false;
            }

            if (currentEvent.type != EventType.DragUpdated && currentEvent.type != EventType.DragPerform)
            {
                return false;
            }

            var draggedPath = GetDraggedModelPath();
            DragAndDrop.visualMode = string.IsNullOrWhiteSpace(draggedPath)
                ? DragAndDropVisualMode.Rejected
                : DragAndDropVisualMode.Copy;

            if (currentEvent.type == EventType.DragPerform && !string.IsNullOrWhiteSpace(draggedPath))
            {
                DragAndDrop.AcceptDrag();
                modelPath = draggedPath;
                currentEvent.Use();
                GUI.changed = true;
                return true;
            }

            currentEvent.Use();
            return false;
        }

        private readonly struct PipelinePreflight
        {
            public readonly string Message;
            public readonly bool HasError;

            public PipelinePreflight(string message, bool hasError)
            {
                Message = message;
                HasError = hasError;
            }
        }

        private PipelinePreflight BuildPipelinePreflight()
        {
            var inputState = GetPipelineInputState();
            var useMeshyInputModel = inputState.UseMeshyInputModel;
            var useHunyuanInputModel = inputState.UseHunyuanInputModel;
            var useSimplifyInputModel = inputState.UseSimplifyInputModel;
            var usesHunyuanSource = IsHunyuanGenerationSource();
            var hunyuanTextureStopsPipeline = usesHunyuanSource && !inputState.SkipsModelGeneration && hunyuan3DTexturePaint;
            var hunyuanUvSkipsLocalUv = usesHunyuanSource && !inputState.SkipsModelGeneration && hunyuan3DUvUnwrap;
            var meshyTextureStopsPipeline = IsMeshyGenerationSource() && !inputState.SkipsModelGeneration && meshyGenerateTexture;

            var runStep1 = !inputState.SkipsModelGeneration;
            var runStep2 = !hunyuanTextureStopsPipeline && !hunyuanUvSkipsLocalUv && !meshyTextureStopsPipeline && !useHunyuanInputModel && !useMeshyInputModel && !tripoTexture && runSimplify;
            var runStep3 = !hunyuanTextureStopsPipeline && !hunyuanUvSkipsLocalUv && !meshyTextureStopsPipeline && !useMeshyInputModel && !tripoTexture && runHunyuanUv;
            var runStep4 = !hunyuanTextureStopsPipeline && !meshyTextureStopsPipeline && !tripoTexture && runMeshyTexture;

            if (useHunyuanInputModel && runStep1)
            {
                return new PipelinePreflight("预检错误：混元 UV 已设置单独上传模型，但仍将执行第 1 步。已阻止，避免无意义扣费。", true);
            }

            if (useMeshyInputModel && (runStep1 || runStep2 || runStep3))
            {
                return new PipelinePreflight("预检错误：Meshy 已设置单独上传模型，但仍将执行前置步骤。已阻止，避免无意义扣费。", true);
            }

            var execute = new System.Collections.Generic.List<string>();
            var skip = new System.Collections.Generic.List<string>();
            AddPreflightStep(execute, skip, runStep1, "1. 生成模型" + (runStep1 ? GetGenerationCostLabel() : string.Empty));
            AddPreflightStep(execute, skip, runStep2, "2. 智能减面（本地）");
            AddPreflightStep(execute, skip, runStep3, "3. 混元 UV（腾讯云）");
            AddPreflightStep(execute, skip, runStep4, "4. Meshy 贴图");

            var message = "预检：将执行 " + (execute.Count == 0 ? "无" : string.Join("、", execute))
                          + "\n将跳过 " + (skip.Count == 0 ? "无" : string.Join("、", skip));
            if (useHunyuanInputModel)
            {
                message += "\n检测到第 3 步单独模型：将直接从混元 UV 开始。";
            }
            else if (useMeshyInputModel)
            {
                message += "\n检测到第 4 步单独模型：将直接从 Meshy 开始。";
            }
            else if (useSimplifyInputModel)
            {
                message += "\n检测到第 2 步单独模型：将从智能减面开始。";
            }
            else if (meshyTextureStopsPipeline)
            {
                message += "\nMeshy 第 1 步已勾选生成贴图：模型生成后直接结束，后续步骤不执行。";
            }

            return new PipelinePreflight(message, false);
        }

        private string GetGenerationCostLabel()
        {
            if (IsHunyuanGenerationSource())
            {
                return "（混元 3D，腾讯云）";
            }

            if (IsMeshyGenerationSource())
            {
                return "（Meshy）";
            }

            return GetSelectedGenerationProvider() == TripoApiProvider.PoyoAi ? "（PoyoAI）" : "（Tripo 官方）";
        }

        private static void AddPreflightStep(System.Collections.Generic.List<string> execute, System.Collections.Generic.List<string> skip, bool run, string label)
        {
            if (run)
            {
                execute.Add(label);
            }
            else
            {
                skip.Add(label);
            }
        }

        private void DrawTripoLikeGenerationControls(TripoApiProvider tripoProvider)
        {
            var providerName = tripoProvider == TripoApiProvider.PoyoAi ? "PoyoAI" : "Tripo 官方";
            EditorGUILayout.LabelField(providerName + " 参数", EditorStyles.boldLabel);

            using (new EditorGUILayout.HorizontalScope())
            {
                using (new EditorGUI.DisabledScope(true))
                {
                    EditorGUILayout.TextField("输出目录", TripoSmartMeshSettings.DefaultOutputFolder);
                    GUILayout.Button("固定", GUILayout.Width(72));
                }
            }

            using (new EditorGUI.DisabledScope(true))
            {
                EditorGUILayout.Toggle("完成后自动下载", true);
                EditorGUILayout.Toggle("完成后自动导入 Unity", true);
                EditorGUILayout.Popup("下载模型格式", 0, new[] { "FBX" });
            }

            selectedTripoModelIndex = EditorGUILayout.Popup("模型版本", selectedTripoModelIndex, TripoModelLabels);
            if (selectedTripoModelIndex < TripoModelValues.Length - 1)
            {
                tripoModel = TripoModelValues[selectedTripoModelIndex];
                EditorGUILayout.SelectableLabel(tripoModel, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
            else
            {
                tripoModel = EditorGUILayout.TextField("自定义模型版本", tripoModel);
            }

            var p1Model = IsTripoP1Model(tripoModel);
            if (p1Model)
            {
                tripoQuad = false;
            }

            using (new EditorGUI.DisabledScope(p1Model))
            {
                tripoQuad = EditorGUILayout.Toggle("四边面", tripoQuad);
            }

            var minFaceLimit = GetTripoMinFaceLimit(tripoProvider, tripoModel);
            var maxFaceLimit = GetTripoMaxFaceLimit(tripoProvider, tripoModel, tripoQuad);
            faceLimit = Mathf.Clamp(faceLimit, minFaceLimit, maxFaceLimit);
            faceLimit = EditorGUILayout.IntSlider("面数上限", faceLimit, minFaceLimit, maxFaceLimit);
            pollSeconds = EditorGUILayout.IntSlider("轮询间隔/秒", pollSeconds, 3, 30);
            timeoutMinutes = EditorGUILayout.IntSlider("超时/分钟", timeoutMinutes, 5, 60);

            EditorGUILayout.Space(4);
            EditorGUILayout.LabelField("功能", EditorStyles.boldLabel);
            tripoTexture = EditorGUILayout.Toggle("生成贴图", tripoTexture);
            tripoPbr = EditorGUILayout.Toggle("生成 PBR", tripoPbr);
            EditorGUILayout.HelpBox("勾选生成贴图后，只执行第 1 步，不进行智能减面、混元 UV 和 Meshy 贴图。", MessageType.Info);
        }

        private void DrawStatus()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("状态", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(status, MessageType.None);
        }

        private void DrawRecoverPanel()
        {
            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("云端任务找回", EditorStyles.boldLabel);
            using (new EditorGUILayout.HorizontalScope())
            {
                if (GUILayout.Button("刷新历史", GUILayout.Width(88)))
                {
                    recoverHistory = HybridCloudTaskRegistry.LoadRecent(50);
                }

                if (recoverHistory.Length > 0)
                {
                    var labels = recoverHistory.Select(record => record.DisplayText).ToArray();
                    recoverHistoryIndex = EditorGUILayout.Popup("最近任务", Mathf.Clamp(recoverHistoryIndex, 0, labels.Length - 1), labels);
                    if (GUILayout.Button("使用", GUILayout.Width(64)))
                    {
                        var record = recoverHistory[Mathf.Clamp(recoverHistoryIndex, 0, recoverHistory.Length - 1)];
                        recoverTaskId = record.TaskId;
                        recoverStageIndex = ResolveRecoverStageIndex(record.Stage);
                    }
                }
                else
                {
                    EditorGUILayout.LabelField("最近任务", "暂无历史");
                }
            }

            recoverStageIndex = EditorGUILayout.Popup("任务类型", Mathf.Clamp(recoverStageIndex, 0, RecoverStageLabels.Length - 1), RecoverStageLabels);
            recoverTaskId = EditorGUILayout.TextField("任务 ID", recoverTaskId ?? string.Empty);
            using (new EditorGUI.DisabledScope(IsRunning() || string.IsNullOrWhiteSpace(recoverTaskId)))
            {
                if (GUILayout.Button("查询并下载任务结果", GUILayout.Height(24)))
                {
                    _ = RecoverCloudTaskAsync();
                }
            }

            if (!string.IsNullOrWhiteSpace(recoverStatus))
            {
                EditorGUILayout.HelpBox(recoverStatus, MessageType.None);
            }
        }

        private void DrawLastResult()
        {
            if (lastResult == null)
            {
                return;
            }

            EditorGUILayout.Space(8);
            EditorGUILayout.LabelField("最近结果", EditorStyles.boldLabel);
            SelectableField("任务 ID", lastResult.TaskId);
            SelectableField("模型路径", lastResult.ModelPath);
            SelectableField("模型 URL", lastResult.ModelUrl);
            SelectableField("场景实例/Prefab", string.IsNullOrWhiteSpace(lastResult.UnityPrefabPath) ? "已直接创建场景实例" : lastResult.UnityPrefabPath);
        }

        private static int ResolveRecoverStageIndex(string stage)
        {
            var value = stage ?? string.Empty;
            if (value.Contains("混元 UV"))
            {
                return 1;
            }

            if (value.Contains("Tripo"))
            {
                return 2;
            }

            if (value.Contains("Poyo"))
            {
                return 3;
            }

            if (value.Contains("Meshy"))
            {
                return 4;
            }

            return 0;
        }

        private static int DetectRecoverStageFromLocalTaskId(string taskId, string outputFolder)
        {
            if (string.IsNullOrWhiteSpace(taskId) || string.IsNullOrWhiteSpace(outputFolder))
            {
                return -1;
            }

            var id = taskId.Trim();
            var directFolder = Path.Combine(outputFolder, id);
            if (Directory.Exists(directFolder))
            {
                if (File.Exists(Path.Combine(directFolder, "final-job-response.json"))
                    || File.Exists(Path.Combine(directFolder, "final-job-response-raw.json")))
                {
                    return 0;
                }

                if (File.Exists(Path.Combine(directFolder, "final-task-response.json"))
                    || File.Exists(Path.Combine(directFolder, "final-task-response-raw.json")))
                {
                    return -1;
                }
            }

            if (Directory.Exists(Path.Combine(outputFolder, "uv_" + id)))
            {
                return 1;
            }

            if (Directory.Exists(Path.Combine(outputFolder, "meshy_" + id)))
            {
                return 4;
            }

            return -1;
        }

        private void DrawStageResults()
        {
            EditorGUILayout.Space(8);
            if (GUILayout.Button("扫描最近本地阶段结果"))
            {
                LoadLatestLocalStageResult();
            }
            if (!string.IsNullOrWhiteSpace(scanStatus))
            {
                EditorGUILayout.HelpBox(scanStatus, MessageType.None);
            }

            if (tripoStageResult == null && hunyuanUvStageResult == null && meshyStageResult == null)
            {
                return;
            }

            EditorGUILayout.LabelField("阶段结果", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(GetStageDiagnosisText(), MessageType.Info);
            EditorGUILayout.LabelField("已知消耗合计", GetKnownTotalCostText());
            DrawTripoStageResult();
            DrawSimplifyStageResult();
            DrawHunyuanUvStageResult();
            DrawMeshyStageResult();
        }

        private void DrawTripoStageResult()
        {
            if (tripoStageResult == null)
            {
                return;
            }

            var sourceLabel = string.IsNullOrWhiteSpace(stageGenerationSourceLabel) ? "Tripo" : stageGenerationSourceLabel;
            EditorGUILayout.LabelField("1. " + sourceLabel, EditorStyles.boldLabel);
            SelectableField("任务 ID", tripoStageResult.TaskId);
            EditorGUILayout.LabelField("消耗", sourceLabel == "混元 3D" ? GetHunyuan3DCostText(tripoStageResult) : GetTripoCostText(tripoStageResult));
            SelectableField("模型路径", tripoStageResult.ModelPath);
            SelectableField("模型 URL", tripoStageResult.ModelUrl);
            DrawImportStageButton("导入" + sourceLabel + "结果", tripoStageResult);

            DrawTwoButtons(
                () => DrawSetSimplifyInputButton(tripoStageResult.ModelPath),
                () => DrawSetHunyuanUvInputButton(tripoStageResult.ModelPath));
            DrawTwoButtons(
                () => DrawSetMeshyInputButton(tripoStageResult.ModelPath),
                DrawEmptyButtonSlot);
        }

        private void DrawImportStageButton(string label, TripoGenerationResult result)
        {
            if (GUILayout.Button(label))
            {
                HybridUnityAssetImporter.ImportResult(result);
                lastResult = result;
                status = label + "完成";
            }
        }

        private void DrawImportStageButton(string label, HunyuanGenerationResult result)
        {
            if (GUILayout.Button(label))
            {
                var importResult = new TripoGenerationResult
                {
                    TaskId = result.JobId,
                    SourceTaskId = result.JobId,
                    ModelPath = result.ModelPath,
                    ModelUrl = result.ModelUrl,
                    UnityModelAssetPath = result.UnityModelAssetPath,
                    UnityPrefabPath = result.UnityPrefabPath
                };
                HybridUnityAssetImporter.ImportResult(importResult);
                lastResult = importResult;
                status = label + "完成";
            }
        }

        private void DrawSetMeshyInputButton(string modelPath)
        {
            if (GUILayout.Button("用于 Meshy 单独模型"))
            {
                meshyInputModelPath = modelPath;
                SaveSettings();
                status = "已设置 Meshy 单独上传模型";
            }
        }

        private void DrawSetHunyuanUvInputButton(string modelPath)
        {
            if (GUILayout.Button("用于混元 UV 单独模型"))
            {
                hunyuanUvInputModelPath = modelPath;
                runHunyuanUv = true;
                SaveSettings();
                status = "已设置混元 UV 单独上传模型";
            }
        }

        private void DrawSetSimplifyInputButton(string modelPath)
        {
            if (GUILayout.Button("用于智能减面单独模型"))
            {
                simplifyInputModelPath = modelPath;
                runSimplify = true;
                SaveSettings();
                status = "已设置智能减面单独上传模型";
            }
        }

        private void DrawTwoButtons(Action left, Action right)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                left?.Invoke();
                right?.Invoke();
            }
        }

        private void DrawEmptyButtonSlot()
        {
            GUILayout.Space(0);
        }

        private void DrawHunyuanUvStageResult()
        {
            if (hunyuanUvStageResult == null)
            {
                return;
            }

            EditorGUILayout.LabelField("3. 混元 UV", EditorStyles.boldLabel);
            SelectableField("任务 ID", hunyuanUvStageResult.JobId);
            EditorGUILayout.LabelField("消耗", "未知（以腾讯云账单为准）");
            SelectableField("模型路径", hunyuanUvStageResult.ModelPath);
            SelectableField("模型 URL", hunyuanUvStageResult.ModelUrl);
            DrawImportStageButton("导入混元 UV 结果", hunyuanUvStageResult);
            DrawSetMeshyInputButton(hunyuanUvStageResult.ModelPath);
        }

        private void DrawSimplifyStageResult()
        {
            if (simplifyStageResult == null)
            {
                return;
            }

            EditorGUILayout.LabelField("2. 智能减面", EditorStyles.boldLabel);
            SelectableField("任务 ID", simplifyStageResult.TaskId);
            EditorGUILayout.LabelField("消耗", "本地处理，无 API 消耗");
            SelectableField("模型路径", simplifyStageResult.ModelPath);
            DrawImportStageButton("导入智能减面结果", simplifyStageResult);
            DrawTwoButtons(
                () => DrawSetHunyuanUvInputButton(simplifyStageResult.ModelPath),
                () => DrawSetMeshyInputButton(simplifyStageResult.ModelPath));
        }

        private string GetStageDiagnosisText()
        {
            if (meshyStageResult != null)
            {
                return "阶段诊断：已完成第 4 步 Meshy 贴图，流程已到最终结果。";
            }

            if (hunyuanUvStageResult != null)
            {
                return "阶段诊断：已完成第 3 步混元 UV，下一步可继续执行第 4 步 Meshy 贴图。";
            }

            if (simplifyStageResult != null)
            {
                return "阶段诊断：已完成第 2 步智能减面，下一步可继续执行第 3 步混元 UV，或直接用于 Meshy 贴图。";
            }

            if (tripoStageResult != null)
            {
                return "阶段诊断：只发现第 1 步模型生成结果，后续可能尚未开始、被取消，或在第 2 步前失败。";
            }

            return "阶段诊断：没有发现可识别的阶段结果。";
        }

        private void DrawMeshyStageResult()
        {
            if (meshyStageResult == null)
            {
                return;
            }

            EditorGUILayout.LabelField("4. Meshy", EditorStyles.boldLabel);
            SelectableField("任务 ID", meshyStageResult.TaskId);
            EditorGUILayout.LabelField("消耗", GetMeshyCostText(meshyStageResult));
            SelectableField("模型路径", meshyStageResult.ModelPath);
            SelectableField("模型 URL", meshyStageResult.ModelUrl);
            DrawImportStageButton("导入 Meshy 结果", meshyStageResult);
        }

        private void LoadLatestLocalStageResult()
        {
            var outputFolder = ToAbsolutePath(Hybrid3DSettings.DefaultOutputFolder);
            if (!Directory.Exists(outputFolder))
            {
                scanStatus = "没有找到本地阶段结果目录";
                return;
            }

            var latest = Directory.GetDirectories(outputFolder)
                .Select(path => new DirectoryInfo(path))
                .OrderByDescending(info => info.LastWriteTimeUtc)
                .FirstOrDefault(IsRecognizedStageRoot);
            if (latest == null)
            {
                scanStatus = "没有找到本地阶段结果";
                return;
            }

            var modelPath = FindFirstModelFile(latest.FullName);
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                scanStatus = "最近阶段结果没有模型文件";
                return;
            }

            simplifyStageResult = null;
            hunyuanUvStageResult = null;
            meshyStageResult = null;
            var taskId = latest.Name;
            var isHunyuan3DResult = File.Exists(Path.Combine(latest.FullName, "final-job-response.json"));
            var rawJsonPath = Path.Combine(latest.FullName, isHunyuan3DResult ? "final-job-response-raw.json" : "final-task-response-raw.json");
            var rawJson = File.Exists(rawJsonPath) ? File.ReadAllText(rawJsonPath, Encoding.UTF8) : string.Empty;
            stageGenerationSourceLabel = isHunyuan3DResult
                ? "混元 3D"
                : rawJson.IndexOf("cdn.doculator.org", StringComparison.OrdinalIgnoreCase) >= 0 ? "PoyoAI" : "Tripo";
            tripoStageResult = new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = modelPath,
                ModelUrl = ExtractFirstModelUrl(rawJson),
                ApiProvider = rawJson.IndexOf("cdn.doculator.org", StringComparison.OrdinalIgnoreCase) >= 0 ? TripoApiProvider.PoyoAi : TripoApiProvider.TripoOfficial,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = taskId, consumed_credit = ExtractInt(rawJson, "consumed_credit") },
                    raw_json = rawJson
                }
            };
            simplifyStageResult = TryLoadSimplifyStageResult(outputFolder, taskId);
            hunyuanUvStageResult = TryLoadHunyuanUvStageResult(outputFolder, taskId);
            meshyStageResult = TryLoadMeshyStageResult(outputFolder, taskId);
            lastResult = tripoStageResult;
            scanStatus = "已加载最近本地阶段结果: " + taskId;
        }

        private async Task RunPipelineAsync()
        {
            SaveSettings();
            var request = BuildSinglePipelineRequest();
            var preflight = BuildPipelinePreflight();
            if (preflight.HasError)
            {
                status = preflight.Message;
                return;
            }

            if (!ValidateInputs(request))
            {
                return;
            }

            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();
            var startedAt = DateTime.UtcNow;

            try
            {
                var progress = new Progress<string>(message =>
                {
                    status = FormatProgressMessage(message);
                    Repaint();
                });
                await RunPipelineRequestAsync(request, progress, cancellationTokenSource.Token);
                status = "完成 | 用时 " + FormatDuration(DateTime.UtcNow - startedAt);
            }
            catch (OperationCanceledException)
            {
                status = "已取消 | 已运行 " + FormatDuration(DateTime.UtcNow - startedAt);
            }
            catch (Exception exception)
            {
                status = FriendlyErrorMessage(exception) + " | 已运行 " + FormatDuration(DateTime.UtcNow - startedAt);
                Debug.LogException(exception);
            }
            finally
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                Repaint();
            }
        }

        private PipelineRequest BuildSinglePipelineRequest()
        {
            var viewInputs = GetMultiviewInputRecords();
            var singleTextureImage = IsMultiviewInputEnabled() ? GetSingleMultiviewTextureImagePath() : string.Empty;
            var singleImage = IsMultiviewInputEnabled() ? GetSingleFolderSingleImagePath(viewInputs) : imagePath;
            return new PipelineRequest
            {
                Name = GetSingleTaskName(singleImage, viewInputs),
                ImagePath = singleImage,
                InputMode = viewInputs.Length > 0 ? "multiview" : "single_image",
                MultiViewPaths = viewInputs.Select(input => input.path).ToArray(),
                ViewInputs = viewInputs,
                TextureImagePath = !string.IsNullOrWhiteSpace(singleTextureImage) ? singleTextureImage : textureImagePath,
                IsBatch = false
            };
        }

        private async Task<PipelineRunResult> RunPipelineRequestAsync(PipelineRequest request, IProgress<string> progress, CancellationToken cancellationToken, bool importToUnity = true)
        {
            var runStartedAt = DateTime.UtcNow;
            var outputFolder = ToAbsolutePath(Hybrid3DSettings.DefaultOutputFolder);
            Directory.CreateDirectory(outputFolder);

            var inputState = GetPipelineInputState();
            var useMeshyInputModel = inputState.UseMeshyInputModel;
            var useSimplifyInputModel = inputState.UseSimplifyInputModel;
            var useHunyuanInputModel = inputState.UseHunyuanInputModel;
            var generatedTexturedHunyuanModel = false;
            var generatedUvHunyuanModel = false;
            var generatedMeshyModel = false;
            var localTripoStageResult = default(TripoGenerationResult);
            var localSimplifyStageResult = default(TripoGenerationResult);
            var localHunyuanUvStageResult = default(HunyuanGenerationResult);
            var localMeshyStageResult = default(TripoGenerationResult);
            TripoGenerationResult tripoResult = null;
            string currentUrl = null;
            string currentPath = null;

            if (!request.IsBatch)
            {
                tripoStageResult = null;
                simplifyStageResult = null;
                hunyuanUvStageResult = null;
                meshyStageResult = null;
                stageGenerationSourceLabel = string.Empty;
            }

            if (useSimplifyInputModel)
            {
                simplifySceneContext = request.IsBatch ? null : CaptureSimplifySceneContext();
                tripoResult = new TripoGenerationResult
                {
                    TaskId = "manual_" + Path.GetFileNameWithoutExtension(simplifyInputModelPath),
                    SourceTaskId = "manual",
                    ModelPath = simplifyInputModelPath
                };
                currentPath = simplifyInputModelPath;
                currentUrl = string.Empty;
            }

            if (!useHunyuanInputModel && !useMeshyInputModel && !useSimplifyInputModel)
            {
                if (IsHunyuanGenerationSource())
                {
                    SetPipelineStatus(request, "开始混元 3D 生成...");
                    using var hunyuan3D = new Hunyuan3DApiClient(hunyuan3DApiKey, proxyEnabled, proxyUrl, hunyuanSecretId, hunyuanSecretKey);
                    var hunyuanResult = request.ViewInputs.Length > 0
                        ? await hunyuan3D.GenerateFromMultiViewImagesAsync(
                            await BuildHunyuanMultiViewInputsAsync(request.ViewInputs, cancellationToken),
                            outputFolder,
                            BuildHybridHunyuanOptions(),
                            hunyuan3DPollSeconds,
                            hunyuan3DTimeoutMinutes,
                            progress,
                            cancellationToken)
                        : await hunyuan3D.GenerateFromImageAsync(
                            request.ImagePath,
                            outputFolder,
                            BuildHybridHunyuanOptions(),
                            hunyuan3DPollSeconds,
                            hunyuan3DTimeoutMinutes,
                            progress,
                            cancellationToken);
                    tripoResult = ToTripoGenerationResult(hunyuanResult);
                    if (!request.IsBatch)
                    {
                        stageGenerationSourceLabel = "混元 3D";
                    }

                    generatedTexturedHunyuanModel = hunyuan3DTexturePaint;
                    generatedUvHunyuanModel = hunyuan3DUvUnwrap;
                }
                else if (IsMeshyGenerationSource())
                {
                    SetPipelineStatus(request, "开始 Meshy 多图生成...");
                    using var meshy = new MeshyRetextureApiClient(meshyApiKey, proxyEnabled, proxyUrl);
                    tripoResult = await meshy.GenerateMultiImageTo3DAsync(
                        GetMeshyGenerationInputPaths(request),
                        meshyGenerateTexture,
                        meshyGenerateTexture ? request.TextureImagePath : string.Empty,
                        meshyGeneratePbr,
                        meshyGenerateHdTexture,
                        outputFolder,
                        meshyModel,
                        pollSeconds,
                        timeoutMinutes,
                        progress,
                        cancellationToken);
                    request.TextureImageUsedForMeshyGeneration = meshyGenerateTexture && !string.IsNullOrWhiteSpace(request.TextureImagePath);
                    generatedMeshyModel = meshyGenerateTexture;
                    localMeshyStageResult = tripoResult;
                    if (!request.IsBatch)
                    {
                        stageGenerationSourceLabel = "Meshy";
                    }
                }
                else
                {
                    var tripoProvider = GetSelectedGenerationProvider();
                    var tripoKey = GetSelectedTripoApiKey(tripoProvider);
                    using var tripo = new TripoSmartMeshApiClient(tripoKey, proxyEnabled, proxyUrl, tripoProvider);
                    var requestMultiview = GetCoreMultiviewPaths(request);
                    if (tripoProvider == TripoApiProvider.PoyoAi && IsPoyoMultiviewModelSelected() && requestMultiview.Length >= 2)
                    {
                        SetPipelineStatus(request, "开始 PoyoAI H3.1 多视图生成...");
                        tripoResult = await tripo.GeneratePoyoMultiviewToModelAsync(
                            requestMultiview,
                            outputFolder,
                            "FBX",
                            faceLimit,
                            tripoQuad,
                            tripoTexture,
                            tripoPbr,
                            true,
                            pollSeconds,
                            timeoutMinutes,
                            progress,
                            cancellationToken);
                    }
                    else if (tripoProvider == TripoApiProvider.TripoOfficial && IsOfficialTripoMultiviewModelSelected() && requestMultiview.Length >= 2)
                    {
                        SetPipelineStatus(request, "开始 Tripo 官方多视图生成...");
                        tripoResult = await tripo.GenerateOfficialMultiviewToModelAsync(
                            GetCoreMultiviewSlotPaths(request),
                            outputFolder,
                            tripoModel,
                            "FBX",
                            faceLimit,
                            tripoQuad,
                            tripoTexture,
                            tripoPbr,
                            true,
                            pollSeconds,
                            timeoutMinutes,
                            progress,
                            cancellationToken);
                    }
                    else
                    {
                        SetPipelineStatus(request, tripoProvider == TripoApiProvider.PoyoAi ? "开始 PoyoAI 生成..." : "开始 Tripo 官方生成...");
                        tripoResult = await tripo.GenerateSmartMeshFromImageAsync(
                            request.ImagePath,
                            outputFolder,
                            tripoModel,
                            "FBX",
                            faceLimit,
                            tripoQuad,
                            tripoTexture,
                            tripoPbr,
                            true,
                            pollSeconds,
                            timeoutMinutes,
                            progress,
                            cancellationToken);
                    }

                    if (!request.IsBatch)
                    {
                        stageGenerationSourceLabel = tripoProvider == TripoApiProvider.PoyoAi ? "PoyoAI" : "Tripo";
                    }
                }

                currentUrl = tripoResult.ModelUrl;
                currentPath = tripoResult.ModelPath;
                localTripoStageResult = tripoResult;
                if (!request.IsBatch)
                {
                    tripoStageResult = tripoResult;
                    lastResult = tripoResult;
                    Repaint();
                }

                if (string.IsNullOrWhiteSpace(currentUrl) && string.IsNullOrWhiteSpace(currentPath))
                {
                    throw new InvalidOperationException("生成完成但没有返回可用于后续阶段的模型 URL 或本地路径。");
                }
            }

            var shouldRunSimplify = !generatedTexturedHunyuanModel && !generatedUvHunyuanModel && !generatedMeshyModel && !useHunyuanInputModel && !useMeshyInputModel && !tripoTexture && runSimplify;
            if (shouldRunSimplify)
            {
                var simplifyResult = HybridMeshSimplifier.SimplifyResult(tripoResult, outputFolder, simplifyTargetTriangles, simplifyFastMode, simplifyUseTargetTriangles, simplifyRatio, progress);
                currentPath = simplifyResult.ModelPath;
                currentUrl = string.Empty;
                localTripoStageResult = simplifyResult;
                localSimplifyStageResult = simplifyResult;
                if (!request.IsBatch)
                {
                    tripoStageResult = simplifyResult;
                    simplifyStageResult = simplifyResult;
                    lastResult = simplifyResult;
                    Repaint();
                }
            }

            var shouldRunHunyuanUv = !generatedTexturedHunyuanModel && !generatedUvHunyuanModel && !generatedMeshyModel && !useMeshyInputModel && !tripoTexture && runHunyuanUv;
            var shouldRunMeshyTexture = !generatedTexturedHunyuanModel && !generatedMeshyModel && !tripoTexture && runMeshyTexture;
            var meshyTextureImagePath = shouldRunMeshyTexture ? ResolveMeshyRetextureReferenceImage(request) : string.Empty;
            request.TextureImageUsedForMeshy = false;
            if (shouldRunHunyuanUv)
            {
                SetPipelineStatus(request, "开始混元 UV 展开...");
                using var hunyuan = new HybridHunyuanUvClient(hunyuanSecretId, hunyuanSecretKey, proxyEnabled, proxyUrl, Hybrid3DSettings.HunyuanCosBucket, Hybrid3DSettings.HunyuanCosRegion, Hybrid3DSettings.HunyuanCosPrefix);
                var hunyuanInputPath = useHunyuanInputModel ? hunyuanUvInputModelPath : string.IsNullOrWhiteSpace(currentUrl) ? currentPath : string.Empty;
                if (!string.IsNullOrWhiteSpace(currentUrl))
                {
                    hunyuanInputPath = string.Empty;
                }

                var uvResult = await hunyuan.UvUnwrapModelUrlAsync(currentUrl, hunyuanInputPath, outputFolder, "FBX", pollSeconds, timeoutMinutes, progress, cancellationToken);
                currentUrl = uvResult.ModelUrl;
                currentPath = uvResult.ModelPath;
                localHunyuanUvStageResult = uvResult;
                if (!request.IsBatch)
                {
                    hunyuanUvStageResult = uvResult;
                    Repaint();
                }
            }

            TripoGenerationResult finalResult;
            if (shouldRunMeshyTexture)
            {
                SetPipelineStatus(request, "开始 Meshy 官方贴图...");
                using var meshy = new MeshyRetextureApiClient(meshyApiKey, proxyEnabled, proxyUrl);
                var meshyInputPath = !string.IsNullOrWhiteSpace(meshyInputModelPath) ? meshyInputModelPath : string.IsNullOrWhiteSpace(currentUrl) ? currentPath : string.Empty;
                finalResult = await meshy.RetextureModelAsync(currentUrl, meshyInputPath, meshyTextureImagePath, meshyKeepUv, meshyRemoveLighting, meshyEnablePbr, meshyHdTexture, outputFolder, meshyModel, pollSeconds, timeoutMinutes, progress, cancellationToken);
                request.TextureImageUsedForMeshy = !string.IsNullOrWhiteSpace(meshyTextureImagePath);
                if (request.TextureImageUsedForMeshy)
                {
                    request.TextureImagePath = meshyTextureImagePath;
                }

                localMeshyStageResult = finalResult;
                if (!request.IsBatch)
                {
                    meshyStageResult = finalResult;
                }
            }
            else if (localSimplifyStageResult != null && string.Equals(currentPath, localSimplifyStageResult.ModelPath, StringComparison.OrdinalIgnoreCase))
            {
                finalResult = localSimplifyStageResult;
            }
            else
            {
                finalResult = new TripoGenerationResult
                {
                    TaskId = shouldRunHunyuanUv ? "hybrid_uv_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") : tripoResult?.TaskId,
                    SourceTaskId = tripoResult?.TaskId,
                    ModelPath = currentPath,
                    ModelUrl = currentUrl
                };
            }

            var importContext = importToUnity && !request.IsBatch && localSimplifyStageResult != null && finalResult != null && string.Equals(finalResult.ModelPath, localSimplifyStageResult.ModelPath, StringComparison.OrdinalIgnoreCase)
                ? simplifySceneContext
                : null;
            if (importToUnity)
            {
                HybridUnityAssetImporter.ImportResult(finalResult, importContext);
            }

            if (!request.IsBatch)
            {
                lastResult = finalResult;
            }

            var elapsedSeconds = (DateTime.UtcNow - runStartedAt).TotalSeconds;
            WriteBatchStatus(request, "success", string.Empty, finalResult, localTripoStageResult, localSimplifyStageResult, localHunyuanUvStageResult, localMeshyStageResult, elapsedSeconds);
            return new PipelineRunResult
            {
                Request = request,
                FinalResult = finalResult,
                TripoResult = localTripoStageResult,
                SimplifyResult = localSimplifyStageResult,
                HunyuanUvResult = localHunyuanUvStageResult,
                MeshyResult = localMeshyStageResult,
                ElapsedSeconds = elapsedSeconds
            };
        }

        private async Task RunBatchPipelineAsync()
        {
            var batchStartedAt = DateTime.UtcNow;
            SaveSettings();
            if (GetPipelineInputState().SkipsModelGeneration)
            {
                batchStatus = "批量生成不支持单独上传模型，请清空第 2/3/4 步的单独上传模型后再运行。";
                Repaint();
                return;
            }

            if (string.IsNullOrWhiteSpace(batchRootFolder) || !Directory.Exists(batchRootFolder))
            {
                batchStatus = "请选择有效批量根目录。";
                Repaint();
                return;
            }

            var jobs = BuildBatchJobs(batchRootFolder);
            if (jobs.Length == 0)
            {
                batchStatus = "批量根目录下没有可用子任务。";
                Repaint();
                return;
            }

            batchTotal = jobs.Length;
            batchDone = 0;
            batchFailures = string.Empty;
            batchManifestPath = Path.Combine(batchRootFolder, "hybrid_batch_manifest.json");
            batchStatus = "批量生成开始";
            batchRunning = true;
            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();
            InitializeBatchManifest(batchRootFolder, jobs);

            try
            {
                batchConcurrency = Mathf.Clamp(batchConcurrency, 1, GetCurrentProviderBatchConcurrencyMax());
                var semaphore = new SemaphoreSlim(batchConcurrency);
                var tasks = new List<Task>();
                var successfulResults = new List<PipelineRunResult>();
                foreach (var job in jobs)
                {
                    await semaphore.WaitAsync(cancellationTokenSource.Token);
                    tasks.Add(ProcessBatchJobAsync(job, semaphore, successfulResults, cancellationTokenSource.Token));
                }

                await Task.WhenAll(tasks);
                await ImportBatchResultsAsync(successfulResults, cancellationTokenSource.Token);
                batchStatus = string.IsNullOrWhiteSpace(batchFailures)
                    ? "批量生成完成 | 总用时 " + FormatDuration(DateTime.UtcNow - batchStartedAt)
                    : "批量生成完成，存在失败任务。 | 总用时 " + FormatDuration(DateTime.UtcNow - batchStartedAt);
                WriteBatchManifest("completed");
            }
            catch (OperationCanceledException)
            {
                batchStatus = "批量生成已取消 | 已运行 " + FormatDuration(DateTime.UtcNow - batchStartedAt);
                WriteBatchManifest("cancelled");
            }
            finally
            {
                batchRunning = false;
                batchCurrentTask = string.Empty;
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                AssetDatabase.Refresh();
                Repaint();
            }
        }

        private async Task ProcessBatchJobAsync(BatchJob job, SemaphoreSlim semaphore, List<PipelineRunResult> successfulResults, CancellationToken cancellationToken)
        {
            PipelineRequest request = null;
            var jobStartedAt = DateTime.UtcNow;
            using var taskRecordScope = HybridCloudTaskRegistry.BeginScope("批量", job?.Name);
            try
            {
                request = BuildBatchRequest(job);
                UpdateBatchManifestItem(request, "running", string.Empty, null);
                if (!ValidateInputs(request))
                {
                    throw new InvalidOperationException(status);
                }

                var progress = new Progress<string>(message =>
                {
                    batchCurrentTask = job.Name;
                    batchStatus = job.Name + " | " + FormatProgressMessage(message);
                    Repaint();
                });
                var runResult = await RunPipelineRequestAsync(request, progress, cancellationToken, false);
                lock (successfulResults)
                {
                    successfulResults.Add(runResult);
                }

                UpdateBatchManifestItem(request, "generated", string.Empty, runResult.FinalResult, runResult.ElapsedSeconds);
            }
            catch (OperationCanceledException)
            {
                request ??= BuildBatchRequest(job);
                var elapsedSeconds = (DateTime.UtcNow - jobStartedAt).TotalSeconds;
                WriteBatchStatus(request, "cancelled", "任务已取消", null, null, null, null, null, elapsedSeconds);
                UpdateBatchManifestItem(request, "cancelled", "任务已取消", null, elapsedSeconds);
                throw;
            }
            catch (Exception exception)
            {
                request ??= BuildBatchRequest(job);
                var message = FriendlyErrorMessage(exception);
                var elapsedSeconds = (DateTime.UtcNow - jobStartedAt).TotalSeconds;
                AppendBatchFailure(job.Name, message);
                WriteBatchStatus(request, "failed", message, null, null, null, null, null, elapsedSeconds);
                UpdateBatchManifestItem(request, "failed", message, null, elapsedSeconds);
                Debug.LogException(exception);
            }
            finally
            {
                batchDone++;
                semaphore.Release();
                Repaint();
            }
        }

        private Task ImportBatchResultsAsync(List<PipelineRunResult> successfulResults, CancellationToken cancellationToken)
        {
            var results = successfulResults
                .Where(result => result?.Request != null && result.FinalResult != null)
                .OrderBy(result => result.Request.Name, StringComparer.OrdinalIgnoreCase)
                .ToArray();

            foreach (var result in results)
            {
                cancellationToken.ThrowIfCancellationRequested();
                try
                {
                    batchCurrentTask = result.Request.Name;
                    batchStatus = result.Request.Name + " | 正在导入 Unity...";
                    Repaint();
                    HybridUnityAssetImporter.ImportResult(result.FinalResult);
                    WriteBatchStatus(result.Request, "success", string.Empty, result.FinalResult, result.TripoResult, result.SimplifyResult, result.HunyuanUvResult, result.MeshyResult, result.ElapsedSeconds);
                    UpdateBatchManifestItem(result.Request, "success", string.Empty, result.FinalResult, result.ElapsedSeconds);
                }
                catch (Exception exception)
                {
                    var message = "Unity 导入失败：" + FriendlyErrorMessage(exception);
                    AppendBatchFailure(result.Request.Name, message);
                    WriteBatchStatus(result.Request, "import_failed", message, result.FinalResult, result.TripoResult, result.SimplifyResult, result.HunyuanUvResult, result.MeshyResult, result.ElapsedSeconds);
                    UpdateBatchManifestItem(result.Request, "import_failed", message, result.FinalResult, result.ElapsedSeconds);
                    Debug.LogException(exception);
                }
            }

            AssetDatabase.Refresh();
            return Task.CompletedTask;
        }

        private void InitializeBatchManifest(string rootFolder, BatchJob[] jobs)
        {
            lock (batchManifestLock)
            {
                batchManifestItems.Clear();
                foreach (var job in jobs ?? Array.Empty<BatchJob>())
                {
                    var request = BuildBatchRequest(job);
                    batchManifestItems[request.StatusFilePath] = CreateManifestItem(request, "planned", string.Empty, null, 0);
                }

                WriteBatchManifestLocked("running", rootFolder);
            }
        }

        private void UpdateBatchManifestItem(PipelineRequest request, string statusValue, string error, TripoGenerationResult finalResult, double elapsedSeconds = 0)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.StatusFilePath))
            {
                return;
            }

            lock (batchManifestLock)
            {
                batchManifestItems[request.StatusFilePath] = CreateManifestItem(request, statusValue, error, finalResult, elapsedSeconds);
                WriteBatchManifestLocked(batchRunning ? "running" : statusValue, batchRootFolder);
            }
        }

        private void WriteBatchManifest(string statusValue)
        {
            lock (batchManifestLock)
            {
                WriteBatchManifestLocked(statusValue, batchRootFolder);
            }
        }

        private void WriteBatchManifestLocked(string statusValue, string rootFolder)
        {
            if (string.IsNullOrWhiteSpace(batchManifestPath))
            {
                return;
            }

            var items = batchManifestItems.Values
                .OrderBy(item => item.job_name, StringComparer.OrdinalIgnoreCase)
                .ToArray();
            var manifest = new BatchManifest
            {
                batch_root = rootFolder,
                provider = GetCurrentProviderLabel(),
                status = statusValue,
                updated_at = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                total = items.Length,
                success = items.Count(item => string.Equals(item.status, "success", StringComparison.OrdinalIgnoreCase)),
                failed = items.Count(item => string.Equals(item.status, "failed", StringComparison.OrdinalIgnoreCase)),
                cancelled = items.Count(item => string.Equals(item.status, "cancelled", StringComparison.OrdinalIgnoreCase)),
                import_failed = items.Count(item => string.Equals(item.status, "import_failed", StringComparison.OrdinalIgnoreCase)),
                tasks = items
            };

            Directory.CreateDirectory(Path.GetDirectoryName(batchManifestPath));
            File.WriteAllText(batchManifestPath, JsonUtility.ToJson(manifest, true), Encoding.UTF8);
        }

        private static BatchManifestItem CreateManifestItem(PipelineRequest request, string statusValue, string error, TripoGenerationResult finalResult, double elapsedSeconds)
        {
            var viewInputs = request.ViewInputs ?? Array.Empty<ViewInputRecord>();
            var inputImages = viewInputs.Length > 0
                ? viewInputs.Select(input => input.path).Where(path => !string.IsNullOrWhiteSpace(path)).ToArray()
                : string.IsNullOrWhiteSpace(request.ImagePath) ? Array.Empty<string>() : new[] { request.ImagePath };
            return new BatchManifestItem
            {
                job_name = request.Name,
                source_folder = Path.GetDirectoryName(request.StatusFilePath),
                input_mode = string.IsNullOrWhiteSpace(request.InputMode) ? ResolveInputMode(request) : request.InputMode,
                input_image = request.ImagePath,
                input_images = inputImages,
                view_inputs = viewInputs,
                texture_reference_image = request.TextureImagePath,
                status_file_path = request.StatusFilePath,
                status = statusValue,
                error = error ?? string.Empty,
                model_path = finalResult?.ModelPath,
                model_asset_path = finalResult?.UnityModelAssetPath,
                prefab_path = finalResult?.UnityPrefabPath,
                elapsed_seconds = Math.Round(Math.Max(0, elapsedSeconds), 2),
                elapsed_time = elapsedSeconds > 0 ? FormatDuration(TimeSpan.FromSeconds(elapsedSeconds)) : string.Empty
            };
        }

        private void AppendBatchFailure(string jobName, string message)
        {
            var entry = jobName + ": " + message;
            batchFailures = string.IsNullOrWhiteSpace(batchFailures)
                ? entry
                : batchFailures + "\n" + entry;
        }

        private PipelineRequest BuildBatchRequest(BatchJob job)
        {
            return new PipelineRequest
            {
                Name = job.Name,
                ImagePath = job.ImagePath,
                InputMode = job.InputMode,
                MultiViewPaths = job.MultiViewPaths,
                ViewInputs = job.ViewInputs,
                TextureImagePath = job.TextureImagePath,
                StatusFilePath = job.StatusFilePath,
                IsBatch = true
            };
        }

        private BatchJob[] BuildBatchJobs(string rootFolder)
        {
            return GetBatchSourceFolders(rootFolder)
                .SelectMany(BuildBatchJobsForFolder)
                .Where(job => job != null)
                .ToArray();
        }

        private BatchJob[] BuildBatchJobsForFolder(string folder)
        {
            var inputSet = BuildFolderImageInputSet(folder);
            return BuildBatchJobsForFolder(folder, inputSet);
        }

        private BatchJob[] BuildBatchJobsForFolder(string folder, FolderImageInputSet inputSet)
        {
            inputSet = inputSet ?? new FolderImageInputSet();
            var supportedViewInputs = FilterViewInputsForCurrentSource(inputSet.ViewInputs);
            if (CanCreateMultiviewJobForCurrentSource(supportedViewInputs))
            {
                var viewImages = supportedViewInputs.Select(input => input.path).ToArray();
                var mainImage = supportedViewInputs.FirstOrDefault(input => input.view_type == "front")?.path
                                ?? viewImages.FirstOrDefault()
                                ?? inputSet.SingleImagePaths.FirstOrDefault()
                                ?? inputSet.Images.OrderBy(path => Path.GetFileName(path), StringComparer.OrdinalIgnoreCase).FirstOrDefault();
                return new[]
                {
                    new BatchJob
                    {
                        Name = GetFolderJobName(folder),
                        Folder = folder,
                        ImagePath = mainImage,
                        InputMode = "multiview",
                        MultiViewPaths = viewImages,
                        ViewInputs = supportedViewInputs,
                        TextureImagePath = inputSet.TextureImagePath,
                        StatusFilePath = Path.Combine(folder, "hybrid_batch_result.json")
                    }
                };
            }

            return inputSet.SingleImagePaths
                .Select(path => new BatchJob
                {
                    Name = GetSingleImageJobName(folder, path),
                    Folder = folder,
                    ImagePath = path,
                    InputMode = "single_image",
                    MultiViewPaths = Array.Empty<string>(),
                    ViewInputs = Array.Empty<ViewInputRecord>(),
                    TextureImagePath = inputSet.TextureImagePath,
                    StatusFilePath = BuildSingleImageStatusFilePath(folder, path)
                })
                .ToArray();
        }

        private ViewInputRecord[] FilterViewInputsForCurrentSource(ViewInputRecord[] records)
        {
            var inputs = (records ?? Array.Empty<ViewInputRecord>())
                .Where(input => input != null && !string.IsNullOrWhiteSpace(input.path))
                .ToArray();

            if (IsHunyuanGenerationSource())
            {
                return IsHunyuan31Selected()
                    ? inputs
                    : inputs.Where(input => !IsExtendedViewType(input.view_type)).ToArray();
            }

            return inputs.Where(input => !IsExtendedViewType(input.view_type)).ToArray();
        }

        private bool CanCreateMultiviewJobForCurrentSource(ViewInputRecord[] records)
        {
            var inputs = FilterViewInputsForCurrentSource(records);
            if (inputs.Length == 0)
            {
                return false;
            }

            if (IsMeshyGenerationSource() || IsHunyuanGenerationSource())
            {
                return true;
            }

            if (IsPoyoMultiviewGeneration() || IsOfficialTripoMultiviewGeneration())
            {
                var corePaths = GetCoreMultiviewPaths(inputs);
                return corePaths.Length >= 2 && corePaths.Length <= 4 && HasViewInput(inputs, "front");
            }

            return false;
        }

        private void DrawBatchInputPreview()
        {
            if (string.IsNullOrWhiteSpace(batchRootFolder))
            {
                return;
            }

            if (!Directory.Exists(batchRootFolder))
            {
                EditorGUILayout.HelpBox("批量根目录不存在，无法预览识别结果。", MessageType.Warning);
                return;
            }

            BatchPreviewSummary preview;
            try
            {
                preview = BuildBatchPreviewSummary(batchRootFolder);
            }
            catch (Exception exception)
            {
                EditorGUILayout.HelpBox("批量目录识别失败：" + FriendlyErrorMessage(exception), MessageType.Warning);
                return;
            }

            EditorGUILayout.Space(4);
            EditorGUILayout.LabelField("批量识别预览", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox(
                $"来源目录 {preview.FolderCount} 个，任务 {preview.TaskCount} 个，多视图 {preview.MultiviewTaskCount} 个，单图 {preview.SingleImageTaskCount} 个，贴图参考图 {preview.TextureReferenceCount} 张。",
                preview.TaskCount > 0 ? MessageType.Info : MessageType.Warning);

            if (preview.TaskCount == 0)
            {
                foreach (var folder in preview.Folders.Where(folder => !string.IsNullOrWhiteSpace(folder.Warning)))
                {
                    EditorGUILayout.HelpBox(GetFolderJobName(folder.Folder) + "：" + folder.Warning, MessageType.Warning);
                }

                EditorGUILayout.HelpBox("未在批量根目录或其一层子文件夹中识别到可生成图片。", MessageType.Warning);
                return;
            }

            var shownTasks = 0;
            foreach (var folder in preview.Folders)
            {
                if (shownTasks >= BatchPreviewTaskDisplayLimit)
                {
                    break;
                }

                shownTasks += DrawBatchPreviewFolder(folder, BatchPreviewTaskDisplayLimit - shownTasks);
            }

            if (preview.TaskCount > shownTasks)
            {
                EditorGUILayout.HelpBox($"还有 {preview.TaskCount - shownTasks} 条未显示，开始批量时仍会全部处理。", MessageType.Info);
            }
        }

        private int DrawBatchPreviewFolder(BatchPreviewFolder folder, int remainingTaskSlots)
        {
            if (folder == null || remainingTaskSlots <= 0)
            {
                return 0;
            }

            var jobs = folder.Jobs ?? Array.Empty<BatchJob>();
            if (jobs.Length == 0)
            {
                if (!string.IsNullOrWhiteSpace(folder.Warning))
                {
                    EditorGUILayout.HelpBox(GetFolderJobName(folder.Folder) + "：" + folder.Warning, MessageType.Warning);
                }

                return 0;
            }

            var folderName = GetFolderJobName(folder.Folder);
            var shownTasks = 0;
            if (jobs.Any(job => string.Equals(job.InputMode, "multiview", StringComparison.OrdinalIgnoreCase)))
            {
                EditorGUILayout.LabelField(folderName + "：多视图");
                EditorGUI.indentLevel++;
                var multiviewJob = jobs.FirstOrDefault(job => string.Equals(job.InputMode, "multiview", StringComparison.OrdinalIgnoreCase));
                foreach (var input in (multiviewJob?.ViewInputs ?? Array.Empty<ViewInputRecord>()))
                {
                    if (input == null || string.IsNullOrWhiteSpace(input.path))
                    {
                        continue;
                    }

                    EditorGUILayout.TextField(input.label, GetMultiviewPreviewName(input.path));
                }

                DrawBatchPreviewTextureReference(folder.InputSet);
                EditorGUI.indentLevel--;
                return 1;
            }

            var visibleJobs = jobs.Take(remainingTaskSlots).ToArray();
            EditorGUILayout.LabelField(folderName + $"：单图任务 {jobs.Length} 个");
            EditorGUI.indentLevel++;
            foreach (var job in visibleJobs)
            {
                EditorGUILayout.TextField("单图", GetMultiviewPreviewName(job.ImagePath));
                shownTasks++;
            }

            DrawBatchPreviewTextureReference(folder.InputSet);
            EditorGUI.indentLevel--;
            return shownTasks;
        }

        private static void DrawBatchPreviewTextureReference(FolderImageInputSet inputSet)
        {
            if (inputSet == null || string.IsNullOrWhiteSpace(inputSet.TextureImagePath))
            {
                return;
            }

            EditorGUILayout.TextField("贴图参考图", GetMultiviewPreviewName(inputSet.TextureImagePath));
        }

        private bool HasActiveBatchInput()
        {
            if (string.IsNullOrWhiteSpace(batchRootFolder) || !Directory.Exists(batchRootFolder))
            {
                return false;
            }

            try
            {
                return BuildBatchPreviewSummary(batchRootFolder).TaskCount > 0;
            }
            catch
            {
                return false;
            }
        }

        private BatchPreviewSummary BuildBatchPreviewSummary(string rootFolder)
        {
            var folders = GetBatchSourceFolders(rootFolder)
                .Select(folder =>
                {
                    var inputSet = BuildFolderImageInputSet(folder);
                    var jobs = BuildBatchJobsForFolder(folder, inputSet);
                    return new BatchPreviewFolder
                    {
                        Folder = folder,
                        InputSet = inputSet,
                        Jobs = jobs,
                        Warning = BuildBatchPreviewWarning(inputSet, jobs)
                    };
                })
                .ToArray();

            return new BatchPreviewSummary
            {
                RootFolder = rootFolder,
                FolderCount = folders.Length,
                TaskCount = folders.Sum(folder => folder.Jobs?.Length ?? 0),
                MultiviewTaskCount = folders.Sum(folder => (folder.Jobs ?? Array.Empty<BatchJob>()).Count(job => string.Equals(job.InputMode, "multiview", StringComparison.OrdinalIgnoreCase))),
                SingleImageTaskCount = folders.Sum(folder => (folder.Jobs ?? Array.Empty<BatchJob>()).Count(job => string.Equals(job.InputMode, "single_image", StringComparison.OrdinalIgnoreCase))),
                TextureReferenceCount = folders.Count(folder => !string.IsNullOrWhiteSpace(folder.InputSet?.TextureImagePath)),
                Folders = folders
            };
        }

        private string BuildBatchPreviewWarning(FolderImageInputSet inputSet, BatchJob[] jobs)
        {
            if ((jobs?.Length ?? 0) > 0 || inputSet == null || !inputSet.HasMultiview)
            {
                return string.Empty;
            }

            var supportedInputs = FilterViewInputsForCurrentSource(inputSet.ViewInputs);
            if (supportedInputs.Length == 0)
            {
                return "识别到方向图，但这些方向不适用于当前生成来源。";
            }

            if (IsPoyoMultiviewGeneration() || IsOfficialTripoMultiviewGeneration())
            {
                return "识别到方向图，但当前来源需要正面图，并且至少 2 张正面/左侧/背面/右侧图片。";
            }

            return "识别到方向图，但当前生成来源无法作为多视图任务提交。";
        }

        private static string[] GetBatchSourceFolders(string rootFolder)
        {
            if (string.IsNullOrWhiteSpace(rootFolder) || !Directory.Exists(rootFolder))
            {
                return Array.Empty<string>();
            }

            var folders = new List<string>();
            var rootInputSet = BuildFolderImageInputSet(rootFolder);
            if (rootInputSet.HasMultiview || rootInputSet.SingleImagePaths.Length > 0)
            {
                folders.Add(rootFolder);
            }

            folders.AddRange(Directory.GetDirectories(rootFolder, "*", SearchOption.TopDirectoryOnly));
            return folders
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        private static string ResolveInputMode(PipelineRequest request)
        {
            return request != null && request.ViewInputs != null && request.ViewInputs.Length > 0
                ? "multiview"
                : "single_image";
        }

        private static string[] GetImageFiles(string folder)
        {
            if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder))
            {
                return Array.Empty<string>();
            }

            return Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly)
                .Where(path => IsImageExtension(Path.GetExtension(path)))
                .ToArray();
        }

        private static FolderImageInputSet BuildFolderImageInputSet(string folder)
        {
            var images = GetImageFiles(folder);
            var viewInputs = GetBatchViewInputRecords(images);
            var viewPaths = new HashSet<string>(
                viewInputs.Select(input => input.path).Where(path => !string.IsNullOrWhiteSpace(path)),
                StringComparer.OrdinalIgnoreCase);
            return new FolderImageInputSet
            {
                Images = images,
                TextureImagePath = FindNamedImage(images, GetTextureReferenceAliases()),
                ViewInputs = viewInputs,
                SingleImagePaths = images
                    .Where(path => !viewPaths.Contains(path))
                    .Where(path => !IsTextureReferenceImage(path))
                    .OrderBy(path => Path.GetFileName(path), StringComparer.OrdinalIgnoreCase)
                    .ToArray()
            };
        }

        private static ViewInputRecord[] GetBatchViewInputRecords(string[] images)
        {
            var results = new List<ViewInputRecord>();
            var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var slot in AllViewSlots)
            {
                var match = FindNamedImage(images, slot.Aliases);
                if (!string.IsNullOrWhiteSpace(match) && used.Add(match))
                {
                    results.Add(CreateViewInputRecord(slot, match));
                }
            }

            return results.ToArray();
        }

        private static string GetFolderJobName(string folder)
        {
            return Path.GetFileName(folder.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
        }

        private static string GetSingleImageJobName(string folder, string imagePath)
        {
            var folderName = GetFolderJobName(folder);
            var imageName = Path.GetFileNameWithoutExtension(imagePath);
            return string.IsNullOrWhiteSpace(folderName) ? imageName : folderName + "_" + imageName;
        }

        private string GetSingleTaskName(string singleImage, ViewInputRecord[] viewInputs)
        {
            if (viewInputs != null && viewInputs.Length > 0)
            {
                var firstPath = viewInputs.Select(input => input.path).FirstOrDefault(path => !string.IsNullOrWhiteSpace(path));
                if (!string.IsNullOrWhiteSpace(firstPath))
                {
                    var folderName = Path.GetFileName(Path.GetDirectoryName(firstPath));
                    if (!string.IsNullOrWhiteSpace(folderName))
                    {
                        return folderName;
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(singleImage))
            {
                var name = Path.GetFileNameWithoutExtension(singleImage);
                if (!string.IsNullOrWhiteSpace(name))
                {
                    return name;
                }
            }

            return "单任务";
        }

        private static string BuildSingleImageStatusFilePath(string folder, string imagePath)
        {
            var name = SanitizeFileName(Path.GetFileNameWithoutExtension(imagePath));
            return Path.Combine(folder, "hybrid_batch_result_" + name + ".json");
        }

        private static string SanitizeFileName(string value)
        {
            var invalidChars = Path.GetInvalidFileNameChars();
            var chars = (value ?? string.Empty).Select(ch => invalidChars.Contains(ch) ? '_' : ch).ToArray();
            var result = new string(chars).Trim();
            return string.IsNullOrWhiteSpace(result) ? "single_image" : result;
        }

        private static string FindNamedImage(string[] images, params string[] names)
        {
            return images
                .OrderBy(path => Path.GetFileName(path), StringComparer.OrdinalIgnoreCase)
                .FirstOrDefault(path =>
                {
                    var name = Path.GetFileNameWithoutExtension(path);
                    return names.Any(token => MatchesNameToken(name, token));
                });
        }

        private static bool IsTextureReferenceImage(string path)
        {
            var name = Path.GetFileNameWithoutExtension(path);
            return GetTextureReferenceAliases().Any(token => MatchesNameToken(name, token));
        }

        private static string[] GetTextureReferenceAliases()
        {
            return new[] { "贴图", "材质", "风格", "底色", "漫反射", "texture", "style", "albedo", "basecolor" };
        }

        private static bool MatchesNameToken(string fileNameWithoutExtension, string token)
        {
            if (string.IsNullOrWhiteSpace(fileNameWithoutExtension) || string.IsNullOrWhiteSpace(token))
            {
                return false;
            }

            var name = fileNameWithoutExtension.Trim();
            var value = token.Trim();
            if (ContainsChinese(value))
            {
                return name.Contains(value);
            }

            var lowerName = name.ToLowerInvariant();
            var lowerToken = value.ToLowerInvariant();
            return lowerName == lowerToken
                   || lowerName.Contains("_" + lowerToken)
                   || lowerName.Contains(lowerToken + "_")
                   || lowerName.Contains("-" + lowerToken)
                   || lowerName.Contains(lowerToken + "-")
                   || lowerName.Contains(" " + lowerToken)
                   || lowerName.Contains(lowerToken + " ");
        }

        private static bool ContainsChinese(string value)
        {
            return (value ?? string.Empty).Any(ch => ch >= 0x4E00 && ch <= 0x9FFF);
        }

        private static ViewInputRecord CreateViewInputRecord(ViewSlot slot, string path)
        {
            return new ViewInputRecord
            {
                view_type = slot.Type,
                label = slot.Label,
                path = path
            };
        }

        private static bool IsImageExtension(string extension)
        {
            var value = (extension ?? string.Empty).ToLowerInvariant();
            return value == ".png" || value == ".jpg" || value == ".jpeg" || value == ".webp";
        }

        private async Task<HunyuanViewImageInput[]> BuildHunyuanMultiViewInputsAsync(ViewInputRecord[] records, CancellationToken cancellationToken)
        {
            var inputs = new List<HunyuanViewImageInput>();
            foreach (var record in records ?? Array.Empty<ViewInputRecord>())
            {
                var path = record?.path;
                if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                {
                    continue;
                }

                inputs.Add(new HunyuanViewImageInput
                {
                    ViewType = string.IsNullOrWhiteSpace(record.view_type) ? ResolveHunyuanViewType(path) : record.view_type,
                    ViewImageBase64 = await Hunyuan3DApiClient.BuildImageBase64Async(path, cancellationToken)
                });
            }

            return inputs.ToArray();
        }

        private static string ResolveHunyuanViewType(string path)
        {
            var name = Path.GetFileNameWithoutExtension(path);
            foreach (var slot in AllViewSlots)
            {
                if (slot.Aliases.Any(alias => MatchesNameToken(name, alias)))
                {
                    return slot.Type;
                }
            }

            return "front";
        }

        private string[] GetMeshyGenerationInputPaths(PipelineRequest request)
        {
            var viewInputs = FilterViewInputsForCurrentSource(request.ViewInputs);
            var paths = viewInputs.Length > 0
                ? GetCoreMultiviewPaths(viewInputs)
                : new[] { request.ImagePath };
            return paths
                .Where(path => !string.IsNullOrWhiteSpace(path))
                .Take(4)
                .ToArray();
        }

        private static string ResolveMeshyRetextureReferenceImage(PipelineRequest request)
        {
            if (request == null)
            {
                return string.Empty;
            }

            if (!string.IsNullOrWhiteSpace(request.TextureImagePath))
            {
                return request.TextureImagePath;
            }

            var viewInputs = request.ViewInputs ?? Array.Empty<ViewInputRecord>();
            var front = viewInputs.FirstOrDefault(input => input != null
                                                           && string.Equals(input.view_type, "front", StringComparison.OrdinalIgnoreCase)
                                                           && !string.IsNullOrWhiteSpace(input.path))?.path;
            if (!string.IsNullOrWhiteSpace(front))
            {
                return front;
            }

            var firstView = viewInputs.FirstOrDefault(input => input != null && !string.IsNullOrWhiteSpace(input.path))?.path;
            if (!string.IsNullOrWhiteSpace(firstView))
            {
                return firstView;
            }

            return request.ImagePath ?? string.Empty;
        }

        private void SetPipelineStatus(PipelineRequest request, string message)
        {
            if (request != null && request.IsBatch)
            {
                batchCurrentTask = request.Name;
                batchStatus = request.Name + " | " + message;
            }
            else
            {
                status = message;
            }

            Repaint();
        }

        private void WriteBatchStatus(
            PipelineRequest request,
            string statusValue,
            string error,
            TripoGenerationResult finalResult,
            TripoGenerationResult tripoResult,
            TripoGenerationResult simplifyResult,
            HunyuanGenerationResult hunyuanUvResult,
            TripoGenerationResult meshyResult,
            double elapsedSeconds = 0)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.StatusFilePath))
            {
                return;
            }

            var payload = new BatchJobStatus
            {
                job_name = request.Name,
                folder = Path.GetDirectoryName(request.StatusFilePath),
                provider = GetCurrentProviderLabel(),
                input_mode = string.IsNullOrWhiteSpace(request.InputMode) ? ResolveInputMode(request) : request.InputMode,
                status = statusValue,
                error = error ?? string.Empty,
                input_image = request.ImagePath,
                texture_image = request.TextureImagePath,
                texture_image_used_for_meshy = request.TextureImageUsedForMeshyGeneration || request.TextureImageUsedForMeshy,
                meshy_texture_image = request.TextureImageUsedForMeshyGeneration || request.TextureImageUsedForMeshy ? request.TextureImagePath : string.Empty,
                meshy_generation_texture_image = request.TextureImageUsedForMeshyGeneration ? request.TextureImagePath : string.Empty,
                meshy_retexture_image = request.TextureImageUsedForMeshy ? request.TextureImagePath : string.Empty,
                multiview_images = request.MultiViewPaths ?? Array.Empty<string>(),
                view_inputs = request.ViewInputs ?? Array.Empty<ViewInputRecord>(),
                tripo_task_id = tripoResult?.TaskId,
                simplify_task_id = simplifyResult?.TaskId,
                hunyuan_uv_task_id = hunyuanUvResult?.JobId,
                meshy_task_id = meshyResult?.TaskId,
                model_path = finalResult?.ModelPath,
                model_asset_path = finalResult?.UnityModelAssetPath,
                prefab_path = finalResult?.UnityPrefabPath,
                elapsed_seconds = Math.Round(Math.Max(0, elapsedSeconds), 2),
                elapsed_time = elapsedSeconds > 0 ? FormatDuration(TimeSpan.FromSeconds(elapsedSeconds)) : string.Empty
            };
            Directory.CreateDirectory(Path.GetDirectoryName(request.StatusFilePath));
            File.WriteAllText(request.StatusFilePath, JsonUtility.ToJson(payload, true), Encoding.UTF8);
        }

        private string GetCurrentProviderLabel()
        {
            if (IsHunyuanGenerationSource())
            {
                return "Hunyuan 3D";
            }

            if (IsMeshyGenerationSource())
            {
                return "Meshy";
            }

            return GetSelectedGenerationProvider() == TripoApiProvider.PoyoAi ? "PoyoAI" : "Tripo";
        }

        private async Task RecoverCloudTaskAsync()
        {
            SaveSettings();
            cancellationTokenSource?.Dispose();
            cancellationTokenSource = new CancellationTokenSource();

            try
            {
                var outputFolder = ToAbsolutePath(Hybrid3DSettings.DefaultOutputFolder);
                Directory.CreateDirectory(outputFolder);
                var progress = new Progress<string>(message =>
                {
                    recoverStatus = FormatProgressMessage(message);
                    Repaint();
                });
                var taskId = (recoverTaskId ?? string.Empty).Trim();
                var detectedStage = DetectRecoverStageFromLocalTaskId(taskId, outputFolder);
                if (detectedStage >= 0 && detectedStage != recoverStageIndex)
                {
                    recoverStageIndex = detectedStage;
                    recoverStatus = "已根据本地记录识别任务类型为：" + RecoverStageLabels[detectedStage] + "。请再次点击查询并下载。";
                    Repaint();
                    return;
                }

                switch (recoverStageIndex)
                {
                    case 0:
                    {
                        using var client = new Hunyuan3DApiClient(hunyuan3DApiKey, proxyEnabled, proxyUrl, hunyuanSecretId, hunyuanSecretKey);
                        var result = await client.RedownloadJobAsync(taskId, outputFolder, "GLB", hunyuan3DPollSeconds, hunyuan3DTimeoutMinutes, progress, cancellationTokenSource.Token);
                        tripoStageResult = ToTripoGenerationResult(result);
                        lastResult = tripoStageResult;
                        stageGenerationSourceLabel = "混元 3D";
                        break;
                    }
                    case 1:
                    {
                        using var client = new HybridHunyuanUvClient(hunyuanSecretId, hunyuanSecretKey, proxyEnabled, proxyUrl);
                        hunyuanUvStageResult = await client.RedownloadUvJobAsync(taskId, outputFolder, "FBX", pollSeconds, timeoutMinutes, progress, cancellationTokenSource.Token);
                        lastResult = new TripoGenerationResult
                        {
                            TaskId = hunyuanUvStageResult.JobId,
                            SourceTaskId = hunyuanUvStageResult.JobId,
                            ModelPath = hunyuanUvStageResult.ModelPath,
                            ModelUrl = hunyuanUvStageResult.ModelUrl
                        };
                        break;
                    }
                    case 2:
                    case 3:
                    {
                        var provider = recoverStageIndex == 3 ? TripoApiProvider.PoyoAi : TripoApiProvider.TripoOfficial;
                        var key = provider == TripoApiProvider.PoyoAi ? poyoApiKey : tripoApiKey;
                        using var client = new TripoSmartMeshApiClient(key, proxyEnabled, proxyUrl, provider);
                        tripoStageResult = await client.RedownloadTaskAsync(taskId, outputFolder, "FBX", true, pollSeconds, timeoutMinutes, progress, cancellationTokenSource.Token);
                        lastResult = tripoStageResult;
                        stageGenerationSourceLabel = provider == TripoApiProvider.PoyoAi ? "PoyoAI" : "Tripo";
                        break;
                    }
                    case 4:
                    {
                        using var client = new MeshyRetextureApiClient(meshyApiKey, proxyEnabled, proxyUrl);
                        meshyStageResult = await client.RedownloadTaskAsync(taskId, outputFolder, pollSeconds, timeoutMinutes, progress, cancellationTokenSource.Token);
                        lastResult = meshyStageResult;
                        break;
                    }
                }

                recoverStatus = "云端任务已找回并下载: " + taskId;
                recoverHistory = HybridCloudTaskRegistry.LoadRecent(50);
                Repaint();
            }
            catch (Exception exception)
            {
                recoverStatus = FriendlyErrorMessage(exception);
                Debug.LogException(exception);
            }
            finally
            {
                cancellationTokenSource?.Dispose();
                cancellationTokenSource = null;
                Repaint();
            }
        }

        private bool ValidateInputs(PipelineRequest request = null)
        {
            var inputState = GetPipelineInputState();
            var useMeshyInputModel = inputState.UseMeshyInputModel;
            var useSimplifyInputModel = inputState.UseSimplifyInputModel;
            var useHunyuanInputModel = inputState.UseHunyuanInputModel;
            var needsModelGeneration = !inputState.SkipsModelGeneration;
            var hunyuanTexturedGeneration = needsModelGeneration && IsHunyuanGenerationSource() && hunyuan3DTexturePaint;
            var requestImagePath = request?.ImagePath ?? imagePath;
            var requestTextureImagePath = request?.TextureImagePath ?? textureImagePath;
            var requestViewInputs = FilterViewInputsForCurrentSource(request?.ViewInputs ?? GetMultiviewInputRecords());
            var requestMultiViewPaths = requestViewInputs.Select(input => input.path).Where(path => !string.IsNullOrWhiteSpace(path)).ToArray();
            var isSingleWindowRequest = request == null || !request.IsBatch;
            var singleFolderImages = isSingleWindowRequest && IsMultiviewInputEnabled()
                ? GetSingleFolderSingleImagePaths()
                : Array.Empty<string>();
            var willRunMeshyRetexture = !hunyuanTexturedGeneration && !tripoTexture && !IsMeshyGenerationSource() && runMeshyTexture;
            var willUseMeshyGenerationTextureImage = needsModelGeneration && IsMeshyGenerationSource() && meshyGenerateTexture;

            if (willRunMeshyRetexture && string.IsNullOrWhiteSpace(meshyApiKey))
            {
                status = "启用 Meshy 贴图时需要填写 Meshy API Key。";
                return false;
            }

            if (needsModelGeneration && IsMeshyGenerationSource() && string.IsNullOrWhiteSpace(meshyApiKey))
            {
                status = "选择 Meshy 生成来源时需要填写 Meshy API Key。";
                return false;
            }

            if (needsModelGeneration)
            {
                var multiviewInput = requestMultiViewPaths.Length > 0;
                if (isSingleWindowRequest && IsMultiviewInputEnabled() && (string.IsNullOrWhiteSpace(singleMultiviewFolder) || !Directory.Exists(singleMultiviewFolder)))
                {
                    status = "请选择有效的多视图文件夹。";
                    return false;
                }

                if (isSingleWindowRequest && IsMultiviewInputEnabled() && requestMultiViewPaths.Length == 0)
                {
                    if (singleFolderImages.Length > 1)
                    {
                        status = "检测到多张无方向命名图片，请使用批量生成；单任务多视图文件夹只支持明确方向图或 1 张单图。";
                        return false;
                    }

                    if (singleFolderImages.Length == 0)
                    {
                        status = "多视图文件夹中没有识别到可用图片。";
                        return false;
                    }
                }

                if (isSingleWindowRequest && IsMultiviewInputEnabled() && requestMultiViewPaths.Length == 0 && singleFolderImages.Length == 1)
                {
                    requestImagePath = singleFolderImages[0];
                }

                if (requestMultiViewPaths.Length == 0 && request != null && !string.IsNullOrWhiteSpace(request.ImagePath))
                {
                    requestImagePath = request.ImagePath;
                }

                if (isSingleWindowRequest && IsMultiviewInputEnabled() && requestMultiViewPaths.Length == 0 && string.IsNullOrWhiteSpace(requestImagePath))
                {
                    status = "多视图文件夹中没有识别到可用图片。";
                    return false;
                }

                if (multiviewInput && IsPoyoMultiviewGeneration())
                {
                    var corePaths = GetCoreMultiviewPaths(requestViewInputs);
                    if (corePaths.Length < 2 || corePaths.Length > 4 || !HasViewInput(requestViewInputs, "front"))
                    {
                        status = "PoyoAI H3.1 多视图需要正面图，并选择 2-4 张正面/左侧/背面/右侧图片。";
                        return false;
                    }

                    foreach (var path in corePaths)
                    {
                        if (!File.Exists(path))
                        {
                            status = "PoyoAI 多视图参考图片不存在，请重新选择。";
                            return false;
                        }
                    }
                }
                else if (multiviewInput && IsOfficialTripoMultiviewGeneration())
                {
                    var corePaths = GetCoreMultiviewPaths(requestViewInputs);
                    if (corePaths.Length < 2 || corePaths.Length > 4 || !HasViewInput(requestViewInputs, "front"))
                    {
                        status = "Tripo 官方多视图需要正面图，并选择 2-4 张正面/左侧/背面/右侧图片。";
                        return false;
                    }

                    foreach (var path in corePaths)
                    {
                        if (!File.Exists(path))
                        {
                            status = "Tripo 官方多视图参考图片不存在，请重新选择。";
                            return false;
                        }
                    }
                }
                else if (IsMeshyGenerationSource())
                {
                    var meshyPaths = request != null
                        ? GetMeshyGenerationInputPaths(request)
                        : requestMultiViewPaths.Length > 0
                            ? GetCoreMultiviewPaths(requestViewInputs)
                            : string.IsNullOrWhiteSpace(requestImagePath) ? Array.Empty<string>() : new[] { requestImagePath };
                    var meshyInputCount = meshyPaths.Length;
                    if (meshyInputCount < 1 || meshyInputCount > 4)
                    {
                        status = "Meshy 多图生成需要 1-4 张输入图片。";
                        return false;
                    }

                    foreach (var path in meshyPaths)
                    {
                        if (!File.Exists(path))
                        {
                            status = "Meshy 输入图片不存在，请重新选择。";
                            return false;
                        }
                    }

                    if (willUseMeshyGenerationTextureImage && !string.IsNullOrWhiteSpace(requestTextureImagePath) && !File.Exists(requestTextureImagePath))
                    {
                        status = "Meshy 生成贴图参考图不存在，请重新选择。";
                        return false;
                    }
                }
                else if (IsHunyuanGenerationSource() && requestMultiViewPaths.Length > 0)
                {
                    if (!IsHunyuan31Selected() && requestViewInputs.Any(input => IsExtendedViewType(input.view_type)))
                    {
                        status = "混元 3D 顶部/底部/左前/右前方向需要选择 3.1 模型。";
                        return false;
                    }

                    foreach (var path in requestMultiViewPaths)
                    {
                        if (!File.Exists(path))
                        {
                            status = "混元 3D 多视图图片不存在，请重新选择。";
                            return false;
                        }
                    }
                }
                else if (string.IsNullOrWhiteSpace(requestImagePath) || !File.Exists(requestImagePath))
                {
                    status = "请选择有效参考图片。";
                    return false;
                }

                if (IsHunyuanGenerationSource())
                {
                    if (string.IsNullOrWhiteSpace(hunyuan3DApiKey))
                    {
                        status = "请先在混元 3D 窗口填写 API Key。";
                        return false;
                    }

                    var needsHunyuanPostProcess = hunyuan3DTexturePaint || hunyuan3DUvUnwrap || (hunyuan3DGenerateType != "LowPoly" && hunyuan3DLowPolyTopology);
                    if (needsHunyuanPostProcess
                        && (string.IsNullOrWhiteSpace(hunyuanSecretId) || string.IsNullOrWhiteSpace(hunyuanSecretKey)))
                    {
                        status = "混元 3D 后处理需要填写腾讯云 SecretId / SecretKey。";
                        return false;
                    }
                }
                else
                {
                    var tripoProvider = GetSelectedGenerationProvider();
                    if (string.IsNullOrWhiteSpace(GetSelectedTripoApiKey(tripoProvider)))
                    {
                        status = tripoProvider == TripoApiProvider.PoyoAi
                            ? "请先填写 PoyoAI Key。"
                            : "请先填写 Tripo 官方 Key。";
                        return false;
                    }
                }
            }

            if (useSimplifyInputModel && !File.Exists(simplifyInputModelPath))
            {
                status = "智能减面单独上传模型不存在，请重新选择。";
                return false;
            }

            if (useHunyuanInputModel && !File.Exists(hunyuanUvInputModelPath))
            {
                status = "混元 UV 单独上传模型不存在，请重新选择。";
                return false;
            }

            if (!hunyuanTexturedGeneration && !useMeshyInputModel && !tripoTexture && runHunyuanUv && (string.IsNullOrWhiteSpace(hunyuanSecretId) || string.IsNullOrWhiteSpace(hunyuanSecretKey)))
            {
                status = "启用混元 UV 时需要填写腾讯云 SecretId / SecretKey。";
                return false;
            }

            if (willRunMeshyRetexture && !string.IsNullOrWhiteSpace(requestTextureImagePath) && !File.Exists(requestTextureImagePath))
            {
                status = "Meshy 贴图参考图不存在，请重新选择。";
                return false;
            }

            if (willRunMeshyRetexture && !string.IsNullOrWhiteSpace(meshyInputModelPath) && !File.Exists(meshyInputModelPath))
            {
                status = "Meshy 单独上传模型不存在，请重新选择。";
                return false;
            }

            return true;
        }
        private void SaveSettings()
        {
            Hybrid3DSettings.PoyoApiKey = poyoApiKey;
            Hybrid3DSettings.TripoApiKey = tripoApiKey;
            Hybrid3DSettings.GenerationSource = selectedGenerationSourceIndex;
            Hybrid3DSettings.TripoApiProvider = GetSelectedGenerationProvider();
            meshyApiKey = (meshyApiKey ?? string.Empty).Trim();
            Hybrid3DSettings.MeshyApiKey = meshyApiKey;
            Hybrid3DSettings.HunyuanSecretId = hunyuanSecretId;
            Hybrid3DSettings.HunyuanSecretKey = hunyuanSecretKey;
            Hybrid3DSettings.ProxyEnabled = proxyEnabled;
            Hybrid3DSettings.ProxyUrl = proxyUrl;
            Hybrid3DSettings.PoyoMultiviewEnabled = poyoMultiviewEnabled;
            for (var i = 0; i < poyoMultiviewImagePaths.Length; i++)
            {
                Hybrid3DSettings.SetPoyoMultiviewImagePath(i, poyoMultiviewImagePaths[i]);
            }

            Hybrid3DSettings.SingleMultiviewFolder = singleMultiviewFolder;
            Hybrid3DSettings.SimplifyInputModelPath = simplifyInputModelPath;
            Hybrid3DSettings.SimplifySceneGlobalObjectId = simplifySceneGlobalObjectId;
            Hybrid3DSettings.HunyuanUvInputModelPath = hunyuanUvInputModelPath;
            Hybrid3DSettings.TripoModel = tripoModel;
            Hybrid3DSettings.MeshyModel = meshyModel;
            Hybrid3DSettings.MeshyInputModelPath = meshyInputModelPath;
            Hybrid3DSettings.TextureImagePath = textureImagePath;
            Hybrid3DSettings.BatchRootFolder = batchRootFolder;
            Hybrid3DSettings.BatchConcurrency = batchConcurrency;
            Hybrid3DSettings.MeshyKeepUv = meshyKeepUv;
            Hybrid3DSettings.MeshyRemoveLighting = meshyRemoveLighting;
            Hybrid3DSettings.MeshyEnablePbr = meshyEnablePbr;
            Hybrid3DSettings.MeshyHdTexture = meshyHdTexture;
            Hybrid3DSettings.MeshyGenerateTexture = meshyGenerateTexture;
            Hybrid3DSettings.MeshyGeneratePbr = meshyGeneratePbr;
            Hybrid3DSettings.MeshyGenerateHdTexture = meshyGenerateHdTexture;
            Hybrid3DSettings.RunSimplify = runSimplify;
            Hybrid3DSettings.SimplifyUseTargetTriangles = simplifyUseTargetTriangles;
            Hybrid3DSettings.SimplifyTargetTriangles = simplifyTargetTriangles;
            Hybrid3DSettings.SimplifyRatio = simplifyRatio;
            Hybrid3DSettings.SimplifyFastMode = simplifyFastMode;
            Hybrid3DSettings.RunHunyuanUv = runHunyuanUv;
            Hybrid3DSettings.RunMeshyTexture = runMeshyTexture;
            Hybrid3DSettings.PollSeconds = pollSeconds;
            Hybrid3DSettings.TimeoutMinutes = timeoutMinutes;
            SaveTripoSmartMeshSettings();
            SaveHunyuan3DSettings();
        }

        private bool IsRunning()
        {
            return cancellationTokenSource != null;
        }

        private int ResolveGenerationSourceIndex()
        {
            var savedSource = Hybrid3DSettings.GenerationSource;
            if (savedSource == 1 && Hybrid3DSettings.TripoApiProvider == TripoApiProvider.TripoOfficial)
            {
                return 1;
            }

            return Mathf.Clamp(savedSource, 0, GenerationSourceLabels.Length - 1);
        }

        private bool IsHunyuanGenerationSource()
        {
            return Mathf.Clamp(selectedGenerationSourceIndex, 0, GenerationSourceLabels.Length - 1) == 2;
        }

        private bool IsMeshyGenerationSource()
        {
            return Mathf.Clamp(selectedGenerationSourceIndex, 0, GenerationSourceLabels.Length - 1) == 3;
        }

        private int GetCurrentProviderBatchConcurrencyMax()
        {
            if (IsHunyuanGenerationSource())
            {
                return 3;
            }

            if (IsMeshyGenerationSource())
            {
                return 20;
            }

            var provider = GetSelectedGenerationProvider();
            if (provider == TripoApiProvider.PoyoAi)
            {
                return 20;
            }

            return string.Equals(tripoModel, "P1-20260311", StringComparison.OrdinalIgnoreCase) ? 5 : 10;
        }

        private string GetBatchConcurrencyLimitMessage(int maxConcurrency)
        {
            if (IsHunyuanGenerationSource())
            {
                return "当前接口最大并发：3（Hunyuan 3D 官方默认限制）";
            }

            if (IsMeshyGenerationSource())
            {
                return "当前接口最大并发：20（Meshy 工具上限）";
            }

            var provider = GetSelectedGenerationProvider();
            if (provider == TripoApiProvider.PoyoAi)
            {
                return "当前接口最大并发：20（PoyoAI 工具上限）";
            }

            return string.Equals(tripoModel, "P1-20260311", StringComparison.OrdinalIgnoreCase)
                ? "当前接口最大并发：5（Tripo P1 官方限制）"
                : $"当前接口最大并发：{maxConcurrency}（Tripo H3.1 / 自定义模型官方限制）";
        }

        private bool IsMultiviewInputEnabled()
        {
            return poyoMultiviewEnabled && CanUseMultiviewForCurrentSource();
        }

        private bool CanUseMultiviewForCurrentSource()
        {
            if (IsHunyuanGenerationSource() || IsMeshyGenerationSource())
            {
                return true;
            }

            var provider = GetSelectedGenerationProvider();
            if (provider == TripoApiProvider.PoyoAi)
            {
                return IsPoyoMultiviewModelSelected();
            }

            return provider == TripoApiProvider.TripoOfficial && IsOfficialTripoMultiviewModelSelected();
        }

        private bool IsPoyoMultiviewGeneration()
        {
            return GetSelectedGenerationProvider() == TripoApiProvider.PoyoAi
                   && !IsHunyuanGenerationSource()
                   && !IsMeshyGenerationSource()
                   && IsPoyoMultiviewModelSelected();
        }

        private bool IsOfficialTripoMultiviewGeneration()
        {
            return GetSelectedGenerationProvider() == TripoApiProvider.TripoOfficial
                   && !IsHunyuanGenerationSource()
                   && !IsMeshyGenerationSource()
                   && IsOfficialTripoMultiviewModelSelected();
        }

        private bool IsPoyoMultiviewModelSelected()
        {
            return string.Equals(tripoModel, "v3.1-20260211", StringComparison.OrdinalIgnoreCase);
        }

        private bool IsOfficialTripoMultiviewModelSelected()
        {
            return string.Equals(tripoModel, "P1-20260311", StringComparison.OrdinalIgnoreCase)
                   || string.Equals(tripoModel, "v3.1-20260211", StringComparison.OrdinalIgnoreCase);
        }

        private bool IsHunyuan31Selected()
        {
            return string.Equals(hunyuan3DModel, "3.1", StringComparison.OrdinalIgnoreCase);
        }

        private string GetMultiviewUnavailableMessage()
        {
            if (GetSelectedGenerationProvider() == TripoApiProvider.PoyoAi)
            {
                return "PoyoAI 多视图只支持 H3.1，多视图时固定使用 tripo3d-h3.1-multiview-to-3d。P1 请使用单图。";
            }

            if (GetSelectedGenerationProvider() == TripoApiProvider.TripoOfficial)
            {
                return "Tripo 官方多视图首版只支持 P1 和 H3.1，自定义 Model ID 暂不开放多视图。";
            }

            return "当前生成来源不支持多视图输入。";
        }

        private string GetMultiviewHelpText()
        {
            if (IsPoyoMultiviewGeneration())
            {
                return "PoyoAI 多视图固定走 H3.1 多视图接口，需要 2-4 张正面/左侧/背面/右侧图片。";
            }

            if (IsOfficialTripoMultiviewGeneration())
            {
                return "Tripo 官方多视图走 multiview_to_model，正面必填，按正面/左侧/背面/右侧提交。";
            }

            if (IsHunyuanGenerationSource())
            {
                return IsHunyuan31Selected()
                    ? "混元 3D 3.1 多视图支持基础方向和顶部/底部/左前/右前方向。"
                    : "混元 3D 3.0 多视图使用基础方向；顶部/底部/左前/右前请切换到 3.1。";
            }

            return "Meshy 多图生成支持 1-4 张图片，按正面/左侧/背面/右侧提交。";
        }

        private ViewSlot[] GetVisibleViewSlotsForCurrentSource()
        {
            if (IsHunyuanGenerationSource() && IsHunyuan31Selected())
            {
                return AllViewSlots;
            }

            return CoreViewSlots;
        }

        private void DrawSingleMultiviewFolderInput(ViewSlot[] slots)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.TextField("多视图文件夹", string.IsNullOrWhiteSpace(singleMultiviewFolder) ? "无" : singleMultiviewFolder);
                if (GUILayout.Button("选择文件夹", GUILayout.Width(90)))
                {
                    var selected = EditorUtility.OpenFolderPanel("选择多视图文件夹", string.IsNullOrWhiteSpace(singleMultiviewFolder) ? string.Empty : singleMultiviewFolder, string.Empty);
                    if (!string.IsNullOrWhiteSpace(selected))
                    {
                        singleMultiviewFolder = selected;
                        SaveSettings();
                    }
                }

                if (GUILayout.Button("重新扫描", GUILayout.Width(80)))
                {
                    Repaint();
                }

                using (new EditorGUI.DisabledScope(string.IsNullOrWhiteSpace(singleMultiviewFolder)))
                {
                    if (GUILayout.Button("清空", GUILayout.Width(72)))
                    {
                        singleMultiviewFolder = string.Empty;
                        SaveSettings();
                    }
                }
            }

            var records = GetSingleMultiviewInputRecords();
            var singleImages = GetSingleFolderSingleImagePaths();
            if (records.Length == 0 && singleImages.Length > 1)
            {
                EditorGUILayout.HelpBox("检测到多张无方向命名图片，将按单图任务处理；请使用批量生成。", MessageType.Warning);
            }
            else if (records.Length == 0 && singleImages.Length == 1)
            {
                EditorGUILayout.TextField("单图", GetMultiviewPreviewName(singleImages[0]));
            }

            foreach (var slot in slots)
            {
                var record = records.FirstOrDefault(input => input.view_type == slot.Type);
                EditorGUILayout.TextField(slot.Label, GetMultiviewPreviewName(record?.path));
            }
        }

        private static string GetMultiviewPreviewName(string path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return "无";
            }

            var fileName = Path.GetFileName(path);
            var folderName = Path.GetFileName(Path.GetDirectoryName(path));
            return string.IsNullOrWhiteSpace(folderName) ? fileName : $"{folderName}\\{fileName}";
        }

        private ViewInputRecord[] GetMultiviewInputRecords()
        {
            return IsMultiviewInputEnabled()
                ? GetSingleMultiviewInputRecords()
                : Array.Empty<ViewInputRecord>();
        }

        private ViewInputRecord[] GetSingleMultiviewInputRecords()
        {
            if (string.IsNullOrWhiteSpace(singleMultiviewFolder) || !Directory.Exists(singleMultiviewFolder))
            {
                return Array.Empty<ViewInputRecord>();
            }

            var visibleTypes = new HashSet<string>(GetVisibleViewSlotsForCurrentSource().Select(slot => slot.Type));
            return GetBatchViewInputRecords(GetImageFiles(singleMultiviewFolder))
                .Where(input => visibleTypes.Contains(input.view_type))
                .ToArray();
        }

        private string[] GetSingleFolderSingleImagePaths()
        {
            if (string.IsNullOrWhiteSpace(singleMultiviewFolder) || !Directory.Exists(singleMultiviewFolder))
            {
                return Array.Empty<string>();
            }

            return BuildFolderImageInputSet(singleMultiviewFolder).SingleImagePaths;
        }

        private string GetSingleMultiviewTextureImagePath()
        {
            if (string.IsNullOrWhiteSpace(singleMultiviewFolder) || !Directory.Exists(singleMultiviewFolder))
            {
                return string.Empty;
            }

            return FindNamedImage(GetImageFiles(singleMultiviewFolder), GetTextureReferenceAliases()) ?? string.Empty;
        }

        private string GetSingleFolderSingleImagePath(ViewInputRecord[] viewInputs)
        {
            var front = (viewInputs ?? Array.Empty<ViewInputRecord>()).FirstOrDefault(input => input.view_type == "front")?.path;
            if (!string.IsNullOrWhiteSpace(front))
            {
                return front;
            }

            var firstViewInput = (viewInputs ?? Array.Empty<ViewInputRecord>()).FirstOrDefault(input => !string.IsNullOrWhiteSpace(input.path))?.path;
            if (!string.IsNullOrWhiteSpace(firstViewInput))
            {
                return firstViewInput;
            }

            return GetSingleFolderSingleImagePaths().FirstOrDefault() ?? imagePath;
        }

        private static string[] GetCoreMultiviewPaths(PipelineRequest request)
        {
            return GetCoreMultiviewPaths(request?.ViewInputs);
        }

        private static string[] GetCoreMultiviewPaths(ViewInputRecord[] records)
        {
            var paths = new List<string>();
            foreach (var slot in CoreViewSlots)
            {
                var record = (records ?? Array.Empty<ViewInputRecord>()).FirstOrDefault(input => input != null && input.view_type == slot.Type && !string.IsNullOrWhiteSpace(input.path));
                if (record != null)
                {
                    paths.Add(record.path);
                }
            }

            return paths.ToArray();
        }

        private static string[] GetCoreMultiviewSlotPaths(PipelineRequest request)
        {
            var records = request?.ViewInputs ?? Array.Empty<ViewInputRecord>();
            var paths = new string[CoreViewSlots.Length];
            for (var i = 0; i < CoreViewSlots.Length; i++)
            {
                var slot = CoreViewSlots[i];
                paths[i] = records.FirstOrDefault(input => input != null
                                                           && input.view_type == slot.Type
                                                           && !string.IsNullOrWhiteSpace(input.path))?.path ?? string.Empty;
            }

            return paths;
        }

        private static bool HasViewInput(ViewInputRecord[] records, string viewType)
        {
            return (records ?? Array.Empty<ViewInputRecord>()).Any(input => input != null
                                                                            && input.view_type == viewType
                                                                            && !string.IsNullOrWhiteSpace(input.path));
        }

        private static bool IsExtendedViewType(string viewType)
        {
            return ExtendedViewSlots.Any(slot => slot.Type == viewType);
        }

        private TripoApiProvider GetSelectedGenerationProvider()
        {
            var index = Mathf.Clamp(selectedGenerationSourceIndex, 0, GenerationSourceLabels.Length - 1);
            return index == 1 ? TripoApiProvider.TripoOfficial : TripoApiProvider.PoyoAi;
        }

        private PipelineInputState GetPipelineInputState()
        {
            var useMeshyInputModel = !IsMeshyGenerationSource() && !tripoTexture && runMeshyTexture && !string.IsNullOrWhiteSpace(meshyInputModelPath);
            var useHunyuanInputModel = !useMeshyInputModel && !tripoTexture && runHunyuanUv && !string.IsNullOrWhiteSpace(hunyuanUvInputModelPath);
            var useSimplifyInputModel = !useMeshyInputModel && !useHunyuanInputModel && !tripoTexture && runSimplify && !string.IsNullOrWhiteSpace(simplifyInputModelPath);
            return new PipelineInputState(useMeshyInputModel, useSimplifyInputModel, useHunyuanInputModel);
        }

        private void SaveTripoSmartMeshSettings()
        {
            TripoSmartMeshSettings.ApiKey = tripoApiKey;
            TripoSmartMeshSettings.ApiProvider = TripoApiProvider.TripoOfficial;
            TripoSmartMeshSettings.ProxyEnabled = proxyEnabled;
            TripoSmartMeshSettings.ProxyUrl = proxyUrl;
            TripoSmartMeshSettings.OutputFolder = TripoSmartMeshSettings.DefaultOutputFolder;
            TripoSmartMeshSettings.ModelVersion = tripoModel;
            TripoSmartMeshSettings.FaceLimit = faceLimit;
            TripoSmartMeshSettings.AutoDownload = true;
            TripoSmartMeshSettings.AutoImport = true;
            TripoSmartMeshSettings.OutputFormat = "FBX";
            TripoSmartMeshSettings.QuadMesh = tripoQuad;
            TripoSmartMeshSettings.ContinueOnError = tripoContinueOnError;
            TripoSmartMeshSettings.PollSeconds = pollSeconds;
            TripoSmartMeshSettings.TimeoutMinutes = timeoutMinutes;
        }

        private void DrawHunyuanGenerationControls()
        {
            EditorGUILayout.Space(4);
            EditorGUILayout.LabelField("混元 3D 参数", EditorStyles.boldLabel);
            selectedHunyuan3DModelIndex = EditorGUILayout.Popup("模型", selectedHunyuan3DModelIndex, Hunyuan3DModelLabels);
            if (selectedHunyuan3DModelIndex < Hunyuan3DModelValues.Length - 1)
            {
                hunyuan3DModel = Hunyuan3DModelValues[selectedHunyuan3DModelIndex];
                EditorGUILayout.SelectableLabel(hunyuan3DModel, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
            else
            {
                hunyuan3DModel = EditorGUILayout.TextField("自定义模型", hunyuan3DModel);
            }

            var isModel31 = string.Equals(hunyuan3DModel, "3.1", StringComparison.OrdinalIgnoreCase);
            selectedHunyuan3DGenerateTypeIndex = EditorGUILayout.Popup("生成类型", selectedHunyuan3DGenerateTypeIndex, Hunyuan3DGenerateTypeLabels);
            var selectedGenerateType = Hunyuan3DGenerateTypeValues[Mathf.Clamp(selectedHunyuan3DGenerateTypeIndex, 0, Hunyuan3DGenerateTypeValues.Length - 1)];
            if (isModel31 && (selectedGenerateType == "LowPoly" || selectedGenerateType == "Sketch"))
            {
                selectedHunyuan3DGenerateTypeIndex = 0;
                selectedGenerateType = Hunyuan3DGenerateTypeValues[0];
            }

            hunyuan3DGenerateType = selectedGenerateType;
            var isGeometry = hunyuan3DGenerateType == "Geometry";
            hunyuan3DUsePreferredFormat = EditorGUILayout.Toggle("指定下载格式", hunyuan3DUsePreferredFormat);
            if (isGeometry && string.Equals(hunyuan3DPreferredFormat, "OBJ", StringComparison.OrdinalIgnoreCase))
            {
                hunyuan3DPreferredFormat = "GLB";
                selectedHunyuan3DFormatIndex = 0;
            }

            using (new EditorGUI.DisabledScope(!hunyuan3DUsePreferredFormat || isGeometry))
            {
                selectedHunyuan3DFormatIndex = EditorGUILayout.Popup("优先下载格式", selectedHunyuan3DFormatIndex, Hunyuan3DFormatOptions);
            }
            hunyuan3DPreferredFormat = isGeometry
                ? "GLB"
                : Hunyuan3DFormatOptions[Mathf.Clamp(selectedHunyuan3DFormatIndex, 0, Hunyuan3DFormatOptions.Length - 1)];
            EditorGUILayout.HelpBox(isGeometry
                ? "Geometry 白模指定格式时只支持 GLB；不开启指定下载格式则不提交 ResultFormat，避免额外积分。"
                : "开启指定下载格式会提交 ResultFormat，可能额外消耗积分；关闭时使用接口默认返回。", MessageType.Info);

            if (isModel31)
            {
                EditorGUILayout.HelpBox("混元 3.1 暂不支持 LowPoly 和 Sketch，选择这两项时会自动使用 Normal。", MessageType.Info);
            }

            var isLowPoly = hunyuan3DGenerateType == "LowPoly";
            using (new EditorGUI.DisabledScope(isLowPoly))
            {
                hunyuan3DUseFaceCount = EditorGUILayout.Toggle("使用自定义面数", hunyuan3DUseFaceCount);
            }

            using (new EditorGUI.DisabledScope(isLowPoly || !hunyuan3DUseFaceCount))
            {
                hunyuan3DFaceCount = EditorGUILayout.IntSlider("面数", Mathf.Clamp(hunyuan3DFaceCount, 3000, 1500000), 3000, 1500000);
            }

            using (new EditorGUI.DisabledScope(!isLowPoly))
            {
                selectedHunyuan3DPolygonTypeIndex = EditorGUILayout.Popup("多边形类型", selectedHunyuan3DPolygonTypeIndex, Hunyuan3DPolygonTypeLabels);
            }
            hunyuan3DPolygonType = Hunyuan3DPolygonTypeValues[Mathf.Clamp(selectedHunyuan3DPolygonTypeIndex, 0, Hunyuan3DPolygonTypeValues.Length - 1)];

            Hunyuan3DEditorUi.DrawPostProcessControls(
                ref hunyuan3DLowPolyTopology,
                ref selectedHunyuan3DReduceFaceLevelIndex,
                ref hunyuan3DReduceFaceLevel,
                ref hunyuan3DUvUnwrap,
                ref hunyuan3DTexturePaint,
                ref hunyuan3DEnablePbr,
                isGeometry,
                isLowPoly);

            hunyuan3DPollSeconds = EditorGUILayout.IntSlider("轮询间隔/秒", hunyuan3DPollSeconds, 3, 30);
            hunyuan3DTimeoutMinutes = EditorGUILayout.IntSlider("超时/分钟", hunyuan3DTimeoutMinutes, 5, 90);
        }

        private void SaveHunyuan3DSettings()
        {
            Hunyuan3DSettings.ApiKey = hunyuan3DApiKey;
            Hunyuan3DSettings.SecretId = hunyuanSecretId;
            Hunyuan3DSettings.SecretKey = hunyuanSecretKey;
            Hunyuan3DSettings.ProxyEnabled = proxyEnabled;
            Hunyuan3DSettings.ProxyUrl = proxyUrl;
            Hunyuan3DSettings.Model = hunyuan3DModel;
            Hunyuan3DSettings.UsePreferredFormat = hunyuan3DUsePreferredFormat;
            Hunyuan3DSettings.PreferredFormat = Hunyuan3DSettings.NormalizePreferredFormat(hunyuan3DPreferredFormat);
            Hunyuan3DSettings.GenerateType = hunyuan3DGenerateType;
            Hunyuan3DSettings.PolygonType = hunyuan3DPolygonType;
            Hunyuan3DSettings.EnablePbr = Hunyuan3DEditorUi.NormalizeEnablePbr(hunyuan3DTexturePaint, hunyuan3DEnablePbr);
            Hunyuan3DSettings.UseFaceCount = hunyuan3DUseFaceCount;
            Hunyuan3DSettings.FaceCount = hunyuan3DFaceCount;
            Hunyuan3DSettings.TexturePaint = hunyuan3DTexturePaint;
            Hunyuan3DSettings.LowPolyTopology = hunyuan3DGenerateType != "LowPoly" && hunyuan3DLowPolyTopology;
            Hunyuan3DSettings.UvUnwrap = hunyuan3DUvUnwrap;
            Hunyuan3DSettings.ReduceFaceLevel = hunyuan3DReduceFaceLevel;
            Hunyuan3DSettings.PollSeconds = hunyuan3DPollSeconds;
            Hunyuan3DSettings.TimeoutMinutes = hunyuan3DTimeoutMinutes;
        }

        private HunyuanGenerationOptions BuildHybridHunyuanOptions()
        {
            return new HunyuanGenerationOptions
            {
                Model = hunyuan3DModel,
                UsePreferredFormat = hunyuan3DUsePreferredFormat,
                PreferredFormat = Hunyuan3DSettings.NormalizePreferredFormat(hunyuan3DPreferredFormat),
                GenerateType = hunyuan3DGenerateType,
                PolygonType = hunyuan3DPolygonType,
                EnablePbr = Hunyuan3DEditorUi.NormalizeEnablePbr(hunyuan3DTexturePaint, hunyuan3DEnablePbr),
                UseFaceCount = hunyuan3DUseFaceCount,
                FaceCount = hunyuan3DFaceCount,
                TexturePaint = hunyuan3DTexturePaint,
                LowPolyTopology = hunyuan3DGenerateType != "LowPoly" && hunyuan3DLowPolyTopology,
                UvUnwrap = hunyuan3DUvUnwrap,
                ReduceFaceLevel = hunyuan3DReduceFaceLevel
            };
        }

        private static TripoGenerationResult ToTripoGenerationResult(HunyuanGenerationResult result)
        {
            var taskId = string.IsNullOrWhiteSpace(result?.JobId)
                ? "hunyuan_" + DateTime.Now.ToString("yyyyMMdd_HHmmss")
                : result.JobId;
            return new TripoGenerationResult
            {
                TaskId = taskId,
                SourceTaskId = taskId,
                ModelPath = result?.ModelPath,
                PreviewPath = result?.PreviewPath,
                ModelUrl = result?.ModelUrl,
                ApiProvider = TripoApiProvider.TripoOfficial,
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData
                    {
                        task_id = taskId,
                        status = result?.FinalResponse?.Status ?? result?.FinalResponse?.Response?.Status ?? "success"
                    },
                    raw_json = result?.FinalResponse?.raw_json
                }
            };
        }

        private string GetSelectedTripoApiKey(TripoApiProvider provider)
        {
            return provider == TripoApiProvider.PoyoAi ? poyoApiKey : tripoApiKey;
        }

        private static int GetTripoMinFaceLimit(TripoApiProvider provider, string model)
        {
            if (provider == TripoApiProvider.TripoOfficial && IsTripoP1Model(model))
            {
                return 48;
            }

            return IsTripoP1Model(model) ? 500 : 1000;
        }

        private static int GetTripoMaxFaceLimit(TripoApiProvider provider, string model, bool quadMesh)
        {
            if (IsTripoP1Model(model))
            {
                return 20000;
            }

            if (quadMesh)
            {
                return 150000;
            }

            return provider == TripoApiProvider.PoyoAi ? 2000000 : 1500000;
        }

        private static bool IsTripoP1Model(string model)
        {
            if (string.IsNullOrWhiteSpace(model))
            {
                return false;
            }

            return model.Equals("P1-20260311", StringComparison.OrdinalIgnoreCase)
                   || model.IndexOf("-p1-", StringComparison.OrdinalIgnoreCase) >= 0
                   || model.IndexOf("p1", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static string ToAbsolutePath(string folder)
        {
            return Path.IsPathRooted(folder)
                ? folder
                : Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), folder));
        }

        private static string FindFirstModelFile(string folder)
        {
            if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder))
            {
                return string.Empty;
            }

            return Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly)
                .FirstOrDefault(path => IsModelExtension(Path.GetExtension(path))) ?? string.Empty;
        }

        private static bool IsRecognizedStageRoot(DirectoryInfo info)
        {
            if (info == null)
            {
                return false;
            }

            return File.Exists(Path.Combine(info.FullName, "final-task-response.json"))
                   || File.Exists(Path.Combine(info.FullName, "final-job-response.json"));
        }

        private static TripoGenerationResult TryLoadSimplifyStageResult(string outputFolder, string taskId)
        {
            var folder = FindLatestDirectory(outputFolder, taskId + "_simplified");
            var modelPath = FindFirstModelFile(folder);
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                return null;
            }

            return new TripoGenerationResult
            {
                TaskId = Path.GetFileName(folder),
                SourceTaskId = taskId,
                ModelPath = modelPath,
                ModelUrl = string.Empty
            };
        }

        private static HunyuanGenerationResult TryLoadHunyuanUvStageResult(string outputFolder, string taskId)
        {
            var folder = FindLatestDirectory(outputFolder, "uv_" + taskId);
            var modelPath = FindFirstModelFile(folder);
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                return null;
            }

            return new HunyuanGenerationResult
            {
                JobId = Path.GetFileName(folder),
                ModelPath = modelPath,
                ModelUrl = string.Empty
            };
        }

        private static TripoGenerationResult TryLoadMeshyStageResult(string outputFolder, string taskId)
        {
            var folder = FindLatestDirectory(outputFolder, "meshy_" + taskId);
            var modelPath = FindFirstModelFile(folder);
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                return null;
            }

            var rawJsonPath = Path.Combine(folder, "final-task-response-raw.json");
            var rawJson = File.Exists(rawJsonPath) ? File.ReadAllText(rawJsonPath, Encoding.UTF8) : string.Empty;
            return new TripoGenerationResult
            {
                TaskId = Path.GetFileName(folder),
                SourceTaskId = taskId,
                ModelPath = modelPath,
                ModelUrl = ExtractFirstModelUrl(rawJson),
                FinalResponse = new TripoTaskResponse
                {
                    data = new TripoTaskData { task_id = Path.GetFileName(folder), consumed_credit = ExtractInt(rawJson, "consumed_credit") },
                    raw_json = rawJson
                }
            };
        }

        private static string FindLatestDirectory(string parentFolder, string namePrefix)
        {
            if (string.IsNullOrWhiteSpace(parentFolder) || !Directory.Exists(parentFolder))
            {
                return string.Empty;
            }

            return Directory.GetDirectories(parentFolder, namePrefix + "*", SearchOption.TopDirectoryOnly)
                .Select(path => new DirectoryInfo(path))
                .OrderByDescending(info => info.LastWriteTimeUtc)
                .Select(info => info.FullName)
                .FirstOrDefault() ?? string.Empty;
        }

        private static bool IsModelExtension(string extension)
        {
            extension = (extension ?? string.Empty).TrimStart('.').ToLowerInvariant();
            return extension == "fbx" || extension == "glb" || extension == "obj" || extension == "gltf" || extension == "usdz" || extension == "stl" || extension == "3mf";
        }

        private static string FormatProgressMessage(string message)
        {
            if (string.IsNullOrWhiteSpace(message) || !message.StartsWith("POLL|", StringComparison.Ordinal))
            {
                return message;
            }

            var parts = message.Split('|');
            if (parts.Length < 5)
            {
                return message;
            }

            var label = "混元生成中";
            var statusIndex = 1;
            var pollIndex = 2;
            var elapsedIndex = 3;
            var remainingIndex = 4;
            if (parts.Length >= 6)
            {
                label = string.IsNullOrWhiteSpace(parts[1]) ? label : parts[1];
                statusIndex = 2;
                pollIndex = 3;
                elapsedIndex = 4;
                remainingIndex = 5;
            }

            if (!float.TryParse(parts[elapsedIndex], out var elapsedSeconds) || !float.TryParse(parts[remainingIndex], out var remainingSeconds))
            {
                return message;
            }

            return $"{label}: {parts[statusIndex]} | 已等待 {FormatSeconds(elapsedSeconds)} | 第 {parts[pollIndex]} 次查询 | 超时剩余 {FormatSeconds(remainingSeconds)}";
        }

        private static string FormatSeconds(float seconds)
        {
            var total = Mathf.Max(0, Mathf.FloorToInt(seconds));
            var minutes = total / 60;
            var remainSeconds = total % 60;
            return minutes > 0 ? $"{minutes}分{remainSeconds:00}秒" : $"{remainSeconds}秒";
        }

        private static string FormatDuration(TimeSpan duration)
        {
            if (duration < TimeSpan.Zero)
            {
                duration = TimeSpan.Zero;
            }

            if (duration.TotalHours >= 1)
            {
                return $"{(int)duration.TotalHours}小时{duration.Minutes}分{duration.Seconds}秒";
            }

            if (duration.TotalMinutes >= 1)
            {
                return $"{duration.Minutes}分{duration.Seconds:00}秒";
            }

            return $"{Math.Max(0, duration.Seconds)}秒";
        }

        private static string GetDraggedModelPath()
        {
            foreach (var path in DragAndDrop.paths ?? Array.Empty<string>())
            {
                var absolutePath = ToAbsoluteAssetPath(path);
                if (!string.IsNullOrWhiteSpace(absolutePath) && IsModelExtension(Path.GetExtension(absolutePath)))
                {
                    return absolutePath;
                }
            }

            foreach (var draggedObject in DragAndDrop.objectReferences ?? Array.Empty<UnityEngine.Object>())
            {
                var assetPath = AssetDatabase.GetAssetPath(draggedObject);
                var absolutePath = ToAbsoluteAssetPath(assetPath);
                if (!string.IsNullOrWhiteSpace(absolutePath) && IsModelExtension(Path.GetExtension(absolutePath)))
                {
                    return absolutePath;
                }

                if (draggedObject is GameObject gameObject)
                {
                    var prefabAsset = PrefabUtility.GetCorrespondingObjectFromSource(gameObject);
                    assetPath = AssetDatabase.GetAssetPath(prefabAsset);
                    absolutePath = ToAbsoluteAssetPath(assetPath);
                    if (!string.IsNullOrWhiteSpace(absolutePath) && IsModelExtension(Path.GetExtension(absolutePath)))
                    {
                        return absolutePath;
                    }
                }
            }

            return string.Empty;
        }

        private static string ResolveSelectedSceneModelPath()
        {
            var selected = GetSelectedSceneModelRoot();
            if (selected == null)
            {
                return string.Empty;
            }

            var path = AssetDatabase.GetAssetPath(selected);
            var resolved = ResolveProjectModelPath(path);
            if (!string.IsNullOrWhiteSpace(resolved))
            {
                return resolved;
            }

            var prefabAsset = PrefabUtility.GetCorrespondingObjectFromSource(selected);
            if (prefabAsset != null)
            {
                path = AssetDatabase.GetAssetPath(prefabAsset);
                resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            var prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(selected);
            if (prefabRoot != null)
            {
                path = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(prefabRoot);
                resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            foreach (var renderer in selected.GetComponentsInChildren<Renderer>(true))
            {
                var meshAssetPath = string.Empty;
                if (renderer is SkinnedMeshRenderer skinnedMeshRenderer && skinnedMeshRenderer.sharedMesh != null)
                {
                    meshAssetPath = AssetDatabase.GetAssetPath(skinnedMeshRenderer.sharedMesh);
                }
                else
                {
                    var meshFilter = renderer.GetComponent<MeshFilter>();
                    if (meshFilter != null && meshFilter.sharedMesh != null)
                    {
                        meshAssetPath = AssetDatabase.GetAssetPath(meshFilter.sharedMesh);
                    }
                }

                resolved = ResolveProjectModelPath(meshAssetPath);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            return string.Empty;
        }

        private static HybridUnityAssetImporter.SceneModelContext CaptureSelectedSceneContext()
        {
            var selected = GetSelectedSceneModelRoot();
            return CaptureSceneContext(selected);
        }

        private static string CaptureSelectedSceneGlobalObjectId()
        {
            var selected = GetSelectedSceneModelRoot();
            return selected != null
                ? GlobalObjectId.GetGlobalObjectIdSlow(selected).ToString()
                : string.Empty;
        }

        private HybridUnityAssetImporter.SceneModelContext CaptureSimplifySceneContext()
        {
            var selectedPath = ResolveSelectedSceneModelPath();
            if (!string.IsNullOrWhiteSpace(selectedPath)
                && string.Equals(Path.GetFullPath(selectedPath), Path.GetFullPath(simplifyInputModelPath), StringComparison.OrdinalIgnoreCase))
            {
                var selectedContext = CaptureSelectedSceneContext();
                if (selectedContext != null)
                {
                    simplifySceneGlobalObjectId = CaptureSelectedSceneGlobalObjectId();
                    SaveSettings();
                    return selectedContext;
                }
            }

            var selected = ResolveSceneObjectByGlobalId(simplifySceneGlobalObjectId);
            if (selected != null)
            {
                return CaptureSceneContext(selected);
            }

            return string.IsNullOrWhiteSpace(simplifySceneGlobalObjectId)
                ? null
                : simplifySceneContext;
        }

        private static GameObject ResolveSceneObjectByGlobalId(string globalObjectIdText)
        {
            if (string.IsNullOrWhiteSpace(globalObjectIdText))
            {
                return null;
            }

            if (!GlobalObjectId.TryParse(globalObjectIdText, out var globalObjectId))
            {
                return null;
            }

            var obj = GlobalObjectId.GlobalObjectIdentifierToObjectSlow(globalObjectId);
            return obj as GameObject;
        }

        private static HybridUnityAssetImporter.SceneModelContext CaptureSceneContextForModelPath(string modelPath)
        {
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                return null;
            }

            var normalizedModelPath = Path.GetFullPath(modelPath).Replace("\\", "/");
            foreach (var renderer in FindObjectsOfType<Renderer>(true))
            {
                var root = PrefabUtility.GetNearestPrefabInstanceRoot(renderer.gameObject) ?? renderer.gameObject;
                var resolvedPath = ResolveSceneModelPath(root);
                if (string.Equals(resolvedPath, normalizedModelPath, StringComparison.OrdinalIgnoreCase))
                {
                    return CaptureSceneContext(root);
                }
            }

            return null;
        }

        private static HybridUnityAssetImporter.SceneModelContext CaptureSceneContext(GameObject selected)
        {
            if (selected == null)
            {
                return null;
            }

            return new HybridUnityAssetImporter.SceneModelContext
            {
                Position = selected.transform.position,
                Rotation = selected.transform.rotation,
                Scale = selected.transform.lossyScale,
                LocalScale = selected.transform.localScale,
                Renderers = selected.GetComponentsInChildren<Renderer>(true)
            };
        }

        private static string ResolveSceneModelPath(GameObject gameObject)
        {
            if (gameObject == null)
            {
                return string.Empty;
            }

            var path = AssetDatabase.GetAssetPath(gameObject);
            var resolved = ResolveProjectModelPath(path);
            if (!string.IsNullOrWhiteSpace(resolved))
            {
                return resolved;
            }

            var prefabAsset = PrefabUtility.GetCorrespondingObjectFromSource(gameObject);
            if (prefabAsset != null)
            {
                path = AssetDatabase.GetAssetPath(prefabAsset);
                resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            var prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(gameObject);
            if (prefabRoot != null)
            {
                path = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(prefabRoot);
                resolved = ResolveProjectModelPath(path);
                if (!string.IsNullOrWhiteSpace(resolved))
                {
                    return resolved;
                }
            }

            return string.Empty;
        }

        private static GameObject GetSelectedSceneModelRoot()
        {
            var selected = Selection.activeGameObject;
            if (selected == null)
            {
                return null;
            }

            var prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(selected);
            return prefabRoot != null ? prefabRoot : selected;
        }

        private static string ResolveProjectModelPath(string assetPath)
        {
            var absolutePath = ToAbsoluteAssetPath(assetPath);
            return !string.IsNullOrWhiteSpace(absolutePath) && IsModelExtension(Path.GetExtension(absolutePath))
                ? absolutePath
                : string.Empty;
        }

        private static string ToAbsoluteAssetPath(string assetPath)
        {
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return string.Empty;
            }

            if (Path.IsPathRooted(assetPath))
            {
                return File.Exists(assetPath) ? assetPath : string.Empty;
            }

            var absolutePath = Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), assetPath));
            return File.Exists(absolutePath) ? absolutePath : string.Empty;
        }

        private static string ExtractFirstModelUrl(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                return string.Empty;
            }

            var match = Regex.Match(json, "https?(?::\\\\/\\\\/|://)[^\\\"\\s]+?\\.(fbx|glb|obj|gltf|usdz|stl|3mf)[^\\\"\\s]*", RegexOptions.IgnoreCase);
            return match.Success ? match.Value.Replace("\\/", "/") : string.Empty;
        }

        private static string GetTripoCostText(TripoGenerationResult result)
        {
            var credits = result?.FinalResponse?.data?.consumed_credit ?? 0;
            if (credits > 0)
            {
                return credits + " credits";
            }

            credits = ExtractInt(result?.FinalResponse?.raw_json, "consumed_credit");
            if (credits > 0)
            {
                return credits + " credits";
            }

            return result?.ApiProvider == TripoApiProvider.PoyoAi ? "Poyo 未返回消耗（看控制台账单）" : "未知";
        }

        private static string GetHunyuan3DCostText(TripoGenerationResult result)
        {
            var credits = ExtractFirstPositiveInt(result?.FinalResponse?.raw_json, "consumed_credit", "ConsumedCredit", "credits", "credit");
            return credits > 0 ? credits + " credits" : "混元 3D 结果未记录消耗";
        }

        private static string GetMeshyCostText(TripoGenerationResult result)
        {
            var rawJson = result?.FinalResponse?.raw_json;
            var credits = ExtractFirstPositiveInt(rawJson, "credits", "credit", "consumed_credit", "cost");
            return credits > 0 ? credits + " credits" : "约 10 credits";
        }

        private string GetKnownTotalCostText()
        {
            var total = 0;
            var tripoCredits = ExtractFirstPositiveInt(tripoStageResult?.FinalResponse?.raw_json, "consumed_credit", "credits", "credit");
            total += tripoCredits;
            var hasUnknownPoyoCost = tripoStageResult != null && tripoStageResult.ApiProvider == TripoApiProvider.PoyoAi && tripoCredits <= 0;

            var meshyCredits = ExtractFirstPositiveInt(meshyStageResult?.FinalResponse?.raw_json, "credits", "credit", "consumed_credit", "cost");
            total += meshyCredits;

            if (meshyStageResult != null && meshyCredits <= 0)
            {
                return total > 0 ? total + " credits + Meshy 约 10 credits" : "Meshy 约 10 credits";
            }

            if (hasUnknownPoyoCost)
            {
                return total > 0 ? total + " credits + Poyo 未返回" : "Poyo 未返回";
            }

            return total > 0 ? total + " credits" : "未知";
        }

        private static string FriendlyErrorMessage(Exception exception)
        {
            var message = exception?.Message ?? string.Empty;
            if (message.IndexOf("glTFast is not installed", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return "智能减面失败：当前项目还没有装好 glTFast，无法读取 Poyo 返回的 GLB。请等 Unity Package Manager 解析完成后再试。";
            }

            if (message.IndexOf("UnityMeshSimplifier is not installed", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return "智能减面失败：UnityMeshSimplifier 还没有装好，请等 Unity Package Manager 解析完成后再试。";
            }

            if (message.IndexOf("FBX Exporter package is not installed", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return "智能减面失败：FBX Exporter 未安装，无法导出减面后的 FBX。";
            }

            if (message.IndexOf("混元 UV 本地模型上传", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return message;
            }

            if (message.IndexOf("腾讯 COS 临时存储准备失败", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return message;
            }

            if (message.IndexOf("Meshy 鉴权失败", StringComparison.OrdinalIgnoreCase) >= 0
                || (message.IndexOf("HTTP 401", StringComparison.OrdinalIgnoreCase) >= 0
                    && message.IndexOf("Invalid API key", StringComparison.OrdinalIgnoreCase) >= 0))
            {
                return "Meshy 贴图失败：Meshy API Key 无效或已失效。请检查顶部 Meshy Key，不要填成 Tripo/Poyo/混元 Key，复制后保存再重试。";
            }

            return message;
        }

        private static int ExtractFirstPositiveInt(string json, params string[] fields)
        {
            if (fields == null)
            {
                return 0;
            }

            foreach (var field in fields)
            {
                var value = ExtractInt(json, field);
                if (value > 0)
                {
                    return value;
                }
            }

            return 0;
        }

        private static int ExtractInt(string json, string field)
        {
            if (string.IsNullOrWhiteSpace(json) || string.IsNullOrWhiteSpace(field))
            {
                return 0;
            }

            var match = Regex.Match(json, "\\\"" + Regex.Escape(field) + "\\\"\\s*:\\s*(?<value>\\d+)", RegexOptions.IgnoreCase);
            return match.Success && int.TryParse(match.Groups["value"].Value, out var value) ? value : 0;
        }

        private static void SelectableField(string label, string value)
        {
            using (new EditorGUILayout.HorizontalScope())
            {
                EditorGUILayout.PrefixLabel(label);
                EditorGUILayout.SelectableLabel(value ?? string.Empty, EditorStyles.textField, GUILayout.Height(EditorGUIUtility.singleLineHeight));
            }
        }
    }

    internal static class HybridCloudTaskRegistry
    {
        private const string FileName = "cloud-task-history.tsv";
        private static readonly AsyncLocal<RecordContext> CurrentContext = new AsyncLocal<RecordContext>();

        internal readonly struct Record
        {
            public readonly DateTime Time;
            public readonly string Stage;
            public readonly string Provider;
            public readonly string TaskId;

            public Record(DateTime time, string stage, string provider, string taskId)
            {
                Time = time;
                Stage = stage ?? string.Empty;
                Provider = provider ?? string.Empty;
                TaskId = taskId ?? string.Empty;
            }

            public string DisplayText => Time.ToString("MM-dd HH:mm:ss") + " | " + Stage + " | " + TaskId;
        }

        public static void RecordTask(string stage, string provider, string taskId)
        {
            if (string.IsNullOrWhiteSpace(taskId))
            {
                return;
            }

            try
            {
                var path = GetHistoryPath();
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                stage = BuildContextStage(stage);
                var line = string.Join("\t",
                    DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
                    Sanitize(stage),
                    Sanitize(provider),
                    Sanitize(taskId.Trim()));
                File.AppendAllText(path, line + Environment.NewLine);
            }
            catch (Exception exception)
            {
                Debug.LogWarning("Failed to record cloud task id: " + exception.Message);
            }
        }

        public static IDisposable BeginScope(string prefix, string taskName)
        {
            var previous = CurrentContext.Value;
            CurrentContext.Value = new RecordContext(prefix, taskName, previous);
            return new Scope(previous);
        }

        public static Record[] LoadRecent(int limit)
        {
            var path = GetHistoryPath();
            if (!File.Exists(path))
            {
                return Array.Empty<Record>();
            }

            return File.ReadAllLines(path)
                .Reverse()
                .Select(Parse)
                .Where(record => !string.IsNullOrWhiteSpace(record.TaskId))
                .GroupBy(record => record.Stage + "\t" + record.TaskId)
                .Select(group => group.First())
                .Take(Math.Max(1, limit))
                .ToArray();
        }

        private static Record Parse(string line)
        {
            var parts = (line ?? string.Empty).Split('\t');
            if (parts.Length < 4)
            {
                return new Record(default, string.Empty, string.Empty, string.Empty);
            }

            DateTime.TryParse(parts[0], out var time);
            return new Record(time, parts[1], parts[2], parts[3]);
        }

        private static string GetHistoryPath()
        {
            return Path.Combine(Application.dataPath, "Res/Art/Maps/AIGenerated/HybridGenerated", FileName);
        }

        private static string Sanitize(string value)
        {
            return (value ?? string.Empty).Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Trim();
        }

        private static string BuildContextStage(string stage)
        {
            var context = CurrentContext.Value;
            if (context == null)
            {
                return stage;
            }

            var result = string.IsNullOrWhiteSpace(context.Prefix)
                ? stage
                : context.Prefix + " " + stage;
            if (!string.IsNullOrWhiteSpace(context.TaskName))
            {
                result += " / " + context.TaskName;
            }

            return result;
        }

        private sealed class RecordContext
        {
            public readonly string Prefix;
            public readonly string TaskName;
            public readonly RecordContext Previous;

            public RecordContext(string prefix, string taskName, RecordContext previous)
            {
                Prefix = Sanitize(prefix);
                TaskName = Sanitize(taskName);
                Previous = previous;
            }
        }

        private sealed class Scope : IDisposable
        {
            private readonly RecordContext previous;
            private bool disposed;

            public Scope(RecordContext previous)
            {
                this.previous = previous;
            }

            public void Dispose()
            {
                if (disposed)
                {
                    return;
                }

                CurrentContext.Value = previous;
                disposed = true;
            }
        }
    }
}

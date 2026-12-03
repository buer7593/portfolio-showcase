using UnityEditor;

namespace TripoSmartMesh.Editor
{
    internal static class Hybrid3DSettings
    {
        private const string PoyoApiKeyKey = "Hybrid3D.PoyoApiKey";
        private const string TripoApiKeyKey = "Hybrid3D.TripoApiKey";
        private const string TripoApiProviderKey = "Hybrid3D.TripoApiProvider";
        private const string GenerationSourceKey = "Hybrid3D.GenerationSource";
        private const string MeshyApiKeyKey = "Hybrid3D.MeshyApiKey";
        private const string HunyuanSecretIdKey = "Hybrid3D.HunyuanSecretId";
        private const string HunyuanSecretKeyKey = "Hybrid3D.HunyuanSecretKey";
        private const string HunyuanCosBucketKey = "Hybrid3D.HunyuanCosBucket";
        private const string HunyuanCosRegionKey = "Hybrid3D.HunyuanCosRegion";
        private const string HunyuanCosPrefixKey = "Hybrid3D.HunyuanCosPrefix";
        private const string ProxyEnabledKey = "Hybrid3D.ProxyEnabled";
        private const string ProxyUrlKey = "Hybrid3D.ProxyUrl";
        private const string HunyuanUvInputModelPathKey = "Hybrid3D.HunyuanUvInputModelPath";
        private const string TripoModelKey = "Hybrid3D.TripoModel";
        private const string MeshyModelKey = "Hybrid3D.MeshyModel";
        private const string MeshyInputModelPathKey = "Hybrid3D.MeshyInputModelPath";
        private const string TextureImagePathKey = "Hybrid3D.TextureImagePath";
        private const string MeshyKeepUvKey = "Hybrid3D.MeshyKeepUv";
        private const string MeshyRemoveLightingKey = "Hybrid3D.MeshyRemoveLighting";
        private const string MeshyEnablePbrKey = "Hybrid3D.MeshyEnablePbr";
        private const string MeshyHdTextureKey = "Hybrid3D.MeshyHdTexture";
        private const string MeshyGenerateTextureKey = "Hybrid3D.MeshyGenerateTexture";
        private const string MeshyGeneratePbrKey = "Hybrid3D.MeshyGeneratePbr";
        private const string MeshyGenerateHdTextureKey = "Hybrid3D.MeshyGenerateHdTexture";
        private const string SimplifyInputModelPathKey = "Hybrid3D.SimplifyInputModelPath";
        private const string SimplifySceneGlobalObjectIdKey = "Hybrid3D.SimplifySceneGlobalObjectId";
        private const string RunSimplifyKey = "Hybrid3D.RunSimplify";
        private const string SimplifyUseTargetTrianglesKey = "Hybrid3D.SimplifyUseTargetTriangles";
        private const string SimplifyTargetTrianglesKey = "Hybrid3D.SimplifyTargetTriangles";
        private const string SimplifyRatioKey = "Hybrid3D.SimplifyRatio";
        private const string SimplifyFastModeKey = "Hybrid3D.SimplifyFastMode";
        private const string RunHunyuanUvKey = "Hybrid3D.RunHunyuanUv";
        private const string RunMeshyTextureKey = "Hybrid3D.RunMeshyTexture";
        private const string PollSecondsKey = "Hybrid3D.PollSeconds";
        private const string TimeoutMinutesKey = "Hybrid3D.TimeoutMinutes";
        private const string PoyoMultiviewEnabledKey = "Hybrid3D.PoyoMultiviewEnabled";
        private const string PoyoMultiviewImagePathKeyPrefix = "Hybrid3D.PoyoMultiviewImagePath.";
        private const string SingleMultiviewFolderKey = "Hybrid3D.SingleMultiviewFolder";
        private const string BatchRootFolderKey = "Hybrid3D.BatchRootFolder";
        private const string BatchConcurrencyKey = "Hybrid3D.BatchConcurrency";

        public const string DefaultOutputFolder = "Assets/Res/Art/Maps/AIGenerated/HybridGenerated";

        public static string PoyoApiKey
        {
            get => EditorPrefs.GetString(PoyoApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(PoyoApiKeyKey, (value ?? string.Empty).Trim());
        }

        public static string TripoApiKey
        {
            get => EditorPrefs.GetString(TripoApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(TripoApiKeyKey, value ?? string.Empty);
        }

        public static TripoApiProvider TripoApiProvider
        {
            get => (TripoApiProvider)EditorPrefs.GetInt(TripoApiProviderKey, (int)TripoApiProvider.PoyoAi);
            set => EditorPrefs.SetInt(TripoApiProviderKey, (int)value);
        }

        public static int GenerationSource
        {
            get => EditorPrefs.GetInt(GenerationSourceKey, 0);
            set => EditorPrefs.SetInt(GenerationSourceKey, value < 0 ? 0 : value);
        }

        public static string MeshyApiKey
        {
            get => EditorPrefs.GetString(MeshyApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(MeshyApiKeyKey, (value ?? string.Empty).Trim());
        }

        public static string HunyuanSecretId
        {
            get => EditorPrefs.GetString(HunyuanSecretIdKey, string.Empty);
            set => EditorPrefs.SetString(HunyuanSecretIdKey, value ?? string.Empty);
        }

        public static string HunyuanSecretKey
        {
            get => EditorPrefs.GetString(HunyuanSecretKeyKey, string.Empty);
            set => EditorPrefs.SetString(HunyuanSecretKeyKey, value ?? string.Empty);
        }

        public static string HunyuanCosBucket
        {
            get => EditorPrefs.GetString(HunyuanCosBucketKey, string.Empty);
            set => EditorPrefs.SetString(HunyuanCosBucketKey, (value ?? string.Empty).Trim());
        }

        public static string HunyuanCosRegion
        {
            get => EditorPrefs.GetString(HunyuanCosRegionKey, "ap-guangzhou");
            set => EditorPrefs.SetString(HunyuanCosRegionKey, string.IsNullOrWhiteSpace(value) ? "ap-guangzhou" : value.Trim());
        }

        public static string HunyuanCosPrefix
        {
            get => EditorPrefs.GetString(HunyuanCosPrefixKey, "hybrid-hunyuan-uv");
            set => EditorPrefs.SetString(HunyuanCosPrefixKey, NormalizeCosPrefix(value));
        }

        private static string NormalizeCosPrefix(string value)
        {
            return string.IsNullOrWhiteSpace(value)
                ? "hybrid-hunyuan-uv"
                : value.Trim().Trim('/');
        }

        public static bool ProxyEnabled
        {
            get => EditorPrefs.GetBool(ProxyEnabledKey, false);
            set => EditorPrefs.SetBool(ProxyEnabledKey, value);
        }

        public static string ProxyUrl
        {
            get => EditorPrefs.GetString(ProxyUrlKey, "http://127.0.0.1:7897");
            set => EditorPrefs.SetString(ProxyUrlKey, value ?? string.Empty);
        }

        public static string HunyuanUvInputModelPath
        {
            get => EditorPrefs.GetString(HunyuanUvInputModelPathKey, string.Empty);
            set => EditorPrefs.SetString(HunyuanUvInputModelPathKey, value ?? string.Empty);
        }

        public static string TripoModel
        {
            get => EditorPrefs.GetString(TripoModelKey, "P1-20260311");
            set => EditorPrefs.SetString(TripoModelKey, string.IsNullOrWhiteSpace(value) ? "P1-20260311" : value);
        }

        public static string MeshyModel
        {
            get
            {
                var value = EditorPrefs.GetString(MeshyModelKey, "meshy-6");
                return string.Equals(value, "meshy-6-retexture", System.StringComparison.OrdinalIgnoreCase)
                       || string.Equals(value, "meshy-6-latest", System.StringComparison.OrdinalIgnoreCase)
                    ? "meshy-6"
                    : value;
            }
            set => EditorPrefs.SetString(MeshyModelKey, NormalizeMeshyModel(value));
        }

        private static string NormalizeMeshyModel(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return "meshy-6";
            }

            return string.Equals(value, "meshy-6-retexture", System.StringComparison.OrdinalIgnoreCase)
                   || string.Equals(value, "meshy-6-latest", System.StringComparison.OrdinalIgnoreCase)
                ? "meshy-6"
                : value;
        }

        public static string MeshyInputModelPath
        {
            get => EditorPrefs.GetString(MeshyInputModelPathKey, string.Empty);
            set => EditorPrefs.SetString(MeshyInputModelPathKey, value ?? string.Empty);
        }

        public static string TextureImagePath
        {
            get => EditorPrefs.GetString(TextureImagePathKey, string.Empty);
            set => EditorPrefs.SetString(TextureImagePathKey, value ?? string.Empty);
        }

        public static bool MeshyKeepUv
        {
            get => EditorPrefs.GetBool(MeshyKeepUvKey, true);
            set => EditorPrefs.SetBool(MeshyKeepUvKey, value);
        }

        public static bool MeshyRemoveLighting
        {
            get => EditorPrefs.GetBool(MeshyRemoveLightingKey, true);
            set => EditorPrefs.SetBool(MeshyRemoveLightingKey, value);
        }

        public static bool MeshyEnablePbr
        {
            get => EditorPrefs.GetBool(MeshyEnablePbrKey, true);
            set => EditorPrefs.SetBool(MeshyEnablePbrKey, value);
        }

        public static bool MeshyHdTexture
        {
            get => EditorPrefs.GetBool(MeshyHdTextureKey, false);
            set => EditorPrefs.SetBool(MeshyHdTextureKey, value);
        }

        public static bool MeshyGenerateTexture
        {
            get => EditorPrefs.GetBool(MeshyGenerateTextureKey, true);
            set => EditorPrefs.SetBool(MeshyGenerateTextureKey, value);
        }

        public static bool MeshyGeneratePbr
        {
            get => EditorPrefs.GetBool(MeshyGeneratePbrKey, true);
            set => EditorPrefs.SetBool(MeshyGeneratePbrKey, value);
        }

        public static bool MeshyGenerateHdTexture
        {
            get => EditorPrefs.GetBool(MeshyGenerateHdTextureKey, false);
            set => EditorPrefs.SetBool(MeshyGenerateHdTextureKey, value);
        }

        public static string SimplifyInputModelPath
        {
            get => EditorPrefs.GetString(SimplifyInputModelPathKey, string.Empty);
            set => EditorPrefs.SetString(SimplifyInputModelPathKey, value ?? string.Empty);
        }

        public static string SimplifySceneGlobalObjectId
        {
            get => EditorPrefs.GetString(SimplifySceneGlobalObjectIdKey, string.Empty);
            set => EditorPrefs.SetString(SimplifySceneGlobalObjectIdKey, value ?? string.Empty);
        }

        public static bool RunSimplify
        {
            get => EditorPrefs.GetBool(RunSimplifyKey, false);
            set => EditorPrefs.SetBool(RunSimplifyKey, value);
        }

        public static bool SimplifyUseTargetTriangles
        {
            get => EditorPrefs.GetBool(SimplifyUseTargetTrianglesKey, true);
            set => EditorPrefs.SetBool(SimplifyUseTargetTrianglesKey, value);
        }

        public static int SimplifyTargetTriangles
        {
            get => EditorPrefs.GetInt(SimplifyTargetTrianglesKey, 10000);
            set => EditorPrefs.SetInt(SimplifyTargetTrianglesKey, value < 1 ? 1 : value);
        }

        public static float SimplifyRatio
        {
            get => EditorPrefs.GetFloat(SimplifyRatioKey, 0.5f);
            set => EditorPrefs.SetFloat(SimplifyRatioKey, UnityEngine.Mathf.Clamp(value, 0.01f, 1f));
        }

        public static bool SimplifyFastMode
        {
            get => EditorPrefs.GetBool(SimplifyFastModeKey, true);
            set => EditorPrefs.SetBool(SimplifyFastModeKey, value);
        }

        public static bool RunHunyuanUv
        {
            get => EditorPrefs.GetBool(RunHunyuanUvKey, false);
            set => EditorPrefs.SetBool(RunHunyuanUvKey, value);
        }

        public static bool RunMeshyTexture
        {
            get => EditorPrefs.GetBool(RunMeshyTextureKey, true);
            set => EditorPrefs.SetBool(RunMeshyTextureKey, value);
        }

        public static int PollSeconds
        {
            get => EditorPrefs.GetInt(PollSecondsKey, 8);
            set => EditorPrefs.SetInt(PollSecondsKey, value < 3 ? 3 : value);
        }

        public static int TimeoutMinutes
        {
            get => EditorPrefs.GetInt(TimeoutMinutesKey, 30);
            set => EditorPrefs.SetInt(TimeoutMinutesKey, value < 1 ? 1 : value);
        }

        public static bool PoyoMultiviewEnabled
        {
            get => EditorPrefs.GetBool(PoyoMultiviewEnabledKey, false);
            set => EditorPrefs.SetBool(PoyoMultiviewEnabledKey, value);
        }

        public static string GetPoyoMultiviewImagePath(int index)
        {
            return EditorPrefs.GetString(PoyoMultiviewImagePathKeyPrefix + index, string.Empty);
        }

        public static void SetPoyoMultiviewImagePath(int index, string value)
        {
            EditorPrefs.SetString(PoyoMultiviewImagePathKeyPrefix + index, value ?? string.Empty);
        }

        public static string SingleMultiviewFolder
        {
            get => EditorPrefs.GetString(SingleMultiviewFolderKey, string.Empty);
            set => EditorPrefs.SetString(SingleMultiviewFolderKey, value ?? string.Empty);
        }

        public static string BatchRootFolder
        {
            get => EditorPrefs.GetString(BatchRootFolderKey, string.Empty);
            set => EditorPrefs.SetString(BatchRootFolderKey, value ?? string.Empty);
        }

        public static int BatchConcurrency
        {
            get => UnityEngine.Mathf.Clamp(EditorPrefs.GetInt(BatchConcurrencyKey, 2), 1, 20);
            set => EditorPrefs.SetInt(BatchConcurrencyKey, UnityEngine.Mathf.Clamp(value, 1, 20));
        }
    }
}

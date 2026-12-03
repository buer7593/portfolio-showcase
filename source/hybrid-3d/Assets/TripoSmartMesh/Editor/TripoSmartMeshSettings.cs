using UnityEditor;

namespace TripoSmartMesh.Editor
{
    internal static class TripoSmartMeshSettings
    {
        private const string ApiKeyKey = "TripoSmartMesh.ApiKey";
        private const string ProxyEnabledKey = "TripoSmartMesh.ProxyEnabled";
        private const string ProxyUrlKey = "TripoSmartMesh.ProxyUrl";
        private const string OutputFolderKey = "TripoSmartMesh.OutputFolder";
        private const string PollSecondsKey = "TripoSmartMesh.PollSeconds";
        private const string TimeoutMinutesKey = "TripoSmartMesh.TimeoutMinutes";
        private const string ModelVersionKey = "TripoSmartMesh.ModelVersion";
        private const string ImageModelVersionKey = "TripoSmartMesh.ImageModelVersion";
        private const string FaceLimitKey = "TripoSmartMesh.FaceLimit";
        private const string AutoDownloadKey = "TripoSmartMesh.AutoDownload";
        private const string TaskRecordsKey = "TripoSmartMesh.TaskRecords";
        private const string QuadMeshKey = "TripoSmartMesh.QuadMesh";
        private const string AutoImportKey = "TripoSmartMesh.AutoImport";
        private const string OutputFormatKey = "TripoSmartMesh.OutputFormat";
        private const string BatchFolderKey = "TripoSmartMesh.BatchFolder";
        private const string ContinueOnErrorKey = "TripoSmartMesh.ContinueOnError";
        private const string ApiProviderKey = "TripoSmartMesh.ApiProvider";
        public const string DefaultOutputFolder = "Assets/Res/Art/Maps/AIGenerated/TripoGenerated";

        public static string ApiKey
        {
            get => EditorPrefs.GetString(ApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(ApiKeyKey, value ?? string.Empty);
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

        public static string OutputFolder
        {
            get => EditorPrefs.GetString(OutputFolderKey, DefaultOutputFolder);
            set => EditorPrefs.SetString(OutputFolderKey, string.IsNullOrWhiteSpace(value) ? DefaultOutputFolder : value);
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

        public static string ModelVersion
        {
            get => EditorPrefs.GetString(ModelVersionKey, "P1-20260311");
            set => EditorPrefs.SetString(ModelVersionKey, string.IsNullOrWhiteSpace(value) ? "P1-20260311" : value);
        }

        public static string ImageModelVersion
        {
            get => EditorPrefs.GetString(ImageModelVersionKey, "P1");
            set => EditorPrefs.SetString(ImageModelVersionKey, string.IsNullOrWhiteSpace(value) ? "P1" : value);
        }

        public static int FaceLimit
        {
            get => EditorPrefs.GetInt(FaceLimitKey, 20000);
            set => EditorPrefs.SetInt(FaceLimitKey, value < 500 ? 500 : value);
        }

        public static bool AutoDownload
        {
            get => EditorPrefs.GetBool(AutoDownloadKey, true);
            set => EditorPrefs.SetBool(AutoDownloadKey, value);
        }

        public static bool QuadMesh
        {
            get => EditorPrefs.GetBool(QuadMeshKey, false);
            set => EditorPrefs.SetBool(QuadMeshKey, value);
        }

        public static bool AutoImport
        {
            get => EditorPrefs.GetBool(AutoImportKey, true);
            set => EditorPrefs.SetBool(AutoImportKey, value);
        }

        public static string OutputFormat
        {
            get => EditorPrefs.GetString(OutputFormatKey, "FBX");
            set => EditorPrefs.SetString(OutputFormatKey, string.IsNullOrWhiteSpace(value) ? "FBX" : value);
        }

        public static string BatchFolder
        {
            get => EditorPrefs.GetString(BatchFolderKey, string.Empty);
            set => EditorPrefs.SetString(BatchFolderKey, value ?? string.Empty);
        }

        public static bool ContinueOnError
        {
            get => EditorPrefs.GetBool(ContinueOnErrorKey, true);
            set => EditorPrefs.SetBool(ContinueOnErrorKey, value);
        }

        public static TripoApiProvider ApiProvider
        {
            get => (TripoApiProvider)EditorPrefs.GetInt(ApiProviderKey, (int)TripoApiProvider.TripoOfficial);
            set => EditorPrefs.SetInt(ApiProviderKey, (int)value);
        }

        public static string TaskRecords
        {
            get => EditorPrefs.GetString(TaskRecordsKey, string.Empty);
            set => EditorPrefs.SetString(TaskRecordsKey, value ?? string.Empty);
        }
    }
}

using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal static class ReferenceLayoutPlacementSettings
    {
        private const string OpenAIApiKeyKey = "ReferenceLayoutPlacement.OpenAIApiKey";
        private const string ApiEndpointKey = "ReferenceLayoutPlacement.ApiEndpoint";
        private const string ApiModelKey = "ReferenceLayoutPlacement.ApiModel";
        private const string ReferenceImagePathKey = "ReferenceLayoutPlacement.ReferenceImagePath";
        private const string ModelFolderPathKey = "ReferenceLayoutPlacement.ModelFolderPath";
        private const string PlaneWidthKey = "ReferenceLayoutPlacement.PlaneWidth";
        private const string PlaneDepthKey = "ReferenceLayoutPlacement.PlaneDepth";
        private const string GroundYKey = "ReferenceLayoutPlacement.GroundY";
        private const string ProxyEnabledKey = "ReferenceLayoutPlacement.ProxyEnabled";
        private const string ProxyUrlKey = "ReferenceLayoutPlacement.ProxyUrl";

        public static string OpenAIApiKey
        {
            get => EditorPrefs.GetString(OpenAIApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(OpenAIApiKeyKey, (value ?? string.Empty).Trim());
        }

        public static string ApiEndpoint
        {
            get => EditorPrefs.GetString(ApiEndpointKey, "https://api.example.invalid/");
            set => EditorPrefs.SetString(ApiEndpointKey, string.IsNullOrWhiteSpace(value) ? "https://api.example.invalid/" : value.Trim());
        }

        public static string ApiModel
        {
            get => EditorPrefs.GetString(ApiModelKey, "gpt-5.5");
            set => EditorPrefs.SetString(ApiModelKey, string.IsNullOrWhiteSpace(value) ? "gpt-5.5" : value.Trim());
        }

        public static string ReferenceImagePath
        {
            get => EditorPrefs.GetString(ReferenceImagePathKey, string.Empty);
            set => EditorPrefs.SetString(ReferenceImagePathKey, value ?? string.Empty);
        }

        public static string ModelFolderPath
        {
            get => EditorPrefs.GetString(ModelFolderPathKey, string.Empty);
            set => EditorPrefs.SetString(ModelFolderPathKey, value ?? string.Empty);
        }

        public static float PlaneWidth
        {
            get => EditorPrefs.GetFloat(PlaneWidthKey, 30f);
            set => EditorPrefs.SetFloat(PlaneWidthKey, Mathf.Max(0.1f, value));
        }

        public static float PlaneDepth
        {
            get => EditorPrefs.GetFloat(PlaneDepthKey, 30f);
            set => EditorPrefs.SetFloat(PlaneDepthKey, Mathf.Max(0.1f, value));
        }

        public static float GroundY
        {
            get => EditorPrefs.GetFloat(GroundYKey, 0f);
            set => EditorPrefs.SetFloat(GroundYKey, value);
        }

        public static bool ProxyEnabled
        {
            get => EditorPrefs.GetBool(ProxyEnabledKey, false);
            set => EditorPrefs.SetBool(ProxyEnabledKey, value);
        }

        public static string ProxyUrl
        {
            get => EditorPrefs.GetString(ProxyUrlKey, "http://127.0.0.1:7897");
            set => EditorPrefs.SetString(ProxyUrlKey, string.IsNullOrWhiteSpace(value) ? "http://127.0.0.1:7897" : value);
        }
    }
}

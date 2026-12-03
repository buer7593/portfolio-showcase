using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal static class Hunyuan3DSettings
    {
        private const string ApiKeyKey = "Hunyuan3D.ApiKey";
        private const string SecretIdKey = "Hunyuan3D.SecretId";
        private const string SecretKeyKey = "Hunyuan3D.SecretKey";
        private const string ProxyEnabledKey = "Hunyuan3D.ProxyEnabled";
        private const string ProxyUrlKey = "Hunyuan3D.ProxyUrl";
        private const string OutputFolderKey = "Hunyuan3D.OutputFolder";
        private const string BatchFolderKey = "Hunyuan3D.BatchFolder";
        private const string PollSecondsKey = "Hunyuan3D.PollSeconds";
        private const string TimeoutMinutesKey = "Hunyuan3D.TimeoutMinutes";
        private const string ModelKey = "Hunyuan3D.Model";
        private const string UsePreferredFormatKey = "Hunyuan3D.UsePreferredFormat";
        private const string PreferredFormatKey = "Hunyuan3D.PreferredFormat";
        private const string GenerateTypeKey = "Hunyuan3D.GenerateType";
        private const string PolygonTypeKey = "Hunyuan3D.PolygonType";
        private const string EnablePbrKey = "Hunyuan3D.EnablePbr";
        private const string UseFaceCountKey = "Hunyuan3D.UseFaceCount";
        private const string FaceCountKey = "Hunyuan3D.FaceCount";
        private const string TexturePaintKey = "Hunyuan3D.TexturePaint";
        private const string LowPolyTopologyKey = "Hunyuan3D.LowPolyTopology";
        private const string UvUnwrapKey = "Hunyuan3D.UvUnwrap";
        private const string ReduceFaceLevelKey = "Hunyuan3D.ReduceFaceLevel";
        private const string AutoImportKey = "Hunyuan3D.AutoImport";
        private const string ContinueOnErrorKey = "Hunyuan3D.ContinueOnError";
        private const string TaskRecordsKey = "Hunyuan3D.TaskRecords";
        public const string DefaultOutputFolder = "Assets/Res/Art/Maps/AIGenerated/HunyuanGenerated";

        public static string ApiKey
        {
            get => EditorPrefs.GetString(ApiKeyKey, string.Empty);
            set => EditorPrefs.SetString(ApiKeyKey, value ?? string.Empty);
        }

        public static string SecretId
        {
            get => EditorPrefs.GetString(SecretIdKey, string.Empty);
            set => EditorPrefs.SetString(SecretIdKey, value ?? string.Empty);
        }

        public static string SecretKey
        {
            get => EditorPrefs.GetString(SecretKeyKey, string.Empty);
            set => EditorPrefs.SetString(SecretKeyKey, value ?? string.Empty);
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

        public static string BatchFolder
        {
            get => EditorPrefs.GetString(BatchFolderKey, string.Empty);
            set => EditorPrefs.SetString(BatchFolderKey, value ?? string.Empty);
        }

        public static int PollSeconds
        {
            get => EditorPrefs.GetInt(PollSecondsKey, 10);
            set => EditorPrefs.SetInt(PollSecondsKey, value < 3 ? 3 : value);
        }

        public static int TimeoutMinutes
        {
            get => EditorPrefs.GetInt(TimeoutMinutesKey, 30);
            set => EditorPrefs.SetInt(TimeoutMinutesKey, value < 1 ? 1 : value);
        }

        public static string Model
        {
            get => EditorPrefs.GetString(ModelKey, "3.1");
            set => EditorPrefs.SetString(ModelKey, string.IsNullOrWhiteSpace(value) ? "3.1" : value);
        }

        public static bool UsePreferredFormat
        {
            get => EditorPrefs.GetBool(UsePreferredFormatKey, false);
            set => EditorPrefs.SetBool(UsePreferredFormatKey, value);
        }

        public static string PreferredFormat
        {
            get => NormalizePreferredFormat(EditorPrefs.GetString(PreferredFormatKey, "GLB"));
            set => EditorPrefs.SetString(PreferredFormatKey, NormalizePreferredFormat(value));
        }

        public static string GenerateType
        {
            get => EditorPrefs.GetString(GenerateTypeKey, "Normal");
            set => EditorPrefs.SetString(GenerateTypeKey, string.IsNullOrWhiteSpace(value) ? "Normal" : value);
        }

        public static string PolygonType
        {
            get => EditorPrefs.GetString(PolygonTypeKey, "triangle");
            set => EditorPrefs.SetString(PolygonTypeKey, string.IsNullOrWhiteSpace(value) ? "triangle" : value);
        }

        public static bool EnablePbr
        {
            get => EditorPrefs.GetBool(EnablePbrKey, false);
            set => EditorPrefs.SetBool(EnablePbrKey, value);
        }

        public static bool UseFaceCount
        {
            get => EditorPrefs.GetBool(UseFaceCountKey, false);
            set => EditorPrefs.SetBool(UseFaceCountKey, value);
        }

        public static int FaceCount
        {
            get => EditorPrefs.GetInt(FaceCountKey, 500000);
            set => EditorPrefs.SetInt(FaceCountKey, value < 3000 ? 3000 : value > 1500000 ? 1500000 : value);
        }

        public static bool TexturePaint
        {
            get => EditorPrefs.GetBool(TexturePaintKey, false);
            set => EditorPrefs.SetBool(TexturePaintKey, value);
        }

        public static bool LowPolyTopology
        {
            get => EditorPrefs.GetBool(LowPolyTopologyKey, false);
            set => EditorPrefs.SetBool(LowPolyTopologyKey, value);
        }

        public static bool UvUnwrap
        {
            get => EditorPrefs.GetBool(UvUnwrapKey, false);
            set => EditorPrefs.SetBool(UvUnwrapKey, value);
        }

        public static string ReduceFaceLevel
        {
            get => EditorPrefs.GetString(ReduceFaceLevelKey, "medium");
            set => EditorPrefs.SetString(ReduceFaceLevelKey, string.IsNullOrWhiteSpace(value) ? "medium" : value);
        }

        public static bool AutoImport
        {
            get => EditorPrefs.GetBool(AutoImportKey, true);
            set => EditorPrefs.SetBool(AutoImportKey, value);
        }

        public static bool ContinueOnError
        {
            get => EditorPrefs.GetBool(ContinueOnErrorKey, true);
            set => EditorPrefs.SetBool(ContinueOnErrorKey, value);
        }

        public static string TaskRecords
        {
            get => EditorPrefs.GetString(TaskRecordsKey, string.Empty);
            set => EditorPrefs.SetString(TaskRecordsKey, value ?? string.Empty);
        }

        public static string NormalizePreferredFormat(string value)
        {
            return string.Equals(value, "OBJ", System.StringComparison.OrdinalIgnoreCase) ? "OBJ" : "GLB";
        }
    }

    internal static class Hunyuan3DEditorUi
    {
        public static readonly string[] ReduceFaceLevelLabels =
        {
            "低",
            "中",
            "高"
        };

        public static readonly string[] ReduceFaceLevelValues =
        {
            "low",
            "medium",
            "high"
        };

        public static void DrawPostProcessControls(
            ref bool lowPolyTopology,
            ref int selectedReduceFaceLevelIndex,
            ref string reduceFaceLevel,
            ref bool uvUnwrap,
            ref bool texturePaint,
            ref bool enablePbr,
            bool disablePbr,
            bool disableLowPolyTopology = false)
        {
            EditorGUILayout.Space(4);
            EditorGUILayout.LabelField("后处理", EditorStyles.boldLabel);

            if (disableLowPolyTopology)
            {
                lowPolyTopology = false;
            }

            using (new EditorGUI.DisabledScope(disableLowPolyTopology))
            {
                lowPolyTopology = EditorGUILayout.Toggle("低模拓扑", lowPolyTopology);
            }

            using (new EditorGUI.DisabledScope(!lowPolyTopology))
            {
                selectedReduceFaceLevelIndex = EditorGUILayout.Popup("低模强度", selectedReduceFaceLevelIndex, ReduceFaceLevelLabels);
            }

            reduceFaceLevel = ReduceFaceLevelValues[Mathf.Clamp(selectedReduceFaceLevelIndex, 0, ReduceFaceLevelValues.Length - 1)];
            uvUnwrap = EditorGUILayout.Toggle("UV 展开", uvUnwrap);
            texturePaint = EditorGUILayout.Toggle("纹理绘制", texturePaint);
            if (!texturePaint || disablePbr)
            {
                enablePbr = false;
            }

            using (new EditorGUI.DisabledScope(!texturePaint || disablePbr))
            {
                enablePbr = EditorGUILayout.Toggle("生成 PBR", enablePbr);
            }

            if (disableLowPolyTopology)
            {
                EditorGUILayout.HelpBox("LowPoly 生成类型本身已经是低多边形/智能拓扑结果，不再重复执行低模拓扑。", MessageType.Info);
            }
        }

        public static bool NormalizeEnablePbr(bool texturePaint, bool enablePbr)
        {
            return texturePaint && enablePbr;
        }
    }
}

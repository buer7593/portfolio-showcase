using UnityEditor;

namespace TextureRemapTool.Editor
{
    internal static class TextureRemapSettings
    {
        private const string BlenderPathKey = "TextureRemapTool.BlenderPath";
        private const string OutputFolderKey = "TextureRemapTool.OutputFolder";
        private const string ResolutionKey = "TextureRemapTool.Resolution";
        private const string RayDistanceKey = "TextureRemapTool.RayDistance";
        private const string AutoAlignKey = "TextureRemapTool.AutoAlign";

        public static string BlenderPath
        {
            get => EditorPrefs.GetString(BlenderPathKey, @"T:\Program Files\Blender Foundation\Blender 4.0\blender.exe");
            set => EditorPrefs.SetString(BlenderPathKey, value);
        }

        public static string OutputFolder
        {
            get => EditorPrefs.GetString(OutputFolderKey, "Assets/TextureRemapOutput");
            set => EditorPrefs.SetString(OutputFolderKey, value);
        }

        public static int Resolution
        {
            get => EditorPrefs.GetInt(ResolutionKey, 2048);
            set => EditorPrefs.SetInt(ResolutionKey, value);
        }

        public static float RayDistance
        {
            get => EditorPrefs.GetFloat(RayDistanceKey, 0.08f);
            set => EditorPrefs.SetFloat(RayDistanceKey, value);
        }

        public static bool AutoAlign
        {
            get => EditorPrefs.GetBool(AutoAlignKey, true);
            set => EditorPrefs.SetBool(AutoAlignKey, value);
        }
    }
}

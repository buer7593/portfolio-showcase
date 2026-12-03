using UnityEditor;

namespace XxTools.TextureStyleTool.Editor
{
    internal static class TextureStyleSettings
    {
        private const string BlenderPathKey = "XxTools.TextureStyleTool.BlenderPath";
        private const string OutputFolderKey = "XxTools.TextureStyleTool.OutputFolder";

        public static string BlenderPath
        {
            get => EditorPrefs.GetString(BlenderPathKey, @"T:\Program Files\Blender Foundation\Blender 4.0\blender.exe");
            set => EditorPrefs.SetString(BlenderPathKey, value ?? string.Empty);
        }

        public static string OutputFolder
        {
            get => EditorPrefs.GetString(OutputFolderKey, "Assets/TextureStyleOutput");
            set => EditorPrefs.SetString(OutputFolderKey, string.IsNullOrWhiteSpace(value) ? "Assets/TextureStyleOutput" : value);
        }
    }
}

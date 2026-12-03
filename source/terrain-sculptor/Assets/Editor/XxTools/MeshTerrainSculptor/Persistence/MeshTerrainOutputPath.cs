using System;
using System.IO;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainOutputPath
    {
        public static bool TryCreate(string scenePath, DateTime timestamp, Func<string, bool> exists, out string versionFolder, out string error)
        {
            versionFolder = string.Empty;
            error = string.Empty;
            if (string.IsNullOrWhiteSpace(scenePath) || !scenePath.StartsWith("Assets/", StringComparison.Ordinal) || !scenePath.EndsWith(".unity", StringComparison.OrdinalIgnoreCase))
                return Fail("The scene must be saved as a Unity asset.", out error);
            if (scenePath.Contains("..") || scenePath.IndexOfAny(new[] { ':', '*', '?', '"', '<', '>', '|' }) >= 0)
                return Fail("The scene path contains illegal or escaping characters.", out error);
            string sceneName = Path.GetFileNameWithoutExtension(scenePath);
            if (string.IsNullOrWhiteSpace(sceneName) || sceneName.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)
                return Fail("The scene name is invalid.", out error);
            if (exists == null)
                return Fail("A path existence check is required.", out error);

            string root = $"Assets/Res/Art/Maps/BattleMap/{sceneName}/TerrainGenerated";
            string prefix = timestamp.ToString("yyyyMMdd_HHmmss");
            for (int version = 1; version <= 999; version++)
            {
                string candidate = $"{root}/{prefix}_v{version:000}";
                if (!exists(candidate))
                {
                    versionFolder = candidate;
                    return true;
                }
            }
            return Fail("No free version number is available.", out error);
        }

        private static bool Fail(string message, out string error)
        {
            error = message;
            return false;
        }
    }
}

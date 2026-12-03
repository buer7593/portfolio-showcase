using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal static class ProtectedTextureRegistry
    {
        private static HashSet<string> protectedPaths;

        internal static string StoragePathOverride { get; set; }

        public static int Count
        {
            get
            {
                EnsureLoaded();
                return protectedPaths.Count;
            }
        }

        public static bool IsProtected(string assetPath)
        {
            EnsureLoaded();
            return !string.IsNullOrEmpty(assetPath) && protectedPaths.Contains(Normalize(assetPath));
        }

        public static HashSet<string> GetPaths()
        {
            EnsureLoaded();
            return new HashSet<string>(protectedPaths, StringComparer.OrdinalIgnoreCase);
        }

        public static void SetProtected(string assetPath, bool isProtected)
        {
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return;
            }

            EnsureLoaded();
            var normalized = Normalize(assetPath);
            var changed = isProtected ? protectedPaths.Add(normalized) : protectedPaths.Remove(normalized);
            if (changed)
            {
                Save();
            }
        }

        public static int RemoveMissingAssets()
        {
            EnsureLoaded();
            var removed = protectedPaths.RemoveWhere(path => AssetDatabase.LoadAssetAtPath<Texture2D>(path) == null);
            if (removed > 0)
            {
                Save();
            }
            return removed;
        }

        internal static void ResetForTests()
        {
            protectedPaths = null;
        }

        private static void EnsureLoaded()
        {
            if (protectedPaths != null)
            {
                return;
            }

            protectedPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var path = GetStoragePath();
            if (!File.Exists(path))
            {
                return;
            }

            try
            {
                var data = JsonUtility.FromJson<RegistryData>(File.ReadAllText(path, Encoding.UTF8));
                if (data != null && data.AssetPaths != null)
                {
                    foreach (var assetPath in data.AssetPaths.Where(item => !string.IsNullOrWhiteSpace(item)))
                    {
                        protectedPaths.Add(Normalize(assetPath));
                    }
                }
            }
            catch (Exception ex)
            {
                Debug.LogWarning("Unity全局调色工具读取保护贴图列表失败：" + ex.Message);
            }
        }

        private static void Save()
        {
            var data = new RegistryData
            {
                AssetPaths = protectedPaths.OrderBy(item => item, StringComparer.OrdinalIgnoreCase).ToList()
            };
            var bytes = Encoding.UTF8.GetBytes(JsonUtility.ToJson(data, true));
            TextureFileUtility.WriteAllBytesAtomically(GetStoragePath(), bytes);
        }

        private static string GetStoragePath()
        {
            if (!string.IsNullOrEmpty(StoragePathOverride))
            {
                return StoragePathOverride;
            }

            var projectRoot = Directory.GetParent(Application.dataPath).FullName;
            return Path.Combine(projectRoot, "Library", "XxTools", "GlobalColorGrading", "protected-textures.json");
        }

        private static string Normalize(string assetPath)
        {
            return assetPath.Replace('\\', '/').Trim();
        }

        [Serializable]
        private sealed class RegistryData
        {
            public List<string> AssetPaths = new List<string>();
        }
    }
}

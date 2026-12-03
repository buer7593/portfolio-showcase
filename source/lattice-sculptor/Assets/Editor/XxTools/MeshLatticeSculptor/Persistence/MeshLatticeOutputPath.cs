using System;

namespace XxTools.MeshLatticeSculptor
{
    public static class MeshLatticeOutputPath
    {
        public static string Build(string sceneName, string assetName, DateTime time, Func<string, bool> exists)
        {
            var safeScene = Safe(sceneName); var safeName = Safe(assetName);
            var root = $"Assets/Res/Art/Maps/BattleMap/{safeScene}/MeshDeformerGenerated";
            for (var version = 1; version <= 999; version++)
            {
                var path = $"{root}/{time:yyyyMMdd_HHmmss}_{safeName}_v{version:000}";
                if (!exists(path)) return path;
            }
            throw new InvalidOperationException("同一时间戳版本已用尽。");
        }

        private static string Safe(string value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Contains("..") || value.Contains("/") || value.Contains("\\"))
                throw new ArgumentException("名称不能为空或包含路径字符。", nameof(value));
            return value.Trim();
        }
    }
}

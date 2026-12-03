using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal sealed class TextureImportConsistencyReport
    {
        private readonly List<string> details = new List<string>();

        public int TotalCount { get; internal set; }
        public int MissingOrInvalidCount { get; internal set; }
        public int LinearColorCount { get; internal set; }
        public int CompressedCount { get; internal set; }
        public int DownscaledCount { get; internal set; }
        public int MipmapCount { get; internal set; }
        public int NpotScaledCount { get; internal set; }
        public int AlphaTransparencyCount { get; internal set; }
        public int NonDefaultTypeCount { get; internal set; }
        public IReadOnlyList<string> Details { get { return details; } }

        public bool HasWarnings
        {
            get
            {
                return MissingOrInvalidCount > 0
                    || CompressedCount > 0
                    || DownscaledCount > 0
                    || MipmapCount > 0
                    || NpotScaledCount > 0
                    || AlphaTransparencyCount > 0
                    || NonDefaultTypeCount > 0;
            }
        }

        internal void AddDetail(string assetPath, IEnumerable<string> issues)
        {
            if (details.Count >= 8)
            {
                return;
            }

            var issueText = string.Join("、", issues.Where(issue => !string.IsNullOrEmpty(issue)).ToArray());
            if (!string.IsNullOrEmpty(issueText))
            {
                details.Add(assetPath + "：" + issueText);
            }
        }

        public string BuildStatusText()
        {
            var text = "一致性检查：" + TotalCount + " 张颜色贴图。"
                + "\n线性导入 " + LinearColorCount
                + "，压缩 " + CompressedCount
                + "，导入尺寸缩小 " + DownscaledCount
                + "，MipMap " + MipmapCount
                + "，NPOT 缩放 " + NpotScaledCount
                + "，Alpha 透明处理 " + AlphaTransparencyCount
                + "，非 Default 类型 " + NonDefaultTypeCount
                + "，无效 " + MissingOrInvalidCount + "。";
            if (HasWarnings)
            {
                text += "\n预览与保存使用同一 GPU 公式和颜色空间；压缩、尺寸缩小、MipMap、Alpha 透明处理、NPOT 或非 Default 导入仍可能让保存后画面出现差异。";
            }
            else
            {
                text += "\n未发现会明显破坏预览/保存一致性的导入设置。";
            }

            for (var i = 0; i < details.Count; i++)
            {
                text += "\n- " + details[i];
            }
            return text;
        }

        public string BuildSaveWarningText()
        {
            if (!HasWarnings)
            {
                return string.Empty;
            }

            return "\n\n一致性检查提示：压缩 " + CompressedCount
                + "，尺寸缩小 " + DownscaledCount
                + "，MipMap " + MipmapCount
                + "，NPOT 缩放 " + NpotScaledCount
                + "，Alpha 透明处理 " + AlphaTransparencyCount
                + "，非 Default 类型 " + NonDefaultTypeCount
                + "。保存后 Unity 导入设置可能造成轻微显示差异。";
        }
    }

    internal static class TextureImportConsistencyAnalyzer
    {
        public static TextureImportConsistencyReport Analyze(IEnumerable<string> assetPaths)
        {
            var report = new TextureImportConsistencyReport();
            var paths = (assetPaths ?? Enumerable.Empty<string>())
                .Where(path => !string.IsNullOrEmpty(path))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            report.TotalCount = paths.Count;

            for (var i = 0; i < paths.Count; i++)
            {
                AnalyzeTexture(paths[i], report);
            }
            return report;
        }

        private static void AnalyzeTexture(string assetPath, TextureImportConsistencyReport report)
        {
            var issues = new List<string>();
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
            if (importer == null || texture == null || !File.Exists(TextureFileUtility.AssetPathToAbsolutePath(assetPath)))
            {
                report.MissingOrInvalidCount++;
                report.AddDetail(assetPath, new[] { "资源或 TextureImporter 无效" });
                return;
            }

            if (!importer.sRGBTexture)
            {
                report.LinearColorCount++;
            }
            if (importer.textureCompression != TextureImporterCompression.Uncompressed || importer.crunchedCompression)
            {
                report.CompressedCount++;
                issues.Add(importer.crunchedCompression ? "Crunch 压缩" : "贴图压缩");
            }
            if (importer.mipmapEnabled)
            {
                report.MipmapCount++;
                issues.Add("MipMap");
            }
            if (importer.npotScale != TextureImporterNPOTScale.None)
            {
                report.NpotScaledCount++;
                issues.Add("NPOT 缩放");
            }
            if (importer.alphaIsTransparency)
            {
                report.AlphaTransparencyCount++;
                issues.Add("Alpha 透明处理");
            }
            if (importer.textureType != TextureImporterType.Default)
            {
                report.NonDefaultTypeCount++;
                issues.Add("类型 " + importer.textureType);
            }

            try
            {
                var originalSize = TextureFileUtility.ReadPngDimensions(assetPath);
                if (texture.width < originalSize.x || texture.height < originalSize.y)
                {
                    report.DownscaledCount++;
                    issues.Add("原图 " + originalSize.x + "x" + originalSize.y
                        + " / 当前导入 " + texture.width + "x" + texture.height);
                }
            }
            catch (Exception ex)
            {
                report.MissingOrInvalidCount++;
                issues.Add("PNG 头读取失败：" + ex.Message);
            }

            report.AddDetail(assetPath, issues);
        }
    }
}

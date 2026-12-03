using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal sealed class TextureSaveTransaction
    {
        private const string InProgressStatus = "InProgress";
        private readonly string directoryPath;
        private readonly string manifestPath;
        private readonly TransactionManifest manifest;

        internal static string RootPathOverride { get; set; }

        private TextureSaveTransaction(string directoryPath, string manifestPath, TransactionManifest manifest)
        {
            this.directoryPath = directoryPath;
            this.manifestPath = manifestPath;
            this.manifest = manifest;
        }

        public string Id { get { return manifest.Id; } }
        public int EntryCount { get { return manifest.Entries.Count; } }
        public string StartedUtc { get { return manifest.StartedUtc; } }

        public static TextureSaveTransaction Begin(GlobalColorGradingSettings settings, int expectedCount)
        {
            var id = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss_fff", CultureInfo.InvariantCulture)
                + "_" + Guid.NewGuid().ToString("N").Substring(0, 8);
            var directory = Path.Combine(GetRootPath(), id);
            Directory.CreateDirectory(directory);
            var manifest = new TransactionManifest
            {
                Id = id,
                Status = InProgressStatus,
                StartedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture),
                ExpectedCount = expectedCount,
                Settings = settings
            };
            var transaction = new TextureSaveTransaction(directory, Path.Combine(directory, "manifest.json"), manifest);
            transaction.SaveManifest();
            return transaction;
        }

        public static TextureSaveTransaction FindLatestIncomplete()
        {
            var root = GetRootPath();
            if (!Directory.Exists(root))
            {
                return null;
            }

            var manifests = Directory.GetFiles(root, "manifest.json", SearchOption.TopDirectoryOnly)
                .Concat(Directory.GetFiles(root, "manifest.json", SearchOption.AllDirectories))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .OrderByDescending(File.GetLastWriteTimeUtc);
            foreach (var path in manifests)
            {
                if (TryLoad(path, out var transaction) && transaction.manifest.Status == InProgressStatus)
                {
                    return transaction;
                }
            }
            return null;
        }

        public TextureSaveUndoState.TextureSnapshot RecordPrepared(string assetPath, byte[] beforeBytes, byte[] afterBytes)
        {
            if (string.IsNullOrEmpty(assetPath))
            {
                throw new ArgumentException("资源路径不能为空。", "assetPath");
            }

            var index = manifest.Entries.Count;
            var safeName = MakeSafeFileName(Path.GetFileName(assetPath));
            var prefix = index.ToString("D3", CultureInfo.InvariantCulture) + "_" + safeName;
            var beforeFile = prefix + ".before.png";
            var afterFile = prefix + ".after.png";
            TextureFileUtility.WriteAllBytesAtomically(Path.Combine(directoryPath, beforeFile), beforeBytes);
            TextureFileUtility.WriteAllBytesAtomically(Path.Combine(directoryPath, afterFile), afterBytes);

            var beforeSha256 = ComputeSha256(beforeBytes);
            var afterSha256 = ComputeSha256(afterBytes);
            manifest.Entries.Add(new TransactionEntry
            {
                AssetPath = assetPath,
                BeforeFile = beforeFile,
                AfterFile = afterFile,
                BeforeSha256 = beforeSha256,
                AfterSha256 = afterSha256,
                Status = "Prepared"
            });
            SaveManifest();
            return new TextureSaveUndoState.TextureSnapshot
            {
                AssetPath = assetPath,
                BeforeFilePath = Path.Combine(directoryPath, beforeFile),
                AfterFilePath = Path.Combine(directoryPath, afterFile),
                BeforeSha256 = beforeSha256,
                AfterSha256 = afterSha256
            };
        }

        public void MarkWritten(string assetPath)
        {
            var entry = manifest.Entries.LastOrDefault(item => item.AssetPath == assetPath);
            if (entry == null)
            {
                return;
            }

            entry.Status = "Written";
            SaveManifest();
        }

        public void Complete()
        {
            manifest.Status = "Completed";
            manifest.CompletedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            SaveManifest();
        }

        public void MarkFailed(string error, bool rolledBack)
        {
            manifest.Status = rolledBack ? "FailedRolledBack" : "Failed";
            manifest.CompletedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            manifest.Error = error ?? string.Empty;
            SaveManifest();
        }

        public void MarkCancelled(string reason, bool rolledBack)
        {
            manifest.Status = rolledBack ? "CancelledRolledBack" : "Cancelled";
            manifest.CompletedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            manifest.Error = reason ?? string.Empty;
            SaveManifest();
        }

        public void RestoreBefore()
        {
            AssetDatabase.StartAssetEditing();
            try
            {
                for (var i = 0; i < manifest.Entries.Count; i++)
                {
                    var entry = manifest.Entries[i];
                    var beforePath = Path.Combine(directoryPath, entry.BeforeFile);
                    if (!File.Exists(beforePath) || string.IsNullOrEmpty(entry.AssetPath))
                    {
                        continue;
                    }

                    var bytes = File.ReadAllBytes(beforePath);
                    if (!string.Equals(ComputeSha256(bytes), entry.BeforeSha256, StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidDataException("事务备份哈希校验失败：" + entry.AssetPath);
                    }

                    TextureFileUtility.WriteAllBytesAtomically(TextureFileUtility.AssetPathToAbsolutePath(entry.AssetPath), bytes);
                    AssetDatabase.ImportAsset(entry.AssetPath, ImportAssetOptions.ForceUpdate);
                }
            }
            finally
            {
                AssetDatabase.StopAssetEditing();
            }

            manifest.Status = "Recovered";
            manifest.CompletedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            SaveManifest();
        }

        public void Dismiss()
        {
            manifest.Status = "Dismissed";
            manifest.CompletedUtc = DateTime.UtcNow.ToString("O", CultureInfo.InvariantCulture);
            SaveManifest();
        }

        internal static void ResetTestOverrides()
        {
            RootPathOverride = null;
        }

        private void SaveManifest()
        {
            var bytes = Encoding.UTF8.GetBytes(JsonUtility.ToJson(manifest, true));
            TextureFileUtility.WriteAllBytesAtomically(manifestPath, bytes);
        }

        private static bool TryLoad(string manifestPath, out TextureSaveTransaction transaction)
        {
            transaction = null;
            try
            {
                var manifest = JsonUtility.FromJson<TransactionManifest>(File.ReadAllText(manifestPath, Encoding.UTF8));
                if (manifest == null || string.IsNullOrEmpty(manifest.Id))
                {
                    return false;
                }
                if (manifest.Entries == null)
                {
                    manifest.Entries = new List<TransactionEntry>();
                }
                transaction = new TextureSaveTransaction(Path.GetDirectoryName(manifestPath), manifestPath, manifest);
                return true;
            }
            catch (Exception ex)
            {
                Debug.LogWarning("Unity全局调色工具读取保存事务失败：" + ex.Message);
                return false;
            }
        }

        private static string GetRootPath()
        {
            if (!string.IsNullOrEmpty(RootPathOverride))
            {
                return RootPathOverride;
            }

            var projectRoot = Directory.GetParent(Application.dataPath).FullName;
            return Path.Combine(projectRoot, "Library", "XxTools", "GlobalColorGradingBackups");
        }

        internal static string ComputeSha256(byte[] bytes)
        {
            using (var sha = SHA256.Create())
            {
                return BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", string.Empty).ToLowerInvariant();
            }
        }

        private static string MakeSafeFileName(string value)
        {
            foreach (var invalid in Path.GetInvalidFileNameChars())
            {
                value = value.Replace(invalid, '_');
            }
            return value.Replace('/', '_').Replace('\\', '_');
        }

        [Serializable]
        private sealed class TransactionManifest
        {
            public string Id;
            public string Status;
            public string StartedUtc;
            public string CompletedUtc;
            public string Error;
            public int ExpectedCount;
            public GlobalColorGradingSettings Settings;
            public List<TransactionEntry> Entries = new List<TransactionEntry>();
        }

        [Serializable]
        private sealed class TransactionEntry
        {
            public string AssetPath;
            public string BeforeFile;
            public string AfterFile;
            public string BeforeSha256;
            public string AfterSha256;
            public string Status;
        }
    }
}

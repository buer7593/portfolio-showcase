using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public sealed class TextureSaveUndoState : ScriptableObject
    {
        [SerializeField] private bool applied;
        [SerializeField] private List<TextureSnapshot> snapshots = new List<TextureSnapshot>();

        public bool Applied
        {
            get { return applied; }
            set { applied = value; }
        }

        public void Capture(IReadOnlyList<TextureSnapshot> entries)
        {
            snapshots = new List<TextureSnapshot>(entries);
        }

        public void RestoreCurrent()
        {
            Restore(applied);
        }

        public bool HasAppliedStateChanged(bool previousApplied)
        {
            return applied != previousApplied;
        }

        public void RestoreBefore()
        {
            applied = false;
            Restore(false);
        }

        public void RestoreAfter()
        {
            applied = true;
            Restore(true);
        }

        private void Restore(bool useAfter)
        {
            var rollbackDirectory = Path.Combine(
                Path.GetTempPath(),
                "XxToolsGlobalColorUndo_" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(rollbackDirectory);
            var rollbackFiles = new List<RollbackFile>();
            AssetDatabase.StartAssetEditing();
            try
            {
                for (var i = 0; i < snapshots.Count; i++)
                {
                    var snapshot = snapshots[i];
                    if (string.IsNullOrEmpty(snapshot.AssetPath))
                    {
                        continue;
                    }

                    var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(snapshot.AssetPath);
                    if (File.Exists(absolutePath))
                    {
                        var rollbackPath = Path.Combine(rollbackDirectory, i.ToString("D4") + ".png");
                        File.Copy(absolutePath, rollbackPath, true);
                        rollbackFiles.Add(new RollbackFile(snapshot.AssetPath, rollbackPath));
                    }

                    RestoreSnapshot(snapshot, useAfter);
                }
            }
            catch
            {
                try
                {
                    for (var i = 0; i < rollbackFiles.Count; i++)
                    {
                        var rollback = rollbackFiles[i];
                        TextureFileUtility.CopyFileAtomically(
                            rollback.FilePath,
                            TextureFileUtility.AssetPathToAbsolutePath(rollback.AssetPath));
                        AssetDatabase.ImportAsset(rollback.AssetPath, ImportAssetOptions.ForceUpdate);
                    }
                }
                catch (Exception rollbackException)
                {
                    Debug.LogException(rollbackException);
                }
                throw;
            }
            finally
            {
                AssetDatabase.StopAssetEditing();
                if (Directory.Exists(rollbackDirectory))
                {
                    Directory.Delete(rollbackDirectory, true);
                }
            }
        }

        private static void RestoreSnapshot(TextureSnapshot snapshot, bool useAfter)
        {
            var bytes = useAfter ? snapshot.AfterBytes : snapshot.BeforeBytes;
            var backupPath = useAfter ? snapshot.AfterFilePath : snapshot.BeforeFilePath;
            var expectedSha256 = useAfter ? snapshot.AfterSha256 : snapshot.BeforeSha256;
            var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(snapshot.AssetPath);
            if (bytes != null && bytes.Length > 0)
            {
                TextureFileUtility.WriteAllBytesAtomically(absolutePath, bytes);
            }
            else
            {
                if (string.IsNullOrEmpty(backupPath) || !File.Exists(backupPath))
                {
                    throw new FileNotFoundException("Undo 事务备份不存在。", backupPath);
                }
                if (!string.IsNullOrEmpty(expectedSha256)
                    && !string.Equals(TextureFileUtility.ComputeSha256(backupPath), expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException("Undo 事务备份哈希校验失败：" + snapshot.AssetPath);
                }
                TextureFileUtility.CopyFileAtomically(backupPath, absolutePath);
            }
            AssetDatabase.ImportAsset(snapshot.AssetPath, ImportAssetOptions.ForceUpdate);
        }

        [Serializable]
        public struct TextureSnapshot
        {
            public string AssetPath;
            public byte[] BeforeBytes;
            public byte[] AfterBytes;
            public string BeforeFilePath;
            public string AfterFilePath;
            public string BeforeSha256;
            public string AfterSha256;
        }

        private struct RollbackFile
        {
            public RollbackFile(string assetPath, string filePath)
            {
                AssetPath = assetPath;
                FilePath = filePath;
            }

            public string AssetPath;
            public string FilePath;
        }
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal sealed class TextureSaveOperation : IDisposable
    {
        private readonly List<string> assetPaths;
        private readonly List<string> writtenAssetPaths = new List<string>();
        private readonly List<TextureSaveUndoState.TextureSnapshot> snapshots = new List<TextureSaveUndoState.TextureSnapshot>();
        private readonly GlobalColorGradingSettings settings;
        private readonly TextureSaveTransaction transaction;
        private Material material;
        private TextureGpuPreviewProcessor.PreviewReadback readback;
        private string currentAssetPath;
        private byte[] currentBeforeBytes;
        private int currentIndex;
        private bool cancelRequested;
        private bool finished;
        private bool succeeded;
        private bool cancelled;
        private bool rollbackSucceeded = true;
        private Exception error;

        private TextureSaveOperation(
            GlobalColorGradingSettings settings,
            List<string> assetPaths,
            Material material,
            TextureSaveTransaction transaction)
        {
            this.settings = settings;
            this.assetPaths = assetPaths;
            this.material = material;
            this.transaction = transaction;
        }

        public int TotalCount { get { return assetPaths.Count; } }
        public int ProcessedCount { get { return currentIndex; } }
        public float Progress { get { return TotalCount == 0 ? 1f : Mathf.Clamp01((float)ProcessedCount / TotalCount); } }
        public string CurrentAssetPath { get { return currentAssetPath ?? string.Empty; } }
        public bool IsFinished { get { return finished; } }
        public bool Succeeded { get { return succeeded; } }
        public bool Cancelled { get { return cancelled; } }
        public bool RollbackSucceeded { get { return rollbackSucceeded; } }
        public Exception Error { get { return error; } }
        public IReadOnlyList<TextureSaveUndoState.TextureSnapshot> Snapshots { get { return snapshots; } }
        public string TransactionId { get { return transaction.Id; } }

        public static TextureSaveOperation Begin(GlobalColorGradingSettings settings, IEnumerable<string> assetPaths)
        {
            var paths = new List<string>(assetPaths ?? throw new ArgumentNullException("assetPaths"));
            var material = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            TextureSaveTransaction transaction = null;
            try
            {
                transaction = TextureSaveTransaction.Begin(settings, paths.Count);
                return new TextureSaveOperation(settings, paths, material, transaction);
            }
            catch
            {
                UnityEngine.Object.DestroyImmediate(material);
                if (transaction != null)
                {
                    transaction.MarkFailed("初始化保存任务失败。", true);
                }
                throw;
            }
        }

        public void RequestCancel()
        {
            cancelRequested = true;
        }

        internal void WaitForPendingGpuReadbackForTests()
        {
            if (readback != null)
            {
                readback.WaitForCompletion();
            }
        }

        public void Tick()
        {
            if (finished)
            {
                return;
            }

            if (cancelRequested)
            {
                CancelAndRollbackImmediately("用户取消保存。");
                return;
            }

            try
            {
                if (readback != null)
                {
                    if (!readback.IsDone)
                    {
                        return;
                    }

                    var output = readback.Complete();
                    try
                    {
                        CompleteCurrentTexture(output);
                    }
                    finally
                    {
                        UnityEngine.Object.DestroyImmediate(output);
                        readback.Dispose();
                        readback = null;
                    }
                    return;
                }

                if (currentIndex >= assetPaths.Count)
                {
                    CompleteOperation();
                    return;
                }

                BeginCurrentTexture();
            }
            catch (Exception ex)
            {
                FailAndRollback(ex);
            }
        }

        public void CancelAndRollbackImmediately(string reason)
        {
            if (finished)
            {
                return;
            }

            var rolledBack = false;
            try
            {
                CleanupPendingGpuWork();
                rolledBack = TryRestoreBefore();
                transaction.MarkCancelled(reason, rolledBack);
            }
            finally
            {
                currentBeforeBytes = null;
                currentAssetPath = null;
                rollbackSucceeded = rolledBack;
                cancelled = true;
                finished = true;
                DestroyMaterial();
            }
        }

        public void Dispose()
        {
            if (!finished)
            {
                CancelAndRollbackImmediately("保存任务被释放，已自动取消。");
            }
            CleanupPendingGpuWork();
            DestroyMaterial();
        }

        private void BeginCurrentTexture()
        {
            currentAssetPath = assetPaths[currentIndex];
            var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(currentAssetPath);
            currentBeforeBytes = File.ReadAllBytes(absolutePath);
            var sourceTexture = TextureFileUtility.LoadOriginalPngTexture(currentAssetPath, currentBeforeBytes);
            try
            {
                if (TextureGpuPreviewProcessor.SupportsAsyncReadback)
                {
                    readback = TextureGpuPreviewProcessor.BeginPreviewTextureReadback(sourceTexture, settings, 0, material);
                    return;
                }

                var output = TextureGpuPreviewProcessor.CreatePreviewTexture(sourceTexture, settings, 0, material);
                try
                {
                    CompleteCurrentTexture(output);
                }
                finally
                {
                    UnityEngine.Object.DestroyImmediate(output);
                }
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(sourceTexture);
            }
        }

        private void CompleteCurrentTexture(Texture2D output)
        {
            var afterBytes = output.EncodeToPNG();
            var snapshot = transaction.RecordPrepared(currentAssetPath, currentBeforeBytes, afterBytes);
            TextureFileUtility.WriteAllBytesAtomically(
                TextureFileUtility.AssetPathToAbsolutePath(currentAssetPath),
                afterBytes);
            transaction.MarkWritten(currentAssetPath);
            snapshots.Add(snapshot);
            writtenAssetPaths.Add(currentAssetPath);
            currentBeforeBytes = null;
            currentAssetPath = null;
            currentIndex++;
        }

        private void CompleteOperation()
        {
            AssetDatabase.StartAssetEditing();
            try
            {
                for (var i = 0; i < writtenAssetPaths.Count; i++)
                {
                    AssetDatabase.ImportAsset(writtenAssetPaths[i], ImportAssetOptions.ForceUpdate);
                }
            }
            finally
            {
                AssetDatabase.StopAssetEditing();
            }

            transaction.Complete();
            succeeded = true;
            finished = true;
            DestroyMaterial();
        }

        private void FailAndRollback(Exception exception)
        {
            error = exception;
            CleanupPendingGpuWork();
            var rolledBack = TryRestoreBefore();
            rollbackSucceeded = rolledBack;
            try
            {
                transaction.MarkFailed(exception.Message, rolledBack);
            }
            catch (Exception manifestException)
            {
                Debug.LogException(manifestException);
            }
            currentBeforeBytes = null;
            currentAssetPath = null;
            finished = true;
            DestroyMaterial();
        }

        private bool TryRestoreBefore()
        {
            if (transaction.EntryCount == 0)
            {
                return true;
            }

            try
            {
                transaction.RestoreBefore();
                return true;
            }
            catch (Exception rollbackException)
            {
                Debug.LogException(rollbackException);
                return false;
            }
        }

        private void CleanupPendingGpuWork()
        {
            if (readback == null)
            {
                return;
            }

            readback.Dispose();
            readback = null;
        }

        private void DestroyMaterial()
        {
            if (material == null)
            {
                return;
            }

            UnityEngine.Object.DestroyImmediate(material);
            material = null;
        }
    }
}

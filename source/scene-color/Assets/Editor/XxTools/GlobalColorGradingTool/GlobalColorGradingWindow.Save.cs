using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public sealed partial class GlobalColorGradingWindow
    {
        private void DrawSaveOperationControls()
        {
            var progressRect = EditorGUILayout.GetControlRect(false, 22f);
            EditorGUI.ProgressBar(
                progressRect,
                saveOperation.Progress,
                "正在保存 " + saveOperation.ProcessedCount + "/" + saveOperation.TotalCount);
            if (!string.IsNullOrEmpty(saveOperation.CurrentAssetPath))
            {
                EditorGUILayout.LabelField("当前贴图", saveOperation.CurrentAssetPath);
            }
            EditorGUILayout.HelpBox(
                "保存任务一次只处理一张贴图，完成后统一导入。取消、关闭窗口或进入编译时会从事务备份恢复已写入文件。",
                MessageType.Warning);
            if (GUILayout.Button("取消保存并恢复", GUILayout.Height(32)))
            {
                saveOperation.RequestCancel();
                status = "正在取消保存并恢复已写入贴图，请稍候。";
            }
        }

        private void DrawPendingSaveTransactionControls()
        {
            if (pendingSaveTransaction == null)
            {
                return;
            }

            EditorGUILayout.HelpBox(
                "检测到未完成的贴图保存事务 " + pendingSaveTransaction.Id
                + "，记录贴图 " + pendingSaveTransaction.EntryCount + " 张。可能是 Unity 或系统在保存过程中中断。",
                MessageType.Error);
            EditorGUILayout.BeginHorizontal();
            if (GUILayout.Button("恢复事务前贴图", GUILayout.Height(28)))
            {
                try
                {
                    CancelRenderPreview();
                    pendingSaveTransaction.RestoreBefore();
                    status = "已根据事务备份恢复保存前贴图。";
                    pendingSaveTransaction = null;
                }
                catch (Exception ex)
                {
                    status = "恢复未完成事务失败：\n" + ex;
                    Debug.LogException(ex);
                }
            }
            if (GUILayout.Button("忽略该事务记录", GUILayout.Height(28)))
            {
                pendingSaveTransaction.Dismiss();
                pendingSaveTransaction = null;
                status = "已忽略未完成事务记录，没有修改贴图。";
            }
            EditorGUILayout.EndHorizontal();
        }

        private void SaveToOriginalTextures()
        {
            BeginSaveOperation();
        }

        private void RunTextureImportConsistencyCheck()
        {
            if (targets.Count == 0)
            {
                consistencyReport = null;
                status = "没有可检查的贴图，请先收集。";
                return;
            }

            consistencyReport = TextureImportConsistencyAnalyzer.Analyze(
                targets.Where(target => target.IsPng).Select(target => target.AssetPath));
            status = consistencyReport.BuildStatusText();
            Repaint();
        }

        private void BeginSaveOperation()
        {
            if (saveOperation != null)
            {
                status = "已有保存任务正在进行。";
                return;
            }
            if (targets.Count == 0)
            {
                status = "没有可保存的贴图，请先收集。";
                return;
            }
            if (adjustmentState == null || adjustmentState.Settings.IsDefault)
            {
                status = "当前参数没有调色变化，已阻止无意义的 PNG 重写。";
                return;
            }

            var protectedTexturePaths = FindLoadedSkinnedTexturePaths();
            protectedTexturePaths.UnionWith(ProtectedTextureRegistry.GetPaths());
            var writablePaths = targets
                .Where(target => target.IsPng && !protectedTexturePaths.Contains(target.AssetPath))
                .Select(target => target.AssetPath)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            saveSkippedNonPng = targets.Count(target => !target.IsPng);
            saveSkippedProtected = targets.Count(target => target.IsPng && protectedTexturePaths.Contains(target.AssetPath));
            if (writablePaths.Count == 0)
            {
                status = "没有可安全保存的 PNG。角色共用贴图和手动保护贴图已跳过。";
                return;
            }

            consistencyReport = TextureImportConsistencyAnalyzer.Analyze(writablePaths);
            if (!ConfirmTextureOverwrite(writablePaths.Count, consistencyReport))
            {
                status = "已取消保存，没有修改 PNG。";
                return;
            }

            try
            {
                CancelRenderPreview();
                saveOperation = TextureSaveOperation.Begin(adjustmentState.Settings, writablePaths);
                status = "保存任务已开始：0/" + writablePaths.Count + "。\n正在使用 GPU 按原始尺寸分帧处理贴图。";
                Repaint();
            }
            catch (Exception ex)
            {
                status = "无法启动保存任务：\n" + ex.Message;
                Debug.LogException(ex);
            }
        }

        private static bool ConfirmTextureOverwrite(int writableCount, TextureImportConsistencyReport report)
        {
            return EditorUtility.DisplayDialog(
                "确认覆盖颜色贴图",
                "即将覆盖 " + writableCount + " 张原始 PNG。贴图是项目级共享资源，所有引用这些贴图的场景、Prefab 和材质都会看到变化。\n\n"
                + "保存会分帧处理，并将撤回数据写入 Library 事务目录；处理中可取消并恢复。"
                + report.BuildSaveWarningText()
                + "\n\n是否继续？",
                "继续保存",
                "取消");
        }

        private void ProcessSaveOperationStep()
        {
            if (saveOperation == null)
            {
                return;
            }

            saveOperation.Tick();
            if (!saveOperation.IsFinished)
            {
                status = "正在保存 " + saveOperation.ProcessedCount + "/" + saveOperation.TotalCount
                    + "。\n当前任务按贴图分帧执行，可随时取消并恢复。";
                Repaint();
                return;
            }

            var completedOperation = saveOperation;
            saveOperation = null;
            try
            {
                ApplyCompletedSaveOperation(completedOperation);
            }
            finally
            {
                completedOperation.Dispose();
                Repaint();
            }
        }

        private void ApplyCompletedSaveOperation(TextureSaveOperation completedOperation)
        {
            if (completedOperation.Succeeded)
            {
                RegisterSaveUndo(completedOperation.Snapshots);
                ClearIndependentPreviewOnly("已保存到颜色贴图。");
                status = "保存完成：覆盖原始尺寸 PNG " + completedOperation.Snapshots.Count + " 张。";
                if (saveSkippedNonPng > 0)
                {
                    status += "\n跳过非 PNG：" + saveSkippedNonPng + " 张。";
                }
                if (saveSkippedProtected > 0)
                {
                    status += "\n跳过受保护贴图：" + saveSkippedProtected + " 张。";
                }
                status += "\n撤回数据已保存在 Library 事务目录，可使用 Ctrl+Z 或窗口按钮恢复。";
                return;
            }

            if (completedOperation.Cancelled)
            {
                status = completedOperation.RollbackSucceeded
                    ? "保存已取消，已写入的贴图已从事务备份恢复。"
                    : "保存已取消，但自动恢复未完全成功。请不要继续保存，并检查 Console 与 Library 事务备份。";
                return;
            }

            status = "保存失败，已尝试恢复保存前贴图。";
            if (completedOperation.Error != null)
            {
                status += "\n" + completedOperation.Error.Message;
                Debug.LogException(completedOperation.Error);
            }
        }

        private void CancelActiveSaveOperationImmediately(string reason, bool updateStatus = true)
        {
            if (saveOperation == null)
            {
                return;
            }

            var operation = saveOperation;
            saveOperation = null;
            try
            {
                operation.CancelAndRollbackImmediately(reason);
                if (updateStatus)
                {
                    status = reason;
                }
            }
            catch (Exception ex)
            {
                Debug.LogException(ex);
                if (updateStatus)
                {
                    status = reason + "\n自动恢复时发生错误：" + ex.Message;
                }
            }
            finally
            {
                operation.Dispose();
                Repaint();
            }
        }

        private void RegisterSaveUndo(IReadOnlyList<TextureSaveUndoState.TextureSnapshot> snapshots)
        {
            ClearSaveUndoStates();
            var undoState = CreateInstance<TextureSaveUndoState>();
            undoState.hideFlags = HideFlags.HideAndDontSave;
            undoState.Capture(snapshots);
            Undo.RegisterCompleteObjectUndo(undoState, "Save global color grading");
            undoState.Applied = true;
            saveUndoStates.Add(undoState);
            lastSaveState = undoState;
            lastKnownSaveApplied = true;
        }

        private void ClearSaveUndoStates()
        {
            for (var i = 0; i < saveUndoStates.Count; i++)
            {
                if (saveUndoStates[i] != null)
                {
                    DestroyImmediate(saveUndoStates[i]);
                }
            }
            saveUndoStates.Clear();
            lastSaveState = null;
            lastKnownSaveApplied = false;
        }

        private static HashSet<string> FindLoadedSkinnedTexturePaths()
        {
            var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var renderers = Resources.FindObjectsOfTypeAll<SkinnedMeshRenderer>();
            for (var rendererIndex = 0; rendererIndex < renderers.Length; rendererIndex++)
            {
                var renderer = renderers[rendererIndex];
                if (renderer == null || EditorUtility.IsPersistent(renderer) || !renderer.gameObject.scene.IsValid())
                {
                    continue;
                }

                var materials = renderer.sharedMaterials;
                for (var materialIndex = 0; materialIndex < materials.Length; materialIndex++)
                {
                    AddMaterialTexturePaths(materials[materialIndex], paths);
                }
            }
            return paths;
        }

        private static void AddMaterialTexturePaths(Material material, ISet<string> paths)
        {
            if (material == null)
            {
                return;
            }

            var propertyNames = material.GetTexturePropertyNames();
            for (var i = 0; i < propertyNames.Length; i++)
            {
                var texture = material.GetTexture(propertyNames[i]);
                var assetPath = texture != null ? AssetDatabase.GetAssetPath(texture) : string.Empty;
                if (!string.IsNullOrEmpty(assetPath))
                {
                    paths.Add(assetPath);
                }
            }
        }
    }
}

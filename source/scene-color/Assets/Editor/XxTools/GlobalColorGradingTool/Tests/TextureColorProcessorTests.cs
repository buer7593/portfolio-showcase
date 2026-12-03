using System;
using System.IO;
using System.Reflection;
using NUnit.Framework;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

namespace XxTools.GlobalColorGradingTool.Editor.Tests
{
    public sealed class TextureColorProcessorTests
    {
        [Test]
        public void ApplyAdjustments_DefaultSettingsKeepColorUnchanged()
        {
            var input = new Color(0.23f, 0.48f, 0.72f, 0.8f);

            var output = TextureColorProcessor.ApplyAdjustments(input, GlobalColorGradingSettings.Default);

            Assert.That(output.r, Is.EqualTo(input.r).Within(0.0001f));
            Assert.That(output.g, Is.EqualTo(input.g).Within(0.0001f));
            Assert.That(output.b, Is.EqualTo(input.b).Within(0.0001f));
            Assert.That(output.a, Is.EqualTo(input.a).Within(0.0001f));
        }

        [Test]
        public void GlobalColorGradingSettings_DefaultHasNoAdjustments()
        {
            var settings = GlobalColorGradingSettings.Default;

            Assert.IsTrue(settings.IsDefault);
            Assert.IsFalse(settings.HasAdjustments);
        }

        [Test]
        public void GlobalColorGradingSettings_TinyNoiseIsStillDefault()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Brightness = 0.00001f;

            Assert.IsTrue(settings.IsDefault);
            Assert.IsFalse(settings.HasAdjustments);
        }

        [Test]
        public void GlobalColorGradingSettings_NonDefaultValueHasAdjustments()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Saturation = 0.01f;

            Assert.IsFalse(settings.IsDefault);
            Assert.IsTrue(settings.HasAdjustments);
        }

        [Test]
        public void ApplyAdjustments_LeavesAlphaUnchanged()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Brightness = 0.12f;
            settings.Saturation = -0.2f;

            var input = new Color(0.4f, 0.5f, 0.6f, 0.35f);
            var output = TextureColorProcessor.ApplyAdjustments(input, settings);

            Assert.That(output.a, Is.EqualTo(input.a).Within(0.0001f));
        }

        [Test]
        public void ApplyAdjustments_ContrastAboveZeroMovesColorAwayFromMidGray()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Contrast = 0.5f;

            var dark = TextureColorProcessor.ApplyAdjustments(new Color(0.25f, 0.25f, 0.25f, 1f), settings);
            var bright = TextureColorProcessor.ApplyAdjustments(new Color(0.75f, 0.75f, 0.75f, 1f), settings);

            Assert.Less(dark.r, 0.25f);
            Assert.Greater(bright.r, 0.75f);
        }

        [Test]
        public void ApplyAdjustments_SaturationNegativeMovesTowardLuminance()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Saturation = -1f;

            var output = TextureColorProcessor.ApplyAdjustments(new Color(1f, 0f, 0f, 1f), settings);

            Assert.That(output.r, Is.EqualTo(output.g).Within(0.0001f));
            Assert.That(output.g, Is.EqualTo(output.b).Within(0.0001f));
        }

        [Test]
        public void ApplyAdjustments_ClampsRgbChannels()
        {
            var settings = GlobalColorGradingSettings.Default;
            settings.Brightness = 1f;
            settings.Contrast = 1f;
            settings.Gamma = -0.5f;

            var output = TextureColorProcessor.ApplyAdjustments(new Color(0.9f, 0.95f, 1f, 1f), settings);

            Assert.That(output.r, Is.InRange(0f, 1f));
            Assert.That(output.g, Is.InRange(0f, 1f));
            Assert.That(output.b, Is.InRange(0f, 1f));
        }

        [Test]
        public void CreateAdjustedTexture_WithPreviewLimitKeepsAspectInsideLimit()
        {
            var source = new Texture2D(4, 2, TextureFormat.RGBA32, false);
            try
            {
                var output = TextureColorProcessor.CreateAdjustedTexture(source, GlobalColorGradingSettings.Default, 2);
                try
                {
                    Assert.That(output.width, Is.EqualTo(2));
                    Assert.That(output.height, Is.EqualTo(1));
                }
                finally
                {
                    Object.DestroyImmediate(output);
                }
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void CreateAdjustedTexture_WithZeroPreviewLimitUsesOriginalSize()
        {
            var source = new Texture2D(4, 2, TextureFormat.RGBA32, false);
            try
            {
                var output = TextureColorProcessor.CreateAdjustedTexture(source, GlobalColorGradingSettings.Default, 0);
                try
                {
                    Assert.That(output.width, Is.EqualTo(4));
                    Assert.That(output.height, Is.EqualTo(2));
                }
                finally
                {
                    Object.DestroyImmediate(output);
                }
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void CalculateBudgetedMaxSize_RespectsRequestedLimit()
        {
            var size = TextureGpuPreviewProcessor.CalculateBudgetedMaxSize(768, 19, 256, 2);

            Assert.That(size, Is.EqualTo(768));
        }

        [Test]
        public void CalculateBudgetedMaxSize_ReducesLargeBatchToMemoryBudget()
        {
            var size = TextureGpuPreviewProcessor.CalculateBudgetedMaxSize(4096, 19, 256, 2);
            var estimatedBytes = (long)size * size * 4L * 19L * 2L;

            Assert.That(size, Is.GreaterThanOrEqualTo(256));
            Assert.That(size, Is.LessThan(4096));
            Assert.That(estimatedBytes, Is.LessThanOrEqualTo(256L * 1024L * 1024L));
        }

        [Test]
        public void AsyncPreviewReadback_ProducesExpectedTextureSize()
        {
            if (!TextureGpuPreviewProcessor.SupportsAsyncReadback)
            {
                Assert.Ignore("当前图形设备不支持 AsyncGPUReadback。");
            }

            var source = new Texture2D(8, 4, TextureFormat.RGBA32, false);
            var material = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            TextureGpuPreviewProcessor.PreviewReadback readback = null;
            Texture2D output = null;
            try
            {
                source.SetPixels(CreateSolidPixels(32, new Color(0.2f, 0.4f, 0.6f, 1f)));
                source.Apply(false, false);
                var settings = GlobalColorGradingSettings.Default;
                settings.Brightness = 0.1f;

                readback = TextureGpuPreviewProcessor.BeginPreviewTextureReadback(source, settings, 4, material);
                readback.WaitForCompletion();
                output = readback.Complete();

                Assert.That(output.width, Is.EqualTo(4));
                Assert.That(output.height, Is.EqualTo(2));
            }
            finally
            {
                if (readback != null)
                {
                    readback.Dispose();
                }
                Object.DestroyImmediate(output);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void GpuPreview_PreservesSourceColorSpaceFlag()
        {
            var material = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            var srgbSource = new Texture2D(4, 4, TextureFormat.RGBA32, false, false);
            var linearSource = new Texture2D(4, 4, TextureFormat.RGBA32, false, true);
            Texture2D srgbOutput = null;
            Texture2D linearOutput = null;
            try
            {
                srgbSource.SetPixels(CreateSolidPixels(16, new Color(0.2f, 0.4f, 0.6f, 1f)));
                linearSource.SetPixels(CreateSolidPixels(16, new Color(0.2f, 0.4f, 0.6f, 1f)));
                srgbSource.Apply(false, false);
                linearSource.Apply(false, false);

                srgbOutput = TextureGpuPreviewProcessor.CreatePreviewTexture(
                    srgbSource, GlobalColorGradingSettings.Default, 0, material);
                linearOutput = TextureGpuPreviewProcessor.CreatePreviewTexture(
                    linearSource, GlobalColorGradingSettings.Default, 0, material);

                Assert.IsTrue(srgbSource.isDataSRGB);
                Assert.IsTrue(srgbOutput.isDataSRGB);
                Assert.IsFalse(linearSource.isDataSRGB);
                Assert.IsFalse(linearOutput.isDataSRGB);
            }
            finally
            {
                Object.DestroyImmediate(srgbOutput);
                Object.DestroyImmediate(linearOutput);
                Object.DestroyImmediate(srgbSource);
                Object.DestroyImmediate(linearSource);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void GpuPreview_LinearDataMatchesCpuFormula()
        {
            var input = new Color(0.22f, 0.47f, 0.68f, 0.75f);
            var source = new Texture2D(4, 4, TextureFormat.RGBA32, false, true);
            var material = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            Texture2D output = null;
            try
            {
                source.SetPixels(CreateSolidPixels(16, input));
                source.Apply(false, false);
                var settings = GlobalColorGradingSettings.Default;
                settings.Brightness = 0.08f;
                settings.Contrast = 0.2f;
                settings.Saturation = -0.15f;
                settings.Hue = 12f;
                settings.Temperature = 0.1f;
                settings.Tint = -0.08f;
                settings.Gamma = 0.12f;
                settings.Shadows = 0.04f;
                settings.Midtones = -0.03f;
                settings.Highlights = 0.02f;

                output = TextureGpuPreviewProcessor.CreatePreviewTexture(source, settings, 0, material);
                var expected = TextureColorProcessor.ApplyAdjustments(input, settings);
                var actual = output.GetPixel(2, 2);

                Assert.That(actual.r, Is.EqualTo(expected.r).Within(0.015f));
                Assert.That(actual.g, Is.EqualTo(expected.g).Within(0.015f));
                Assert.That(actual.b, Is.EqualTo(expected.b).Within(0.015f));
                Assert.That(actual.a, Is.EqualTo(expected.a).Within(0.01f));
            }
            finally
            {
                Object.DestroyImmediate(output);
                Object.DestroyImmediate(source);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void LoadOriginalPngTexture_PreservesEncodedDimensions()
        {
            var source = new Texture2D(7, 3, TextureFormat.RGBA32, false);
            try
            {
                source.SetPixels(CreateSolidPixels(7 * 3, new Color(0.2f, 0.4f, 0.6f, 0.8f)));
                source.Apply(false, false);
                var pngBytes = source.EncodeToPNG();

                var loaded = TextureFileUtility.LoadOriginalPngTexture("Assets/Test.png", pngBytes);
                try
                {
                    Assert.That(loaded.width, Is.EqualTo(7));
                    Assert.That(loaded.height, Is.EqualTo(3));
                }
                finally
                {
                    Object.DestroyImmediate(loaded);
                }
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void ReadPngDimensions_ReturnsEncodedSize()
        {
            var folderName = "__XxToolsPngDimensionTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            var assetPath = folderPath + "/Dimensions_D.png";
            AssetDatabase.CreateFolder("Assets", folderName);
            try
            {
                TextureFileUtility.WriteAllBytesAtomically(
                    TextureFileUtility.AssetPathToAbsolutePath(assetPath),
                    CreatePngBytes(13, 7, new Color(0.2f, 0.4f, 0.6f, 1f)));
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);

                var size = TextureFileUtility.ReadPngDimensions(assetPath);

                Assert.That(size.x, Is.EqualTo(13));
                Assert.That(size.y, Is.EqualTo(7));
            }
            finally
            {
                AssetDatabase.DeleteAsset(folderPath);
            }
        }

        [Test]
        public void TextureImportConsistencyAnalyzer_DetectsImportDifferences()
        {
            var folderName = "__XxToolsConsistencyTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            var assetPath = folderPath + "/Consistency_D.png";
            AssetDatabase.CreateFolder("Assets", folderName);
            try
            {
                TextureFileUtility.WriteAllBytesAtomically(
                    TextureFileUtility.AssetPathToAbsolutePath(assetPath),
                    CreatePngBytes(64, 32, new Color(0.25f, 0.45f, 0.65f, 1f)));
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
                var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
                Assert.IsNotNull(importer);
                importer.sRGBTexture = false;
                importer.textureCompression = TextureImporterCompression.Compressed;
                importer.maxTextureSize = 32;
                importer.mipmapEnabled = true;
                importer.SaveAndReimport();

                var report = TextureImportConsistencyAnalyzer.Analyze(new[] { assetPath });

                Assert.That(report.TotalCount, Is.EqualTo(1));
                Assert.That(report.LinearColorCount, Is.EqualTo(1));
                Assert.That(report.CompressedCount, Is.EqualTo(1));
                Assert.That(report.DownscaledCount, Is.EqualTo(1));
                Assert.That(report.MipmapCount, Is.EqualTo(1));
                Assert.IsTrue(report.HasWarnings);
            }
            finally
            {
                AssetDatabase.DeleteAsset(folderPath);
            }
        }

        [Test]
        public void ValidateEightBitPng_RejectsPrecisionLoss()
        {
            var source = new Texture2D(2, 2, TextureFormat.RGBA32, false);
            try
            {
                var pngBytes = source.EncodeToPNG();
                pngBytes[24] = 16;

                Assert.Throws<NotSupportedException>(
                    () => TextureFileUtility.ValidateEightBitPng("Assets/Test16.png", pngBytes));
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void WriteAllBytesAtomically_ReplacesExistingFile()
        {
            var path = Path.Combine(Path.GetTempPath(), "xxtools-global-color-" + Guid.NewGuid().ToString("N") + ".bin");
            try
            {
                File.WriteAllBytes(path, new byte[] { 1, 2, 3 });

                TextureFileUtility.WriteAllBytesAtomically(path, new byte[] { 4, 5, 6, 7 });

                CollectionAssert.AreEqual(new byte[] { 4, 5, 6, 7 }, File.ReadAllBytes(path));
            }
            finally
            {
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
        }

        [Test]
        public void UndoState_OnlyReportsItsOwnAppliedStateChange()
        {
            var state = ScriptableObject.CreateInstance<TextureSaveUndoState>();
            try
            {
                state.Applied = true;
                Assert.IsFalse(state.HasAppliedStateChanged(true));
                Assert.IsTrue(state.HasAppliedStateChanged(false));
            }
            finally
            {
                Object.DestroyImmediate(state);
            }
        }

        [Test]
        public void PreviewMaterialRestore_RestoresOwnedSlotAndPreservesExternalChange()
        {
            var previewScene = EditorSceneManager.NewPreviewScene();
            var gameObject = new GameObject("GlobalColorGradingRestoreTest");
            SceneManager.MoveGameObjectToScene(gameObject, previewScene);
            var renderer = gameObject.AddComponent<MeshRenderer>();
            var shader = Shader.Find(TextureGpuPreviewProcessor.ShaderName);
            Assert.IsNotNull(shader);

            var originalMaterial = new Material(shader);
            var previewMaterial = new Material(shader);
            var externalMaterial = new Material(shader);
            try
            {
                renderer.sharedMaterials = new[] { originalMaterial };
                var restoreState = CreateRenderPreviewRestoreState(renderer, originalMaterial);
                InvokeRestoreState(restoreState, "RecordOwnedSlot", 0, previewMaterial);

                renderer.sharedMaterials = new[] { previewMaterial };
                InvokeRestoreState(restoreState, "RestoreOwnedSlots");
                Assert.AreSame(originalMaterial, renderer.sharedMaterials[0]);

                renderer.sharedMaterials = new[] { externalMaterial };
                InvokeRestoreState(restoreState, "RestoreOwnedSlots");
                Assert.AreSame(externalMaterial, renderer.sharedMaterials[0]);
            }
            finally
            {
                Object.DestroyImmediate(gameObject);
                Object.DestroyImmediate(originalMaterial);
                Object.DestroyImmediate(previewMaterial);
                Object.DestroyImmediate(externalMaterial);
                EditorSceneManager.ClosePreviewScene(previewScene);
            }
        }

        [Test]
        public void ProtectedTextureRegistry_PersistsManualProtection()
        {
            var path = Path.Combine(Path.GetTempPath(), "xxtools-protected-" + Guid.NewGuid().ToString("N") + ".json");
            ProtectedTextureRegistry.StoragePathOverride = path;
            ProtectedTextureRegistry.ResetForTests();
            try
            {
                const string assetPath = "Assets/Protected/Test_D.png";
                ProtectedTextureRegistry.SetProtected(assetPath, true);
                Assert.IsTrue(ProtectedTextureRegistry.IsProtected(assetPath));

                ProtectedTextureRegistry.ResetForTests();
                Assert.IsTrue(ProtectedTextureRegistry.IsProtected(assetPath));

                ProtectedTextureRegistry.SetProtected(assetPath, false);
                Assert.IsFalse(ProtectedTextureRegistry.IsProtected(assetPath));
            }
            finally
            {
                ProtectedTextureRegistry.ResetForTests();
                ProtectedTextureRegistry.StoragePathOverride = null;
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
        }

        [Test]
        public void TextureSaveTransaction_TracksIncompleteAndCompletion()
        {
            var root = Path.Combine(Path.GetTempPath(), "xxtools-transaction-" + Guid.NewGuid().ToString("N"));
            TextureSaveTransaction.RootPathOverride = root;
            try
            {
                var transaction = TextureSaveTransaction.Begin(GlobalColorGradingSettings.Default, 1);
                transaction.RecordPrepared(
                    "Assets/Test_D.png",
                    new byte[] { 1, 2, 3 },
                    new byte[] { 4, 5, 6 });

                var incomplete = TextureSaveTransaction.FindLatestIncomplete();
                Assert.IsNotNull(incomplete);
                Assert.That(incomplete.Id, Is.EqualTo(transaction.Id));
                Assert.That(incomplete.EntryCount, Is.EqualTo(1));

                transaction.MarkWritten("Assets/Test_D.png");
                transaction.Complete();
                Assert.IsNull(TextureSaveTransaction.FindLatestIncomplete());
            }
            finally
            {
                TextureSaveTransaction.ResetTestOverrides();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        }

        [Test]
        public void TextureSaveTransaction_RestoreBeforeRestoresAssetBytes()
        {
            var root = Path.Combine(Path.GetTempPath(), "xxtools-transaction-restore-" + Guid.NewGuid().ToString("N"));
            var folderName = "__XxToolsTransactionTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            var assetPath = folderPath + "/Restore_D.png";
            TextureSaveTransaction.RootPathOverride = root;
            AssetDatabase.CreateFolder("Assets", folderName);
            var beforeBytes = CreatePngBytes(new Color(0.2f, 0.4f, 0.6f, 1f));
            var afterBytes = CreatePngBytes(new Color(0.8f, 0.1f, 0.3f, 1f));
            try
            {
                var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(assetPath);
                TextureFileUtility.WriteAllBytesAtomically(absolutePath, beforeBytes);
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);

                var transaction = TextureSaveTransaction.Begin(GlobalColorGradingSettings.Default, 1);
                transaction.RecordPrepared(assetPath, beforeBytes, afterBytes);
                TextureFileUtility.WriteAllBytesAtomically(absolutePath, afterBytes);
                transaction.MarkWritten(assetPath);

                transaction.RestoreBefore();

                CollectionAssert.AreEqual(beforeBytes, File.ReadAllBytes(absolutePath));
                Assert.IsNull(TextureSaveTransaction.FindLatestIncomplete());
            }
            finally
            {
                TextureSaveTransaction.ResetTestOverrides();
                AssetDatabase.DeleteAsset(folderPath);
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        }

        [Test]
        public void TextureSaveTransaction_RecordPreparedReturnsFileBackedUndoSnapshot()
        {
            var root = Path.Combine(Path.GetTempPath(), "xxtools-transaction-snapshot-" + Guid.NewGuid().ToString("N"));
            TextureSaveTransaction.RootPathOverride = root;
            try
            {
                var beforeBytes = CreatePngBytes(new Color(0.15f, 0.35f, 0.55f, 1f));
                var afterBytes = CreatePngBytes(new Color(0.75f, 0.25f, 0.1f, 1f));
                var transaction = TextureSaveTransaction.Begin(GlobalColorGradingSettings.Default, 1);

                var snapshot = transaction.RecordPrepared("Assets/FileBacked_D.png", beforeBytes, afterBytes);

                Assert.IsNull(snapshot.BeforeBytes);
                Assert.IsNull(snapshot.AfterBytes);
                Assert.IsTrue(File.Exists(snapshot.BeforeFilePath));
                Assert.IsTrue(File.Exists(snapshot.AfterFilePath));
                Assert.That(snapshot.BeforeSha256, Is.Not.Empty);
                Assert.That(snapshot.AfterSha256, Is.Not.Empty);
                CollectionAssert.AreEqual(beforeBytes, File.ReadAllBytes(snapshot.BeforeFilePath));
                CollectionAssert.AreEqual(afterBytes, File.ReadAllBytes(snapshot.AfterFilePath));
            }
            finally
            {
                TextureSaveTransaction.ResetTestOverrides();
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        }

        [Test]
        public void TextureSaveUndoState_FileBackedSnapshotRestoresBeforeAndAfter()
        {
            var root = Path.Combine(Path.GetTempPath(), "xxtools-undo-file-backed-" + Guid.NewGuid().ToString("N"));
            var folderName = "__XxToolsFileBackedUndoTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            var assetPath = folderPath + "/Undo_D.png";
            var state = ScriptableObject.CreateInstance<TextureSaveUndoState>();
            TextureSaveTransaction.RootPathOverride = root;
            AssetDatabase.CreateFolder("Assets", folderName);
            var beforeBytes = CreatePngBytes(new Color(0.2f, 0.3f, 0.4f, 1f));
            var afterBytes = CreatePngBytes(new Color(0.7f, 0.6f, 0.5f, 1f));
            try
            {
                var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(assetPath);
                TextureFileUtility.WriteAllBytesAtomically(absolutePath, afterBytes);
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
                var transaction = TextureSaveTransaction.Begin(GlobalColorGradingSettings.Default, 1);
                var snapshot = transaction.RecordPrepared(assetPath, beforeBytes, afterBytes);
                transaction.MarkWritten(assetPath);
                transaction.Complete();
                state.Capture(new[] { snapshot });

                state.RestoreBefore();
                CollectionAssert.AreEqual(beforeBytes, File.ReadAllBytes(absolutePath));

                state.RestoreAfter();
                CollectionAssert.AreEqual(afterBytes, File.ReadAllBytes(absolutePath));
            }
            finally
            {
                Object.DestroyImmediate(state);
                TextureSaveTransaction.ResetTestOverrides();
                AssetDatabase.DeleteAsset(folderPath);
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        }

        [Test]
        public void TextureSaveOperation_CancelRestoresAlreadyWrittenTexture()
        {
            var root = Path.Combine(Path.GetTempPath(), "xxtools-save-operation-" + Guid.NewGuid().ToString("N"));
            var folderName = "__XxToolsSaveOperationTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            var assetPath = folderPath + "/Cancel_D.png";
            TextureSaveOperation operation = null;
            TextureSaveTransaction.RootPathOverride = root;
            AssetDatabase.CreateFolder("Assets", folderName);
            var beforeBytes = CreatePngBytes(new Color(0.25f, 0.4f, 0.65f, 1f));
            try
            {
                var absolutePath = TextureFileUtility.AssetPathToAbsolutePath(assetPath);
                TextureFileUtility.WriteAllBytesAtomically(absolutePath, beforeBytes);
                AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
                var settings = GlobalColorGradingSettings.Default;
                settings.Brightness = 0.2f;
                operation = TextureSaveOperation.Begin(settings, new[] { assetPath });

                operation.Tick();
                operation.WaitForPendingGpuReadbackForTests();
                operation.Tick();
                Assert.That(operation.ProcessedCount, Is.EqualTo(1));
                CollectionAssert.AreNotEqual(beforeBytes, File.ReadAllBytes(absolutePath));

                operation.RequestCancel();
                operation.Tick();

                Assert.IsTrue(operation.IsFinished);
                Assert.IsTrue(operation.Cancelled);
                CollectionAssert.AreEqual(beforeBytes, File.ReadAllBytes(absolutePath));
            }
            finally
            {
                if (operation != null)
                {
                    operation.Dispose();
                }
                TextureSaveTransaction.ResetTestOverrides();
                AssetDatabase.DeleteAsset(folderPath);
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, true);
                }
            }
        }

        [Test]
        public void MaterialPreviewRecoveryJournal_RestoresRecoverableSlot()
        {
            var path = Path.Combine(Path.GetTempPath(), "xxtools-material-recovery-" + Guid.NewGuid().ToString("N") + ".json");
            MaterialPreviewRecoveryJournal.JournalPathOverride = path;
            MaterialPreviewRecoveryJournal.ClearForTests();
            var folderName = "__XxToolsGlobalColorGradingTests_" + Guid.NewGuid().ToString("N");
            var folderPath = "Assets/" + folderName;
            GameObject sourceObject = null;
            Material previewMaterial = null;
            try
            {
                AssetDatabase.CreateFolder("Assets", folderName);
                var prefabPath = folderPath + "/Recovery.prefab";
                sourceObject = new GameObject("GlobalColorGradingJournalTest");
                sourceObject.AddComponent<MeshRenderer>().sharedMaterials = new Material[] { null };
                var prefab = PrefabUtility.SaveAsPrefabAsset(sourceObject, prefabPath);
                Object.DestroyImmediate(sourceObject);
                sourceObject = null;
                var renderer = prefab.GetComponent<MeshRenderer>();
                previewMaterial = new Material(Shader.Find(TextureGpuPreviewProcessor.ShaderName))
                {
                    name = "JournalTest_GlobalColorPreview",
                    hideFlags = HideFlags.HideAndDontSave
                };
                renderer.sharedMaterials = new Material[] { null };
                Assert.IsTrue(MaterialPreviewRecoveryJournal.Record(renderer, 0, null));
                renderer.sharedMaterials = new[] { previewMaterial };

                var result = MaterialPreviewRecoveryJournal.TryRecoverPending();

                Assert.That(result.Restored, Is.EqualTo(1));
                Assert.IsNull(renderer.sharedMaterials[0]);
                Assert.IsFalse(MaterialPreviewRecoveryJournal.HasPendingEntries);
            }
            finally
            {
                if (sourceObject != null)
                {
                    Object.DestroyImmediate(sourceObject);
                }
                if (previewMaterial != null)
                {
                    Object.DestroyImmediate(previewMaterial);
                }
                if (AssetDatabase.IsValidFolder(folderPath))
                {
                    AssetDatabase.DeleteAsset(folderPath);
                }
                MaterialPreviewRecoveryJournal.ClearForTests();
                MaterialPreviewRecoveryJournal.JournalPathOverride = null;
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
            }
        }

        private static object CreateRenderPreviewRestoreState(Renderer renderer, Material originalMaterial)
        {
            var stateType = typeof(GlobalColorGradingWindow).GetNestedType(
                "RenderPreviewRestoreState",
                BindingFlags.NonPublic);
            Assert.IsNotNull(stateType);
            return Activator.CreateInstance(
                stateType,
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
                null,
                new object[] { renderer, new[] { originalMaterial } },
                null);
        }

        private static void InvokeRestoreState(object restoreState, string methodName, params object[] arguments)
        {
            var method = restoreState.GetType().GetMethod(
                methodName,
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            Assert.IsNotNull(method);
            method.Invoke(restoreState, arguments);
        }

        private static Color[] CreateSolidPixels(int count, Color color)
        {
            var pixels = new Color[count];
            for (var i = 0; i < pixels.Length; i++)
            {
                pixels[i] = color;
            }
            return pixels;
        }

        private static byte[] CreatePngBytes(Color color)
        {
            return CreatePngBytes(2, 2, color);
        }

        private static byte[] CreatePngBytes(int width, int height, Color color)
        {
            var texture = new Texture2D(width, height, TextureFormat.RGBA32, false);
            try
            {
                texture.SetPixels(CreateSolidPixels(width * height, color));
                texture.Apply(false, false);
                return texture.EncodeToPNG();
            }
            finally
            {
                Object.DestroyImmediate(texture);
            }
        }
    }
}

using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    internal enum IndependentPreviewMode
    {
        ColorGrading,
        Passthrough
    }

    internal sealed class IndependentColorGradingPreview : IDisposable
    {
        private const int PassthroughPass = 0;
        private const int ColorGradingPass = 1;
        private const int CharacterProtectedColorGradingPass = 2;
        private const int MinimumTileSize = 96;
        private const int MaximumTileSize = 256;
        private static readonly int SourceTexId = Shader.PropertyToID("_SourceTex");
        private static readonly int SceneWithoutCharactersTexId = Shader.PropertyToID("_SceneWithoutCharactersTex");
        private static readonly int CharacterMaskThresholdId = Shader.PropertyToID("_CharacterMaskThreshold");
        private static readonly int CharacterMaskSoftnessId = Shader.PropertyToID("_CharacterMaskSoftness");

        private Material previewMaterial;
        private RenderTexture sourceRenderTexture;
        private RenderTexture sceneWithoutCharactersRenderTexture;
        private RenderTexture adjustedRenderTexture;
        private Texture2D contactSheetTexture;
        private Camera lastPreviewCamera;

        public Texture SourceTexture
        {
            get { return sourceRenderTexture != null ? (Texture)sourceRenderTexture : contactSheetTexture; }
        }

        public Texture AdjustedTexture
        {
            get { return adjustedRenderTexture; }
        }

        public string SourceDescription { get; private set; }

        public bool HasPreview
        {
            get { return SourceTexture != null && adjustedRenderTexture != null; }
        }

        public bool Rebuild(
            IEnumerable<Texture2D> textures,
            GlobalColorGradingSettings settings,
            int maxSize,
            IndependentPreviewMode mode,
            bool protectCharacters,
            out string message)
        {
            Clear();
            message = string.Empty;

            var normalizedMaxSize = NormalizeMaxSize(maxSize);
            if (TryRenderGameCameraSource(normalizedMaxSize, out var sourceMessage))
            {
                SourceDescription = "当前 Game 视图 / 主相机";
            }
            else if (TryCreateContactSheetSource(textures, normalizedMaxSize, out sourceMessage))
            {
                SourceDescription = "颜色贴图拼图";
            }
            else
            {
                message = sourceMessage;
                return false;
            }

            EnsureMaterial();
            if (previewMaterial == null)
            {
                message = "GPU 预览 Shader 不可用，无法生成独立预览。";
                return false;
            }

            var source = SourceTexture;
            adjustedRenderTexture = CreateRenderTexture(source.width, source.height, "XxTools_GlobalColorGrading_AdjustedPreview");
            previewMaterial.SetTexture(SourceTexId, source);
            TextureGpuPreviewProcessor.ApplySettings(previewMaterial, settings);

            var pass = mode == IndependentPreviewMode.Passthrough ? PassthroughPass : ColorGradingPass;
            var characterProtectionMessage = mode == IndependentPreviewMode.Passthrough
                ? "角色保护：透传自检不执行调色保护。"
                : GetCharacterProtectionMessage(false, 0);
            if (mode == IndependentPreviewMode.ColorGrading && settings.HasAdjustments && protectCharacters && sourceRenderTexture != null)
            {
                if (TryRenderSceneWithoutCharacters(sourceRenderTexture.width, sourceRenderTexture.height, out var protectedCount, out characterProtectionMessage))
                {
                    previewMaterial.SetTexture(SceneWithoutCharactersTexId, sceneWithoutCharactersRenderTexture);
                    previewMaterial.SetFloat(CharacterMaskThresholdId, 0.02f);
                    previewMaterial.SetFloat(CharacterMaskSoftnessId, 0.08f);
                    pass = CharacterProtectedColorGradingPass;
                }
                else if (protectedCount == 0)
                {
                    characterProtectionMessage = GetCharacterProtectionMessage(false, 0);
                }
                else
                {
                    characterProtectionMessage += "\n角色保护失败，已回退为普通全画面调色预览。";
                }
            }
            else if (!protectCharacters)
            {
                characterProtectionMessage = "角色保护：关闭。";
            }

            Graphics.Blit(null, adjustedRenderTexture, previewMaterial, pass);

            message = sourceMessage
                + "\nGPU Pass：" + (mode == IndependentPreviewMode.Passthrough ? "透传自检" : "调色预览")
                + "\n" + characterProtectionMessage
                + "\n预览尺寸：" + source.width + " x " + source.height;
            return true;
        }

        public void Clear()
        {
            ReleaseRenderTexture(ref sourceRenderTexture);
            ReleaseRenderTexture(ref sceneWithoutCharactersRenderTexture);
            ReleaseRenderTexture(ref adjustedRenderTexture);

            if (contactSheetTexture != null)
            {
                UnityEngine.Object.DestroyImmediate(contactSheetTexture);
                contactSheetTexture = null;
            }

            lastPreviewCamera = null;
            SourceDescription = string.Empty;
        }

        public void Dispose()
        {
            Clear();
            if (previewMaterial != null)
            {
                UnityEngine.Object.DestroyImmediate(previewMaterial);
                previewMaterial = null;
            }
        }

        private bool TryRenderGameCameraSource(int maxSize, out string message)
        {
            var camera = FindPreviewCamera();
            if (camera == null)
            {
                message = "当前场景没有可用 Camera，已尝试退回颜色贴图拼图。";
                return false;
            }

            var size = GetPreviewSizeForGameView(maxSize);
            sourceRenderTexture = CreateRenderTexture(size.x, size.y, "XxTools_GlobalColorGrading_GameViewSource");

            var previousTarget = camera.targetTexture;
            var previousActive = RenderTexture.active;
            try
            {
                camera.targetTexture = sourceRenderTexture;
                camera.Render();
                lastPreviewCamera = camera;
                message = "预览源：Game 视图 / 相机 `" + camera.name + "`。";
                return true;
            }
            catch (Exception ex)
            {
                ReleaseRenderTexture(ref sourceRenderTexture);
                message = "Game 视图相机渲染失败：" + ex.Message + "。已尝试退回颜色贴图拼图。";
                return false;
            }
            finally
            {
                camera.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
            }
        }

        private bool TryRenderSceneWithoutCharacters(int width, int height, out int protectedCount, out string message)
        {
            protectedCount = 0;
            message = string.Empty;

            if (lastPreviewCamera == null)
            {
                message = "角色保护：没有可复用的 Game 预览相机。";
                return false;
            }

            var skinnedRenderers = FindEnabledSkinnedRenderers();
            protectedCount = skinnedRenderers.Count;
            if (protectedCount == 0)
            {
                message = GetCharacterProtectionMessage(false, 0);
                return false;
            }

            sceneWithoutCharactersRenderTexture = CreateRenderTexture(width, height, "XxTools_GlobalColorGrading_SceneWithoutCharacters");
            var previousTarget = lastPreviewCamera.targetTexture;
            var previousActive = RenderTexture.active;
            var previousEnabled = skinnedRenderers.Select(item => item.enabled).ToArray();

            try
            {
                for (var i = 0; i < skinnedRenderers.Count; i++)
                {
                    skinnedRenderers[i].enabled = false;
                }

                lastPreviewCamera.targetTexture = sceneWithoutCharactersRenderTexture;
                lastPreviewCamera.Render();
                message = GetCharacterProtectionMessage(true, protectedCount);
                return true;
            }
            catch (Exception ex)
            {
                ReleaseRenderTexture(ref sceneWithoutCharactersRenderTexture);
                message = "角色保护：隐藏角色场景渲染失败：" + ex.Message;
                return false;
            }
            finally
            {
                for (var i = 0; i < skinnedRenderers.Count; i++)
                {
                    if (skinnedRenderers[i] != null)
                    {
                        skinnedRenderers[i].enabled = previousEnabled[i];
                    }
                }

                lastPreviewCamera.targetTexture = previousTarget;
                RenderTexture.active = previousActive;
            }
        }

        private bool TryCreateContactSheetSource(IEnumerable<Texture2D> textures, int maxSize, out string message)
        {
            contactSheetTexture = CreateContactSheet(textures, maxSize, out var textureCount);
            if (contactSheetTexture == null)
            {
                message = "没有可用 Camera，也没有可预览的颜色贴图。";
                return false;
            }

            message = "预览源：颜色贴图拼图。贴图拼图数量：" + textureCount + " 张。";
            return true;
        }

        private void EnsureMaterial()
        {
            if (previewMaterial != null)
            {
                return;
            }

            try
            {
                previewMaterial = TextureGpuPreviewProcessor.CreatePreviewMaterial();
            }
            catch (Exception ex)
            {
                Debug.LogWarning("Unity全局调色工具独立 GPU 预览材质创建失败：" + ex.Message);
                previewMaterial = null;
            }
        }

        private static Camera FindPreviewCamera()
        {
            if (Camera.main != null && Camera.main.enabled && Camera.main.gameObject.activeInHierarchy)
            {
                return Camera.main;
            }

            return UnityEngine.Object.FindObjectsOfType<Camera>()
                .Where(item => item != null && item.enabled && item.gameObject.activeInHierarchy)
                .OrderByDescending(item => item.depth)
                .FirstOrDefault();
        }

        private static List<SkinnedMeshRenderer> FindEnabledSkinnedRenderers()
        {
            return UnityEngine.Object.FindObjectsOfType<SkinnedMeshRenderer>(true)
                .Where(item => item != null && item.enabled && item.gameObject.activeInHierarchy)
                .ToList();
        }

        private static string GetCharacterProtectionMessage(bool enabled, int protectedCount)
        {
            if (enabled)
            {
                return "角色保护：开启，检测到 " + protectedCount + " 个 SkinnedMeshRenderer。";
            }

            return "角色保护：未检测到 SkinnedMeshRenderer，使用普通全画面调色预览。";
        }

        private static Vector2Int GetPreviewSizeForGameView(int maxSize)
        {
            var width = 16f;
            var height = 9f;

            try
            {
                var gameViewType = Type.GetType("UnityEditor.GameView,UnityEditor");
                var gameView = gameViewType != null ? EditorWindow.GetWindow(gameViewType) : null;
                if (gameView != null && gameView.position.width > 100f && gameView.position.height > 100f)
                {
                    width = gameView.position.width;
                    height = gameView.position.height;
                }
            }
            catch
            {
                // A 16:9 fallback is good enough if the GameView window is unavailable.
            }

            var longest = Mathf.Max(width, height);
            var scale = NormalizeMaxSize(maxSize) / Mathf.Max(1f, longest);
            return new Vector2Int(
                Mathf.Max(1, Mathf.RoundToInt(width * scale)),
                Mathf.Max(1, Mathf.RoundToInt(height * scale)));
        }

        private static Texture2D CreateContactSheet(IEnumerable<Texture2D> textures, int maxSize, out int textureCount)
        {
            var validTextures = textures == null
                ? new List<Texture2D>()
                : textures.Where(item => item != null).Distinct().Take(64).ToList();
            textureCount = validTextures.Count;
            if (validTextures.Count == 0)
            {
                return null;
            }

            var columns = Mathf.CeilToInt(Mathf.Sqrt(validTextures.Count));
            var rows = Mathf.CeilToInt(validTextures.Count / (float)columns);
            var longest = Mathf.Max(columns, rows);
            var tileSize = Mathf.Clamp(maxSize / Mathf.Max(1, longest), MinimumTileSize, MaximumTileSize);
            var width = columns * tileSize;
            var height = rows * tileSize;
            var sheet = new Texture2D(width, height, TextureFormat.RGBA32, false, false)
            {
                name = "XxTools_GlobalColorGrading_TextureContactSheet",
                hideFlags = HideFlags.HideAndDontSave,
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp
            };

            var background = new Color(0.18f, 0.18f, 0.18f, 1f);
            var pixels = Enumerable.Repeat(background, width * height).ToArray();
            sheet.SetPixels(pixels);

            for (var i = 0; i < validTextures.Count; i++)
            {
                var preview = TextureColorProcessor.CreateAdjustedTexture(validTextures[i], GlobalColorGradingSettings.Default, tileSize);
                try
                {
                    var column = i % columns;
                    var row = rows - 1 - i / columns;
                    var x = column * tileSize + (tileSize - preview.width) / 2;
                    var y = row * tileSize + (tileSize - preview.height) / 2;
                    sheet.SetPixels(x, y, preview.width, preview.height, preview.GetPixels());
                }
                finally
                {
                    UnityEngine.Object.DestroyImmediate(preview);
                }
            }

            sheet.Apply(false, false);
            return sheet;
        }

        private static RenderTexture CreateRenderTexture(int width, int height, string name)
        {
            var texture = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Default)
            {
                name = name,
                hideFlags = HideFlags.HideAndDontSave,
                filterMode = FilterMode.Bilinear,
                wrapMode = TextureWrapMode.Clamp
            };
            texture.Create();
            return texture;
        }

        private static void ReleaseRenderTexture(ref RenderTexture texture)
        {
            if (texture == null)
            {
                return;
            }

            texture.Release();
            UnityEngine.Object.DestroyImmediate(texture);
            texture = null;
        }

        private static int NormalizeMaxSize(int value)
        {
            return Mathf.Clamp(value <= 0 ? GlobalColorGradingWindow.DefaultPreviewResolution : value, 512, GlobalColorGradingWindow.MaxPreviewResolution);
        }
    }
}

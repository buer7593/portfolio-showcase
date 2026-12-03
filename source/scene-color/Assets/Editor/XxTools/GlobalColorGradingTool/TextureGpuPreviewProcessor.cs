using System;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public static class TextureGpuPreviewProcessor
    {
        public const string ShaderName = "Hidden/XxTools/GlobalColorGradingPreview";
        private static readonly int SourceTexId = Shader.PropertyToID("_SourceTex");

        public static bool SupportsAsyncReadback
        {
            get { return SystemInfo.supportsAsyncGPUReadback; }
        }

        public static Material CreatePreviewMaterial()
        {
            var shader = Shader.Find(ShaderName);
            if (shader == null)
            {
                shader = FindShaderAsset();
            }

            if (shader == null)
            {
                throw new InvalidOperationException("找不到 GPU 预览 Shader：" + ShaderName);
            }

            return new Material(shader)
            {
                hideFlags = HideFlags.HideAndDontSave
            };
        }

        public static Texture2D CreatePreviewTexture(
            Texture2D source,
            GlobalColorGradingSettings settings,
            int maxTextureSize,
            Material material)
        {
            if (source == null)
            {
                throw new ArgumentNullException("source");
            }
            if (material == null)
            {
                throw new ArgumentNullException("material");
            }

            var size = TextureColorProcessor.GetPreviewSize(source.width, source.height, maxTextureSize);
            var outputLinear = !source.isDataSRGB;
            var readWrite = GetOutputReadWrite(source);
            var active = RenderTexture.active;
            var preview = RenderTexture.GetTemporary(size.x, size.y, 0, RenderTextureFormat.ARGB32, readWrite);
            preview.filterMode = source.filterMode;
            preview.wrapMode = source.wrapMode;

            try
            {
                ApplySettings(material, settings);
                material.SetTexture(SourceTexId, source);
                Graphics.Blit(null, preview, material, 1);
                RenderTexture.active = preview;

                var output = new Texture2D(size.x, size.y, TextureFormat.RGBA32, false, outputLinear)
                {
                    name = source.name + "_GlobalColorGpuPreviewTexture",
                    filterMode = source.filterMode,
                    wrapMode = source.wrapMode,
                    hideFlags = HideFlags.HideAndDontSave
                };
                output.ReadPixels(new Rect(0, 0, size.x, size.y), 0, 0);
                output.Apply(false, false);
                return output;
            }
            finally
            {
                RenderTexture.active = active;
                RenderTexture.ReleaseTemporary(preview);
            }
        }

        public static PreviewReadback BeginPreviewTextureReadback(
            Texture2D source,
            GlobalColorGradingSettings settings,
            int maxTextureSize,
            Material material)
        {
            if (source == null)
            {
                throw new ArgumentNullException("source");
            }
            if (material == null)
            {
                throw new ArgumentNullException("material");
            }
            if (!SupportsAsyncReadback)
            {
                throw new NotSupportedException("当前图形设备不支持 AsyncGPUReadback。");
            }

            var size = TextureColorProcessor.GetPreviewSize(source.width, source.height, maxTextureSize);
            var readWrite = GetOutputReadWrite(source);
            var preview = RenderTexture.GetTemporary(size.x, size.y, 0, RenderTextureFormat.ARGB32, readWrite);
            preview.filterMode = source.filterMode;
            preview.wrapMode = source.wrapMode;

            try
            {
                ApplySettings(material, settings);
                material.SetTexture(SourceTexId, source);
                Graphics.Blit(null, preview, material, 1);
                var request = AsyncGPUReadback.Request(preview, 0, TextureFormat.RGBA32);
                return new PreviewReadback(source, preview, request, !source.isDataSRGB);
            }
            catch
            {
                RenderTexture.ReleaseTemporary(preview);
                throw;
            }
        }

        internal static int CalculateBudgetedMaxSize(int requestedMaxSize, int textureCount, int memoryBudgetMb, int bufferCount)
        {
            var requested = Mathf.Max(256, requestedMaxSize);
            var count = Mathf.Max(1, textureCount);
            var buffers = Mathf.Max(1, bufferCount);
            var budgetBytes = (long)Mathf.Max(64, memoryBudgetMb) * 1024L * 1024L;
            var bytesPerTexture = budgetBytes / count / buffers;
            var edge = Mathf.FloorToInt(Mathf.Sqrt(bytesPerTexture / 4f));
            var alignedEdge = Mathf.Max(256, edge / 64 * 64);
            return Mathf.Min(requested, alignedEdge);
        }

        internal static void ApplySettings(Material material, GlobalColorGradingSettings settings)
        {
            material.SetFloat("_Brightness", settings.Brightness);
            material.SetFloat("_HasAdjustments", settings.HasAdjustments ? 1f : 0f);
            material.SetFloat("_Contrast", settings.Contrast);
            material.SetFloat("_Saturation", settings.Saturation);
            material.SetFloat("_Hue", settings.Hue);
            material.SetFloat("_Temperature", settings.Temperature);
            material.SetFloat("_Tint", settings.Tint);
            material.SetFloat("_Gamma", settings.Gamma);
            material.SetFloat("_Shadows", settings.Shadows);
            material.SetFloat("_Midtones", settings.Midtones);
            material.SetFloat("_Highlights", settings.Highlights);
        }

        private static RenderTextureReadWrite GetOutputReadWrite(Texture source)
        {
            return QualitySettings.activeColorSpace == ColorSpace.Linear && source.isDataSRGB
                ? RenderTextureReadWrite.sRGB
                : RenderTextureReadWrite.Linear;
        }

        private static Shader FindShaderAsset()
        {
            var guid = AssetDatabase.FindAssets("GlobalColorGradingPreview t:Shader").FirstOrDefault();
            if (string.IsNullOrEmpty(guid))
            {
                return null;
            }

            return AssetDatabase.LoadAssetAtPath<Shader>(AssetDatabase.GUIDToAssetPath(guid));
        }

        public sealed class PreviewReadback : IDisposable
        {
            private readonly string textureName;
            private readonly FilterMode filterMode;
            private readonly TextureWrapMode wrapMode;
            private readonly int width;
            private readonly int height;
            private readonly bool outputLinear;
            private AsyncGPUReadbackRequest request;
            private RenderTexture renderTexture;

            internal PreviewReadback(Texture2D source, RenderTexture renderTexture, AsyncGPUReadbackRequest request, bool outputLinear)
            {
                textureName = source.name;
                filterMode = source.filterMode;
                wrapMode = source.wrapMode;
                width = renderTexture.width;
                height = renderTexture.height;
                this.outputLinear = outputLinear;
                this.renderTexture = renderTexture;
                this.request = request;
            }

            public bool IsDone
            {
                get { return request.done; }
            }

            public bool HasError
            {
                get { return request.done && request.hasError; }
            }

            public void WaitForCompletion()
            {
                if (!request.done)
                {
                    request.WaitForCompletion();
                }
            }

            public Texture2D Complete()
            {
                if (!request.done)
                {
                    throw new InvalidOperationException("GPU 预览回读尚未完成。");
                }
                if (request.hasError)
                {
                    ReleaseRenderTexture();
                    throw new InvalidOperationException("GPU 预览回读失败。");
                }

                var output = new Texture2D(width, height, TextureFormat.RGBA32, false, outputLinear)
                {
                    name = textureName + "_GlobalColorGpuPreviewTexture",
                    filterMode = filterMode,
                    wrapMode = wrapMode,
                    hideFlags = HideFlags.HideAndDontSave
                };
                try
                {
                    output.LoadRawTextureData(request.GetData<byte>());
                    output.Apply(false, false);
                    return output;
                }
                catch
                {
                    UnityEngine.Object.DestroyImmediate(output);
                    throw;
                }
                finally
                {
                    ReleaseRenderTexture();
                }
            }

            public void Dispose()
            {
                if (renderTexture == null)
                {
                    return;
                }

                WaitForCompletion();
                ReleaseRenderTexture();
            }

            private void ReleaseRenderTexture()
            {
                if (renderTexture == null)
                {
                    return;
                }

                RenderTexture.ReleaseTemporary(renderTexture);
                renderTexture = null;
            }
        }
    }
}

#if UNITY_EDITOR
using System.Collections.Generic;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public enum GrassShadowMaskDebugStatus
    {
        Sampled,
        NoCollider,
        NoRenderer,
        InvalidLightmapIndex,
        NoShadowMask,
        NoUv2,
        TextureReadFailed
    }

    public struct GrassShadowMaskDebugSample
    {
        public GrassShadowMaskDebugStatus status;
        public string message;
        public string hitObjectName;
        public string rendererName;
        public string shadowMaskName;
        public int lightmapIndex;
        public int channel;
        public Vector2 uv2;
        public Vector2 atlasUv;
        public Color rgba;
        public float minChannel;
        public float value;

        public bool success => status == GrassShadowMaskDebugStatus.Sampled;

        public string ToShortMessage()
        {
            if (!success)
            {
                return message;
            }

            return $"ShadowMask:{value:F3} 通道:{FormatChannel(channel)} RGBA:{rgba.r:F3},{rgba.g:F3},{rgba.b:F3},{rgba.a:F3} UV2:{uv2.x:F3},{uv2.y:F3} Atlas:{atlasUv.x:F3},{atlasUv.y:F3}";
        }

        public string ToDetailedMessage()
        {
            return success
                ? $"{ToShortMessage()} 物体:{hitObjectName} Renderer:{rendererName} Lightmap:{lightmapIndex} 贴图:{shadowMaskName} Min:{minChannel:F3}"
                : $"ShadowMask 采样失败：{message} 物体:{hitObjectName} Renderer:{rendererName} Lightmap:{lightmapIndex}";
        }

        private static string FormatChannel(int channel)
        {
            switch (channel)
            {
                case 0:
                    return "R";
                case 1:
                    return "G";
                case 2:
                    return "B";
                case 3:
                    return "A";
                default:
                    return "Min";
            }
        }
    }

    public static class GrassShadowMaskDebugSampler
    {
        public const float DefaultBakedShadow = 1f;
        private static readonly Dictionary<int, Texture2D> ReadableTextureCache = new Dictionary<int, Texture2D>();

        public static float SampleBakedShadow(RaycastHit hit)
        {
            var sample = Sample(hit);
            return sample.success ? Mathf.Clamp01(sample.value) : DefaultBakedShadow;
        }

        public static GrassShadowMaskDebugSample Sample(RaycastHit hit)
        {
            var sample = new GrassShadowMaskDebugSample
            {
                status = GrassShadowMaskDebugStatus.NoCollider,
                message = "没有命中 Collider。",
                hitObjectName = hit.collider != null ? hit.collider.gameObject.name : string.Empty,
                rendererName = string.Empty,
                shadowMaskName = string.Empty,
                lightmapIndex = -1,
                channel = -1,
                uv2 = Vector2.zero,
                atlasUv = Vector2.zero,
                rgba = Color.white,
                minChannel = 1f,
                value = 1f
            };

            if (hit.collider == null)
            {
                return sample;
            }

            var renderer = hit.collider.GetComponent<Renderer>();
            if (renderer == null)
            {
                renderer = hit.collider.GetComponentInParent<Renderer>();
            }

            if (renderer == null)
            {
                sample.status = GrassShadowMaskDebugStatus.NoRenderer;
                sample.message = "命中的物体没有 Renderer。";
                return sample;
            }

            sample.rendererName = renderer.name;
            sample.lightmapIndex = renderer.lightmapIndex;
            if (renderer.lightmapIndex < 0)
            {
                sample.status = GrassShadowMaskDebugStatus.InvalidLightmapIndex;
                sample.message = "Renderer 没有有效 lightmapIndex。";
                return sample;
            }

            var lightmaps = LightmapSettings.lightmaps;
            if (lightmaps == null || renderer.lightmapIndex >= lightmaps.Length)
            {
                sample.status = GrassShadowMaskDebugStatus.InvalidLightmapIndex;
                sample.message = $"lightmapIndex {renderer.lightmapIndex} 超出 LightmapSettings 范围。";
                return sample;
            }

            var shadowMask = lightmaps[renderer.lightmapIndex].shadowMask;
            if (shadowMask == null)
            {
                sample.status = GrassShadowMaskDebugStatus.NoShadowMask;
                sample.message = "当前 lightmap 没有 shadowMask 贴图。";
                return sample;
            }

            sample.shadowMaskName = shadowMask.name;
            if (!TryGetLightmapUv(hit, renderer.lightmapScaleOffset, out sample.uv2, out sample.atlasUv))
            {
                sample.status = GrassShadowMaskDebugStatus.NoUv2;
                sample.message = "命中点没有可用 UV2，无法定位 shadowMask atlas。";
                return sample;
            }

            if (!TryGetReadableTexture(shadowMask, out var readable, out var readMessage))
            {
                sample.status = GrassShadowMaskDebugStatus.TextureReadFailed;
                sample.message = readMessage;
                return sample;
            }

            sample.rgba = readable.GetPixelBilinear(Mathf.Clamp01(sample.atlasUv.x), Mathf.Clamp01(sample.atlasUv.y));
            sample.channel = ResolveMainLightOcclusionMaskChannel();
            sample.minChannel = GetMinChannel(sample.rgba);
            sample.value = SampleChannel(sample.rgba, sample.channel);
            sample.status = GrassShadowMaskDebugStatus.Sampled;
            sample.message = "已读取 ShadowMask。";
            return sample;
        }

        internal static float SampleChannelForTests(Color color, int channel)
        {
            return SampleChannel(color, channel);
        }

        internal static bool TryCalculateLightmapUvForTests(Mesh mesh, int triangleIndex, Vector3 barycentric, Vector4 scaleOffset, out Vector2 uv2, out Vector2 atlasUv)
        {
            return TryCalculateLightmapUv(mesh, triangleIndex, barycentric, scaleOffset, out uv2, out atlasUv);
        }

        internal static void ClearReadableTextureCacheForTests()
        {
            ClearReadableTextureCache();
        }

        internal static void ClearReadableTextureCache()
        {
            foreach (var texture in ReadableTextureCache.Values)
            {
                if (texture != null)
                {
                    Object.DestroyImmediate(texture);
                }
            }

            ReadableTextureCache.Clear();
        }

        private static bool TryGetLightmapUv(RaycastHit hit, Vector4 scaleOffset, out Vector2 uv2, out Vector2 atlasUv)
        {
            uv2 = Vector2.zero;
            atlasUv = Vector2.zero;
            if (hit.collider is MeshCollider meshCollider
                && meshCollider.sharedMesh != null
                && TryCalculateLightmapUv(meshCollider.sharedMesh, hit.triangleIndex, hit.barycentricCoordinate, scaleOffset, out uv2, out atlasUv))
            {
                return true;
            }

            uv2 = hit.textureCoord2;
            if (uv2 == Vector2.zero)
            {
                return false;
            }

            atlasUv = ApplyScaleOffset(uv2, scaleOffset);
            return true;
        }

        private static bool TryCalculateLightmapUv(Mesh mesh, int triangleIndex, Vector3 barycentric, Vector4 scaleOffset, out Vector2 uv2, out Vector2 atlasUv)
        {
            uv2 = Vector2.zero;
            atlasUv = Vector2.zero;
            if (mesh == null || triangleIndex < 0)
            {
                return false;
            }

            var sourceUv2 = mesh.uv2;
            var triangles = mesh.triangles;
            var triangleStart = triangleIndex * 3;
            if (sourceUv2 == null || sourceUv2.Length == 0 || triangles == null || triangleStart + 2 >= triangles.Length)
            {
                return false;
            }

            var a = triangles[triangleStart];
            var b = triangles[triangleStart + 1];
            var c = triangles[triangleStart + 2];
            if (a >= sourceUv2.Length || b >= sourceUv2.Length || c >= sourceUv2.Length)
            {
                return false;
            }

            uv2 = sourceUv2[a] * barycentric.x + sourceUv2[b] * barycentric.y + sourceUv2[c] * barycentric.z;
            atlasUv = ApplyScaleOffset(uv2, scaleOffset);
            return true;
        }

        private static Vector2 ApplyScaleOffset(Vector2 uv, Vector4 scaleOffset)
        {
            return new Vector2(uv.x * scaleOffset.x + scaleOffset.z, uv.y * scaleOffset.y + scaleOffset.w);
        }

        private static bool TryGetReadableTexture(Texture2D source, out Texture2D readable, out string message)
        {
            readable = null;
            if (source == null)
            {
                message = "ShadowMask 贴图为空。";
                return false;
            }

            var key = source.GetInstanceID();
            if (ReadableTextureCache.TryGetValue(key, out readable) && readable != null)
            {
                message = "已读取 ShadowMask。";
                return true;
            }

            if (readable == null)
            {
                ReadableTextureCache.Remove(key);
            }

            RenderTexture temporary = null;
            var previousActive = RenderTexture.active;
            try
            {
                temporary = RenderTexture.GetTemporary(source.width, source.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
                Graphics.Blit(source, temporary);
                RenderTexture.active = temporary;
                readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, true)
                {
                    name = $"{source.name}_GrassShadowMaskDebugReadable",
                    hideFlags = HideFlags.HideAndDontSave
                };
                readable.filterMode = source.filterMode;
                readable.wrapMode = source.wrapMode;
                readable.ReadPixels(new Rect(0f, 0f, source.width, source.height), 0, 0, false);
                readable.Apply(false, false);
                ReadableTextureCache[key] = readable;
                message = "已读取 ShadowMask。";
                return true;
            }
            catch (UnityException ex)
            {
                if (readable != null)
                {
                    Object.DestroyImmediate(readable);
                    readable = null;
                }

                message = $"ShadowMask 临时读取失败：{ex.Message}";
                return false;
            }
            finally
            {
                RenderTexture.active = previousActive;
                if (temporary != null)
                {
                    RenderTexture.ReleaseTemporary(temporary);
                }
            }
        }

        private static int ResolveMainLightOcclusionMaskChannel()
        {
            var lights = Object.FindObjectsOfType<Light>();
            var fallbackChannel = -1;
            foreach (var light in lights)
            {
                if (light == null || !light.isActiveAndEnabled)
                {
                    continue;
                }

                var channel = light.bakingOutput.occlusionMaskChannel;
                if (channel < 0 || channel > 3)
                {
                    continue;
                }

                if (fallbackChannel < 0)
                {
                    fallbackChannel = channel;
                }

                if (light.type == LightType.Directional)
                {
                    return channel;
                }
            }

            return fallbackChannel;
        }

        private static float SampleChannel(Color color, int channel)
        {
            switch (channel)
            {
                case 0:
                    return Mathf.Clamp01(color.r);
                case 1:
                    return Mathf.Clamp01(color.g);
                case 2:
                    return Mathf.Clamp01(color.b);
                case 3:
                    return Mathf.Clamp01(color.a);
                default:
                    return GetMinChannel(color);
            }
        }

        private static float GetMinChannel(Color color)
        {
            return Mathf.Clamp01(Mathf.Min(Mathf.Min(color.r, color.g), Mathf.Min(color.b, color.a)));
        }
    }
}
#endif

#if UNITY_EDITOR
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public static class GroundColorSampler
    {
        private static readonly Color FallbackGrassColor = new Color(0.55f, 0.72f, 0.34f, 1f);
        private static readonly int BaseMapId = Shader.PropertyToID("_BaseMap");
        private static readonly int MainTexId = Shader.PropertyToID("_MainTex");
        private static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        private static readonly int ColorId = Shader.PropertyToID("_Color");
        private static readonly Dictionary<int, Texture2D> ReadableTextureCache = new Dictionary<int, Texture2D>();

        public static GroundColorSample Sample(RaycastHit hit)
        {
            var renderer = hit.collider != null ? hit.collider.GetComponent<Renderer>() : null;
            if (renderer == null)
            {
                return GroundColorSample.From(FallbackGrassColor, GroundColorSampleStatus.NoRenderer, "命中的物体没有 Renderer，无法读取材质。");
            }

            var material = ResolveHitMaterial(hit, renderer);
            if (material == null)
            {
                return GroundColorSample.From(FallbackGrassColor, GroundColorSampleStatus.DefaultColor, "命中的 Renderer 没有材质。");
            }

            var texture = GetMainTexture(material);
            if (texture != null)
            {
                if (TrySampleTexture(texture, material, hit.textureCoord, out var textureColor, out var textureMessage))
                {
                    return GroundColorSample.From(textureColor, GroundColorSampleStatus.Texture,
                        $"{textureMessage} 材质:{material.name} 贴图:{texture.name} UV:{hit.textureCoord.x:F3},{hit.textureCoord.y:F3} 颜色:#{ColorUtility.ToHtmlStringRGB(textureColor)}");
                }

                var fallback = TryGetMaterialColor(material, out var materialColor) ? materialColor : FallbackGrassColor;
                return GroundColorSample.From(fallback, GroundColorSampleStatus.NoReadableTexture, textureMessage);
            }

            if (TryGetMaterialColor(material, out var color))
            {
                return GroundColorSample.From(color, GroundColorSampleStatus.MaterialColor, "已使用材质颜色。");
            }

            return GroundColorSample.From(FallbackGrassColor, GroundColorSampleStatus.DefaultColor, "没有找到可用贴图或材质颜色，已使用默认草绿色。");
        }

        private static Texture GetMainTexture(Material material)
        {
            if (material.HasProperty(BaseMapId))
            {
                var texture = material.GetTexture(BaseMapId);
                if (texture != null)
                {
                    return texture;
                }
            }

            return material.HasProperty(MainTexId) ? material.GetTexture(MainTexId) : null;
        }

        private static bool TryGetMaterialColor(Material material, out Color color)
        {
            if (material.HasProperty(BaseColorId))
            {
                color = material.GetColor(BaseColorId);
                return true;
            }

            if (material.HasProperty(ColorId))
            {
                color = material.GetColor(ColorId);
                return true;
            }

            color = Color.white;
            return false;
        }

        private static Material ResolveHitMaterial(RaycastHit hit, Renderer renderer)
        {
            var materials = renderer.sharedMaterials;
            if (materials == null || materials.Length == 0)
            {
                return renderer.sharedMaterial;
            }

            var subMeshIndex = ResolveHitSubMeshIndex(hit);
            if (subMeshIndex >= 0 && subMeshIndex < materials.Length && materials[subMeshIndex] != null)
            {
                return materials[subMeshIndex];
            }

            return renderer.sharedMaterial;
        }

        private static int ResolveHitSubMeshIndex(RaycastHit hit)
        {
            if (hit.triangleIndex < 0 || hit.collider == null)
            {
                return -1;
            }

            var meshCollider = hit.collider as MeshCollider;
            var mesh = meshCollider != null ? meshCollider.sharedMesh : null;
            if (mesh == null)
            {
                var meshFilter = hit.collider.GetComponent<MeshFilter>();
                mesh = meshFilter != null ? meshFilter.sharedMesh : null;
            }

            if (mesh == null)
            {
                return -1;
            }

            var triangleStart = hit.triangleIndex * 3;
            var triangleOffset = 0;
            for (var subMesh = 0; subMesh < mesh.subMeshCount; subMesh++)
            {
                var indexCount = (int)mesh.GetIndexCount(subMesh);
                if (triangleStart >= triangleOffset && triangleStart < triangleOffset + indexCount)
                {
                    return subMesh;
                }

                triangleOffset += indexCount;
            }

            return -1;
        }

        private static bool TrySampleTexture(Texture texture, Material material, Vector2 uv, out Color color, out string message)
        {
            color = Color.white;
            message = string.Empty;
            var texture2D = texture as Texture2D;
            if (texture2D == null)
            {
                message = $"贴图 {texture.name} 不是 Texture2D，已退回材质颜色。";
                return false;
            }

            var sourceIsSrgbColorTexture = IsSrgbColorTexture(texture2D);
            if (CanReadTextureDirectly(texture2D)
                && TrySampleReadableTexture(texture2D, material, uv, sourceIsSrgbColorTexture, out color, out message))
            {
                return true;
            }

            if (TryGetReadableTextureCopy(texture2D, out var readableCopy, out var copyMessage)
                && TrySampleReadableTexture(readableCopy, material, uv, sourceIsSrgbColorTexture, out color, out message))
            {
                message = copyMessage;
                return true;
            }

            if (string.IsNullOrEmpty(message))
            {
                message = copyMessage;
            }

            return false;
        }

        private static bool TrySampleReadableTexture(
            Texture2D texture2D,
            Material material,
            Vector2 uv,
            bool sourceIsSrgbColorTexture,
            out Color color,
            out string message)
        {
            color = Color.white;
            message = string.Empty;
            try
            {
                var textureProperty = material.HasProperty(BaseMapId) ? "_BaseMap" : "_MainTex";
                var scale = material.GetTextureScale(textureProperty);
                var offset = material.GetTextureOffset(textureProperty);
                var sampledUv = new Vector2(uv.x * scale.x + offset.x, uv.y * scale.y + offset.y);
                color = texture2D.GetPixelBilinear(Mathf.Repeat(sampledUv.x, 1f), Mathf.Repeat(sampledUv.y, 1f));
                color = NormalizeTextureColorForGrassVertex(color, sourceIsSrgbColorTexture);
                if (TryGetMaterialColor(material, out var materialColor))
                {
                    color = new Color(
                        color.r * materialColor.r,
                        color.g * materialColor.g,
                        color.b * materialColor.b,
                        color.a * materialColor.a);
                }
                message = "已从贴图取色。";
                return true;
            }
            catch (UnityException ex)
            {
                message = ex.Message;
                return false;
            }
        }

        internal static int ReadableTextureCacheCountForTests => ReadableTextureCache.Count;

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

        private static bool CanReadTextureDirectly(Texture2D texture2D)
        {
            var assetPath = AssetDatabase.GetAssetPath(texture2D);
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            return importer == null || importer.isReadable;
        }

        private static bool IsSrgbColorTexture(Texture2D texture2D)
        {
            var assetPath = AssetDatabase.GetAssetPath(texture2D);
            if (string.IsNullOrEmpty(assetPath))
            {
                return false;
            }

            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            return importer != null && importer.sRGBTexture;
        }

        private static Color NormalizeTextureColorForGrassVertex(Color color, bool sourceIsSrgbColorTexture)
        {
            if (QualitySettings.activeColorSpace != ColorSpace.Linear || !sourceIsSrgbColorTexture)
            {
                return color;
            }

            var linear = color.linear;
            linear.a = color.a;
            return linear;
        }

        private static bool TryGetReadableTextureCopy(Texture2D source, out Texture2D readableCopy, out string message)
        {
            var cacheKey = source.GetInstanceID();
            if (ReadableTextureCache.TryGetValue(cacheKey, out readableCopy) && readableCopy != null)
            {
                message = "已从贴图取色。";
                return true;
            }

            if (readableCopy == null)
            {
                ReadableTextureCache.Remove(cacheKey);
            }

            RenderTexture temporary = null;
            var previousActive = RenderTexture.active;
            try
            {
                temporary = RenderTexture.GetTemporary(
                    source.width,
                    source.height,
                    0,
                    RenderTextureFormat.ARGB32,
                    RenderTextureReadWrite.Default);
                Graphics.Blit(source, temporary);

                RenderTexture.active = temporary;
                readableCopy = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false)
                {
                    name = $"{source.name}_GrassBrushReadableCopy",
                    hideFlags = HideFlags.HideAndDontSave
                };
                readableCopy.filterMode = source.filterMode;
                readableCopy.wrapMode = source.wrapMode;
                readableCopy.ReadPixels(new Rect(0f, 0f, source.width, source.height), 0, 0, false);
                readableCopy.Apply(false, false);

                ReadableTextureCache[cacheKey] = readableCopy;
                message = "已从贴图取色。";
                return true;
            }
            catch (UnityException ex)
            {
                if (readableCopy != null)
                {
                    Object.DestroyImmediate(readableCopy);
                    readableCopy = null;
                }

                message = $"贴图 {source.name} 临时读取失败：{ex.Message}，已退回材质颜色。";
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
    }
}
#endif

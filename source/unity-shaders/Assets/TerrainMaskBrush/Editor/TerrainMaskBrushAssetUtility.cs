#if UNITY_EDITOR
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Experimental.Rendering;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public static class TerrainMaskBrushAssetUtility
    {
        public const string ShaderName = "SampleProject/Env/TerrainMaskBlend";
        public const int OutlineMaskSize = 512;
        private const string ArtMapsRoot = "Assets/Res/Art/Maps";

        public static Texture2D CreateMaskAsset(Renderer renderer, int size)
        {
            var path = BuildMaskPath(renderer);
            var mask = TerrainMaskBrushPainter.CreateEditableMask(size, size, TerrainMaskBrushPainter.DefaultGrassMaskColor);
            SaveMask(mask, path);
            var imported = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
            var editable = CreateEditableMaskCopy(imported, size);
            Object.DestroyImmediate(mask);
            return editable;
        }

        public static Texture2D CreateOutlineMaskAsset(Renderer renderer)
        {
            var path = BuildOutlineMaskPath(renderer);
            var mask = CreateGrayscaleMask(OutlineMaskSize, OutlineMaskSize, 1f);
            SaveOutlineMask(mask, path);
            var imported = AssetDatabase.LoadAssetAtPath<Texture2D>(path);
            var editable = LoadEditableOutlineMask(imported, OutlineMaskSize);
            Object.DestroyImmediate(mask);
            return editable;
        }

        public static Texture2D LoadEditableMask(Renderer renderer, Texture2D source, int fallbackSize)
        {
            return CreateEditableMaskCopy(source, fallbackSize);
        }

        public static Texture2D LoadEditableOutlineMask(Texture2D source, int fallbackSize)
        {
            return CreateGrayscaleEditableMaskCopy(source, fallbackSize, 1f);
        }

        public static Texture2D CreateEditableMaskCopy(Texture2D source, int fallbackSize)
        {
            if (source == null)
            {
                return TerrainMaskBrushPainter.CreateEditableMask(fallbackSize, fallbackSize, TerrainMaskBrushPainter.DefaultGrassMaskColor);
            }

            var readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, true)
            {
                name = source.name + "_Editable",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var assetPath = AssetDatabase.GetAssetPath(source);
            if (!string.IsNullOrEmpty(assetPath) && File.Exists(assetPath))
            {
                ImageConversion.LoadImage(readable, File.ReadAllBytes(assetPath), false);
                readable.wrapMode = TextureWrapMode.Clamp;
                readable.filterMode = FilterMode.Bilinear;
                SanitizeLegacyPureRedAlpha(readable);
                return readable;
            }

            var temporary = RenderTexture.GetTemporary(source.width, source.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
            var previous = RenderTexture.active;
            try
            {
                Graphics.Blit(source, temporary);
                RenderTexture.active = temporary;
                readable.ReadPixels(new Rect(0, 0, source.width, source.height), 0, 0);
                readable.Apply(false, false);
                SanitizeLegacyPureRedAlpha(readable);
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(temporary);
            }

            return readable;
        }

        private static Texture2D CreateGrayscaleEditableMaskCopy(Texture2D source, int fallbackSize, float fallbackValue)
        {
            if (source == null)
            {
                return CreateGrayscaleMask(fallbackSize, fallbackSize, fallbackValue);
            }

            var readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, true)
            {
                name = source.name + "_Readable",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var assetPath = AssetDatabase.GetAssetPath(source);
            if (!string.IsNullOrEmpty(assetPath) && File.Exists(assetPath))
            {
                ImageConversion.LoadImage(readable, File.ReadAllBytes(assetPath), false);
                readable.wrapMode = TextureWrapMode.Clamp;
                readable.filterMode = FilterMode.Bilinear;
                var grayscale = CreateGrayscaleCopy(readable, source.name + "_Editable");
                Object.DestroyImmediate(readable);
                return grayscale;
            }

            var temporary = RenderTexture.GetTemporary(source.width, source.height, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
            var previous = RenderTexture.active;
            try
            {
                Graphics.Blit(source, temporary);
                RenderTexture.active = temporary;
                readable.ReadPixels(new Rect(0, 0, source.width, source.height), 0, 0);
                readable.Apply(false, false);
            }
            finally
            {
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(temporary);
            }

            var fallbackGrayscale = CreateGrayscaleCopy(readable, source.name + "_Editable");
            Object.DestroyImmediate(readable);
            return fallbackGrayscale;
        }

        private static Texture2D CreateGrayscaleMask(int width, int height, float fill)
        {
            var value = Mathf.Clamp01(fill);
            var texture = new Texture2D(width, height, TextureFormat.R8, false, true)
            {
                name = "TerrainBrushOutlineMask",
                wrapMode = TextureWrapMode.Clamp,
                filterMode = FilterMode.Bilinear
            };

            var pixels = new Color[width * height];
            var color = new Color(value, 0f, 0f, 1f);
            for (var i = 0; i < pixels.Length; i++)
            {
                pixels[i] = color;
            }

            texture.SetPixels(pixels);
            texture.Apply(false, false);
            return texture;
        }

        private static Texture2D CreateGrayscaleCopy(Texture2D source, string name)
        {
            var texture = new Texture2D(source.width, source.height, TextureFormat.R8, false, true)
            {
                name = name,
                wrapMode = TextureWrapMode.Clamp,
                filterMode = TextureFilterModeFrom(source)
            };

            var sourcePixels = source.GetPixels();
            var pixels = new Color[sourcePixels.Length];
            for (var i = 0; i < sourcePixels.Length; i++)
            {
                var value = Mathf.Clamp01(sourcePixels[i].r);
                pixels[i] = new Color(value, 0f, 0f, 1f);
            }

            texture.SetPixels(pixels);
            texture.Apply(false, false);
            return texture;
        }

        private static FilterMode TextureFilterModeFrom(Texture texture)
        {
            return texture != null ? texture.filterMode : FilterMode.Bilinear;
        }

        private static void SanitizeLegacyPureRedAlpha(Texture2D texture)
        {
            if (texture == null)
            {
                return;
            }

            var pixels = texture.GetPixels();
            var changed = false;
            for (var i = 0; i < pixels.Length; i++)
            {
                var pixel = pixels[i];
                if (pixel.r > 0.99f && pixel.g < 0.01f && pixel.b < 0.01f && pixel.a > 0.99f)
                {
                    pixels[i] = TerrainMaskBrushPainter.DefaultGrassMaskColor;
                    changed = true;
                }
            }

            if (!changed)
            {
                return;
            }

            texture.SetPixels(pixels);
            texture.Apply(false, false);
        }

        public static Texture2D SaveMask(Texture2D mask, string assetPath)
        {
            if (mask == null || string.IsNullOrEmpty(assetPath))
            {
                return null;
            }

            EnsureFolder(Path.GetDirectoryName(assetPath).Replace("\\", "/"));
            File.WriteAllBytes(assetPath, mask.EncodeToPNG());
            AssetDatabase.ImportAsset(assetPath);
            ConfigureMaskImporter(assetPath);
            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            return AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
        }

        public static Texture2D SaveOutlineMask(Texture2D mask, string assetPath)
        {
            if (mask == null || string.IsNullOrEmpty(assetPath))
            {
                return null;
            }

            EnsureFolder(Path.GetDirectoryName(assetPath).Replace("\\", "/"));
            File.WriteAllBytes(assetPath, EncodeOutlineMaskToPng(mask));
            AssetDatabase.ImportAsset(assetPath);
            ConfigureOutlineMaskImporter(assetPath);
            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            return AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
        }

        private static byte[] EncodeOutlineMaskToPng(Texture2D mask)
        {
            var pixels = mask.GetPixels();
            var bytes = new byte[pixels.Length];
            for (var i = 0; i < pixels.Length; i++)
            {
                bytes[i] = (byte)Mathf.RoundToInt(Mathf.Clamp01(pixels[i].r) * 255f);
            }

            return ImageConversion.EncodeArrayToPNG(bytes, GraphicsFormat.R8_UNorm, (uint)mask.width, (uint)mask.height);
        }

        public static Material CreateMaterialInstance(Renderer renderer, Texture2D mask, TerrainMaskBrushProfile profile)
        {
            if (renderer == null)
            {
                return null;
            }

            var source = renderer.sharedMaterial;
            var shader = Shader.Find(ShaderName);
            var material = new Material(shader != null ? shader : source != null ? source.shader : Shader.Find("Universal Render Pipeline/Unlit"));
            material.name = renderer.gameObject.name + "_TerrainMaskBlend";

            CopyBaseTexture(source, material);
            ApplyProfile(material, profile);
            if (mask != null && material.HasProperty("_TerrainMask"))
            {
                material.SetTexture("_TerrainMask", mask);
            }

            var materialPath = BuildMaterialPath(renderer);
            EnsureFolder(Path.GetDirectoryName(materialPath).Replace("\\", "/"));
            AssetDatabase.CreateAsset(material, AssetDatabase.GenerateUniqueAssetPath(materialPath));
            renderer.sharedMaterial = material;
            return material;
        }

        public static void RebindMask(Renderer renderer, Texture2D mask)
        {
            if (renderer == null || renderer.sharedMaterial == null || mask == null)
            {
                return;
            }

            if (renderer.sharedMaterial.HasProperty("_TerrainMask"))
            {
                renderer.sharedMaterial.SetTexture("_TerrainMask", mask);
                EditorUtility.SetDirty(renderer.sharedMaterial);
            }
        }

        public static Mesh SavePatchMesh(Renderer contextRenderer, Mesh mesh, string patchName)
        {
            if (mesh == null)
            {
                return null;
            }

            var meshPath = BuildPatchMeshPath(contextRenderer, patchName);
            EnsureFolder(Path.GetDirectoryName(meshPath).Replace("\\", "/"));
            var uniquePath = AssetDatabase.GenerateUniqueAssetPath(meshPath);
            AssetDatabase.CreateAsset(mesh, uniquePath);
            AssetDatabase.SaveAssets();
            return AssetDatabase.LoadAssetAtPath<Mesh>(uniquePath);
        }

        public static string BuildMaskPath(Renderer renderer)
        {
            var folder = FindTexFolder(renderer);
            var name = renderer != null ? renderer.gameObject.name : "Terrain";
            return $"{folder}/{name}_TerrainBrushMask.png";
        }

        public static string BuildOutlineMaskPath(Renderer renderer)
        {
            var folder = FindTexFolder(renderer);
            var name = renderer != null ? renderer.gameObject.name : "Terrain";
            return $"{folder}/{name}_TerrainBrushOutlineMask.png";
        }

        public static string BuildPatchMeshPath(Renderer contextRenderer, string patchName)
        {
            var folder = FindSiblingFolder(contextRenderer, "Models");
            var name = string.IsNullOrWhiteSpace(patchName) ? "TerrainMaskPatch" : patchName;
            return $"{folder}/{name}.asset";
        }

        private static string BuildMaterialPath(Renderer renderer)
        {
            var folder = FindSiblingFolder(renderer, "Mats");
            var name = renderer != null ? renderer.gameObject.name : "Terrain";
            return $"{folder}/{name}_TerrainMaskBlend.mat";
        }

        private static string FindTexFolder(Renderer renderer)
        {
            return FindSiblingFolder(renderer, "Texs");
        }

        private static string FindSiblingFolder(Renderer renderer, string folderName)
        {
            if (TryGetActiveArtMapSiblingFolder(folderName, out var sceneFolder))
            {
                return sceneFolder;
            }

            var meshFilter = renderer != null ? renderer.GetComponent<MeshFilter>() : null;
            var mesh = meshFilter != null ? meshFilter.sharedMesh : null;
            var meshPath = mesh != null ? AssetDatabase.GetAssetPath(mesh) : string.Empty;
            if (!string.IsNullOrEmpty(meshPath))
            {
                var mapRoot = Path.GetDirectoryName(Path.GetDirectoryName(meshPath)).Replace("\\", "/");
                var candidate = $"{mapRoot}/{folderName}";
                if (AssetDatabase.IsValidFolder(candidate))
                {
                    return candidate;
                }
            }

            return "Assets/TerrainMaskBrush/Generated";
        }

        private static bool TryGetActiveArtMapSiblingFolder(string folderName, out string folder)
        {
            var scenePath = EditorSceneManager.GetActiveScene().path;
            return TryGetArtMapSiblingFolder(scenePath, folderName, out folder);
        }

        internal static bool TryGetArtMapSiblingFolder(string scenePath, string folderName, out string folder)
        {
            folder = string.Empty;
            if (!TryGetArtMapSceneFolder(scenePath, out var sceneFolder))
            {
                return false;
            }

            folder = $"{sceneFolder}/{folderName}";
            return true;
        }

        internal static bool TryGetArtMapSceneFolder(string scenePath, out string folder)
        {
            folder = string.Empty;
            if (string.IsNullOrEmpty(scenePath))
            {
                return false;
            }

            var sceneName = Path.GetFileNameWithoutExtension(scenePath);
            if (TryFindArtMapSceneFolder(sceneName, out folder))
            {
                return true;
            }

            var sceneDirectory = Path.GetDirectoryName(scenePath);
            var sceneFolderName = !string.IsNullOrEmpty(sceneDirectory) ? Path.GetFileName(sceneDirectory) : string.Empty;
            return TryFindArtMapSceneFolder(sceneFolderName, out folder);
        }

        private static bool TryFindArtMapSceneFolder(string sceneName, out string folder)
        {
            folder = string.Empty;
            if (string.IsNullOrEmpty(sceneName) || !AssetDatabase.IsValidFolder(ArtMapsRoot))
            {
                return false;
            }

            var guids = AssetDatabase.FindAssets(sceneName, new[] { ArtMapsRoot });
            foreach (var guid in guids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (AssetDatabase.IsValidFolder(path) && Path.GetFileName(path) == sceneName)
                {
                    folder = path;
                    return true;
                }
            }

            return false;
        }

        private static void CopyBaseTexture(Material source, Material target)
        {
            if (source == null || target == null)
            {
                return;
            }

            var sourceProperty = source.HasProperty("_BaseMap") ? "_BaseMap" : source.HasProperty("_MainTex") ? "_MainTex" : string.Empty;
            var texture = !string.IsNullOrEmpty(sourceProperty) ? source.GetTexture(sourceProperty) : source.mainTexture;
            if (texture == null)
            {
                return;
            }

            if (target.HasProperty("_BaseMap"))
            {
                target.SetTexture("_BaseMap", texture);
                if (!string.IsNullOrEmpty(sourceProperty))
                {
                    target.SetTextureScale("_BaseMap", source.GetTextureScale(sourceProperty));
                    target.SetTextureOffset("_BaseMap", source.GetTextureOffset(sourceProperty));
                }
            }
        }

        private static void ApplyProfile(Material material, TerrainMaskBrushProfile profile)
        {
            if (material == null || profile == null)
            {
                return;
            }

            SetTexture(material, "_BaseMap", profile.baseTexture);
            SetTexture(material, "_RoadTex", profile.roadTexture);
            SetTexture(material, "_GrassTex", profile.grassEdgeTexture);
            SetVector(material, "_RoadUvParams", BuildUvParams(profile.roadTiling, profile.roadRotation));
            SetVector(material, "_GrassUvParams", BuildUvParams(profile.grassEdgeTiling, profile.grassEdgeRotation));
            SetVector(material, "_RoadUvRotation", BuildUvRotation(profile.roadRotation));
            SetVector(material, "_GrassUvRotation", BuildUvRotation(profile.grassEdgeRotation));
            SetColor(material, "_RoadColor", profile.roadColor);
            SetColor(material, "_GrassColor", profile.grassColor);
            SetColor(material, "_RoadOverlayColor", profile.roadOverlayColor);
            SetColor(material, "_GrassOverlayColor", profile.grassOverlayColor);
            SetFloat(material, "_RoadBrightness", profile.roadBrightness);
            SetFloat(material, "_GrassBrightness", profile.grassBrightness);
            SetFloat(material, "_RoadOverlayBrightness", profile.roadOverlayBrightness);
            SetFloat(material, "_GrassOverlayBrightness", profile.grassOverlayBrightness);
            SetColor(material, "_GrassOutlineColor", profile.grassEdgeOutlineColor);
            SetFloat(material, "_GrassOutlineWidth", profile.grassEdgeOutlineWidth);
            SetFloat(material, "_GrassOutlineStrength", profile.grassEdgeOutlineStrength);
            SetColor(material, "_RoadOverlayOutlineColor", profile.roadOverlayOutlineColor);
            SetFloat(material, "_RoadOverlayOutlineWidth", profile.roadOverlayOutlineWidth);
            SetFloat(material, "_RoadOverlayOutlineStrength", profile.roadOverlayOutlineStrength);
            SetColor(material, "_GrassOverlayOutlineColor", profile.grassOverlayOutlineColor);
            SetFloat(material, "_GrassOverlayOutlineWidth", profile.grassOverlayOutlineWidth);
            SetFloat(material, "_GrassOverlayOutlineStrength", profile.grassOverlayOutlineStrength);
            SetFloat(material, "_UseOutlineMask", profile.useOutlineMask ? 1f : 0f);
            SetKeyword(material, "_TERRAIN_MASK_BRUSH_OUTLINE_MASK", profile.useOutlineMask);
            SetFloat(material, "_GrassOutlineThreshold", profile.outlineThreshold);
            SetFloat(material, "_GrassOutlineSoftness", profile.outlineSoftness);
            SetFloat(material, "_GrassOutlineBoost", profile.outlineBoost);
        }

        internal static void ApplyProfileToMaterial(Material material, TerrainMaskBrushProfile profile)
        {
            ApplyProfile(material, profile);
        }

        private static Vector4 BuildUvParams(Vector2 tiling, float rotationDegrees)
        {
            return new Vector4(tiling.x, tiling.y, rotationDegrees, 0f);
        }

        private static Vector4 BuildUvRotation(float rotationDegrees)
        {
            var radians = rotationDegrees * Mathf.Deg2Rad;
            return new Vector4(Mathf.Cos(radians), Mathf.Sin(radians), 0f, 0f);
        }

        private static void SetTexture(Material material, string property, Texture texture)
        {
            if (texture != null && material.HasProperty(property))
            {
                material.SetTexture(property, texture);
            }
        }

        private static void SetColor(Material material, string property, Color color)
        {
            if (material.HasProperty(property))
            {
                material.SetColor(property, color);
            }
        }

        private static void SetFloat(Material material, string property, float value)
        {
            if (material.HasProperty(property))
            {
                material.SetFloat(property, value);
            }
        }

        private static void SetVector(Material material, string property, Vector4 value)
        {
            if (material.HasProperty(property))
            {
                material.SetVector(property, value);
            }
        }

        private static void SetKeyword(Material material, string keyword, bool enabled)
        {
            if (enabled)
            {
                material.EnableKeyword(keyword);
            }
            else
            {
                material.DisableKeyword(keyword);
            }
        }

        private static void ConfigureMaskImporter(string assetPath)
        {
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null)
            {
                return;
            }

            importer.textureType = TextureImporterType.Default;
            importer.sRGBTexture = false;
            importer.isReadable = true;
            importer.mipmapEnabled = false;
            importer.wrapMode = TextureWrapMode.Clamp;
            importer.filterMode = FilterMode.Bilinear;
            EditorUtility.SetDirty(importer);
            importer.SaveAndReimport();
        }

        private static void ConfigureOutlineMaskImporter(string assetPath)
        {
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null)
            {
                return;
            }

            importer.textureType = TextureImporterType.Default;
            importer.sRGBTexture = false;
            importer.isReadable = true;
            importer.mipmapEnabled = false;
            importer.wrapMode = TextureWrapMode.Clamp;
            importer.filterMode = FilterMode.Bilinear;
            importer.textureCompression = TextureImporterCompression.Uncompressed;

            var platformSettings = importer.GetDefaultPlatformTextureSettings();
            platformSettings.format = TextureImporterFormat.R8;
            platformSettings.overridden = true;
            importer.SetPlatformTextureSettings(platformSettings);

            EditorUtility.SetDirty(importer);
            importer.SaveAndReimport();
        }

        private static void EnsureFolder(string folder)
        {
            if (string.IsNullOrEmpty(folder) || AssetDatabase.IsValidFolder(folder))
            {
                return;
            }

            var parent = Path.GetDirectoryName(folder).Replace("\\", "/");
            var name = Path.GetFileName(folder);
            EnsureFolder(parent);
            if (!AssetDatabase.IsValidFolder(folder))
            {
                AssetDatabase.CreateFolder(parent, name);
            }
        }
    }
}
#endif

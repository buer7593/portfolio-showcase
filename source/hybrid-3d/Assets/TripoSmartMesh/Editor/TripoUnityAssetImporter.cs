using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace TripoSmartMesh.Editor
{
    internal static class TripoUnityAssetImporter
    {
        private const string ImportRootAssetPath = "Assets/Res/Art/Maps/AIGenerated/TripoGenerated";
        private const string BakeMaterialFolderAssetPath = "Assets/Res/Art/Maps/BattleMap/BakeMaterial";

        public static void ImportResult(TripoGenerationResult result, bool createMaterial)
        {
            if (result == null || string.IsNullOrWhiteSpace(result.ModelPath))
            {
                return;
            }

            AssetDatabase.Refresh();

            var importFolder = EnsureImportFolder(result);
            var modelPath = StageFileForUnity(result.ModelPath, importFolder);
            var previewPath = StageFileForUnity(result.PreviewPath, importFolder);
            StageSidecarFiles(result.ModelPath, importFolder);

            var modelAssetPath = ImportFile(modelPath);
            ImportFile(previewPath);
            result.UnityModelAssetPath = modelAssetPath;

            if (!string.IsNullOrWhiteSpace(modelAssetPath))
            {
                AssetDatabase.ImportAsset(modelAssetPath, ImportAssetOptions.ForceUpdate);
                var modelAsset = AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(modelAssetPath);
                if (modelAsset != null)
                {
                    EditorGUIUtility.PingObject(modelAsset);
                }
            }

            if (!string.IsNullOrWhiteSpace(modelAssetPath))
            {
                var material = createMaterial
                    ? CreateMaterialCopyFromDownloadedTexture(modelPath)
                    : LoadBakeMaterial();
                result.UnityPrefabPath = CreatePrefabWithMaterial(modelAssetPath, material);
            }

            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static string EnsureImportFolder(TripoGenerationResult result)
        {
            var projectFolder = Path.Combine(Directory.GetCurrentDirectory(), ImportRootAssetPath.Replace("/", Path.DirectorySeparatorChar.ToString()), SafeFolderName(result.TaskId));
            Directory.CreateDirectory(projectFolder);
            return projectFolder;
        }

        private static string StageFileForUnity(string absolutePath, string importFolder)
        {
            if (string.IsNullOrWhiteSpace(absolutePath) || !File.Exists(absolutePath))
            {
                return string.Empty;
            }

            if (!string.IsNullOrWhiteSpace(ToAssetPath(absolutePath)))
            {
                return absolutePath;
            }

            Directory.CreateDirectory(importFolder);
            var destination = Path.Combine(importFolder, Path.GetFileName(absolutePath));
            File.Copy(absolutePath, destination, true);
            return destination;
        }

        private static void StageSidecarFiles(string modelPath, string importFolder)
        {
            var folder = Path.GetDirectoryName(modelPath);
            if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder))
            {
                return;
            }

            if (!string.IsNullOrWhiteSpace(ToAssetPath(folder)))
            {
                return;
            }

            foreach (var path in Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly))
            {
                var extension = Path.GetExtension(path).ToLowerInvariant();
                if (extension == ".png" || extension == ".jpg" || extension == ".jpeg" || extension == ".webp" || extension == ".json" || extension == ".mtl")
                {
                    File.Copy(path, Path.Combine(importFolder, Path.GetFileName(path)), true);
                }
            }
        }

        private static string ImportFile(string absolutePath)
        {
            var assetPath = ToAssetPath(absolutePath);
            if (string.IsNullOrWhiteSpace(assetPath))
            {
                return string.Empty;
            }

            AssetDatabase.ImportAsset(assetPath, ImportAssetOptions.ForceUpdate);
            return assetPath;
        }

        private static Material CreateMaterialCopyFromDownloadedTexture(string modelPath)
        {
            if (string.IsNullOrWhiteSpace(modelPath))
            {
                return null;
            }

            var folder = Path.GetDirectoryName(modelPath);
            if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder))
            {
                return null;
            }

            var sourceMaterial = LoadBakeMaterial();
            if (sourceMaterial == null)
            {
                return null;
            }

            var texturePath = FindTexturePath(folder);
            if (string.IsNullOrWhiteSpace(texturePath))
            {
                return sourceMaterial;
            }

            var textureAssetPath = ImportFile(texturePath);
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(textureAssetPath);
            if (texture == null)
            {
                return sourceMaterial;
            }

            var material = new Material(sourceMaterial);
            material.name = Path.GetFileNameWithoutExtension(modelPath) + "_mat";
            SetTextureIfPropertyExists(material, "_BaseMap", texture);
            SetTextureIfPropertyExists(material, "_MainTex", texture);

            var materialPath = Path.Combine(folder, material.name + ".mat");
            var materialAssetPath = ToAssetPath(materialPath);
            if (string.IsNullOrWhiteSpace(materialAssetPath))
            {
                return material;
            }

            var uniqueMaterialAssetPath = AssetDatabase.GenerateUniqueAssetPath(materialAssetPath);
            AssetDatabase.CreateAsset(material, uniqueMaterialAssetPath);
            AssetDatabase.ImportAsset(uniqueMaterialAssetPath, ImportAssetOptions.ForceUpdate);
            return material;
        }

        private static string FindTexturePath(string folder)
        {
            var candidates = Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly);
            foreach (var path in candidates)
            {
                var name = Path.GetFileName(path).ToLowerInvariant();
                var nameWithoutExtension = Path.GetFileNameWithoutExtension(path).ToLowerInvariant();
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if ((ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".webp")
                    && nameWithoutExtension != "rendered_image"
                    && !name.Contains("preview")
                    && !name.Contains("thumbnail")
                    && !name.Contains("reference")
                    && (name.Contains("base_color") || name.Contains("basecolor") || name.Contains("albedo") || name.Contains("diffuse") || name.Contains("color") || name.Contains("texture")))
                {
                    return path;
                }
            }

            var fallback = string.Empty;
            foreach (var path in candidates)
            {
                var name = Path.GetFileName(path).ToLowerInvariant();
                var nameWithoutExtension = Path.GetFileNameWithoutExtension(path).ToLowerInvariant();
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext != ".png" && ext != ".jpg" && ext != ".jpeg" && ext != ".webp")
                {
                    continue;
                }

                if (nameWithoutExtension == "rendered_image"
                    || name.Contains("preview")
                    || name.Contains("thumbnail")
                    || name.Contains("reference")
                    || name.Contains("style")
                    || name.Contains("normal")
                    || name.Contains("rough")
                    || name.Contains("metal")
                    || name.Contains("ao"))
                {
                    continue;
                }

                if (string.IsNullOrWhiteSpace(fallback))
                {
                    fallback = path;
                }

                if (name.Contains("base_color") || name.Contains("basecolor") || name.Contains("albedo") || name.Contains("diffuse") || name.Contains("color") || name.Contains("texture"))
                {
                    return path;
                }
            }

            return fallback;
        }

        private static string CreatePrefabWithMaterial(string modelAssetPath, Material material)
        {
            var source = AssetDatabase.LoadAssetAtPath<GameObject>(modelAssetPath);
            if (source == null)
            {
                return string.Empty;
            }

            var instance = UnityEngine.Object.Instantiate(source);
            instance.name = Path.GetFileNameWithoutExtension(modelAssetPath);
            if (material != null)
            {
                foreach (var renderer in instance.GetComponentsInChildren<Renderer>(true))
                {
                    renderer.sharedMaterial = material;
                }
            }

            var folder = Path.GetDirectoryName(modelAssetPath)?.Replace("\\", "/");
            if (string.IsNullOrWhiteSpace(folder))
            {
                UnityEngine.Object.DestroyImmediate(instance);
                return string.Empty;
            }

            var prefabPath = AssetDatabase.GenerateUniqueAssetPath(folder + "/" + instance.name + "_Unity.prefab");
            PrefabUtility.SaveAsPrefabAsset(instance, prefabPath);
            UnityEngine.Object.DestroyImmediate(instance);
            AssetDatabase.ImportAsset(prefabPath, ImportAssetOptions.ForceUpdate);
            var prefab = AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(prefabPath);
            if (prefab != null)
            {
                EditorGUIUtility.PingObject(prefab);
            }

            return prefabPath;
        }

        private static Material LoadBakeMaterial()
        {
            var guids = AssetDatabase.FindAssets("t:Material", new[] { BakeMaterialFolderAssetPath });
            if (guids.Length == 0)
            {
                return null;
            }

            foreach (var guid in guids)
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (string.Equals(Path.GetFileNameWithoutExtension(path), "BakeMaterial_White", StringComparison.OrdinalIgnoreCase))
                {
                    return AssetDatabase.LoadAssetAtPath<Material>(path);
                }
            }

            Array.Sort(guids, StringComparer.Ordinal);
            var materialPath = AssetDatabase.GUIDToAssetPath(guids[0]);
            return AssetDatabase.LoadAssetAtPath<Material>(materialPath);
        }

        private static void SetTextureIfPropertyExists(Material material, string propertyName, Texture texture)
        {
            if (material != null && material.HasProperty(propertyName))
            {
                material.SetTexture(propertyName, texture);
            }
        }

        private static string ToAssetPath(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var project = Directory.GetCurrentDirectory().Replace("\\", "/");
            var normalized = absolutePath.Replace("\\", "/");
            if (!normalized.StartsWith(project + "/", StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }

            return normalized.Substring(project.Length + 1);
        }

        private static string SafeFolderName(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return "Imported";
            }

            foreach (var invalidChar in Path.GetInvalidFileNameChars())
            {
                value = value.Replace(invalidChar, '_');
            }

            return value;
        }
    }
}

using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace TripoSmartMesh.Editor
{
    internal static class HunyuanUnityAssetImporter
    {
        private const string ImportRootAssetPath = "Assets/Res/Art/Maps/AIGenerated/HunyuanGenerated";
        private const string BakeMaterialFolderAssetPath = "Assets/Res/Art/Maps/BattleMap/BakeMaterial";

        public static void ImportResult(HunyuanGenerationResult result)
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

            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                AssetDatabase.SaveAssets();
                AssetDatabase.Refresh();
                return;
            }

            AssetDatabase.ImportAsset(modelAssetPath, ImportAssetOptions.ForceUpdate);
            var modelAsset = AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(modelAssetPath);
            if (modelAsset != null)
            {
                EditorGUIUtility.PingObject(modelAsset);
            }

            var material = LoadBakeMaterial();
            result.UnityPrefabPath = CreatePrefabWithMaterial(modelAssetPath, material);
            CreateSceneInstance(result.UnityPrefabPath, result.JobId);

            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static string EnsureImportFolder(HunyuanGenerationResult result)
        {
            var projectFolder = Path.Combine(
                Directory.GetCurrentDirectory(),
                ImportRootAssetPath.Replace("/", Path.DirectorySeparatorChar.ToString()),
                SafeFolderName(result.JobId));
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

        private static void CreateSceneInstance(string prefabPath, string jobId)
        {
            if (string.IsNullOrWhiteSpace(prefabPath))
            {
                return;
            }

            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(prefabPath);
            if (prefab == null)
            {
                return;
            }

            var scene = SceneManager.GetActiveScene();
            if (!scene.IsValid() || !scene.isLoaded)
            {
                return;
            }

            var instance = PrefabUtility.InstantiatePrefab(prefab, scene) as GameObject;
            if (instance == null)
            {
                return;
            }

            instance.name = string.IsNullOrWhiteSpace(jobId) ? prefab.name : "Hunyuan_" + jobId;
            Undo.RegisterCreatedObjectUndo(instance, "Create Hunyuan 3D Object");
            Selection.activeObject = instance;
            EditorGUIUtility.PingObject(instance);
            EditorSceneManager.MarkSceneDirty(scene);
        }

        private static Material LoadBakeMaterial()
        {
            var guids = AssetDatabase.FindAssets("t:Material", new[] { BakeMaterialFolderAssetPath });
            if (guids.Length == 0)
            {
                return null;
            }

            Array.Sort(guids, StringComparer.Ordinal);
            var materialPath = AssetDatabase.GUIDToAssetPath(guids[0]);
            return AssetDatabase.LoadAssetAtPath<Material>(materialPath);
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

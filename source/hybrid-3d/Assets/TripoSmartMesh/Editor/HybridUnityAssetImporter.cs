using System;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace TripoSmartMesh.Editor
{
    internal static class HybridUnityAssetImporter
    {
        private const string ImportRootAssetPath = "Assets/Res/Art/Maps/AIGenerated/HybridGenerated";
        private const string BakeMaterialFolderAssetPath = "Assets/Res/Art/Maps/BattleMap/BakeMaterial";

        internal sealed class SceneModelContext
        {
            public Vector3 Position;
            public Quaternion Rotation;
            public Vector3 Scale;
            public Vector3 LocalScale;
            public Renderer[] Renderers;
        }

        public static void ImportResult(TripoGenerationResult result, SceneModelContext sceneContext = null)
        {
            if (result == null || string.IsNullOrWhiteSpace(result.ModelPath))
            {
                return;
            }

            var modelAssetPath = EnsureModelAssetPath(result.ModelPath, result.TaskId, out var stagedModelPath);
            result.UnityModelAssetPath = modelAssetPath;
            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                AssetDatabase.SaveAssets();
                AssetDatabase.Refresh();
                return;
            }

            var material = CreateMaterialCopyFromDownloadedTexture(stagedModelPath);
            if (sceneContext != null)
            {
                result.UnityPrefabPath = string.Empty;
                CreateSceneInstance(modelAssetPath, stagedModelPath, material, result.TaskId, sceneContext);
            }
            else
            {
                result.UnityPrefabPath = string.Empty;
                CreateSceneInstance(modelAssetPath, stagedModelPath, material, result.TaskId, null);
            }
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        public static string EnsureModelAssetPath(string modelPath, string taskId)
        {
            return EnsureModelAssetPath(modelPath, taskId, out _);
        }

        private static string EnsureModelAssetPath(string modelPath, string taskId, out string stagedModelPath)
        {
            stagedModelPath = string.Empty;
            if (string.IsNullOrWhiteSpace(modelPath) || !File.Exists(modelPath))
            {
                return string.Empty;
            }

            AssetDatabase.Refresh();
            var importFolder = EnsureImportFolder(taskId);
            stagedModelPath = StageFileForUnity(modelPath, importFolder);
            StageSidecarFiles(modelPath, importFolder);

            var modelAssetPath = ImportFile(stagedModelPath);
            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                return string.Empty;
            }

            ConfigureModelImport(modelAssetPath, false);
            AssetDatabase.ImportAsset(modelAssetPath, ImportAssetOptions.ForceUpdate);
            return modelAssetPath;
        }

        public static GameObject InstantiateModelAssetInScene(string modelAssetPath, string stagedModelPath, string instanceName, Transform parent = null)
        {
            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                return null;
            }

            var scene = SceneManager.GetActiveScene();
            if (!scene.IsValid() || !scene.isLoaded)
            {
                return null;
            }

            var modelInstance = InstantiateModelAsset(modelAssetPath, stagedModelPath);
            if (modelInstance == null)
            {
                return null;
            }

            var instance = modelInstance;
            instance.name = string.IsNullOrWhiteSpace(instanceName)
                ? Path.GetFileNameWithoutExtension(modelAssetPath)
                : instanceName;
            SceneManager.MoveGameObjectToScene(instance, scene);
            if (parent != null)
            {
                instance.transform.SetParent(parent, true);
            }

            Undo.RegisterCreatedObjectUndo(instance, "Create Hybrid 3D Object");
            EditorSceneManager.MarkSceneDirty(scene);
            return instance;
        }

        public static void ApplyBestAvailableMaterials(GameObject instance, string modelAssetPath, string stagedModelPath)
        {
            if (instance == null || !NeedsMaterialFallback(instance))
            {
                return;
            }

            var material = CreateMaterialCopyFromDownloadedTexture(ResolveMaterialSourcePath(modelAssetPath, stagedModelPath));
            if (material == null)
            {
                return;
            }

            ApplyMaterials(instance, material, null);
        }

        private static string EnsureImportFolder(string taskId)
        {
            var projectFolder = Path.Combine(
                Directory.GetCurrentDirectory(),
                ImportRootAssetPath.Replace("/", Path.DirectorySeparatorChar.ToString()),
                SafeFolderName(taskId));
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
            if (string.IsNullOrWhiteSpace(folder) || !Directory.Exists(folder) || !string.IsNullOrWhiteSpace(ToAssetPath(folder)))
            {
                return;
            }

            foreach (var path in Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly))
            {
                var extension = Path.GetExtension(path).ToLowerInvariant();
                if (extension == ".png" || extension == ".jpg" || extension == ".jpeg" || extension == ".webp" || extension == ".json" || extension == ".mtl" || extension == ".bin")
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

        private static void ConfigureModelImport(string modelAssetPath, bool bakeAxisConversion)
        {
            var importer = AssetImporter.GetAtPath(modelAssetPath) as ModelImporter;
            if (importer == null)
            {
                return;
            }

            if (importer.bakeAxisConversion != bakeAxisConversion)
            {
                importer.bakeAxisConversion = bakeAxisConversion;
                importer.SaveAndReimport();
            }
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

            var materialAssetPath = ToAssetPath(Path.Combine(folder, material.name + ".mat"));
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
            var fallback = string.Empty;
            foreach (var path in Directory.GetFiles(folder, "*.*", SearchOption.TopDirectoryOnly))
            {
                var extension = Path.GetExtension(path).ToLowerInvariant();
                if (extension != ".png" && extension != ".jpg" && extension != ".jpeg" && extension != ".webp")
                {
                    continue;
                }

                var name = Path.GetFileName(path).ToLowerInvariant();
                var nameWithoutExtension = Path.GetFileNameWithoutExtension(path).ToLowerInvariant();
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

        private static GameObject InstantiateModelAsset(string modelAssetPath, string stagedModelPath)
        {
            var source = AssetDatabase.LoadAssetAtPath<GameObject>(modelAssetPath);
            if (source != null)
            {
                var instance = PrefabUtility.InstantiatePrefab(source) as GameObject;
                if (instance == null)
                {
                    instance = UnityEngine.Object.Instantiate(source);
                }

                return instance;
            }

            return IsGltfPath(stagedModelPath)
                ? LoadGltfWithGltfFast(stagedModelPath)
                : null;
        }

        private static bool NeedsMaterialFallback(GameObject instance)
        {
            var renderers = instance.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0)
            {
                return false;
            }

            foreach (var renderer in renderers)
            {
                if (renderer == null)
                {
                    continue;
                }

                var materials = renderer.sharedMaterials;
                if (materials == null || materials.Length == 0)
                {
                    return true;
                }

                foreach (var material in materials)
                {
                    if (IsMissingOrDefaultMaterial(material))
                    {
                        return true;
                    }
                }
            }

            return false;
        }

        private static bool IsMissingOrDefaultMaterial(Material material)
        {
            if (material == null)
            {
                return true;
            }

            var materialName = material.name ?? string.Empty;
            if (materialName.IndexOf("default", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return true;
            }

            var hasTexture = (material.HasProperty("_BaseMap") && material.GetTexture("_BaseMap") != null)
                             || (material.HasProperty("_MainTex") && material.GetTexture("_MainTex") != null);
            if (hasTexture)
            {
                return false;
            }

            return material.color.r > 0.85f
                   && material.color.g > 0.85f
                   && material.color.b > 0.85f;
        }

        private static string ResolveMaterialSourcePath(string modelAssetPath, string stagedModelPath)
        {
            if (!string.IsNullOrWhiteSpace(stagedModelPath) && File.Exists(stagedModelPath))
            {
                return stagedModelPath;
            }

            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                return string.Empty;
            }

            var absolutePath = Path.Combine(Directory.GetCurrentDirectory(), modelAssetPath);
            return File.Exists(absolutePath) ? absolutePath : string.Empty;
        }

        private static void ApplyMaterials(GameObject instance, Material material, SceneModelContext sceneContext)
        {
            if (instance == null)
            {
                return;
            }

            if (sceneContext != null)
            {
                AssignSourceMaterials(instance, sceneContext);
                return;
            }

            if (material == null)
            {
                return;
            }

            foreach (var renderer in instance.GetComponentsInChildren<Renderer>(true))
            {
                if (renderer != null)
                {
                    renderer.sharedMaterial = material;
                }
            }
        }

        private static bool IsGltfPath(string path)
        {
            var extension = Path.GetExtension(path).ToLowerInvariant();
            return extension == ".glb" || extension == ".gltf";
        }

        private static GameObject LoadGltfWithGltfFast(string path)
        {
            var gltfImportType = FindType("GLTFast.GltfImport", "GLTFast.GltfImport, glTFast", "GLTFast.GltfImport, glTFast.Runtime");
            if (gltfImportType == null)
            {
                Debug.LogWarning("glTFast is not installed, cannot import GLB: " + path);
                return null;
            }

            var go = new GameObject(Path.GetFileNameWithoutExtension(path));
            var gltf = Activator.CreateInstance(gltfImportType);
            var uri = new Uri(path).AbsoluteUri;
            var loadMethod = FindMethod(gltfImportType, "Load", 1);
            if (loadMethod == null || !InvokeAsyncBool(loadMethod, gltf, BuildArguments(loadMethod, uri, go.transform)))
            {
                UnityEngine.Object.DestroyImmediate(go);
                return null;
            }

            var instantiateMethod = FindMethod(gltfImportType, "InstantiateMainSceneAsync", 1);
            if (instantiateMethod != null && !InvokeAsyncBool(instantiateMethod, gltf, BuildArguments(instantiateMethod, uri, go.transform)))
            {
                UnityEngine.Object.DestroyImmediate(go);
                return null;
            }

            return go;
        }

        private static void CreateSceneInstance(string modelAssetPath, string stagedModelPath, Material material, string taskId, SceneModelContext sceneContext)
        {
            if (string.IsNullOrWhiteSpace(modelAssetPath))
            {
                return;
            }

            var scene = SceneManager.GetActiveScene();
            if (!scene.IsValid() || !scene.isLoaded)
            {
                return;
            }

            var instance = InstantiateModelAssetInScene(
                modelAssetPath,
                stagedModelPath,
                string.IsNullOrWhiteSpace(taskId) ? Path.GetFileNameWithoutExtension(modelAssetPath) : "Hybrid_" + taskId);
            if (instance == null)
            {
                return;
            }

            if (sceneContext != null)
            {
                instance.transform.SetPositionAndRotation(sceneContext.Position, sceneContext.Rotation);
                instance.transform.localScale = sceneContext.LocalScale == Vector3.zero
                    ? Vector3.one
                    : sceneContext.LocalScale;
                LogBoundsScaleDiagnostics(instance, sceneContext);
            }

            ApplyMaterials(instance, material, sceneContext);
            Selection.activeObject = instance;
            EditorGUIUtility.PingObject(instance);
            EditorSceneManager.MarkSceneDirty(scene);
        }

        private static void LogBoundsScaleDiagnostics(GameObject instance, SceneModelContext sceneContext)
        {
            if (instance == null || sceneContext == null)
            {
                return;
            }

            if (!TryCalculateBounds(sceneContext.Renderers, out var sourceBounds) ||
                !TryCalculateBounds(instance.GetComponentsInChildren<Renderer>(true), out var targetBounds))
            {
                Debug.LogWarning("Hybrid3D 减面单位诊断跳过：无法读取原模型或减面模型 Renderer bounds。");
                return;
            }

            var sourceSize = MaxComponent(sourceBounds.size);
            var targetSize = MaxComponent(targetBounds.size);
            if (sourceSize <= Mathf.Epsilon || targetSize <= Mathf.Epsilon)
            {
                Debug.LogWarning("Hybrid3D 减面单位诊断跳过：Renderer bounds 尺寸异常。");
                return;
            }

            var ratio = sourceSize / targetSize;
            Debug.LogFormat(
                "Hybrid3D decimate bounds diagnostics: sourceSize={0:0.######}, targetSize={1:0.######}, ratio={2:0.######}, instanceScale={3}",
                sourceSize,
                targetSize,
                ratio,
                instance.transform.localScale);

            if (ratio < 0.02f || ratio > 50f)
            {
                Debug.LogWarningFormat(
                    "Hybrid3D 减面 FBX 单位可能异常：原/新 bounds 比例={0:0.######}。如果接近 0.01 或 100，说明 Blender 导出单位仍需检查。",
                    ratio);
            }
        }

        private static bool TryCalculateBounds(Renderer[] renderers, out Bounds bounds)
        {
            bounds = default;
            if (renderers == null || renderers.Length == 0)
            {
                return false;
            }

            var initialized = false;
            foreach (var renderer in renderers)
            {
                if (renderer == null)
                {
                    continue;
                }

                if (!initialized)
                {
                    bounds = renderer.bounds;
                    initialized = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return initialized;
        }

        private static float MaxComponent(Vector3 value)
        {
            return Mathf.Max(Mathf.Abs(value.x), Mathf.Abs(value.y), Mathf.Abs(value.z));
        }

        private static int AssignSourceMaterials(GameObject instance, SceneModelContext sceneContext)
        {
            if (instance == null || sceneContext == null || sceneContext.Renderers == null)
            {
                return 0;
            }

            var sourceRenderers = sceneContext.Renderers;
            var targetRenderers = instance.GetComponentsInChildren<Renderer>(true);
            if (sourceRenderers.Length == 0 || targetRenderers.Length == 0)
            {
                return 0;
            }

            var assignedCount = 0;
            for (var index = 0; index < targetRenderers.Length; index++)
            {
                var target = targetRenderers[index];
                var source = sourceRenderers[Mathf.Min(index, sourceRenderers.Length - 1)];
                if (target == null || source == null || source.sharedMaterials == null || source.sharedMaterials.Length == 0)
                {
                    continue;
                }

                target.sharedMaterials = source.sharedMaterials;
                assignedCount++;
            }

            return assignedCount;
        }

        private static MethodInfo FindMethod(Type type, string methodName, int minimumParameterCount)
        {
            foreach (var method in type.GetMethods(BindingFlags.Public | BindingFlags.Instance))
            {
                if (method.Name == methodName && method.GetParameters().Length >= minimumParameterCount)
                {
                    return method;
                }
            }

            return null;
        }

        private static object[] BuildArguments(MethodInfo method, string uri, Transform parent)
        {
            var parameters = method.GetParameters();
            var args = new object[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var parameterType = parameters[i].ParameterType;
                if (parameterType == typeof(string))
                {
                    args[i] = uri;
                }
                else if (parameterType == typeof(Uri))
                {
                    args[i] = new Uri(uri);
                }
                else if (parameterType == typeof(Transform))
                {
                    args[i] = parent;
                }
                else if (parameterType == typeof(CancellationToken))
                {
                    args[i] = CancellationToken.None;
                }
                else if (parameterType.IsValueType)
                {
                    args[i] = Activator.CreateInstance(parameterType);
                }
                else
                {
                    args[i] = null;
                }
            }

            return args;
        }

        private static bool InvokeAsyncBool(MethodInfo method, object target, object[] args)
        {
            var result = method.Invoke(target, args);
            if (result is bool direct)
            {
                return direct;
            }

            if (result is Task<bool> boolTask)
            {
                return boolTask.GetAwaiter().GetResult();
            }

            if (result is Task task)
            {
                task.GetAwaiter().GetResult();
                return true;
            }

            return result != null;
        }

        private static Type FindType(params string[] names)
        {
            foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                foreach (var name in names)
                {
                    var type = assembly.GetType(name);
                    if (type != null)
                    {
                        return type;
                    }
                }
            }

            foreach (var name in names)
            {
                var type = Type.GetType(name);
                if (type != null)
                {
                    return type;
                }
            }

            return null;
        }

        private static string ToAssetPath(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var project = Directory.GetCurrentDirectory().Replace("\\", "/");
            var normalized = absolutePath.Replace("\\", "/");
            return normalized.StartsWith(project + "/", StringComparison.OrdinalIgnoreCase)
                ? normalized.Substring(project.Length + 1)
                : string.Empty;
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

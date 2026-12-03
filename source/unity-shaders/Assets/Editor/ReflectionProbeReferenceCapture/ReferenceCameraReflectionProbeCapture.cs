#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Playables;

namespace SampleProject.EditorTools.ReflectionProbeCapture
{
    internal static class ReferenceCameraReflectionProbeCapture
    {
        internal const string CaptureKeyword = "_XX_REFERENCE_CAMERA_REFLECTION_CAPTURE";
        internal const string ReferenceWorldToViewName = "_XxReferenceCameraWorldToView";
        internal const string ReferenceViewProjectionName = "_XxReferenceCameraViewProjection";
        internal const string ReflectionProbeFilePrefix = "ReflectionProbe-";

        internal static bool Validate(
            Camera referenceCamera,
            ReflectionProbe targetProbe,
            string outputPath,
            out string message)
        {
            if (referenceCamera == null)
            {
                message = "请选择参考摄像机。";
                return false;
            }

            if (targetProbe == null)
            {
                message = "请选择 Reflection Probe。";
                return false;
            }

            if (string.IsNullOrWhiteSpace(outputPath) ||
                !outputPath.StartsWith("Assets/", StringComparison.Ordinal))
            {
                message = "目标 EXR 必须位于当前工程 Assets 目录。";
                return false;
            }

            message = string.Empty;
            return true;
        }

        internal static void BuildReferenceMatrices(
            Camera referenceCamera,
            out Matrix4x4 worldToView,
            out Matrix4x4 gpuViewProjection)
        {
            if (referenceCamera == null)
            {
                throw new ArgumentNullException(nameof(referenceCamera));
            }

            worldToView = referenceCamera.worldToCameraMatrix;
            gpuViewProjection =
                GL.GetGPUProjectionMatrix(referenceCamera.projectionMatrix, false) *
                worldToView;
        }

        internal static string ResolveOutputPath(ReflectionProbe targetProbe)
        {
            if (targetProbe == null)
            {
                return string.Empty;
            }

            var scenePath = targetProbe.gameObject.scene.path;
            if (string.IsNullOrWhiteSpace(scenePath))
            {
                return string.Empty;
            }

            var existingPath = targetProbe.bakedTexture == null
                ? string.Empty
                : AssetDatabase.GetAssetPath(targetProbe.bakedTexture);
            if (existingPath.StartsWith("Assets/", StringComparison.Ordinal) &&
                IsOutputInSceneDirectory(existingPath, scenePath) &&
                Path.GetFileName(existingPath).StartsWith(
                    ReflectionProbeFilePrefix,
                    StringComparison.Ordinal))
            {
                return existingPath;
            }

            return BuildDefaultOutputPath(targetProbe, scenePath);
        }

        internal static string BuildDefaultOutputPath(
            ReflectionProbe targetProbe,
            string sceneAssetPath,
            Func<string, bool> isValidFolder = null)
        {
            if (targetProbe == null ||
                string.IsNullOrWhiteSpace(sceneAssetPath))
            {
                return string.Empty;
            }

            var normalizedScenePath = sceneAssetPath.Replace('\\', '/');
            var outputDirectory = ResolveSceneOutputDirectory(
                normalizedScenePath,
                isValidFolder);
            if (string.IsNullOrWhiteSpace(outputDirectory))
            {
                return string.Empty;
            }

            var ownerName = FindTimelineOwnerName(targetProbe.transform);
            var fileStem = string.IsNullOrWhiteSpace(ownerName)
                ? targetProbe.name
                : $"{ownerName}_{targetProbe.name}";

            // 优先放入场景同名的光照数据子目录，与 LightingData.asset 放在一起。
            return $"{outputDirectory}/{ReflectionProbeFilePrefix}" +
                   $"{SanitizeAssetName(fileStem)}.exr";
        }

        internal static bool IsOutputInSceneDirectory(
            string outputPath,
            string sceneAssetPath,
            Func<string, bool> isValidFolder = null)
        {
            if (string.IsNullOrWhiteSpace(outputPath) ||
                string.IsNullOrWhiteSpace(sceneAssetPath))
            {
                return false;
            }

            var outputDirectory = Path.GetDirectoryName(
                    outputPath.Replace('\\', '/'))
                ?.Replace('\\', '/');
            var sceneDirectory = ResolveSceneOutputDirectory(
                sceneAssetPath,
                isValidFolder);

            return string.Equals(
                outputDirectory,
                sceneDirectory,
                StringComparison.Ordinal);
        }

        internal static string ResolveSceneOutputDirectory(
            string sceneAssetPath,
            Func<string, bool> isValidFolder = null)
        {
            if (string.IsNullOrWhiteSpace(sceneAssetPath))
            {
                return string.Empty;
            }

            var normalizedScenePath = sceneAssetPath.Replace('\\', '/');
            var sceneDirectory = Path.GetDirectoryName(normalizedScenePath)
                ?.Replace('\\', '/');
            if (string.IsNullOrWhiteSpace(sceneDirectory) ||
                !sceneDirectory.StartsWith("Assets/", StringComparison.Ordinal))
            {
                return string.Empty;
            }

            var sceneName = Path.GetFileNameWithoutExtension(normalizedScenePath);
            var lightingDataDirectory = $"{sceneDirectory}/{sceneName}";
            var folderExists = isValidFolder ?? AssetDatabase.IsValidFolder;
            return folderExists(lightingDataDirectory)
                ? lightingDataDirectory
                : sceneDirectory;
        }

        internal static ReflectionProbe ResolveTargetProbe(
            GameObject selectedGameObject,
            string fallbackProbeName,
            out string message)
        {
            if (selectedGameObject != null)
            {
                // Project 面板中的 Prefab 资产不能直接烘焙，必须选 Hierarchy 实例。
                if (EditorUtility.IsPersistent(selectedGameObject) ||
                    !selectedGameObject.scene.IsValid())
                {
                    message = "请选择 Hierarchy 中的场景 Reflection Probe 实例。";
                    return null;
                }

                var selectedProbe =
                    selectedGameObject.GetComponent<ReflectionProbe>();
                if (selectedProbe == null)
                {
                    message = "当前选中的场景对象没有 Reflection Probe 组件。";
                    return null;
                }

                message = string.Empty;
                return selectedProbe;
            }

            var fallbackProbe =
                FindActiveSceneComponent<ReflectionProbe>(fallbackProbeName);
            message = fallbackProbe == null
                ? "请在 Hierarchy 中选择要烘焙的 Reflection Probe。"
                : string.Empty;
            return fallbackProbe;
        }

        internal static T FindActiveSceneComponent<T>(string gameObjectName)
            where T : Component
        {
            if (string.IsNullOrWhiteSpace(gameObjectName))
            {
                return null;
            }

            return GameObject.Find(gameObjectName)?.GetComponent<T>();
        }

        internal static bool Bake(
            Camera referenceCamera,
            ReflectionProbe targetProbe,
            string outputPath,
            Func<ReflectionProbe, string, bool> bakeOperation = null)
        {
            if (!Validate(referenceCamera, targetProbe, outputPath, out var message))
            {
                throw new ArgumentException(message);
            }

            EnsureOutputFolder(outputPath);

            var wasKeywordEnabled = Shader.IsKeywordEnabled(CaptureKeyword);
            var previousWorldToView = Shader.GetGlobalMatrix(ReferenceWorldToViewName);
            var previousViewProjection = Shader.GetGlobalMatrix(ReferenceViewProjectionName);

            BuildReferenceMatrices(
                referenceCamera,
                out var worldToView,
                out var viewProjection);

            try
            {
                Shader.SetGlobalMatrix(ReferenceWorldToViewName, worldToView);
                Shader.SetGlobalMatrix(ReferenceViewProjectionName, viewProjection);
                Shader.EnableKeyword(CaptureKeyword);

                var succeeded = (bakeOperation ?? Lightmapping.BakeReflectionProbe)(
                    targetProbe,
                    outputPath);
                if (!succeeded)
                {
                    throw new InvalidOperationException("Reflection Probe 烘焙失败。");
                }

                AssetDatabase.ImportAsset(
                    outputPath,
                    ImportAssetOptions.ForceUpdate);
                if (!EnsureReflectionMipmaps(outputPath))
                {
                    throw new InvalidOperationException(
                        "反射 Cubemap 的 Mipmap 未能启用，请检查贴图导入规则。");
                }

                AssignBakedTexture(targetProbe, outputPath);
                return true;
            }
            finally
            {
                Shader.SetGlobalMatrix(
                    ReferenceWorldToViewName,
                    previousWorldToView);
                Shader.SetGlobalMatrix(
                    ReferenceViewProjectionName,
                    previousViewProjection);

                if (wasKeywordEnabled)
                {
                    Shader.EnableKeyword(CaptureKeyword);
                }
                else
                {
                    Shader.DisableKeyword(CaptureKeyword);
                }
            }
        }

        static string FindTimelineOwnerName(Transform probeTransform)
        {
            for (var current = probeTransform.parent;
                 current != null;
                 current = current.parent)
            {
                if (current.GetComponent<PlayableDirector>() != null)
                {
                    return current.name;
                }
            }

            return string.Empty;
        }

        internal static string SanitizeAssetName(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return "ReflectionProbe";
            }

            var invalidCharacters = Path.GetInvalidFileNameChars();
            var characters = value.Trim().ToCharArray();
            for (var index = 0; index < characters.Length; index++)
            {
                if (Array.IndexOf(invalidCharacters, characters[index]) >= 0 ||
                    characters[index] == ' ' ||
                    characters[index] == '(' ||
                    characters[index] == ')')
                {
                    characters[index] = '_';
                }
            }

            return new string(characters).Trim('_');
        }

        static void AssignBakedTexture(
            ReflectionProbe targetProbe,
            string outputPath)
        {
            var texture = AssetDatabase.LoadAssetAtPath<Texture>(outputPath);
            if (texture == null || targetProbe.bakedTexture == texture)
            {
                return;
            }

            // 仅记录烘焙输出引用，不改变探针的分辨率、HDR、遮罩等参数。
            Undo.RecordObject(targetProbe, "Assign Reflection Probe Baked Texture");
            targetProbe.bakedTexture = texture;
            EditorUtility.SetDirty(targetProbe);
        }

        internal static bool EnsureReflectionMipmaps(string outputPath)
        {
            var importer = AssetImporter.GetAtPath(outputPath) as TextureImporter;
            if (importer == null)
            {
                return false;
            }

            // Unity 自带 Bake 会开启反射 Cubemap 的 Mipmap；粗糙度采样依赖这些层级。
            if (!importer.mipmapEnabled)
            {
                importer.mipmapEnabled = true;
                importer.SaveAndReimport();
            }

            importer = AssetImporter.GetAtPath(outputPath) as TextureImporter;
            return importer != null && importer.mipmapEnabled;
        }

        static void EnsureOutputFolder(string outputPath)
        {
            var folderPath = Path.GetDirectoryName(outputPath)
                ?.Replace('\\', '/');
            if (string.IsNullOrWhiteSpace(folderPath) ||
                AssetDatabase.IsValidFolder(folderPath))
            {
                return;
            }

            var segments = folderPath.Split('/');
            var currentPath = segments[0];
            for (var index = 1; index < segments.Length; index++)
            {
                var nextPath = $"{currentPath}/{segments[index]}";
                if (!AssetDatabase.IsValidFolder(nextPath))
                {
                    AssetDatabase.CreateFolder(currentPath, segments[index]);
                }

                currentPath = nextPath;
            }
        }

        [InitializeOnLoadMethod]
        internal static void ResetGlobalState()
        {
            Shader.DisableKeyword(CaptureKeyword);
        }
    }
}
#endif

#if UNITY_EDITOR
using System;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.ReflectionProbeCapture
{
    internal static class ReferenceCameraReflectionProbeCaptureMenu
    {
        const string MenuPath =
            "Tools/Xx工具箱/固定视角 Reflection Probe 烘焙";
        const string DefaultCameraName = "Camera_zhandou";
        const string DefaultProbeName = "Reflection Probe";

        // 只保留单一烘焙入口；优先使用 Hierarchy 当前选中的场景探针。
        [MenuItem(MenuPath)]
        static void BakeCurrentSceneDefaults()
        {
            var camera = ReferenceCameraReflectionProbeCapture
                .FindActiveSceneComponent<Camera>(DefaultCameraName);
            var probe = ReferenceCameraReflectionProbeCapture.ResolveTargetProbe(
                Selection.activeGameObject,
                DefaultProbeName,
                out var probeMessage);
            if (probe == null)
            {
                Debug.LogError($"[固定视角探针烘焙] 对象校验失败：{probeMessage}");
                return;
            }

            var outputPath =
                ReferenceCameraReflectionProbeCapture.ResolveOutputPath(probe);

            if (!ReferenceCameraReflectionProbeCapture.Validate(
                    camera,
                    probe,
                    outputPath,
                    out var message))
            {
                Debug.LogError($"[固定视角探针烘焙] 对象校验失败：{message}");
                return;
            }

            BakeAndReport(camera, probe, outputPath);
        }

        [MenuItem(MenuPath, true)]
        static bool CanBake()
        {
            return !EditorApplication.isCompiling &&
                   !EditorApplication.isPlayingOrWillChangePlaymode;
        }

        static void BakeAndReport(
            Camera camera,
            ReflectionProbe probe,
            string outputPath)
        {
            try
            {
                ReferenceCameraReflectionProbeCapture.Bake(
                    camera,
                    probe,
                    outputPath);
                Debug.Log($"[固定视角探针烘焙] 成功：{outputPath}");
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                EditorUtility.DisplayDialog(
                    "固定视角探针烘焙失败",
                    exception.Message,
                    "确定");
            }
        }
    }
}
#endif

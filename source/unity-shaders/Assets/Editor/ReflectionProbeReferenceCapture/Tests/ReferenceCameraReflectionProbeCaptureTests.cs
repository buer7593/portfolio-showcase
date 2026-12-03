#if UNITY_EDITOR
using System.IO;
using NUnit.Framework;
using UnityEngine;

namespace SampleProject.EditorTools.ReflectionProbeCapture.Tests
{
    public class ReferenceCameraReflectionProbeCaptureTests
    {
        [TearDown]
        public void TearDown()
        {
            ReferenceCameraReflectionProbeCapture.ResetGlobalState();
        }

        [Test]
        public void Validate_RejectsMissingReferenceCamera()
        {
            var probeObject = new GameObject("Probe");
            try
            {
                var probe = probeObject.AddComponent<ReflectionProbe>();

                Assert.That(
                    ReferenceCameraReflectionProbeCapture.Validate(
                        null,
                        probe,
                        "Assets/TestReflectionProbe.exr",
                        out var message),
                    Is.False);
                Assert.That(message, Does.Contain("参考摄像机"));
            }
            finally
            {
                Object.DestroyImmediate(probeObject);
            }
        }

        [Test]
        public void BuildReferenceMatrices_UsesCameraMatrices()
        {
            var cameraObject = new GameObject("ReferenceCamera");
            var camera = cameraObject.AddComponent<Camera>();
            camera.transform.SetPositionAndRotation(
                new Vector3(1f, 2f, 3f),
                Quaternion.Euler(5f, 15f, 0f));

            try
            {
                ReferenceCameraReflectionProbeCapture.BuildReferenceMatrices(
                    camera,
                    out var worldToView,
                    out var gpuViewProjection);

                Assert.That(worldToView, Is.EqualTo(camera.worldToCameraMatrix));
                Assert.That(gpuViewProjection, Is.Not.EqualTo(Matrix4x4.zero));
            }
            finally
            {
                Object.DestroyImmediate(cameraObject);
            }
        }

        [Test]
        public void Bake_WhenBakeDelegateThrows_RestoresCaptureKeyword()
        {
            var cameraObject = new GameObject("ReferenceCamera");
            var probeObject = new GameObject("Probe");
            var camera = cameraObject.AddComponent<Camera>();
            var probe = probeObject.AddComponent<ReflectionProbe>();
            Shader.DisableKeyword(ReferenceCameraReflectionProbeCapture.CaptureKeyword);

            try
            {
                Assert.Throws<System.InvalidOperationException>(() =>
                    ReferenceCameraReflectionProbeCapture.Bake(
                        camera,
                        probe,
                        "Assets/TestReflectionProbe.exr",
                        (_, __) => throw new System.InvalidOperationException("expected")));

                Assert.That(
                    Shader.IsKeywordEnabled(ReferenceCameraReflectionProbeCapture.CaptureKeyword),
                    Is.False);
            }
            finally
            {
                Object.DestroyImmediate(cameraObject);
                Object.DestroyImmediate(probeObject);
            }
        }

        [Test]
        public void SampleProjectShaderSources_ContainReferenceCameraCaptureIntegration()
        {
            var toonLighting = File.ReadAllText(
                "Assets/Res/Shaders/Xx/Shader/Common/ToonLighting.hlsl");
            var SampleProjectLit = File.ReadAllText(
                "Assets/Res/Shaders/Xxshader/SampleProjectLit/SampleProjectLit.shader");
            var forwardPass = File.ReadAllText(
                "Assets/Res/Shaders/Xxshader/SampleProjectLit/SampleProjectLitForwardPass.hlsl");

            Assert.That(
                toonLighting,
                Does.Contain("XxGetReferenceCameraRimNormalVS"));
            Assert.That(
                SampleProjectLit,
                Does.Contain(ReferenceCameraReflectionProbeCapture.CaptureKeyword));
            Assert.That(
                forwardPass,
                Does.Contain("XxGetReferenceCameraScreenUV"));
        }

        [Test]
        public void BuildDefaultOutputPath_UsesSceneAssetDirectory()
        {
            var probeObject = new GameObject("Probe");
            try
            {
                var probe = probeObject.AddComponent<ReflectionProbe>();
                var path = ReferenceCameraReflectionProbeCapture
                    .BuildDefaultOutputPath(
                        probe,
                        "Assets/Res/ArtEx/ModuleScenes/1221_newClose/" +
                        "NewClose_Frozen_1/NewClose_Frozen_1.unity",
                        _ => true);

                Assert.That(path, Is.EqualTo(
                    "Assets/Res/ArtEx/ModuleScenes/1221_newClose/" +
                    "NewClose_Frozen_1/NewClose_Frozen_1/" +
                    "ReflectionProbe-Probe.exr"));
            }
            finally
            {
                Object.DestroyImmediate(probeObject);
            }
        }

        [Test]
        public void BuildDefaultOutputPath_IncludesTimelineOwnerName()
        {
            var timelineObject = new GameObject("Timeline A");
            var probeObject = new GameObject("Reflection Probe");
            timelineObject.AddComponent<UnityEngine.Playables.PlayableDirector>();
            probeObject.transform.SetParent(timelineObject.transform);

            try
            {
                var probe = probeObject.AddComponent<ReflectionProbe>();
                var path = ReferenceCameraReflectionProbeCapture
                    .BuildDefaultOutputPath(
                        probe,
                        "Assets/Scenes/Frozen/Frozen.unity",
                        _ => true);

                Assert.That(path, Is.EqualTo(
                    "Assets/Scenes/Frozen/Frozen/ReflectionProbe-" +
                    "Timeline_A_Reflection_Probe.exr"));
            }
            finally
            {
                Object.DestroyImmediate(timelineObject);
            }
        }

        [Test]
        public void IsOutputInSceneDirectory_DetectsWrongOutputFolder()
        {
            Assert.That(
                ReferenceCameraReflectionProbeCapture.IsOutputInSceneDirectory(
                    "Assets/Res/Art/Maps/BattleMap/Frozen/" +
                    "ReflectionProbe-Probe.exr",
                    "Assets/Scenes/Frozen/Frozen.unity",
                    _ => true),
                Is.False);
            Assert.That(
                ReferenceCameraReflectionProbeCapture.IsOutputInSceneDirectory(
                    "Assets/Scenes/Frozen/Frozen/ReflectionProbe-Probe.exr",
                    "Assets/Scenes/Frozen/Frozen.unity",
                    _ => true),
                Is.True);
        }

        [Test]
        public void ResolveTargetProbe_ReturnsSelectedSceneProbe()
        {
            var probeObject = new GameObject("Selected Probe");
            try
            {
                var expected = probeObject.AddComponent<ReflectionProbe>();
                var actual = ReferenceCameraReflectionProbeCapture.ResolveTargetProbe(
                    probeObject,
                    "Fallback Probe",
                    out var message);

                Assert.That(actual, Is.SameAs(expected));
                Assert.That(message, Is.Empty);
            }
            finally
            {
                Object.DestroyImmediate(probeObject);
            }
        }

        [Test]
        public void ResolveTargetProbe_RejectsSelectedObjectWithoutProbe()
        {
            var selectedObject = new GameObject("Not A Probe");
            try
            {
                var actual = ReferenceCameraReflectionProbeCapture.ResolveTargetProbe(
                    selectedObject,
                    "Fallback Probe",
                    out var message);

                Assert.That(actual, Is.Null);
                Assert.That(message, Does.Contain("没有 Reflection Probe"));
            }
            finally
            {
                Object.DestroyImmediate(selectedObject);
            }
        }

        [Test]
        public void ShouldStrip_ReturnsTrueOnlyForCaptureKeyword()
        {
            Assert.That(
                ReferenceCameraReflectionProbeShaderStripper.ShouldStrip(
                    new[] { ReferenceCameraReflectionProbeCapture.CaptureKeyword }),
                Is.True);
            Assert.That(
                ReferenceCameraReflectionProbeShaderStripper.ShouldStrip(
                    new[] { "_NORMALMAP" }),
                Is.False);
        }

        [Test]
        public void ShouldStripForBuild_KeepsCaptureVariantInEditor()
        {
            var keywords = new[]
            {
                ReferenceCameraReflectionProbeCapture.CaptureKeyword
            };

            Assert.That(
                ReferenceCameraReflectionProbeShaderStripper.ShouldStripForBuild(
                    false,
                    keywords),
                Is.False);
            Assert.That(
                ReferenceCameraReflectionProbeShaderStripper.ShouldStripForBuild(
                    true,
                    keywords),
                Is.True);
        }

        [Test]
        public void FindActiveSceneComponent_ReturnsNamedComponent()
        {
            var cameraObject = new GameObject("CaptureReferenceCameraTest");
            var expected = cameraObject.AddComponent<Camera>();
            try
            {
                var actual = ReferenceCameraReflectionProbeCapture
                    .FindActiveSceneComponent<Camera>(cameraObject.name);
                Assert.That(actual, Is.SameAs(expected));
            }
            finally
            {
                Object.DestroyImmediate(cameraObject);
            }
        }
    }
}
#endif

using System.Linq;
using System.Reflection;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainUndoTests
    {
        [Test]
        public void Window_HasExpectedMenuEntry()
        {
            MethodInfo open = typeof(MeshTerrainSculptWindow).GetMethod("Open", BindingFlags.Static | BindingFlags.Public);
            MenuItem attribute = open.GetCustomAttributes(typeof(MenuItem), false).Cast<MenuItem>().Single();
            Assert.That(attribute.menuItem, Is.EqualTo("Tools/Xx工具箱/Mesh地形雕刻工具"));
        }

        [Test]
        public void CommitStroke_UndoAndRedoRestoreSessionAndHeight()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            session.Canvas = new MeshTerrainCanvasSettings { Width = 16f, Length = 16f, Resolution = 129 };
            session.BaseHeights = new float[129 * 129];
            var stroke = new MeshTerrainStroke { Kind = MeshTerrainBrushKind.Raise, Radius = 2f, Strength = 1f };
            stroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition = Vector3.zero, Pressure = 1f });
            try
            {
                MeshTerrainSceneTool.CommitStroke(session, stroke);
                Assert.That(session.Strokes, Has.Count.EqualTo(1));
                Assert.That(MeshTerrainSessionRebuilder.TryRebuild(session, out float[] raised, out _), Is.True);
                Assert.That(raised[64 * 129 + 64], Is.GreaterThan(0f));

                Undo.PerformUndo();
                Assert.That(session.Strokes, Is.Empty);
                Undo.PerformRedo();
                Assert.That(session.Strokes, Has.Count.EqualTo(1));
            }
            finally
            {
                Object.DestroyImmediate(session);
            }
        }

        [Test]
        public void Preview_IsNotSavedAndCanBeDestroyed()
        {
            var owner = new MeshTerrainPreviewOwner();
            GameObject preview = owner.Create("Preview");
            Assert.That((preview.hideFlags & HideFlags.DontSaveInEditor) != 0, Is.True);
            owner.Dispose();
            Assert.That(preview == null, Is.True);
        }

        [Test]
        public void Preview_ShowAssignsSelectedMaterialAndReusesTheObject()
        {
            var owner = new MeshTerrainPreviewOwner();
            Mesh firstMesh = MeshTerrainGridBuilder.Build(4f, 4f, 129);
            Mesh secondMesh = MeshTerrainGridBuilder.Build(8f, 8f, 129);
            Material material = new Material(Shader.Find("Hidden/Internal-Colored"));
            try
            {
                MethodInfo show = typeof(MeshTerrainPreviewOwner).GetMethod("Show", BindingFlags.Instance | BindingFlags.Public);
                Assert.That(show, Is.Not.Null, "Preview owner must expose a material-aware reusable Show API.");

                GameObject first = (GameObject)show.Invoke(owner, new object[] { "Preview", firstMesh, material });
                GameObject second = (GameObject)show.Invoke(owner, new object[] { "Preview", secondMesh, material });

                Assert.That(second, Is.SameAs(first));
                Assert.That(second.GetComponent<MeshFilter>().sharedMesh, Is.SameAs(secondMesh));
                Assert.That(second.GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(material));
            }
            finally
            {
                owner.Dispose();
                Object.DestroyImmediate(firstMesh);
                Object.DestroyImmediate(secondMesh);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void SceneTool_DropsDragSamplesThatAreTooCloseTogether()
        {
            var tool = new MeshTerrainSceneTool();
            var stroke = new MeshTerrainStroke { Kind = MeshTerrainBrushKind.Raise, Radius = 10f, Strength = 1f };

            tool.Begin(stroke, Vector3.zero);
            for (int i = 0; i < 20; i++) tool.Add(new Vector3(0.01f * i, 0f, 0f));
            tool.Add(new Vector3(2f, 0f, 0f));

            Assert.That(tool.CurrentStroke.Samples, Has.Count.EqualTo(2));
        }

        [Test]
        public void Window_RefreshPreviewReusesTheWorkingMesh()
        {
            MeshTerrainSculptSession session = CreateSession();
            MeshTerrainSculptWindow window = ScriptableObject.CreateInstance<MeshTerrainSculptWindow>();
            try
            {
                SetSession(window, session);
                InvokeWindow(window, "CreatePreview");
                Mesh original = session.WorkingPreviewMesh;

                MeshTerrainSceneTool.CommitStroke(session, CreateRaiseStroke());
                InvokeWindow(window, "RefreshPreview");

                Assert.That(session.WorkingPreviewMesh, Is.SameAs(original));
                Assert.That(CentreHeight(session.WorkingPreviewMesh), Is.GreaterThan(0f));
            }
            finally
            {
                DestroyWindowAndSession(window, session);
            }
        }

        [Test]
        public void Window_UndoRefreshesTheVisibleMesh()
        {
            Undo.ClearAll();
            MeshTerrainSculptSession session = CreateSession();
            MeshTerrainSculptWindow window = ScriptableObject.CreateInstance<MeshTerrainSculptWindow>();
            try
            {
                SetSession(window, session);
                InvokeWindow(window, "CreatePreview");
                MeshTerrainSceneTool.CommitStroke(session, CreateRaiseStroke());
                InvokeWindow(window, "RefreshPreview");
                Assert.That(CentreHeight(session.WorkingPreviewMesh), Is.GreaterThan(0f));

                Undo.PerformUndo();

                Assert.That(session.Strokes, Is.Empty);
                Assert.That(CentreHeight(session.WorkingPreviewMesh), Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Undo.ClearAll();
                DestroyWindowAndSession(window, session);
            }
        }

        [Test]
        public void SrpPreviewShader_HasNoCompileErrors()
        {
            Shader shader = Shader.Find("XxTools/MeshTerrainBlendSRP");
            Assert.That(shader, Is.Not.Null);
            Assert.That(ShaderUtil.ShaderHasError(shader), Is.False);
        }

        [Test]
        public void CliffEditor_UndoAndFailureKeepThePreviousResult()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            var editor = new MeshTerrainCliffEditor(session);
            Mesh previous = MeshTerrainGridBuilder.Build(1f, 1f, 129);
            try
            {
                editor.AddPoint(Vector3.zero);
                editor.AddPoint(new Vector3(5f, 8f, 0f));
                Assert.That(session.Cliffs, Has.Count.EqualTo(1));
                Assert.That(session.Cliffs[0].ControlPoints, Has.Count.EqualTo(2));
                Undo.PerformUndo();
                Assert.That(session.Cliffs[0].ControlPoints, Has.Count.EqualTo(1));
                Undo.PerformRedo();
                Assert.That(session.Cliffs[0].ControlPoints, Has.Count.EqualTo(2));

                editor.WorkingCliff = previous;
                session.Cliffs[0].SampleSpacing = 0f;
                Assert.That(editor.TryConfirm(out string error), Is.False);
                Assert.That(error, Is.Not.Empty);
                Assert.That(editor.WorkingCliff, Is.SameAs(previous));
                Assert.That(session.Cliffs[0].ControlPoints, Has.Count.EqualTo(2));
            }
            finally
            {
                Object.DestroyImmediate(previous);
                Object.DestroyImmediate(session);
            }
        }

        private static MeshTerrainSculptSession CreateSession()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            session.Canvas = new MeshTerrainCanvasSettings { Width = 16f, Length = 16f, Resolution = 129 };
            session.BaseHeights = new float[129 * 129];
            return session;
        }

        private static MeshTerrainStroke CreateRaiseStroke()
        {
            var stroke = new MeshTerrainStroke { Kind = MeshTerrainBrushKind.Raise, Radius = 2f, Strength = 1f };
            stroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition = Vector3.zero, Pressure = 1f });
            return stroke;
        }

        private static void SetSession(MeshTerrainSculptWindow window, MeshTerrainSculptSession session)
        {
            typeof(MeshTerrainSculptWindow).GetField("session", BindingFlags.Instance | BindingFlags.NonPublic).SetValue(window, session);
        }

        private static void InvokeWindow(MeshTerrainSculptWindow window, string method)
        {
            typeof(MeshTerrainSculptWindow).GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic).Invoke(window, null);
        }

        private static float CentreHeight(Mesh mesh)
        {
            return mesh.vertices[64 * 129 + 64].y;
        }

        private static void DestroyWindowAndSession(MeshTerrainSculptWindow window, MeshTerrainSculptSession session)
        {
            Mesh mesh = session == null ? null : session.WorkingPreviewMesh;
            if (window != null) Object.DestroyImmediate(window);
            if (mesh != null && !AssetDatabase.Contains(mesh)) Object.DestroyImmediate(mesh);
            if (session != null) Object.DestroyImmediate(session);
        }
    }
}

using System;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainWorkflowTests
    {
        [TearDown]
        public void TearDown() { AssetDatabase.DeleteAsset("Assets/Res/Art/Maps/BattleMap/WorkflowTest"); }

        [Test]
        public void BuildAndSave_ConnectsSculptCliffMaterialAndVersioning()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            session.Canvas = new MeshTerrainCanvasSettings { Width=32f, Length=32f, Resolution=129, SeaLevel=-1f };
            session.BaseHeights = new float[129*129];
            AddStroke(session, MeshTerrainBrushKind.CoastTransition, 12f, 1f, 4f);
            AddStroke(session, MeshTerrainBrushKind.Hill, 8f, 0.7f, 6f);
            AddStroke(session, MeshTerrainBrushKind.Smooth, 5f, 0.5f, 0f);
            var cliff = new MeshTerrainCliffPath { SampleSpacing=2f };
            cliff.ControlPoints.Add(new Vector3(-5f,6f,0f)); cliff.ControlPoints.Add(new Vector3(5f,6f,0f)); session.Cliffs.Add(cliff);
            MeshTerrainWorkflowResult result = MeshTerrainWorkflow.Build(session);
            try
            {
                Assert.That(result.Success, Is.True, result.Error);
                foreach(float height in result.Heights) Assert.That(float.IsNaN(height)||float.IsInfinity(height),Is.False);
                Assert.That(result.Ground.vertexCount,Is.EqualTo(129*129));
                Assert.That(result.Cliff.triangles.Length,Is.GreaterThan(0));
                Assert.That(result.ControlMap.width,Is.EqualTo(129));

                Shader shader=Shader.Find("XxTools/MeshTerrainBlendBuiltIn"); Assert.That(shader,Is.Not.Null);
                var material=new Material(shader);
                var request=new MeshTerrainSaveRequest{ScenePath="Assets/Scenes/WorkflowTest.unity",Timestamp=new DateTime(2026,8,13,13,0,0),Ground=result.Ground,Cliff=result.Cliff,ControlMap=result.ControlMap,Material=material,Session=session};
                MeshTerrainSaveResult first=MeshTerrainVersionSaver.Save(request); MeshTerrainSaveResult second=MeshTerrainVersionSaver.Save(request);
                Assert.That(first.Success,Is.True,first.Error); Assert.That(second.Success,Is.True,second.Error);
                Assert.That(first.VersionFolder,Is.EqualTo("Assets/Res/Art/Maps/BattleMap/WorkflowTest/TerrainGenerated/20260813_130000_v001"));
                Assert.That(second.VersionFolder,Does.EndWith("_v002"));
                UnityEngine.Object.DestroyImmediate(material);
            }
            finally
            {
                result.Dispose(); UnityEngine.Object.DestroyImmediate(session);
            }
        }

        [Test]
        public void Build_513HillAndSmoothCompletesWithUInt32Mesh()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            session.Canvas = new MeshTerrainCanvasSettings { Width=128f, Length=128f, Resolution=513 };
            session.BaseHeights = new float[513*513];
            AddStroke(session,MeshTerrainBrushKind.Hill,40f,0.8f,12f);
            AddStroke(session,MeshTerrainBrushKind.Smooth,30f,0.5f,0f);
            MeshTerrainWorkflowResult result=MeshTerrainWorkflow.Build(session);
            try
            {
                Assert.That(result.Success,Is.True,result.Error);
                Assert.That(result.Ground.vertexCount,Is.EqualTo(513*513));
                Assert.That(result.Ground.indexFormat,Is.EqualTo(UnityEngine.Rendering.IndexFormat.UInt32));
            }
            finally { result.Dispose(); UnityEngine.Object.DestroyImmediate(session); }
        }

        private static void AddStroke(MeshTerrainSculptSession session, MeshTerrainBrushKind kind, float radius, float strength, float target)
        {
            var stroke=new MeshTerrainStroke{Kind=kind,Radius=radius,Strength=strength,TargetHeight=target,CoastDirection=Vector2.right,NoiseSeed=17};
            stroke.Samples.Add(new MeshTerrainStrokeSample{LocalPosition=Vector3.zero,Pressure=1f}); session.Strokes.Add(stroke);
        }
    }
}

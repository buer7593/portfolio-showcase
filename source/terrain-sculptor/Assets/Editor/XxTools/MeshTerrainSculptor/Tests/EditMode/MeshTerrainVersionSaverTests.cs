using System;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainVersionSaverTests
    {
        private const string Root = "Assets/Res/Art/Maps/BattleMap/Task6Test/TerrainGenerated";

        [TearDown]
        public void TearDown()
        {
            AssetDatabase.DeleteAsset("Assets/Res/Art/Maps/BattleMap/Task6Test");
        }

        [Test]
        public void Save_CreatesRequiredAssetsAndNeverOverwrites()
        {
            MeshTerrainSaveRequest request = CreateRequest(new DateTime(2026, 8, 13, 11, 0, 0));
            MeshTerrainSaveResult first = MeshTerrainVersionSaver.Save(request);
            MeshTerrainSaveResult second = MeshTerrainVersionSaver.Save(request);
            try
            {
                Assert.That(first.Success, Is.True, first.Error);
                Assert.That(second.Success, Is.True, second.Error);
                Assert.That(second.VersionFolder, Is.Not.EqualTo(first.VersionFolder));
                foreach (string name in new[] { "Ground.asset", "Cliff.asset", "ControlMap.asset", "Material.mat", "Session.asset" })
                    Assert.That(AssetDatabase.LoadMainAssetAtPath(first.VersionFolder + "/" + name), Is.Not.Null, name);
            }
            finally
            {
                DestroyRequest(request);
            }
        }

        [Test]
        public void Save_InjectedFailureDeletesOnlyCandidateAndPreservesOldVersion()
        {
            MeshTerrainSaveRequest request = CreateRequest(new DateTime(2026, 8, 13, 12, 0, 0));
            MeshTerrainSaveResult oldVersion = MeshTerrainVersionSaver.Save(request);
            request.BeforeFinalize = () => throw new InvalidOperationException("injected");
            MeshTerrainSaveResult failed = MeshTerrainVersionSaver.Save(request);
            try
            {
                Assert.That(oldVersion.Success, Is.True, oldVersion.Error);
                Assert.That(failed.Success, Is.False);
                Assert.That(AssetDatabase.IsValidFolder(oldVersion.VersionFolder), Is.True);
                Assert.That(AssetDatabase.IsValidFolder(Root + "/20260813_120000_v002"), Is.False);
            }
            finally
            {
                DestroyRequest(request);
            }
        }

        private static MeshTerrainSaveRequest CreateRequest(DateTime timestamp)
        {
            Shader shader = Shader.Find("Unlit/Color");
            return new MeshTerrainSaveRequest
            {
                ScenePath = "Assets/Scenes/Task6Test.unity",
                Timestamp = timestamp,
                Ground = MeshTerrainGridBuilder.Build(2f, 2f, 129),
                Cliff = MeshTerrainGridBuilder.Build(1f, 1f, 129),
                ControlMap = new Texture2D(1, 1, TextureFormat.RGBA32, false),
                Material = new Material(shader),
                Session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>()
            };
        }

        private static void DestroyRequest(MeshTerrainSaveRequest request)
        {
            UnityEngine.Object.DestroyImmediate(request.Ground);
            UnityEngine.Object.DestroyImmediate(request.Cliff);
            UnityEngine.Object.DestroyImmediate(request.ControlMap);
            UnityEngine.Object.DestroyImmediate(request.Material);
            UnityEngine.Object.DestroyImmediate(request.Session);
        }
    }
}

using System;
using NUnit.Framework;
using UnityEngine;
using UnityEditor;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class MeshLatticeEditorTests
    {
        [Test]
        public void WorkObjectUsesRealTemporaryMesh()
        {
            var data = new CombinedMeshData { Positions = new[] { Vector3.zero, Vector3.right, Vector3.up } };
            data.SubMeshes.Add(new[] { 0, 1, 2 });
            using (var owner = MeshLatticeWorkObjectOwner.Create(data, Array.Empty<Material>()))
            {
                Assert.That(owner.GameObject.GetComponent<MeshFilter>().sharedMesh.vertexCount, Is.EqualTo(3));
                Assert.That((owner.GameObject.hideFlags & HideFlags.DontSaveInEditor) != 0, Is.True);
            }
        }

        [Test]
        public void OutputPathUsesBattleMapSceneAndIncrementsVersion()
        {
            var time = new DateTime(2026, 8, 14, 15, 0, 0);
            var first = MeshLatticeOutputPath.Build("TestScene", "Island", time, _ => false);
            var second = MeshLatticeOutputPath.Build("TestScene", "Island", time, p => p == first);
            Assert.That(first, Does.StartWith("Assets/Res/Art/Maps/BattleMap/TestScene/MeshDeformerGenerated/"));
            Assert.That(first, Does.EndWith("_v001"));
            Assert.That(second, Does.EndWith("_v002"));
        }

        [Test]
        public void EditorWindowAndFbxAdapterAreAvailable()
        {
            var window = EditorWindow.CreateInstance<MeshLatticeSculptWindow>();
            Assert.That(window, Is.Not.Null);
            Assert.That(UnityFbxExporterAdapter.IsAvailable, Is.True);
            UnityEngine.Object.DestroyImmediate(window);
        }
    }
}

using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class MeshSourceAndCombineTests
    {
        [Test]
        public void CollectEmptySelectionFailsWithoutSnapshots()
        {
            var result = MeshSourceCollector.Collect(System.Array.Empty<GameObject>());
            Assert.That(result.Success, Is.False);
            Assert.That(result.Snapshots, Is.Empty);
        }

        [Test]
        public void CollectUsesEditorSnapshotForNonReadableMesh()
        {
            var root = MeshTestFactory.CreateTriangle("NonReadable", Vector3.zero, Vector3.one);
            try
            {
                var sourceMesh = root.GetComponent<MeshFilter>().sharedMesh;
                sourceMesh.UploadMeshData(true);
                Assert.That(sourceMesh.isReadable, Is.False);

                var result = MeshSourceCollector.Collect(new[] { root });

                Assert.That(result.Success, Is.True, result.Error);
                Assert.That(result.Snapshots, Has.Count.EqualTo(1));
                Assert.That(result.Snapshots[0].Vertices, Has.Length.EqualTo(3));
                Assert.That(result.Snapshots[0].SubMeshes[0], Is.EqualTo(new[] { 0, 1, 2 }));
                Assert.That(sourceMesh.isReadable, Is.False);
            }
            finally
            {
                Object.DestroyImmediate(root);
            }
        }

        [Test]
        public void CombineAppliesWorldTransformsAndKeepsSeparateSubMeshes()
        {
            var a = MeshTestFactory.CreateTriangle("A", Vector3.zero, Vector3.one);
            var b = MeshTestFactory.CreateTriangle("B", Vector3.right * 2f, new Vector3(-1f, 1f, 1f));
            var collected = MeshSourceCollector.Collect(new[] { a, b });
            var combined = MeshCombiner.Combine(collected.Snapshots);
            Assert.That(combined.MeshData.Positions, Has.Length.EqualTo(6));
            Assert.That(combined.MeshData.SubMeshes, Has.Count.EqualTo(2));
            Assert.That(combined.MeshData.TriangleNormal(1).z, Is.GreaterThan(0f));
            Object.DestroyImmediate(a);
            Object.DestroyImmediate(b);
        }
    }
}

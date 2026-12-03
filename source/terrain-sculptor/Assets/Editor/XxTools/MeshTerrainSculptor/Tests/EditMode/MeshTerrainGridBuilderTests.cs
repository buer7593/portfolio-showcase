using System;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.TestTools.Utils;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainGridBuilderTests
    {
        [TestCase(129)]
        [TestCase(257)]
        [TestCase(513)]
        public void Build_CreatesCenteredRegularGrid(int resolution)
        {
            Mesh mesh = null;
            try
            {
                mesh = MeshTerrainGridBuilder.Build(10f, 20f, resolution);

                Assert.That(mesh.vertexCount, Is.EqualTo(resolution * resolution));
                Assert.That(mesh.triangles.Length, Is.EqualTo((resolution - 1) * (resolution - 1) * 6));
                Assert.That(mesh.bounds.center, Is.EqualTo(Vector3.zero).Using(Vector3ComparerWithEqualsOperator.Instance));
                Assert.That(mesh.bounds.size, Is.EqualTo(new Vector3(10f, 0f, 20f)).Using(Vector3ComparerWithEqualsOperator.Instance));
                Assert.That(mesh.uv[0], Is.EqualTo(Vector2.zero).Using(Vector2ComparerWithEqualsOperator.Instance));
                Assert.That(mesh.uv[mesh.vertexCount - 1], Is.EqualTo(Vector2.one).Using(Vector2ComparerWithEqualsOperator.Instance));

                foreach (Vector3 normal in mesh.normals)
                    Assert.That(normal, Is.EqualTo(Vector3.up).Using(Vector3ComparerWithEqualsOperator.Instance));

                foreach (int index in mesh.triangles)
                    Assert.That(index, Is.InRange(0, mesh.vertexCount - 1));

                Assert.That(mesh.indexFormat, Is.EqualTo(resolution >= 257 ? IndexFormat.UInt32 : IndexFormat.UInt16));
            }
            finally
            {
                if (mesh != null)
                    UnityEngine.Object.DestroyImmediate(mesh);
            }
        }

        [TestCase(0f, 10f, 129)]
        [TestCase(10f, -1f, 129)]
        [TestCase(10f, 10f, 128)]
        public void Build_RejectsInvalidSettings(float width, float length, int resolution)
        {
            Assert.Throws<ArgumentOutOfRangeException>(() => MeshTerrainGridBuilder.Build(width, length, resolution));
        }
    }
}

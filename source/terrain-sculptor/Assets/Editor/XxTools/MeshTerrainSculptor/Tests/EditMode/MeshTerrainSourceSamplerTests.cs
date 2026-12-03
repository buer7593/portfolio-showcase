using System;
using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainSourceSamplerTests
    {
        [Test]
        public void Resample_CoveringSlope_InterpolatesHeightsAndPreservesSource()
        {
            Mesh source = CreateSlope();
            Mesh output = null;
            try
            {
                Vector3[] originalVertices = (Vector3[])source.vertices.Clone();
                int[] originalTriangles = (int[])source.triangles.Clone();

                MeshTerrainResampleResult result = MeshTerrainSourceSampler.Resample(
                    source, Matrix4x4.identity, 10f, 10f, 129);
                output = result.Mesh;

                Assert.That(result.Success, Is.True, result.Error);
                Assert.That(result.Error, Is.Empty);
                Assert.That(output, Is.Not.Null);
                Assert.That(output.vertexCount, Is.EqualTo(129 * 129));
                Assert.That(output.vertices[0].y, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(output.vertices[128].y, Is.EqualTo(5f).Within(0.0001f));
                Assert.That(output.vertices[128 * 129].y, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(output.vertices[output.vertexCount - 1].y, Is.EqualTo(5f).Within(0.0001f));
                CollectionAssert.AreEqual(originalVertices, source.vertices);
                CollectionAssert.AreEqual(originalTriangles, source.triangles);
            }
            finally
            {
                if (output != null)
                    UnityEngine.Object.DestroyImmediate(output);
                UnityEngine.Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void Resample_RejectsInvalidInputsWithoutThrowing()
        {
            AssertFailure(() => MeshTerrainSourceSampler.Resample(null, Matrix4x4.identity, 10f, 10f, 129));

            Mesh empty = new Mesh();
            Mesh degenerate = new Mesh();
            Mesh unreadable = CreateSlope();
            try
            {
                AssertFailure(() => MeshTerrainSourceSampler.Resample(empty, Matrix4x4.identity, 10f, 10f, 129));

                degenerate.vertices = new[]
                {
                    new Vector3(-5f, 0f, 0f), new Vector3(0f, 1f, 0f), new Vector3(5f, 2f, 0f)
                };
                degenerate.triangles = new[] { 0, 1, 2 };
                AssertFailure(() => MeshTerrainSourceSampler.Resample(degenerate, Matrix4x4.identity, 10f, 10f, 129));

                unreadable.UploadMeshData(true);
                Assert.That(unreadable.isReadable, Is.False);
                AssertFailure(() => MeshTerrainSourceSampler.Resample(unreadable, Matrix4x4.identity, 10f, 10f, 129));

                AssertFailure(() => MeshTerrainSourceSampler.Resample(empty, Matrix4x4.identity, 0f, 10f, 129));
                AssertFailure(() => MeshTerrainSourceSampler.Resample(empty, Matrix4x4.identity, 10f, 10f, 128));
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(empty);
                UnityEngine.Object.DestroyImmediate(degenerate);
                UnityEngine.Object.DestroyImmediate(unreadable);
            }
        }

        [Test]
        public void Resample_WhenAnyGridPointIsUncovered_ReturnsNoPartialMesh()
        {
            Mesh source = CreateSlope();
            try
            {
                MeshTerrainResampleResult result = MeshTerrainSourceSampler.Resample(
                    source, Matrix4x4.identity, 20f, 20f, 129);

                Assert.That(result.Success, Is.False);
                Assert.That(result.Error, Is.Not.Empty);
                Assert.That(result.Mesh, Is.Null);
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(source);
            }
        }

        private static void AssertFailure(Func<MeshTerrainResampleResult> operation)
        {
            MeshTerrainResampleResult result = null;
            Assert.DoesNotThrow(() => result = operation());
            Assert.That(result, Is.Not.Null);
            Assert.That(result.Success, Is.False);
            Assert.That(result.Error, Is.Not.Empty);
            Assert.That(result.Mesh, Is.Null);
        }

        private static Mesh CreateSlope()
        {
            Mesh mesh = new Mesh();
            mesh.vertices = new[]
            {
                new Vector3(-5f, 0f, -5f),
                new Vector3(5f, 5f, -5f),
                new Vector3(-5f, 0f, 5f),
                new Vector3(5f, 5f, 5f)
            };
            mesh.uv = new[] { Vector2.zero, Vector2.right, Vector2.up, Vector2.one };
            mesh.normals = new[] { new Vector3(-0.4472136f, 0.8944272f, 0f), new Vector3(-0.4472136f, 0.8944272f, 0f), new Vector3(-0.4472136f, 0.8944272f, 0f), new Vector3(-0.4472136f, 0.8944272f, 0f) };
            mesh.triangles = new[] { 0, 2, 1, 1, 2, 3 };
            return mesh;
        }
    }
}

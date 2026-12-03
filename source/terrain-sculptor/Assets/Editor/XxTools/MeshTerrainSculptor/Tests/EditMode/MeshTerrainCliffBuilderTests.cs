using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainCliffBuilderTests
    {
        [Test]
        public void Build_RequiresTwoDistinctControlPoints()
        {
            var path = new MeshTerrainCliffPath();
            path.ControlPoints.Add(Vector3.zero);

            MeshTerrainCliffBuildResult result = MeshTerrainCliffBuilder.Build(path, 0f);

            Assert.That(result.Success, Is.False);
            Assert.That(result.Error, Is.Not.Empty);
            Assert.That(result.Mesh, Is.Null);
        }

        [Test]
        public void Build_FiltersRepeatedPointsAndSamplesStraightLineEvenly()
        {
            var path = CreatePath(false, 0f);
            path.ControlPoints.Insert(1, path.ControlPoints[0]);

            MeshTerrainCliffBuildResult result = MeshTerrainCliffBuilder.Build(path, 0f);
            try
            {
                Assert.That(result.Success, Is.True, result.Error);
                Assert.That(result.PlateauEdge.Length, Is.EqualTo(6));
                for (int i = 1; i < result.PlateauEdge.Length; i++)
                    Assert.That(Vector3.Distance(result.PlateauEdge[i - 1], result.PlateauEdge[i]), Is.EqualTo(2f).Within(0.001f));
            }
            finally
            {
                if (result.Mesh != null) Object.DestroyImmediate(result.Mesh);
            }
        }

        [Test]
        public void Build_CreatesTopAndSeaLevelRowsWithArcLengthUv()
        {
            MeshTerrainCliffBuildResult result = MeshTerrainCliffBuilder.Build(CreatePath(false, 0f), -3f);
            try
            {
                Assert.That(result.Success, Is.True, result.Error);
                Assert.That(result.Mesh.vertexCount, Is.EqualTo(result.PlateauEdge.Length * 2));
                Vector3[] vertices = result.Mesh.vertices;
                Vector2[] uv = result.Mesh.uv;
                for (int i = 0; i < result.PlateauEdge.Length; i++)
                {
                    Assert.That(vertices[i * 2], Is.EqualTo(result.PlateauEdge[i]));
                    Assert.That(vertices[i * 2 + 1].y, Is.EqualTo(-3f).Within(0.0001f));
                    Assert.That(uv[i * 2].y, Is.EqualTo(0f));
                    Assert.That(uv[i * 2 + 1].y, Is.EqualTo(1f));
                    if (i > 0) Assert.That(uv[i * 2].x, Is.GreaterThan(uv[(i - 1) * 2].x));
                }
                Assert.That(result.Mesh.triangles.Length, Is.EqualTo((result.PlateauEdge.Length - 1) * 6));
            }
            finally
            {
                if (result.Mesh != null) Object.DestroyImmediate(result.Mesh);
            }
        }

        [Test]
        public void Build_FlipSeaSideReversesSideNormals()
        {
            MeshTerrainCliffBuildResult normal = MeshTerrainCliffBuilder.Build(CreatePath(false, 0f), 0f);
            MeshTerrainCliffBuildResult flipped = MeshTerrainCliffBuilder.Build(CreatePath(true, 0f), 0f);
            try
            {
                Assert.That(normal.Success, Is.True, normal.Error);
                Assert.That(flipped.Success, Is.True, flipped.Error);
                Assert.That(Vector3.Dot(normal.Mesh.normals[2], flipped.Mesh.normals[2]), Is.LessThan(-0.99f));
            }
            finally
            {
                if (normal.Mesh != null) Object.DestroyImmediate(normal.Mesh);
                if (flipped.Mesh != null) Object.DestroyImmediate(flipped.Mesh);
            }
        }

        [Test]
        public void Build_NoiseIsDeterministicAndKeepsTopSeamFixed()
        {
            MeshTerrainCliffPath path = CreatePath(false, 0.5f);
            MeshTerrainCliffBuildResult first = MeshTerrainCliffBuilder.Build(path, 0f);
            MeshTerrainCliffBuildResult second = MeshTerrainCliffBuilder.Build(path, 0f);
            try
            {
                Assert.That(first.Success, Is.True, first.Error);
                Assert.That(second.Success, Is.True, second.Error);
                CollectionAssert.AreEqual(first.Mesh.vertices, second.Mesh.vertices);
                for (int i = 0; i < first.PlateauEdge.Length; i++)
                    Assert.That(first.Mesh.vertices[i * 2], Is.EqualTo(first.PlateauEdge[i]));
            }
            finally
            {
                if (first.Mesh != null) Object.DestroyImmediate(first.Mesh);
                if (second.Mesh != null) Object.DestroyImmediate(second.Mesh);
            }
        }

        private static MeshTerrainCliffPath CreatePath(bool flip, float noise)
        {
            var path = new MeshTerrainCliffPath
            {
                SampleSpacing = 2f,
                SideNoise = noise,
                FlipSeaSide = flip
            };
            path.ControlPoints.Add(new Vector3(0f, 8f, 0f));
            path.ControlPoints.Add(new Vector3(10f, 8f, 0f));
            return path;
        }
    }
}

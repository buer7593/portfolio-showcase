using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class SurfaceBrushEvaluatorTests
    {
        private static readonly Vector3[] Positions = { new Vector3(-1, 0, 0), Vector3.zero, new Vector3(1, 0, 0) };
        private static readonly Vector3[] Normals = { Vector3.up, Vector3.up, Vector3.up };
        private static readonly int[] Triangles = { 0, 1, 2 };

        [Test]
        public void InflateAndDeflateMoveAlongSurfaceNormals()
        {
            var inflate = SurfaceBrushEvaluator.Apply(Positions, Positions, Normals, Triangles, BrushStroke.Single(SurfaceBrushKind.Inflate, Vector3.zero, 0.5f, 1f));
            var deflate = SurfaceBrushEvaluator.Apply(Positions, Positions, Normals, Triangles, BrushStroke.Single(SurfaceBrushKind.Deflate, Vector3.zero, 0.5f, 1f));
            Assert.That(inflate[1].y, Is.GreaterThan(0f));
            Assert.That(deflate[1].y, Is.LessThan(0f));
            Assert.That(inflate[0], Is.EqualTo(Positions[0]));
        }

        [Test]
        public void RestoreReturnsToFfdBaseline()
        {
            var current = new[] { Positions[0], Vector3.up * 2f, Positions[2] };
            var baseline = new[] { Positions[0], Vector3.up, Positions[2] };
            var output = SurfaceBrushEvaluator.Apply(current, baseline, Normals, Triangles, BrushStroke.Single(SurfaceBrushKind.Restore, Vector3.up * 2f, 0.5f, 1f));
            Assert.That(output[1], Is.EqualTo(Vector3.up));
        }

        [Test]
        public void SmoothMovesVertexTowardNeighborAverage()
        {
            var current = new[] { Vector3.zero, Vector3.up * 3f, Vector3.right * 2f };
            var output = SurfaceBrushEvaluator.Apply(current, current, Normals, Triangles, BrushStroke.Single(SurfaceBrushKind.Smooth, Vector3.up * 3f, 1f, 1f));
            Assert.That(output[1].y, Is.LessThan(3f));
        }
    }
}

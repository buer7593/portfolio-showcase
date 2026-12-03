using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class MeshDeformationPipelineTests
    {
        [Test]
        public void RebuildAppliesFfdBeforeRecordedBrushes()
        {
            var session = ScriptableObject.CreateInstance<MeshLatticeSession>();
            session.SourcePositions = new[] { Vector3.zero };
            session.Normals = new[] { Vector3.up };
            session.Triangles = System.Array.Empty<int>();
            session.Lattice = FfdLattice.Create(new Bounds(Vector3.zero, Vector3.one * 2f), new LatticeResolution(2, 2, 2));
            for (var i = 0; i < session.Lattice.ControlPoints.Length; i++) session.Lattice.ControlPoints[i] += Vector3.up;
            session.Strokes.Add(BrushStroke.Single(SurfaceBrushKind.Inflate, Vector3.up, 0.5f, 1f));
            var result = MeshDeformationPipeline.Rebuild(session);
            Assert.That(result[0].y, Is.EqualTo(2f).Within(0.0001f));
            Object.DestroyImmediate(session);
        }
    }
}

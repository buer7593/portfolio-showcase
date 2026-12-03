using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class FfdEvaluatorTests
    {
        [Test]
        public void LatticeResolutionRejectsAxisOutsideTwoToEight()
        {
            Assert.That(new LatticeResolution(2, 4, 8).IsValid, Is.True);
            Assert.That(new LatticeResolution(1, 4, 8).IsValid, Is.False);
            Assert.That(new LatticeResolution(2, 9, 8).IsValid, Is.False);
        }

        [Test]
        public void IdentityLatticeReturnsSourceVertices()
        {
            var source = new[] { new Vector3(-1f, 0f, 0.5f), new Vector3(1f, 0.5f, -0.5f) };
            var lattice = FfdLattice.Create(new Bounds(Vector3.zero, new Vector3(2f, 2f, 2f)), new LatticeResolution(3, 3, 3));
            var output = FfdEvaluator.Evaluate(source, lattice, FfdWeightCache.Build(source, lattice));
            Assert.That(Vector3.Distance(source[0], output[0]), Is.LessThan(0.00001f));
            Assert.That(Vector3.Distance(source[1], output[1]), Is.LessThan(0.00001f));
        }

        [Test]
        public void MovingEveryControlPointTranslatesEveryVertex()
        {
            var source = new[] { Vector3.zero, new Vector3(0.5f, 0.2f, -0.5f) };
            var lattice = FfdLattice.Create(new Bounds(Vector3.zero, Vector3.one * 2f), new LatticeResolution(2, 2, 2));
            for (var i = 0; i < lattice.ControlPoints.Length; i++) lattice.ControlPoints[i] += Vector3.up * 3f;
            var output = FfdEvaluator.Evaluate(source, lattice, FfdWeightCache.Build(source, lattice));
            Assert.That(Vector3.Distance(source[0] + Vector3.up * 3f, output[0]), Is.LessThan(0.00001f));
            Assert.That(Vector3.Distance(source[1] + Vector3.up * 3f, output[1]), Is.LessThan(0.00001f));
        }
    }
}

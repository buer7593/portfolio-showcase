using NUnit.Framework;
using UnityEngine;

namespace XxTools.WorldBendBakeExporter.Tests
{
    public sealed class WorldBendWindingTests
    {
        [Test]
        public void MirroredTransformReversesEveryTriangleWhilePositiveTransformDoesNot()
        {
            var mirrored = new[] { 0, 1, 2, 3, 4, 5 };
            var positive = new[] { 0, 1, 2, 3, 4, 5 };

            WorldBendWinding.CorrectForTransform(mirrored, MeshTopology.Triangles, -1f);
            WorldBendWinding.CorrectForTransform(positive, MeshTopology.Triangles, 1f);

            Assert.That(mirrored, Is.EqualTo(new[] { 0, 2, 1, 3, 5, 4 }));
            Assert.That(positive, Is.EqualTo(new[] { 0, 1, 2, 3, 4, 5 }));
        }
    }
}

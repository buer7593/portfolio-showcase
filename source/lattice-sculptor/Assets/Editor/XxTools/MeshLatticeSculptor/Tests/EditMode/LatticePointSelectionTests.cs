using System.Linq;
using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    public sealed class LatticePointSelectionTests
    {
        [Test]
        public void RectangleSelectionCanReplaceAddAndSubtractPoints()
        {
            var points = new[]
            {
                new Vector2(10f, 10f),
                new Vector2(50f, 50f),
                new Vector2(90f, 90f)
            };
            var selection = new LatticePointSelection();

            selection.ApplyRectangle(new Rect(0f, 0f, 60f, 60f), points, LatticeSelectionMode.Replace);
            Assert.That(selection.Indices.OrderBy(x => x), Is.EqualTo(new[] { 0, 1 }));

            selection.ApplyRectangle(new Rect(80f, 80f, 20f, 20f), points, LatticeSelectionMode.Add);
            Assert.That(selection.Indices.OrderBy(x => x), Is.EqualTo(new[] { 0, 1, 2 }));

            selection.ApplyRectangle(new Rect(40f, 40f, 20f, 20f), points, LatticeSelectionMode.Subtract);
            Assert.That(selection.Indices.OrderBy(x => x), Is.EqualTo(new[] { 0, 2 }));
        }

        [Test]
        public void GroupTranslationMovesOnlySelectedControlPoints()
        {
            var controlPoints = new[] { Vector3.zero, Vector3.right, Vector3.up };
            var selection = new LatticePointSelection();
            selection.SelectPoint(0, LatticeSelectionMode.Replace);
            selection.SelectPoint(2, LatticeSelectionMode.Add);

            selection.TranslateSelected(controlPoints, Vector3.forward * 3f);

            Assert.That(controlPoints[0], Is.EqualTo(Vector3.forward * 3f));
            Assert.That(controlPoints[1], Is.EqualTo(Vector3.right));
            Assert.That(controlPoints[2], Is.EqualTo(Vector3.up + Vector3.forward * 3f));
        }
    }
}

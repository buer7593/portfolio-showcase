using System;
using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainSessionRebuilderTests
    {
        [Test]
        public void NewSession_DefaultsTo257ControlMapAndNoCollider()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();

            try
            {
                Assert.That(session.Canvas.Resolution, Is.EqualTo(257));
                Assert.That(session.MaterialMode, Is.EqualTo(MeshTerrainMaterialMode.ControlMap));
                Assert.That(session.Strokes, Is.Not.Null.And.Empty);
                Assert.That(session.Cliffs, Is.Not.Null.And.Empty);
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(session);
            }
        }

        [Test]
        public void TryRebuild_EnabledStateAndClearingAreReproducible()
        {
            MeshTerrainSculptSession session = CreateSession();
            try
            {
                MeshTerrainStroke stroke = CreateRaiseStroke();
                session.Strokes.Add(stroke);
                AssertRebuild(session, out float[] enabled);

                stroke.Enabled = false;
                AssertRebuild(session, out float[] disabled);
                CollectionAssert.AreEqual(session.BaseHeights, disabled);

                stroke.Enabled = true;
                AssertRebuild(session, out float[] reenabled);
                CollectionAssert.AreEqual(enabled, reenabled);

                session.Strokes.Clear();
                AssertRebuild(session, out float[] cleared);
                CollectionAssert.AreEqual(session.BaseHeights, cleared);
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(session);
            }
        }

        [Test]
        public void TryRebuild_InvalidStrokeFailsTransactionWithoutPartialHeights()
        {
            MeshTerrainSculptSession session = CreateSession();
            try
            {
                session.Strokes.Add(CreateRaiseStroke());
                session.Strokes.Add(new MeshTerrainStroke { Radius = 0f });

                bool success = MeshTerrainSessionRebuilder.TryRebuild(session, out float[] heights, out string error);

                Assert.That(success, Is.False);
                Assert.That(error, Is.Not.Empty);
                Assert.That(heights, Is.Null);
                Assert.That(session.BaseHeights[64 * 129 + 64], Is.EqualTo(3f));
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(session);
            }
        }

        private static MeshTerrainSculptSession CreateSession()
        {
            MeshTerrainSculptSession session = ScriptableObject.CreateInstance<MeshTerrainSculptSession>();
            session.Canvas = new MeshTerrainCanvasSettings { Width = 16f, Length = 16f, Resolution = 129 };
            session.BaseHeights = new float[129 * 129];
            for (int i = 0; i < session.BaseHeights.Length; i++) session.BaseHeights[i] = 3f;
            return session;
        }

        private static MeshTerrainStroke CreateRaiseStroke()
        {
            var stroke = new MeshTerrainStroke { Kind = MeshTerrainBrushKind.Raise, Radius = 2f, Strength = 1f };
            stroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition = Vector3.zero, Pressure = 1f });
            return stroke;
        }

        private static void AssertRebuild(MeshTerrainSculptSession session, out float[] heights)
        {
            Assert.That(MeshTerrainSessionRebuilder.TryRebuild(session, out heights, out string error), Is.True, error);
        }
    }
}

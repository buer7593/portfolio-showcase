using System;
using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainBrushEvaluatorTests
    {
        private const int Resolution = 129;

        [Test]
        public void Raise_OnlyChangesRadiusAndHardnessControlsFalloff()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            float[] input = new float[Resolution * Resolution];
            float[] soft = Apply(canvas, Stroke(MeshTerrainBrushKind.Raise, 3f, 1f, 0f), input);
            float[] hard = Apply(canvas, Stroke(MeshTerrainBrushKind.Raise, 3f, 1f, 0.8f), input);

            Assert.That(soft[Index(64, 64)], Is.EqualTo(1f).Within(0.0001f));
            Assert.That(soft[Index(89, 64)], Is.EqualTo(0f).Within(0.0001f));
            Assert.That(hard[Index(72, 64)], Is.GreaterThan(soft[Index(72, 64)]));
        }

        [Test]
        public void RaiseAndLower_HaveOppositeSigns()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            float[] input = new float[Resolution * Resolution];
            float raised = Apply(canvas, Stroke(MeshTerrainBrushKind.Raise, 2f, 0.6f, 0f), input)[Index(64, 64)];
            float lowered = Apply(canvas, Stroke(MeshTerrainBrushKind.Lower, 2f, 0.6f, 0f), input)[Index(64, 64)];
            Assert.That(raised, Is.EqualTo(-lowered).Within(0.0001f));
        }

        [Test]
        public void Flatten_MovesHeightTowardTarget()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            float[] input = Filled(10f);
            MeshTerrainStroke stroke = Stroke(MeshTerrainBrushKind.Flatten, 2f, 0.25f, 0f);
            stroke.TargetHeight = 2f;
            float result = Apply(canvas, stroke, input)[Index(64, 64)];
            Assert.That(result, Is.EqualTo(8f).Within(0.0001f));
        }

        [Test]
        public void Smooth_ReadsSnapshotAndReducesLocalVariance()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            float[] input = new float[Resolution * Resolution];
            input[Index(64, 64)] = 9f;
            input[Index(63, 64)] = -3f;
            input[Index(65, 64)] = 3f;
            input[Index(64, 63)] = -6f;
            input[Index(64, 65)] = 6f;
            float before = Variance(input, 63, 65, 63, 65);

            float[] output = Apply(canvas, Stroke(MeshTerrainBrushKind.Smooth, 2f, 1f, 1f), input);

            Assert.That(Variance(output, 63, 65, 63, 65), Is.LessThan(before));
            Assert.That(input[Index(64, 64)], Is.EqualTo(9f));
        }

        [Test]
        public void CoastTransition_DirectionRunsFromSeaToLand()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            canvas.SeaLevel = -2f;
            MeshTerrainStroke stroke = Stroke(MeshTerrainBrushKind.CoastTransition, 4f, 1f, 1f);
            stroke.TargetHeight = 6f;
            stroke.CoastDirection = Vector2.right;
            float[] output = Apply(canvas, stroke, new float[Resolution * Resolution]);

            Assert.That(output[Index(40, 64)], Is.LessThan(0f));
            Assert.That(output[Index(80, 64)], Is.GreaterThan(0f));
            Assert.That(output[Index(48, 64)], Is.EqualTo(0f).Within(0.01f));
            Assert.That(output[Index(80, 64)], Is.EqualTo(4f).Within(0.01f));
        }

        [Test]
        public void Hill_IsDeterministicAndDoesNotConsumeUnityRandomState()
        {
            MeshTerrainCanvasSettings canvas = CreateCanvas();
            MeshTerrainStroke stroke = Stroke(MeshTerrainBrushKind.Hill, 4f, 0.8f, 0.2f);
            stroke.TargetHeight = 5f;
            stroke.Noise = 0.5f;
            stroke.NoiseSeed = 1729;
            UnityEngine.Random.InitState(12345);
            UnityEngine.Random.State before = UnityEngine.Random.state;

            float[] first = Apply(canvas, stroke, new float[Resolution * Resolution]);
            UnityEngine.Random.State after = UnityEngine.Random.state;
            UnityEngine.Random.InitState(98765);
            float[] second = Apply(canvas, stroke, new float[Resolution * Resolution]);

            CollectionAssert.AreEqual(first, second);
            UnityEngine.Random.state = before;
            float expectedNext = UnityEngine.Random.value;
            UnityEngine.Random.state = after;
            Assert.That(UnityEngine.Random.value, Is.EqualTo(expectedNext));
        }

        private static float[] Apply(MeshTerrainCanvasSettings canvas, MeshTerrainStroke stroke, float[] input)
        {
            float[] output = new float[input.Length];
            Assert.That(MeshTerrainBrushEvaluator.TryApply(canvas, stroke, input, output, out string error), Is.True, error);
            return output;
        }

        private static MeshTerrainCanvasSettings CreateCanvas()
        {
            return new MeshTerrainCanvasSettings { Width = 16f, Length = 16f, Resolution = Resolution };
        }

        private static MeshTerrainStroke Stroke(MeshTerrainBrushKind kind, float radius, float strength, float hardness)
        {
            var stroke = new MeshTerrainStroke { Kind = kind, Radius = radius, Strength = strength, Hardness = hardness };
            stroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition = Vector3.zero, Pressure = 1f });
            return stroke;
        }

        private static float[] Filled(float value)
        {
            var result = new float[Resolution * Resolution];
            for (int i = 0; i < result.Length; i++) result[i] = value;
            return result;
        }

        private static int Index(int x, int z) => z * Resolution + x;

        private static float Variance(float[] values, int minX, int maxX, int minZ, int maxZ)
        {
            float sum = 0f;
            float squared = 0f;
            int count = 0;
            for (int z = minZ; z <= maxZ; z++)
            for (int x = minX; x <= maxX; x++)
            {
                float value = values[Index(x, z)];
                sum += value;
                squared += value * value;
                count++;
            }
            float mean = sum / count;
            return squared / count - mean * mean;
        }
    }
}

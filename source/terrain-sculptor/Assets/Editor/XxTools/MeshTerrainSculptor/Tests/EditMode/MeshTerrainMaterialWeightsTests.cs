using NUnit.Framework;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainMaterialWeightsTests
    {
        [Test]
        public void BuildWeights_NormalizesFourChannelsAndUsesHeightAndSlope()
        {
            var settings = new MeshTerrainMaterialSettings
            {
                WetSandHeight = 1f,
                RockSlopeDegrees = 35f,
                HighGroundHeight = 8f
            };
            float[] heights = { 0f, 4f, 4f, 10f };
            Vector3[] normals = { Vector3.up, Vector3.up, new Vector3(1f, 0.1f, 0f).normalized, Vector3.up };

            Vector4[] weights = MeshTerrainMaterialWeights.BuildWeights(heights, normals, settings);

            Assert.That(weights, Has.Length.EqualTo(4));
            for (int i = 0; i < weights.Length; i++)
                Assert.That(weights[i].x + weights[i].y + weights[i].z + weights[i].w, Is.EqualTo(1f).Within(0.0001f));
            Assert.That(weights[0].x, Is.GreaterThan(0.9f));
            Assert.That(weights[1].y, Is.GreaterThan(0.9f));
            Assert.That(weights[2].z, Is.GreaterThan(0.9f));
            Assert.That(weights[3].w, Is.GreaterThan(0.9f));
        }

        [Test]
        public void ControlMapAndVertexColorsShareTheSameNormalizedWeights()
        {
            Vector4[] weights =
            {
                new Vector4(2f, 1f, 1f, 0f),
                new Vector4(0f, 3f, 1f, 4f)
            };

            Color32[] colors = MeshTerrainMaterialWeights.BuildVertexColors(weights);
            Texture2D map = MeshTerrainMaterialWeights.BuildControlMap(weights, 2, 1);
            try
            {
                Color32[] pixels = map.GetPixels32();
                for (int i = 0; i < pixels.Length; i++)
                {
                    float sum = pixels[i].r + pixels[i].g + pixels[i].b + pixels[i].a;
                    Assert.That(sum, Is.InRange(254f, 256f));
                    Assert.That(Mathf.Abs(colors[i].r - pixels[i].r), Is.LessThanOrEqualTo(1));
                    Assert.That(Mathf.Abs(colors[i].g - pixels[i].g), Is.LessThanOrEqualTo(1));
                    Assert.That(Mathf.Abs(colors[i].b - pixels[i].b), Is.LessThanOrEqualTo(1));
                    Assert.That(Mathf.Abs(colors[i].a - pixels[i].a), Is.LessThanOrEqualTo(1));
                }
            }
            finally
            {
                Object.DestroyImmediate(map);
            }
        }

        [Test]
        public void ValidateMaterial_ReturnsEveryMissingPropertyWithoutMutation()
        {
            Shader shader = Shader.Find("Unlit/Color");
            Assert.That(shader, Is.Not.Null);
            var material = new Material(shader) { color = Color.magenta };
            try
            {
                Color before = material.color;
                string[] missing = MeshTerrainMaterialAdapter.GetMissingProperties(material);

                CollectionAssert.AreEquivalent(new[] { "_ControlMap", "_Layer0", "_Layer1", "_Layer2", "_Layer3" }, missing);
                Assert.That(material.color, Is.EqualTo(before));
            }
            finally
            {
                Object.DestroyImmediate(material);
            }
        }
    }
}

using System;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainBrushEvaluator
    {
        public static bool TryApply(
            MeshTerrainCanvasSettings canvas,
            MeshTerrainStroke stroke,
            float[] inputHeights,
            float[] outputHeights,
            out string error)
        {
            error = Validate(canvas, stroke, inputHeights, outputHeights);
            if (error != null)
                return false;

            Array.Copy(inputHeights, outputHeights, inputHeights.Length);
            int resolution = canvas.Resolution;
            float xStep = canvas.Width / (resolution - 1);
            float zStep = canvas.Length / (resolution - 1);

            foreach (MeshTerrainStrokeSample sample in stroke.Samples)
            {
                float pressure = Mathf.Clamp01(sample.Pressure);
                if (pressure <= 0f)
                    continue;

                int minX = Mathf.Clamp(Mathf.CeilToInt((sample.LocalPosition.x - stroke.Radius + canvas.Width * 0.5f) / xStep), 0, resolution - 1);
                int maxX = Mathf.Clamp(Mathf.FloorToInt((sample.LocalPosition.x + stroke.Radius + canvas.Width * 0.5f) / xStep), 0, resolution - 1);
                int minZ = Mathf.Clamp(Mathf.CeilToInt((sample.LocalPosition.z - stroke.Radius + canvas.Length * 0.5f) / zStep), 0, resolution - 1);
                int maxZ = Mathf.Clamp(Mathf.FloorToInt((sample.LocalPosition.z + stroke.Radius + canvas.Length * 0.5f) / zStep), 0, resolution - 1);

                for (int z = minZ; z <= maxZ; z++)
                {
                    float localZ = -canvas.Length * 0.5f + z * zStep;
                    for (int x = minX; x <= maxX; x++)
                    {
                        float localX = -canvas.Width * 0.5f + x * xStep;
                        Vector2 offset = new Vector2(localX - sample.LocalPosition.x, localZ - sample.LocalPosition.z);
                        float distance = offset.magnitude;
                        if (distance > stroke.Radius)
                            continue;

                        int index = z * resolution + x;
                        float falloff = Falloff(distance, stroke.Radius, stroke.Hardness);
                        float weight = Mathf.Clamp01(stroke.Strength * pressure * falloff);
                        outputHeights[index] = Evaluate(canvas, stroke, inputHeights, outputHeights[index], index, x, z, offset, weight);
                    }
                }
            }

            return true;
        }

        private static float Evaluate(
            MeshTerrainCanvasSettings canvas,
            MeshTerrainStroke stroke,
            float[] snapshot,
            float current,
            int index,
            int x,
            int z,
            Vector2 offset,
            float weight)
        {
            switch (stroke.Kind)
            {
                case MeshTerrainBrushKind.Raise:
                    return current + weight;
                case MeshTerrainBrushKind.Lower:
                    return current - weight;
                case MeshTerrainBrushKind.Flatten:
                    return Mathf.Lerp(current, stroke.TargetHeight, weight);
                case MeshTerrainBrushKind.Smooth:
                    return Mathf.Lerp(current, NeighborhoodAverage(snapshot, canvas.Resolution, x, z), weight);
                case MeshTerrainBrushKind.CoastTransition:
                {
                    Vector2 direction = stroke.CoastDirection.normalized;
                    float profile = Mathf.Clamp01((Vector2.Dot(offset, direction) / stroke.Radius + 1f) * 0.5f);
                    float target = Mathf.Lerp(canvas.SeaLevel, stroke.TargetHeight, profile);
                    return Mathf.Lerp(current, target, Mathf.Clamp01(stroke.Strength));
                }
                case MeshTerrainBrushKind.Hill:
                {
                    float noise = DeterministicNoise(index, stroke.NoiseSeed) * 2f - 1f;
                    float targetDelta = stroke.TargetHeight * (1f + noise * Mathf.Max(0f, stroke.Noise));
                    return current + targetDelta * weight;
                }
                default:
                    return current;
            }
        }

        private static float NeighborhoodAverage(float[] snapshot, int resolution, int x, int z)
        {
            float sum = 0f;
            int count = 0;
            for (int dz = -1; dz <= 1; dz++)
            for (int dx = -1; dx <= 1; dx++)
            {
                int nx = x + dx;
                int nz = z + dz;
                if ((uint)nx >= resolution || (uint)nz >= resolution)
                    continue;
                sum += snapshot[nz * resolution + nx];
                count++;
            }
            return sum / count;
        }

        private static float Falloff(float distance, float radius, float hardness)
        {
            float innerRadius = radius * Mathf.Clamp01(hardness);
            if (distance <= innerRadius)
                return 1f;
            float denominator = radius - innerRadius;
            return denominator <= Mathf.Epsilon ? 1f : 1f - (distance - innerRadius) / denominator;
        }

        private static float DeterministicNoise(int index, int seed)
        {
            unchecked
            {
                uint value = (uint)(index * 374761393 + seed * 668265263);
                value = (value ^ (value >> 13)) * 1274126177u;
                value ^= value >> 16;
                return (value & 0x00ffffffu) / 16777215f;
            }
        }

        private static string Validate(MeshTerrainCanvasSettings canvas, MeshTerrainStroke stroke, float[] input, float[] output)
        {
            if (canvas == null) return "Canvas is required.";
            if (stroke == null) return "Stroke is required.";
            if (!(canvas.Width > 0f) || !(canvas.Length > 0f) || !MeshTerrainGridBuilder.IsValidResolution(canvas.Resolution)) return "Canvas settings are invalid.";
            int count = canvas.Resolution * canvas.Resolution;
            if (input == null || input.Length != count) return "Input heights do not match the canvas.";
            if (output == null || output.Length != count || ReferenceEquals(input, output)) return "Output heights must be a distinct canvas-sized buffer.";
            if (!(stroke.Radius > 0f) || float.IsNaN(stroke.Radius) || float.IsInfinity(stroke.Radius)) return "Stroke radius must be finite and greater than zero.";
            if (float.IsNaN(stroke.Strength) || float.IsInfinity(stroke.Strength) || stroke.Strength < 0f) return "Stroke strength must be finite and non-negative.";
            if (float.IsNaN(stroke.Hardness) || float.IsInfinity(stroke.Hardness) || stroke.Hardness < 0f || stroke.Hardness > 1f) return "Stroke hardness must be between zero and one.";
            if (stroke.Samples == null || stroke.Samples.Count == 0) return "Stroke must contain at least one sample.";
            if (stroke.Kind == MeshTerrainBrushKind.CoastTransition && stroke.CoastDirection.sqrMagnitude <= Mathf.Epsilon) return "Coast direction must be non-zero.";
            foreach (MeshTerrainStrokeSample sample in stroke.Samples)
                if (sample == null || float.IsNaN(sample.Pressure) || float.IsInfinity(sample.Pressure) || float.IsNaN(sample.LocalPosition.x) || float.IsNaN(sample.LocalPosition.z)) return "Stroke contains an invalid sample.";
            return null;
        }
    }
}

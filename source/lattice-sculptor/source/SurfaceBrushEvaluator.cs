using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public static class SurfaceBrushEvaluator
    {
        public static Vector3[] Apply(Vector3[] current, Vector3[] ffdBaseline, Vector3[] normals, int[] triangles, BrushStroke stroke)
        {
            var output = (Vector3[])current.Clone();
            var neighbors = BuildNeighbors(current.Length, triangles);
            for (var i = 0; i < current.Length; i++)
            {
                var distance = Vector3.Distance(current[i], stroke.Center);
                if (distance > stroke.Radius) continue;
                var falloff = Mathf.Clamp01(1f - distance / Mathf.Max(0.0001f, stroke.Radius));
                var amount = stroke.Strength * falloff;
                switch (stroke.Kind)
                {
                    case SurfaceBrushKind.Inflate: output[i] += normals[i] * amount; break;
                    case SurfaceBrushKind.Deflate: output[i] -= normals[i] * amount; break;
                    case SurfaceBrushKind.Restore: output[i] = Vector3.Lerp(current[i], ffdBaseline[i], amount); break;
                    case SurfaceBrushKind.Smooth:
                        if (neighbors[i].Count > 0)
                        {
                            var average = Vector3.zero;
                            foreach (var n in neighbors[i]) average += current[n];
                            output[i] = Vector3.Lerp(current[i], average / neighbors[i].Count, amount);
                        }
                        break;
                }
            }
            return output;
        }

        private static List<int>[] BuildNeighbors(int count, int[] triangles)
        {
            var result = new List<int>[count];
            for (var i = 0; i < count; i++) result[i] = new List<int>();
            for (var i = 0; i < triangles.Length; i += 3)
            {
                Add(result, triangles[i], triangles[i + 1]); Add(result, triangles[i + 1], triangles[i + 2]); Add(result, triangles[i + 2], triangles[i]);
            }
            return result;
        }

        private static void Add(List<int>[] map, int a, int b)
        {
            if (!map[a].Contains(b)) map[a].Add(b);
            if (!map[b].Contains(a)) map[b].Add(a);
        }
    }
}

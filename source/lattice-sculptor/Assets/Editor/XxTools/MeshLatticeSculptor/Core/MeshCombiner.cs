using System;
using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class CombinedMeshData
    {
        public Vector3[] Positions = Array.Empty<Vector3>();
        public List<int[]> SubMeshes = new List<int[]>();

        public Vector3 TriangleNormal(int subMesh)
        {
            var t = SubMeshes[subMesh];
            return Vector3.Cross(Positions[t[1]] - Positions[t[0]], Positions[t[2]] - Positions[t[0]]).normalized;
        }
    }

    public sealed class MeshCombineResult
    {
        public CombinedMeshData MeshData = new CombinedMeshData();
        public Bounds WorldBounds;
        public Vector3 WorkOrigin;
    }

    public static class MeshCombiner
    {
        public static MeshCombineResult Combine(IReadOnlyList<MeshSourceSnapshot> sources)
        {
            var bounds = new Bounds(sources[0].LocalToWorld.MultiplyPoint3x4(sources[0].Vertices[0]), Vector3.zero);
            foreach (var source in sources)
                foreach (var vertex in source.Vertices) bounds.Encapsulate(source.LocalToWorld.MultiplyPoint3x4(vertex));
            var vertices = new List<Vector3>();
            var subMeshes = new List<int[]>();
            foreach (var source in sources)
            {
                var offset = vertices.Count;
                foreach (var vertex in source.Vertices) vertices.Add(source.LocalToWorld.MultiplyPoint3x4(vertex) - bounds.center);
                var mirrored = source.LocalToWorld.determinant < 0f;
                foreach (var input in source.SubMeshes)
                {
                    var output = new int[input.Length];
                    for (var i = 0; i < input.Length; i += 3)
                    {
                        output[i] = input[i] + offset;
                        output[i + 1] = input[mirrored ? i + 2 : i + 1] + offset;
                        output[i + 2] = input[mirrored ? i + 1 : i + 2] + offset;
                    }
                    subMeshes.Add(output);
                }
            }
            return new MeshCombineResult { MeshData = new CombinedMeshData { Positions = vertices.ToArray(), SubMeshes = subMeshes }, WorldBounds = bounds, WorkOrigin = bounds.center };
        }
    }
}

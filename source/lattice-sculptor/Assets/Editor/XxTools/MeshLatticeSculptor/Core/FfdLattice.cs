using System;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    [Serializable]
    public sealed class FfdLattice
    {
        public Bounds Bounds;
        public LatticeResolution Resolution;
        public Vector3[] ControlPoints = Array.Empty<Vector3>();

        public static FfdLattice Create(Bounds bounds, LatticeResolution resolution)
        {
            if (!resolution.IsValid) throw new ArgumentOutOfRangeException(nameof(resolution));
            var points = new Vector3[resolution.PointCount];
            for (var z = 0; z < resolution.Z; z++)
            for (var y = 0; y < resolution.Y; y++)
            for (var x = 0; x < resolution.X; x++)
            {
                var uvw = new Vector3(x / (float)(resolution.X - 1), y / (float)(resolution.Y - 1), z / (float)(resolution.Z - 1));
                points[Index(resolution, x, y, z)] = bounds.min + Vector3.Scale(bounds.size, uvw);
            }
            return new FfdLattice { Bounds = bounds, Resolution = resolution, ControlPoints = points };
        }

        public static int Index(LatticeResolution r, int x, int y, int z) => x + r.X * (y + r.Y * z);
    }
}

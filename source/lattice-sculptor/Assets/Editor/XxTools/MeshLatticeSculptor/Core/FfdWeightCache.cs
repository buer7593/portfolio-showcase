using System;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class FfdWeightCache
    {
        public float[][] Weights = Array.Empty<float[]>();

        public static FfdWeightCache Build(Vector3[] vertices, FfdLattice lattice)
        {
            var result = new float[vertices.Length][];
            for (var v = 0; v < vertices.Length; v++)
            {
                var size = lattice.Bounds.size;
                var p = vertices[v] - lattice.Bounds.min;
                var uvw = new Vector3(size.x == 0f ? 0f : p.x / size.x, size.y == 0f ? 0f : p.y / size.y, size.z == 0f ? 0f : p.z / size.z);
                var weights = new float[lattice.Resolution.PointCount];
                for (var z = 0; z < lattice.Resolution.Z; z++)
                for (var y = 0; y < lattice.Resolution.Y; y++)
                for (var x = 0; x < lattice.Resolution.X; x++)
                    weights[FfdLattice.Index(lattice.Resolution, x, y, z)] = Bernstein(x, lattice.Resolution.X - 1, uvw.x) * Bernstein(y, lattice.Resolution.Y - 1, uvw.y) * Bernstein(z, lattice.Resolution.Z - 1, uvw.z);
                result[v] = weights;
            }
            return new FfdWeightCache { Weights = result };
        }

        private static float Bernstein(int i, int degree, float t) => Binomial(degree, i) * Mathf.Pow(t, i) * Mathf.Pow(1f - t, degree - i);
        private static int Binomial(int n, int k)
        {
            var value = 1;
            for (var i = 1; i <= k; i++) value = value * (n - (k - i)) / i;
            return value;
        }
    }
}

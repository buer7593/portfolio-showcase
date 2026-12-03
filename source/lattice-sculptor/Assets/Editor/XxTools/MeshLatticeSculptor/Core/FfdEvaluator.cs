using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public static class FfdEvaluator
    {
        public static Vector3[] Evaluate(Vector3[] source, FfdLattice lattice, FfdWeightCache cache)
        {
            var output = new Vector3[source.Length];
            for (var v = 0; v < source.Length; v++)
            {
                var position = Vector3.zero;
                for (var c = 0; c < lattice.ControlPoints.Length; c++) position += lattice.ControlPoints[c] * cache.Weights[v][c];
                output[v] = position;
            }
            return output;
        }
    }
}

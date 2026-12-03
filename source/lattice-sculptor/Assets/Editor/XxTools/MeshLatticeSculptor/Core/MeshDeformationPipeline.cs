using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public static class MeshDeformationPipeline
    {
        public static Vector3[] Rebuild(MeshLatticeSession session)
        {
            var baseline = FfdEvaluator.Evaluate(session.SourcePositions, session.Lattice, FfdWeightCache.Build(session.SourcePositions, session.Lattice));
            var current = (Vector3[])baseline.Clone();
            foreach (var stroke in session.Strokes)
                current = SurfaceBrushEvaluator.Apply(current, baseline, session.Normals, session.Triangles, stroke);
            return current;
        }
    }
}

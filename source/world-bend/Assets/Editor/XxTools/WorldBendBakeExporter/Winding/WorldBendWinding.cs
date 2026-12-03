using UnityEngine;

namespace XxTools.WorldBendBakeExporter
{
    public static class WorldBendWinding
    {
        public static void CorrectForTransform(int[] indices, MeshTopology topology, float determinant)
        {
            if (indices == null || topology != MeshTopology.Triangles || determinant >= 0f) return;
            for (var index = 0; index + 2 < indices.Length; index += 3)
            {
                var second = indices[index + 1];
                indices[index + 1] = indices[index + 2];
                indices[index + 2] = second;
            }
        }
    }
}

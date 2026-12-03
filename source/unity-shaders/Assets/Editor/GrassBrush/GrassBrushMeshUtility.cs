#if UNITY_EDITOR
using System.Collections.Generic;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public sealed class GrassBrushMeshColorData
    {
        public readonly float[] HeightWeights;
        public readonly int[] IslandIndexByVertex;
        public readonly Vector3[] RootLocalPositions;

        public int IslandCount => RootLocalPositions.Length;

        public GrassBrushMeshColorData(float[] heightWeights, int[] islandIndexByVertex, Vector3[] rootLocalPositions)
        {
            HeightWeights = heightWeights;
            IslandIndexByVertex = islandIndexByVertex;
            RootLocalPositions = rootLocalPositions;
        }
    }

    public static class GrassBrushMeshUtility
    {
        private const float RootVertexEpsilon = 0.001f;
        private const float GroundRayStartHeight = 5f;
        private const float GroundRayDistance = 20f;

        public static float[] CalculateHeightWeights(IReadOnlyList<Vector3> vertices)
        {
            var weights = new float[vertices.Count];
            if (vertices.Count == 0)
            {
                return weights;
            }

            var minY = vertices[0].y;
            var maxY = vertices[0].y;
            for (var i = 1; i < vertices.Count; i++)
            {
                var y = vertices[i].y;
                if (y < minY)
                {
                    minY = y;
                }

                if (y > maxY)
                {
                    maxY = y;
                }
            }

            var height = maxY - minY;
            if (height <= 0.0001f)
            {
                return weights;
            }

            for (var i = 0; i < vertices.Count; i++)
            {
                weights[i] = Mathf.Clamp01((vertices[i].y - minY) / height);
            }

            return weights;
        }

        public static Color[] BuildVertexColors(Color groundColor, IReadOnlyList<float> heightWeights)
        {
            var colors = new Color[heightWeights.Count];
            for (var i = 0; i < colors.Length; i++)
            {
                colors[i] = new Color(groundColor.r, groundColor.g, groundColor.b, Mathf.Clamp01(heightWeights[i]));
            }

            return colors;
        }

        public static GrassBrushMeshColorData AnalyzeColorData(Mesh mesh)
        {
            var vertices = mesh != null ? mesh.vertices : System.Array.Empty<Vector3>();
            var heightWeights = new float[vertices.Length];
            var islandIndexByVertex = new int[vertices.Length];
            var rootLocalPositions = new List<Vector3>();
            if (vertices.Length == 0)
            {
                return new GrassBrushMeshColorData(heightWeights, islandIndexByVertex, rootLocalPositions.ToArray());
            }

            var parents = new int[vertices.Length];
            for (var i = 0; i < parents.Length; i++)
            {
                parents[i] = i;
            }

            if (mesh != null)
            {
                for (var subMesh = 0; subMesh < mesh.subMeshCount; subMesh++)
                {
                    var triangles = mesh.GetTriangles(subMesh);
                    for (var i = 0; i + 2 < triangles.Length; i += 3)
                    {
                        Union(parents, triangles[i], triangles[i + 1]);
                        Union(parents, triangles[i], triangles[i + 2]);
                    }
                }
            }

            // UV or normal seams can duplicate vertices without disconnecting the grass blade geometry.
            var firstVertexByPosition = new Dictionary<Vector3, int>();
            for (var i = 0; i < vertices.Length; i++)
            {
                if (firstVertexByPosition.TryGetValue(vertices[i], out var firstVertex))
                {
                    Union(parents, i, firstVertex);
                }
                else
                {
                    firstVertexByPosition.Add(vertices[i], i);
                }
            }

            var islandByRoot = new Dictionary<int, int>();
            for (var i = 0; i < vertices.Length; i++)
            {
                var root = Find(parents, i);
                if (!islandByRoot.TryGetValue(root, out var islandIndex))
                {
                    islandIndex = islandByRoot.Count;
                    islandByRoot.Add(root, islandIndex);
                }

                islandIndexByVertex[i] = islandIndex;
            }

            var minYByIsland = new float[islandByRoot.Count];
            var maxYByIsland = new float[islandByRoot.Count];
            for (var i = 0; i < minYByIsland.Length; i++)
            {
                minYByIsland[i] = float.PositiveInfinity;
                maxYByIsland[i] = float.NegativeInfinity;
            }

            for (var i = 0; i < vertices.Length; i++)
            {
                var islandIndex = islandIndexByVertex[i];
                minYByIsland[islandIndex] = Mathf.Min(minYByIsland[islandIndex], vertices[i].y);
                maxYByIsland[islandIndex] = Mathf.Max(maxYByIsland[islandIndex], vertices[i].y);
            }

            for (var i = 0; i < vertices.Length; i++)
            {
                var islandIndex = islandIndexByVertex[i];
                var height = maxYByIsland[islandIndex] - minYByIsland[islandIndex];
                heightWeights[i] = height > 0.0001f
                    ? Mathf.Clamp01((vertices[i].y - minYByIsland[islandIndex]) / height)
                    : 0f;
            }

            var rootSums = new Vector3[islandByRoot.Count];
            var rootCounts = new int[islandByRoot.Count];
            for (var i = 0; i < vertices.Length; i++)
            {
                var islandIndex = islandIndexByVertex[i];
                if (vertices[i].y <= minYByIsland[islandIndex] + RootVertexEpsilon)
                {
                    rootSums[islandIndex] += vertices[i];
                    rootCounts[islandIndex]++;
                }
            }

            for (var i = 0; i < rootSums.Length; i++)
            {
                rootLocalPositions.Add(rootCounts[i] > 0 ? rootSums[i] / rootCounts[i] : Vector3.zero);
            }

            return new GrassBrushMeshColorData(heightWeights, islandIndexByVertex, rootLocalPositions.ToArray());
        }

        public static Color[] BuildVertexColors(Color fallbackGroundColor, GrassBrushMeshColorData colorData, Matrix4x4 localToWorld)
        {
            if (colorData == null)
            {
                return System.Array.Empty<Color>();
            }

            var islandColors = BuildIslandGroundColors(fallbackGroundColor, colorData, localToWorld);
            var colors = new Color[colorData.HeightWeights.Length];
            for (var i = 0; i < colors.Length; i++)
            {
                var islandIndex = i < colorData.IslandIndexByVertex.Length ? colorData.IslandIndexByVertex[i] : -1;
                var groundColor = islandIndex >= 0 && islandIndex < islandColors.Length
                    ? islandColors[islandIndex]
                    : fallbackGroundColor;
                colors[i] = new Color(
                    groundColor.r,
                    groundColor.g,
                    groundColor.b,
                    Mathf.Clamp01(colorData.HeightWeights[i]));
            }

            return colors;
        }

        public static Color[] BuildVertexColors(Color fallbackGroundColor, GrassBrushMeshColorData colorData)
        {
            if (colorData == null)
            {
                return System.Array.Empty<Color>();
            }

            var colors = new Color[colorData.HeightWeights.Length];
            for (var i = 0; i < colors.Length; i++)
            {
                colors[i] = new Color(
                    fallbackGroundColor.r,
                    fallbackGroundColor.g,
                    fallbackGroundColor.b,
                    Mathf.Clamp01(colorData.HeightWeights[i]));
            }

            return colors;
        }

        private static Color[] BuildIslandGroundColors(Color fallbackGroundColor, GrassBrushMeshColorData colorData, Matrix4x4 localToWorld)
        {
            var islandColors = new Color[colorData.IslandCount];
            for (var i = 0; i < islandColors.Length; i++)
            {
                islandColors[i] = TrySampleGroundColor(
                    localToWorld.MultiplyPoint3x4(colorData.RootLocalPositions[i]),
                    fallbackGroundColor,
                    out var sampledColor)
                    ? sampledColor
                    : fallbackGroundColor;
            }

            return islandColors;
        }

        private static bool TrySampleGroundColor(Vector3 rootWorldPosition, Color fallbackGroundColor, out Color color)
        {
            var origin = rootWorldPosition + Vector3.up * GroundRayStartHeight;
            if (Physics.Raycast(origin, Vector3.down, out var hit, GroundRayDistance))
            {
                var sample = GroundColorSampler.Sample(hit);
                if (sample.status == GroundColorSampleStatus.Texture || sample.status == GroundColorSampleStatus.MaterialColor)
                {
                    color = sample.color;
                    return true;
                }
            }

            color = fallbackGroundColor;
            return false;
        }

        private static int Find(int[] parents, int index)
        {
            while (parents[index] != index)
            {
                parents[index] = parents[parents[index]];
                index = parents[index];
            }

            return index;
        }

        private static void Union(int[] parents, int a, int b)
        {
            if (a < 0 || a >= parents.Length || b < 0 || b >= parents.Length)
            {
                return;
            }

            var rootA = Find(parents, a);
            var rootB = Find(parents, b);
            if (rootA != rootB)
            {
                parents[rootB] = rootA;
            }
        }
    }
}
#endif

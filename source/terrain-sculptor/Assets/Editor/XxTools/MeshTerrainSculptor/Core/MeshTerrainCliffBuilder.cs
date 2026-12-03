using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainCliffBuildResult
    {
        private MeshTerrainCliffBuildResult(bool success, string error, Mesh mesh, Vector3[] plateauEdge)
        {
            Success = success;
            Error = error;
            Mesh = mesh;
            PlateauEdge = plateauEdge;
        }

        public bool Success { get; }
        public string Error { get; }
        public Mesh Mesh { get; }
        public Vector3[] PlateauEdge { get; }

        internal static MeshTerrainCliffBuildResult Succeeded(Mesh mesh, Vector3[] plateauEdge)
        {
            return new MeshTerrainCliffBuildResult(true, string.Empty, mesh, plateauEdge);
        }

        internal static MeshTerrainCliffBuildResult Failed(string error)
        {
            return new MeshTerrainCliffBuildResult(false, error, null, Array.Empty<Vector3>());
        }
    }

    public static class MeshTerrainCliffBuilder
    {
        private const float PointEpsilon = 1e-4f;

        public static MeshTerrainCliffBuildResult Build(MeshTerrainCliffPath path, float seaLevel)
        {
            Mesh mesh = null;
            try
            {
                string validationError = Validate(path, seaLevel);
                if (validationError != null)
                    return MeshTerrainCliffBuildResult.Failed(validationError);

                List<Vector3> controlPoints = FilterDistinct(path.ControlPoints);
                if (controlPoints.Count < 2)
                    return MeshTerrainCliffBuildResult.Failed("Cliff path requires at least two distinct control points.");

                Vector3[] plateauEdge = SamplePolyline(controlPoints, path.SampleSpacing);
                int vertexCount = plateauEdge.Length * 2;
                var vertices = new Vector3[vertexCount];
                var uv = new Vector2[vertexCount];
                var triangles = new int[(plateauEdge.Length - 1) * 6];
                float accumulated = 0f;

                for (int i = 0; i < plateauEdge.Length; i++)
                {
                    if (i > 0)
                        accumulated += Vector3.Distance(plateauEdge[i - 1], plateauEdge[i]);

                    Vector3 top = plateauEdge[i];
                    Vector3 tangent = TangentAt(plateauEdge, i);
                    Vector3 side = new Vector3(-tangent.z, 0f, tangent.x).normalized;
                    if (path.FlipSeaSide)
                        side = -side;
                    float noise = SignedNoise(i, top) * Mathf.Max(0f, path.SideNoise);
                    Vector3 bottom = new Vector3(top.x, seaLevel, top.z) + side * noise;

                    vertices[i * 2] = top;
                    vertices[i * 2 + 1] = bottom;
                    uv[i * 2] = new Vector2(accumulated, 0f);
                    uv[i * 2 + 1] = new Vector2(accumulated, 1f);
                }

                for (int i = 0; i < plateauEdge.Length - 1; i++)
                {
                    int topA = i * 2;
                    int bottomA = topA + 1;
                    int topB = topA + 2;
                    int bottomB = topA + 3;
                    int triangle = i * 6;
                    if (!path.FlipSeaSide)
                    {
                        triangles[triangle] = topA;
                        triangles[triangle + 1] = bottomA;
                        triangles[triangle + 2] = topB;
                        triangles[triangle + 3] = topB;
                        triangles[triangle + 4] = bottomA;
                        triangles[triangle + 5] = bottomB;
                    }
                    else
                    {
                        triangles[triangle] = topA;
                        triangles[triangle + 1] = topB;
                        triangles[triangle + 2] = bottomA;
                        triangles[triangle + 3] = topB;
                        triangles[triangle + 4] = bottomB;
                        triangles[triangle + 5] = bottomA;
                    }
                }

                mesh = new Mesh { name = "MeshTerrainCliff" };
                if (vertexCount > ushort.MaxValue)
                    mesh.indexFormat = IndexFormat.UInt32;
                mesh.vertices = vertices;
                mesh.uv = uv;
                mesh.triangles = triangles;
                mesh.RecalculateNormals();
                mesh.RecalculateBounds();

                Mesh completed = mesh;
                mesh = null;
                return MeshTerrainCliffBuildResult.Succeeded(completed, plateauEdge);
            }
            catch (Exception exception)
            {
                if (mesh != null)
                    UnityEngine.Object.DestroyImmediate(mesh);
                return MeshTerrainCliffBuildResult.Failed($"Cliff build failed: {exception.Message}");
            }
        }

        private static string Validate(MeshTerrainCliffPath path, float seaLevel)
        {
            if (path == null) return "Cliff path is required.";
            if (path.ControlPoints == null) return "Cliff control points are required.";
            if (!(path.SampleSpacing > 0f) || float.IsNaN(path.SampleSpacing) || float.IsInfinity(path.SampleSpacing)) return "Sample spacing must be finite and greater than zero.";
            if (float.IsNaN(seaLevel) || float.IsInfinity(seaLevel)) return "Sea level must be finite.";
            if (float.IsNaN(path.SideNoise) || float.IsInfinity(path.SideNoise) || path.SideNoise < 0f) return "Side noise must be finite and non-negative.";
            return null;
        }

        private static List<Vector3> FilterDistinct(List<Vector3> points)
        {
            var result = new List<Vector3>(points.Count);
            for (int i = 0; i < points.Count; i++)
            {
                Vector3 point = points[i];
                if (!IsFinite(point))
                    continue;
                if (result.Count == 0 || Vector3.Distance(result[result.Count - 1], point) > PointEpsilon)
                    result.Add(point);
            }
            return result;
        }

        private static Vector3[] SamplePolyline(List<Vector3> points, float spacing)
        {
            var cumulative = new float[points.Count];
            for (int i = 1; i < points.Count; i++)
                cumulative[i] = cumulative[i - 1] + Vector3.Distance(points[i - 1], points[i]);

            float totalLength = cumulative[cumulative.Length - 1];
            int segmentCount = Mathf.Max(1, Mathf.CeilToInt(totalLength / spacing));
            var samples = new Vector3[segmentCount + 1];
            int sourceSegment = 0;
            for (int i = 0; i <= segmentCount; i++)
            {
                float distance = i == segmentCount ? totalLength : Mathf.Min(i * spacing, totalLength);
                while (sourceSegment < points.Count - 2 && cumulative[sourceSegment + 1] < distance)
                    sourceSegment++;
                float segmentLength = cumulative[sourceSegment + 1] - cumulative[sourceSegment];
                float t = segmentLength <= PointEpsilon ? 0f : (distance - cumulative[sourceSegment]) / segmentLength;
                samples[i] = Vector3.Lerp(points[sourceSegment], points[sourceSegment + 1], t);
            }
            return samples;
        }

        private static Vector3 TangentAt(Vector3[] points, int index)
        {
            Vector3 tangent = index == 0
                ? points[1] - points[0]
                : index == points.Length - 1
                    ? points[index] - points[index - 1]
                    : points[index + 1] - points[index - 1];
            tangent.y = 0f;
            return tangent.sqrMagnitude > PointEpsilon * PointEpsilon ? tangent.normalized : Vector3.right;
        }

        private static float SignedNoise(int index, Vector3 point)
        {
            unchecked
            {
                uint hash = (uint)(index * 374761393);
                hash ^= (uint)Mathf.RoundToInt(point.x * 1000f) * 668265263u;
                hash ^= (uint)Mathf.RoundToInt(point.z * 1000f) * 2246822519u;
                hash = (hash ^ (hash >> 13)) * 1274126177u;
                return ((hash & 0x00ffffffu) / 16777215f) * 2f - 1f;
            }
        }

        private static bool IsFinite(Vector3 point)
        {
            return !float.IsNaN(point.x) && !float.IsInfinity(point.x)
                && !float.IsNaN(point.y) && !float.IsInfinity(point.y)
                && !float.IsNaN(point.z) && !float.IsInfinity(point.z);
        }
    }
}

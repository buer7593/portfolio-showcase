using System;
using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainResampleResult
    {
        private MeshTerrainResampleResult(bool success, string error, Mesh mesh)
        {
            Success = success;
            Error = error;
            Mesh = mesh;
        }

        public bool Success { get; }
        public string Error { get; }
        public Mesh Mesh { get; }

        internal static MeshTerrainResampleResult Succeeded(Mesh mesh)
        {
            return new MeshTerrainResampleResult(true, string.Empty, mesh);
        }

        internal static MeshTerrainResampleResult Failed(string error)
        {
            return new MeshTerrainResampleResult(false, error, null);
        }
    }

    public static class MeshTerrainSourceSampler
    {
        private const float AreaEpsilon = 1e-8f;
        private const float BarycentricEpsilon = 1e-5f;

        public static MeshTerrainResampleResult Resample(
            Mesh source,
            Matrix4x4 sourceToTarget,
            float width,
            float length,
            int resolution)
        {
            Mesh output = null;
            try
            {
                string validationError = Validate(source, width, length, resolution);
                if (validationError != null)
                    return MeshTerrainResampleResult.Failed(validationError);

                Vector3[] sourceVertices = source.vertices;
                int[] sourceIndices = source.triangles;
                Vector2[] sourceUv = source.uv;
                Vector3[] sourceNormals = source.normals;
                var transformed = new Vector3[sourceVertices.Length];
                for (int i = 0; i < transformed.Length; i++)
                    transformed[i] = sourceToTarget.MultiplyPoint3x4(sourceVertices[i]);

                Matrix4x4 normalMatrix = sourceToTarget.inverse.transpose;
                var triangles = new List<Triangle>(sourceIndices.Length / 3);
                for (int i = 0; i < sourceIndices.Length; i += 3)
                {
                    int a = sourceIndices[i];
                    int b = sourceIndices[i + 1];
                    int c = sourceIndices[i + 2];
                    if ((uint)a >= transformed.Length || (uint)b >= transformed.Length || (uint)c >= transformed.Length)
                        return MeshTerrainResampleResult.Failed("Source mesh contains an invalid triangle index.");

                    var triangle = new Triangle(a, b, c, transformed[a], transformed[b], transformed[c]);
                    if (Mathf.Abs(triangle.SignedArea) > AreaEpsilon)
                        triangles.Add(triangle);
                }

                if (triangles.Count == 0)
                    return MeshTerrainResampleResult.Failed("All source triangles have degenerate XZ projections.");

                var buckets = new TriangleBuckets(triangles, width, length);
                output = MeshTerrainGridBuilder.Build(width, length, resolution);
                Vector3[] outputVertices = output.vertices;
                Vector2[] outputUv = output.uv;
                Vector3[] outputNormals = output.normals;

                for (int i = 0; i < outputVertices.Length; i++)
                {
                    Vector3 point = outputVertices[i];
                    if (!TrySample(point.x, point.z, buckets.Get(point.x, point.z), triangles, transformed,
                            sourceUv, sourceNormals, normalMatrix, out float y, out Vector2 uv, out Vector3 normal))
                    {
                        UnityEngine.Object.DestroyImmediate(output);
                        output = null;
                        return MeshTerrainResampleResult.Failed($"Source mesh does not cover target grid point {i}.");
                    }

                    point.y = y;
                    outputVertices[i] = point;
                    outputUv[i] = sourceUv.Length == sourceVertices.Length ? uv : outputUv[i];
                    outputNormals[i] = normal;
                }

                output.vertices = outputVertices;
                output.uv = outputUv;
                output.normals = outputNormals;
                output.RecalculateBounds();
                Mesh completed = output;
                output = null;
                return MeshTerrainResampleResult.Succeeded(completed);
            }
            catch (Exception exception)
            {
                if (output != null)
                    UnityEngine.Object.DestroyImmediate(output);
                return MeshTerrainResampleResult.Failed($"Resampling failed: {exception.Message}");
            }
        }

        private static string Validate(Mesh source, float width, float length, int resolution)
        {
            if (source == null)
                return "Source mesh is required.";
            if (!source.isReadable)
                return "Source mesh must be readable.";
            if (!(width > 0f) || float.IsNaN(width) || float.IsInfinity(width))
                return "Width must be finite and greater than zero.";
            if (!(length > 0f) || float.IsNaN(length) || float.IsInfinity(length))
                return "Length must be finite and greater than zero.";
            if (!MeshTerrainGridBuilder.IsValidResolution(resolution))
                return "Resolution must be 129, 257, or 513.";
            if (source.subMeshCount == 0 || source.GetIndexCount(0) < 3 || source.triangles.Length < 3)
                return "Source mesh must contain at least one triangle.";
            return null;
        }

        private static bool TrySample(
            float x,
            float z,
            List<int> candidates,
            List<Triangle> triangles,
            Vector3[] vertices,
            Vector2[] uv,
            Vector3[] normals,
            Matrix4x4 normalMatrix,
            out float y,
            out Vector2 sampledUv,
            out Vector3 sampledNormal)
        {
            for (int i = 0; i < candidates.Count; i++)
            {
                Triangle triangle = triangles[candidates[i]];
                if (!triangle.TryBarycentric(x, z, out Vector3 barycentric))
                    continue;

                y = vertices[triangle.A].y * barycentric.x + vertices[triangle.B].y * barycentric.y + vertices[triangle.C].y * barycentric.z;
                sampledUv = uv.Length == vertices.Length
                    ? uv[triangle.A] * barycentric.x + uv[triangle.B] * barycentric.y + uv[triangle.C] * barycentric.z
                    : Vector2.zero;

                if (normals.Length == vertices.Length)
                {
                    Vector3 sourceNormal = normals[triangle.A] * barycentric.x + normals[triangle.B] * barycentric.y + normals[triangle.C] * barycentric.z;
                    sampledNormal = normalMatrix.MultiplyVector(sourceNormal).normalized;
                }
                else
                {
                    sampledNormal = Vector3.Cross(vertices[triangle.B] - vertices[triangle.A], vertices[triangle.C] - vertices[triangle.A]).normalized;
                }

                if (sampledNormal.sqrMagnitude < AreaEpsilon)
                    sampledNormal = Vector3.up;
                return true;
            }

            y = 0f;
            sampledUv = Vector2.zero;
            sampledNormal = Vector3.up;
            return false;
        }

        private readonly struct Triangle
        {
            public Triangle(int a, int b, int c, Vector3 va, Vector3 vb, Vector3 vc)
            {
                A = a;
                B = b;
                C = c;
                AX = va.x;
                AZ = va.z;
                BX = vb.x;
                BZ = vb.z;
                CX = vc.x;
                CZ = vc.z;
                SignedArea = (BZ - CZ) * (AX - CX) + (CX - BX) * (AZ - CZ);
                MinX = Mathf.Min(AX, Mathf.Min(BX, CX));
                MaxX = Mathf.Max(AX, Mathf.Max(BX, CX));
                MinZ = Mathf.Min(AZ, Mathf.Min(BZ, CZ));
                MaxZ = Mathf.Max(AZ, Mathf.Max(BZ, CZ));
            }

            public int A { get; }
            public int B { get; }
            public int C { get; }
            public float SignedArea { get; }
            public float MinX { get; }
            public float MaxX { get; }
            public float MinZ { get; }
            public float MaxZ { get; }
            private float AX { get; }
            private float AZ { get; }
            private float BX { get; }
            private float BZ { get; }
            private float CX { get; }
            private float CZ { get; }

            public bool TryBarycentric(float x, float z, out Vector3 barycentric)
            {
                float a = ((BZ - CZ) * (x - CX) + (CX - BX) * (z - CZ)) / SignedArea;
                float b = ((CZ - AZ) * (x - CX) + (AX - CX) * (z - CZ)) / SignedArea;
                float c = 1f - a - b;
                barycentric = new Vector3(a, b, c);
                return a >= -BarycentricEpsilon && b >= -BarycentricEpsilon && c >= -BarycentricEpsilon;
            }
        }

        private sealed class TriangleBuckets
        {
            private readonly List<int>[] cells;
            private readonly int columns;
            private readonly int rows;
            private readonly float minX;
            private readonly float minZ;
            private readonly float width;
            private readonly float length;

            public TriangleBuckets(List<Triangle> triangles, float width, float length)
            {
                this.width = width;
                this.length = length;
                minX = -width * 0.5f;
                minZ = -length * 0.5f;
                int dimension = Mathf.Clamp(Mathf.CeilToInt(Mathf.Sqrt(triangles.Count)), 1, 128);
                columns = dimension;
                rows = dimension;
                cells = new List<int>[columns * rows];
                for (int i = 0; i < cells.Length; i++)
                    cells[i] = new List<int>();

                for (int triangleIndex = 0; triangleIndex < triangles.Count; triangleIndex++)
                {
                    Triangle triangle = triangles[triangleIndex];
                    int minColumn = ToColumn(triangle.MinX);
                    int maxColumn = ToColumn(triangle.MaxX);
                    int minRow = ToRow(triangle.MinZ);
                    int maxRow = ToRow(triangle.MaxZ);
                    for (int row = minRow; row <= maxRow; row++)
                    for (int column = minColumn; column <= maxColumn; column++)
                        cells[row * columns + column].Add(triangleIndex);
                }
            }

            public List<int> Get(float x, float z)
            {
                return cells[ToRow(z) * columns + ToColumn(x)];
            }

            private int ToColumn(float x)
            {
                return Mathf.Clamp(Mathf.FloorToInt((x - minX) / width * columns), 0, columns - 1);
            }

            private int ToRow(float z)
            {
                return Mathf.Clamp(Mathf.FloorToInt((z - minZ) / length * rows), 0, rows - 1);
            }
        }
    }
}

using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainGridBuilder
    {
        public static Mesh Build(float width, float length, int resolution)
        {
            Validate(width, length, resolution);

            int vertexCount = checked(resolution * resolution);
            var vertices = new Vector3[vertexCount];
            var uv = new Vector2[vertexCount];
            var normals = new Vector3[vertexCount];
            float xStep = width / (resolution - 1);
            float zStep = length / (resolution - 1);

            for (int z = 0; z < resolution; z++)
            {
                float v = (float)z / (resolution - 1);
                for (int x = 0; x < resolution; x++)
                {
                    float u = (float)x / (resolution - 1);
                    int index = z * resolution + x;
                    vertices[index] = new Vector3(-width * 0.5f + x * xStep, 0f, -length * 0.5f + z * zStep);
                    uv[index] = new Vector2(u, v);
                    normals[index] = Vector3.up;
                }
            }

            var indices = new int[checked((resolution - 1) * (resolution - 1) * 6)];
            int cursor = 0;
            for (int z = 0; z < resolution - 1; z++)
            {
                for (int x = 0; x < resolution - 1; x++)
                {
                    int lowerLeft = z * resolution + x;
                    int upperLeft = lowerLeft + resolution;
                    indices[cursor++] = lowerLeft;
                    indices[cursor++] = upperLeft;
                    indices[cursor++] = lowerLeft + 1;
                    indices[cursor++] = lowerLeft + 1;
                    indices[cursor++] = upperLeft;
                    indices[cursor++] = upperLeft + 1;
                }
            }

            var mesh = new Mesh { name = $"Mesh Terrain Grid {resolution}x{resolution}" };
            mesh.indexFormat = vertexCount > ushort.MaxValue ? IndexFormat.UInt32 : IndexFormat.UInt16;
            mesh.vertices = vertices;
            mesh.uv = uv;
            mesh.normals = normals;
            mesh.triangles = indices;
            mesh.RecalculateBounds();
            return mesh;
        }

        internal static bool IsValidResolution(int resolution)
        {
            return resolution == 129 || resolution == 257 || resolution == 513;
        }

        private static void Validate(float width, float length, int resolution)
        {
            if (!(width > 0f) || float.IsInfinity(width) || float.IsNaN(width))
                throw new ArgumentOutOfRangeException(nameof(width));
            if (!(length > 0f) || float.IsInfinity(length) || float.IsNaN(length))
                throw new ArgumentOutOfRangeException(nameof(length));
            if (!IsValidResolution(resolution))
                throw new ArgumentOutOfRangeException(nameof(resolution));
        }
    }
}

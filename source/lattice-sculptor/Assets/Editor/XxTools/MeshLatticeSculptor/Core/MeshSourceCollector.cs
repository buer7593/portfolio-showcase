using System;
using System.Collections.Generic;
using System.Linq;
using Unity.Collections;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class MeshSourceSnapshot
    {
        public string Name = string.Empty;
        public Matrix4x4 LocalToWorld;
        public Vector3[] Vertices = Array.Empty<Vector3>();
        public int[][] SubMeshes = Array.Empty<int[]>();
        public Material[] Materials = Array.Empty<Material>();
    }

    public sealed class SourceCollectionResult
    {
        public bool Success { get; private set; }
        public string Error { get; private set; } = string.Empty;
        public IReadOnlyList<MeshSourceSnapshot> Snapshots { get; private set; } = Array.Empty<MeshSourceSnapshot>();

        public static SourceCollectionResult Fail(string error) => new SourceCollectionResult { Error = error };
        public static SourceCollectionResult Ok(IReadOnlyList<MeshSourceSnapshot> snapshots) => new SourceCollectionResult { Success = true, Snapshots = snapshots };
    }

    public static class MeshSourceCollector
    {
        public static SourceCollectionResult Collect(IEnumerable<GameObject> roots)
        {
            var filters = (roots ?? Array.Empty<GameObject>()).Where(x => x != null)
                .SelectMany(x => x.GetComponentsInChildren<MeshFilter>(true)).Distinct().ToArray();
            if (filters.Length == 0) return SourceCollectionResult.Fail("未找到静态 MeshFilter。");
            var snapshots = new List<MeshSourceSnapshot>();
            foreach (var filter in filters)
            {
                var mesh = filter.sharedMesh;
                if (mesh == null) return SourceCollectionResult.Fail($"Mesh 为空：{filter.name}");
                try
                {
                    snapshots.Add(Capture(filter, mesh));
                }
                catch (Exception exception)
                {
                    return SourceCollectionResult.Fail($"Mesh 读取失败：{filter.name}（{exception.Message}）");
                }
            }
            return SourceCollectionResult.Ok(snapshots);
        }

        private static MeshSourceSnapshot Capture(MeshFilter filter, Mesh mesh)
        {
            using (var meshDataArray = MeshUtility.AcquireReadOnlyMeshData(mesh))
            {
                var meshData = meshDataArray[0];
                var vertices = new Vector3[meshData.vertexCount];
                using (var nativeVertices = new NativeArray<Vector3>(
                           meshData.vertexCount,
                           Allocator.Temp,
                           NativeArrayOptions.UninitializedMemory))
                {
                    meshData.GetVertices(nativeVertices);
                    nativeVertices.CopyTo(vertices);
                }

                var subMeshes = new int[meshData.subMeshCount][];
                for (var subMeshIndex = 0; subMeshIndex < meshData.subMeshCount; subMeshIndex++)
                {
                    var descriptor = meshData.GetSubMesh(subMeshIndex);
                    if (descriptor.topology != MeshTopology.Triangles)
                        throw new InvalidOperationException($"子网格 {subMeshIndex} 不是三角形拓扑");

                    var indices = new int[descriptor.indexCount];
                    using (var nativeIndices = new NativeArray<int>(
                               descriptor.indexCount,
                               Allocator.Temp,
                               NativeArrayOptions.UninitializedMemory))
                    {
                        meshData.GetIndices(nativeIndices, subMeshIndex, true);
                        nativeIndices.CopyTo(indices);
                    }
                    subMeshes[subMeshIndex] = indices;
                }

                return new MeshSourceSnapshot
                {
                    Name = filter.name,
                    LocalToWorld = filter.transform.localToWorldMatrix,
                    Vertices = vertices,
                    SubMeshes = subMeshes,
                    Materials = filter.GetComponent<MeshRenderer>()?.sharedMaterials ?? Array.Empty<Material>()
                };
            }
        }
    }
}

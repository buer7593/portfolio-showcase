#if UNITY_EDITOR
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public static class GrassBrushGeneratedMeshPruner
    {
        private const string GrassBlockPrefix = "GrassBlock_";
        private const int MaxPruneSnapshotHistory = 10;
        private static readonly HashSet<Mesh> PrunedMeshesPendingUndoRedoSave = new HashSet<Mesh>();
        private static readonly List<MeshSnapshot> PruneSnapshotHistory = new List<MeshSnapshot>();

        static GrassBrushGeneratedMeshPruner()
        {
            Undo.undoRedoPerformed -= SavePrunedMeshesAfterUndoRedo;
            Undo.undoRedoPerformed += SavePrunedMeshesAfterUndoRedo;
        }

        public static bool HasRestorablePruneSnapshot
        {
            get
            {
                RemoveInvalidSnapshots();
                return PruneSnapshotHistory.Count > 0;
            }
        }

        public struct Result
        {
            public bool success;
            public string message;
            public int removedTriangleCount;
            public int removedVertexCount;

            public static Result Fail(string message)
            {
                return new Result
                {
                    success = false,
                    message = message
                };
            }

            public static Result Success(int removedTriangleCount, int removedVertexCount)
            {
                return new Result
                {
                    success = true,
                    message = $"已剔除草片：三角面 {removedTriangleCount} 个，顶点 {removedVertexCount} 个。可按 Ctrl+Z，若无效可连续点“撤回上次剔除草片”。",
                    removedTriangleCount = removedTriangleCount,
                    removedVertexCount = removedVertexCount
                };
            }

            public static Result Restored()
            {
                return new Result
                {
                    success = true,
                    message = "已恢复上次剔除草片。"
                };
            }
        }

        public static bool TryPruneHitGrass(Ray ray, string outputFolder, Transform outputParent, out Result result)
        {
            if (!TryFindGeneratedGrassHit(ray, outputFolder, outputParent, out var filter, out var triangleIndex))
            {
                result = Result.Fail("未命中草刷生成的 GrassBlock 草块。");
                return false;
            }

            var mesh = filter.sharedMesh;
            if (!IsGrassBlockAsset(mesh))
            {
                result = Result.Fail("命中对象不是草刷生成的 GrassBlock_*.asset。");
                return false;
            }

            var snapshot = MeshSnapshot.Capture(mesh);
            var undoGroup = Undo.GetCurrentGroup();
            Undo.SetCurrentGroupName("剔除草刷草片");
            Undo.RegisterCompleteObjectUndo(mesh, "剔除草刷草片");
            if (!TryPruneTriangleIsland(mesh, triangleIndex, out result))
            {
                return false;
            }

            PushPruneSnapshot(snapshot);
            PrunedMeshesPendingUndoRedoSave.Add(mesh);
            Undo.CollapseUndoOperations(undoGroup);
            EditorUtility.SetDirty(mesh);
            AssetDatabase.SaveAssetIfDirty(mesh);
            return true;
        }

        public static bool RestoreLastPrunedGrass(out Result result)
        {
            var snapshot = PopLastValidSnapshot();
            if (snapshot == null)
            {
                result = Result.Fail("没有可恢复的上次剔除草片。");
                return false;
            }

            if (!IsGrassBlockAsset(snapshot.mesh))
            {
                result = Result.Fail("上次剔除目标已失效，无法恢复。");
                return false;
            }

            snapshot.Restore();
            EditorUtility.SetDirty(snapshot.mesh);
            AssetDatabase.SaveAssetIfDirty(snapshot.mesh);
            result = Result.Restored();
            return true;
        }

        private static void PushPruneSnapshot(MeshSnapshot snapshot)
        {
            if (snapshot == null || !snapshot.CanRestore)
            {
                return;
            }

            RemoveInvalidSnapshots();
            PruneSnapshotHistory.Add(snapshot);
            while (PruneSnapshotHistory.Count > MaxPruneSnapshotHistory)
            {
                PruneSnapshotHistory.RemoveAt(0);
            }
        }

        private static MeshSnapshot PopLastValidSnapshot()
        {
            while (PruneSnapshotHistory.Count > 0)
            {
                var lastIndex = PruneSnapshotHistory.Count - 1;
                var snapshot = PruneSnapshotHistory[lastIndex];
                PruneSnapshotHistory.RemoveAt(lastIndex);
                if (snapshot != null && snapshot.CanRestore)
                {
                    return snapshot;
                }
            }

            return null;
        }

        private static void RemoveInvalidSnapshots()
        {
            for (var i = PruneSnapshotHistory.Count - 1; i >= 0; i--)
            {
                var snapshot = PruneSnapshotHistory[i];
                if (snapshot == null || !snapshot.CanRestore)
                {
                    PruneSnapshotHistory.RemoveAt(i);
                }
            }
        }

        private static void SavePrunedMeshesAfterUndoRedo()
        {
            if (PrunedMeshesPendingUndoRedoSave.Count == 0)
            {
                return;
            }

            var staleMeshes = (List<Mesh>)null;
            foreach (var mesh in PrunedMeshesPendingUndoRedoSave)
            {
                if (mesh == null || string.IsNullOrEmpty(AssetDatabase.GetAssetPath(mesh)))
                {
                    if (staleMeshes == null)
                    {
                        staleMeshes = new List<Mesh>();
                    }

                    staleMeshes.Add(mesh);
                    continue;
                }

                EditorUtility.SetDirty(mesh);
                AssetDatabase.SaveAssetIfDirty(mesh);
            }

            if (staleMeshes == null)
            {
                return;
            }

            foreach (var mesh in staleMeshes)
            {
                PrunedMeshesPendingUndoRedoSave.Remove(mesh);
            }
        }

        internal static bool TryPruneTriangleIsland(Mesh mesh, int triangleIndex, out Result result)
        {
            if (mesh == null)
            {
                result = Result.Fail("草块 Mesh 为空。");
                return false;
            }

            var triangles = mesh.triangles;
            var triangleCount = triangles.Length / 3;
            if (triangleIndex < 0 || triangleIndex >= triangleCount)
            {
                result = Result.Fail("命中三角面索引无效。");
                return false;
            }

            var islandTriangles = CollectConnectedTriangles(triangles, mesh.vertexCount, triangleIndex);
            if (islandTriangles.Count == 0)
            {
                result = Result.Fail("无法识别连通草片。");
                return false;
            }

            var keptTriangles = new List<int>(triangles.Length);
            var usedVertices = new bool[mesh.vertexCount];
            for (var tri = 0; tri < triangleCount; tri++)
            {
                if (islandTriangles.Contains(tri))
                {
                    continue;
                }

                var offset = tri * 3;
                for (var i = 0; i < 3; i++)
                {
                    var vertex = triangles[offset + i];
                    keptTriangles.Add(vertex);
                    if (vertex >= 0 && vertex < usedVertices.Length)
                    {
                        usedVertices[vertex] = true;
                    }
                }
            }

            var remap = new int[mesh.vertexCount];
            var keptVertexCount = 0;
            for (var i = 0; i < remap.Length; i++)
            {
                remap[i] = -1;
                if (!usedVertices[i])
                {
                    continue;
                }

                remap[i] = keptVertexCount++;
            }

            for (var i = 0; i < keptTriangles.Count; i++)
            {
                keptTriangles[i] = remap[keptTriangles[i]];
            }

            var oldVertexCount = mesh.vertexCount;
            var vertices = CopyVector3Stream(mesh.vertices, remap, keptVertexCount, oldVertexCount);
            var normals = CopyVector3Stream(mesh.normals, remap, keptVertexCount, oldVertexCount);
            var tangents = CopyVector4Stream(mesh.tangents, remap, keptVertexCount, oldVertexCount);
            var colors = CopyColorStream(mesh.colors, remap, keptVertexCount, oldVertexCount);
            var uv0 = CopyUvStream(mesh, 0, remap, keptVertexCount, oldVertexCount);
            var uv1 = CopyUvStream(mesh, 1, remap, keptVertexCount, oldVertexCount);

            mesh.Clear();
            mesh.SetVertices(vertices);
            if (normals.Count == keptVertexCount)
            {
                mesh.SetNormals(normals);
            }

            if (tangents.Count == keptVertexCount)
            {
                mesh.SetTangents(tangents);
            }

            if (uv0.Count == keptVertexCount)
            {
                mesh.SetUVs(0, uv0);
            }

            if (uv1.Count == keptVertexCount)
            {
                mesh.SetUVs(1, uv1);
            }

            if (colors.Count == keptVertexCount)
            {
                mesh.SetColors(colors);
            }

            mesh.SetTriangles(keptTriangles, 0);
            mesh.RecalculateBounds();

            result = Result.Success(islandTriangles.Count, oldVertexCount - keptVertexCount);
            return true;
        }

        internal static bool IsGeneratedGrassBlockMesh(Mesh mesh, string outputFolder)
        {
            if (!IsGrassBlockAsset(mesh))
            {
                return false;
            }

            var meshPath = NormalizeAssetPath(AssetDatabase.GetAssetPath(mesh));
            var normalizedOutput = NormalizeAssetPath(outputFolder);
            return string.IsNullOrEmpty(normalizedOutput)
                || meshPath.StartsWith(normalizedOutput + "/", System.StringComparison.OrdinalIgnoreCase);
        }

        internal static bool IsGrassBlockAsset(Mesh mesh)
        {
            if (mesh == null)
            {
                return false;
            }

            var meshPath = NormalizeAssetPath(AssetDatabase.GetAssetPath(mesh));
            if (string.IsNullOrEmpty(meshPath)
                || !meshPath.EndsWith(".asset", System.StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            var fileName = Path.GetFileNameWithoutExtension(meshPath);
            return StartsWithGrassBlockPrefix(fileName);
        }

        private static bool TryFindGeneratedGrassHit(
            Ray ray,
            string outputFolder,
            Transform outputParent,
            out MeshFilter hitFilter,
            out int hitTriangleIndex)
        {
            hitFilter = null;
            hitTriangleIndex = -1;
            var bestDistance = float.PositiveInfinity;
            foreach (var filter in CollectCandidateFilters(outputParent))
            {
                if (filter == null
                    || filter.sharedMesh == null
                    || !IsGrassBlockAsset(filter.sharedMesh))
                {
                    continue;
                }

                if (!TryIntersectMesh(ray, filter, out var triangleIndex, out var distance)
                    || distance >= bestDistance)
                {
                    continue;
                }

                bestDistance = distance;
                hitTriangleIndex = triangleIndex;
                hitFilter = filter;
            }

            return hitFilter != null;
        }

        private static IEnumerable<MeshFilter> CollectCandidateFilters(Transform outputParent)
        {
            if (outputParent != null)
            {
                foreach (var filter in outputParent.GetComponentsInChildren<MeshFilter>(true))
                {
                    yield return filter;
                }

                yield break;
            }

            var defaultParent = GameObject.Find("GrassBrushGenerated");
            if (defaultParent == null)
            {
                yield break;
            }

            foreach (var filter in defaultParent.GetComponentsInChildren<MeshFilter>(true))
            {
                yield return filter;
            }
        }

        private static bool TryIntersectMesh(Ray ray, MeshFilter filter, out int triangleIndex, out float distance)
        {
            triangleIndex = -1;
            distance = float.PositiveInfinity;
            var mesh = filter.sharedMesh;
            var vertices = mesh.vertices;
            var triangles = mesh.triangles;
            var localToWorld = filter.transform.localToWorldMatrix;
            for (var i = 0; i + 2 < triangles.Length; i += 3)
            {
                var a = localToWorld.MultiplyPoint3x4(vertices[triangles[i]]);
                var b = localToWorld.MultiplyPoint3x4(vertices[triangles[i + 1]]);
                var c = localToWorld.MultiplyPoint3x4(vertices[triangles[i + 2]]);
                if (!TryIntersectTriangle(ray, a, b, c, out var candidateDistance)
                    || candidateDistance >= distance)
                {
                    continue;
                }

                distance = candidateDistance;
                triangleIndex = i / 3;
            }

            return triangleIndex >= 0;
        }

        private static bool TryIntersectTriangle(Ray ray, Vector3 a, Vector3 b, Vector3 c, out float distance)
        {
            const float epsilon = 0.000001f;
            distance = 0f;
            var edge1 = b - a;
            var edge2 = c - a;
            var p = Vector3.Cross(ray.direction, edge2);
            var determinant = Vector3.Dot(edge1, p);
            if (Mathf.Abs(determinant) < epsilon)
            {
                return false;
            }

            var inverse = 1f / determinant;
            var t = ray.origin - a;
            var u = Vector3.Dot(t, p) * inverse;
            if (u < 0f || u > 1f)
            {
                return false;
            }

            var q = Vector3.Cross(t, edge1);
            var v = Vector3.Dot(ray.direction, q) * inverse;
            if (v < 0f || u + v > 1f)
            {
                return false;
            }

            distance = Vector3.Dot(edge2, q) * inverse;
            return distance > epsilon;
        }

        private static HashSet<int> CollectConnectedTriangles(int[] triangles, int vertexCount, int startTriangle)
        {
            var byVertex = new List<int>[vertexCount];
            for (var i = 0; i < byVertex.Length; i++)
            {
                byVertex[i] = new List<int>();
            }

            for (var tri = 0; tri < triangles.Length / 3; tri++)
            {
                var offset = tri * 3;
                for (var i = 0; i < 3; i++)
                {
                    var vertex = triangles[offset + i];
                    if (vertex >= 0 && vertex < byVertex.Length)
                    {
                        byVertex[vertex].Add(tri);
                    }
                }
            }

            var visited = new HashSet<int>();
            var queue = new Queue<int>();
            visited.Add(startTriangle);
            queue.Enqueue(startTriangle);
            while (queue.Count > 0)
            {
                var tri = queue.Dequeue();
                var offset = tri * 3;
                for (var i = 0; i < 3; i++)
                {
                    var vertex = triangles[offset + i];
                    if (vertex < 0 || vertex >= byVertex.Length)
                    {
                        continue;
                    }

                    foreach (var neighbor in byVertex[vertex])
                    {
                        if (visited.Add(neighbor))
                        {
                            queue.Enqueue(neighbor);
                        }
                    }
                }
            }

            return visited;
        }

        private static List<Vector3> CopyVector3Stream(Vector3[] source, int[] remap, int count, int oldVertexCount)
        {
            var result = new List<Vector3>(count);
            if (source == null || source.Length != oldVertexCount)
            {
                return result;
            }

            for (var i = 0; i < remap.Length; i++)
            {
                if (remap[i] >= 0)
                {
                    result.Add(source[i]);
                }
            }

            return result;
        }

        private static List<Vector4> CopyVector4Stream(Vector4[] source, int[] remap, int count, int oldVertexCount)
        {
            var result = new List<Vector4>(count);
            if (source == null || source.Length != oldVertexCount)
            {
                return result;
            }

            for (var i = 0; i < remap.Length; i++)
            {
                if (remap[i] >= 0)
                {
                    result.Add(source[i]);
                }
            }

            return result;
        }

        private static List<Color> CopyColorStream(Color[] source, int[] remap, int count, int oldVertexCount)
        {
            var result = new List<Color>(count);
            if (source == null || source.Length != oldVertexCount)
            {
                return result;
            }

            for (var i = 0; i < remap.Length; i++)
            {
                if (remap[i] >= 0)
                {
                    result.Add(source[i]);
                }
            }

            return result;
        }

        private static List<Vector2> CopyUvStream(Mesh mesh, int channel, int[] remap, int count, int oldVertexCount)
        {
            var source = new List<Vector2>();
            mesh.GetUVs(channel, source);
            var result = new List<Vector2>(count);
            if (source.Count != oldVertexCount)
            {
                return result;
            }

            for (var i = 0; i < remap.Length; i++)
            {
                if (remap[i] >= 0)
                {
                    result.Add(source[i]);
                }
            }

            return result;
        }

        private static string NormalizeAssetPath(string path)
        {
            return string.IsNullOrEmpty(path) ? string.Empty : path.Replace('\\', '/').TrimEnd('/');
        }

        private static bool StartsWithGrassBlockPrefix(string value)
        {
            return !string.IsNullOrEmpty(value)
                && value.StartsWith(GrassBlockPrefix, System.StringComparison.OrdinalIgnoreCase);
        }

        private sealed class MeshSnapshot
        {
            public Mesh mesh;
            private Vector3[] vertices;
            private int[] triangles;
            private Vector3[] normals;
            private Vector4[] tangents;
            private Color[] colors;
            private Vector2[] uv0;
            private Vector2[] uv1;
            private Bounds bounds;

            public bool CanRestore
            {
                get { return mesh != null && vertices != null && triangles != null; }
            }

            public static MeshSnapshot Capture(Mesh mesh)
            {
                if (mesh == null)
                {
                    return null;
                }

                return new MeshSnapshot
                {
                    mesh = mesh,
                    vertices = mesh.vertices,
                    triangles = mesh.triangles,
                    normals = mesh.normals,
                    tangents = mesh.tangents,
                    colors = mesh.colors,
                    uv0 = CopyUvStream(mesh, 0),
                    uv1 = CopyUvStream(mesh, 1),
                    bounds = mesh.bounds
                };
            }

            public void Restore()
            {
                mesh.Clear();
                mesh.SetVertices(new List<Vector3>(vertices));
                if (normals != null && normals.Length == vertices.Length)
                {
                    mesh.SetNormals(new List<Vector3>(normals));
                }

                if (tangents != null && tangents.Length == vertices.Length)
                {
                    mesh.SetTangents(new List<Vector4>(tangents));
                }

                if (uv0 != null && uv0.Length == vertices.Length)
                {
                    mesh.SetUVs(0, new List<Vector2>(uv0));
                }

                if (uv1 != null && uv1.Length == vertices.Length)
                {
                    mesh.SetUVs(1, new List<Vector2>(uv1));
                }

                if (colors != null && colors.Length == vertices.Length)
                {
                    mesh.SetColors(new List<Color>(colors));
                }

                mesh.SetTriangles(triangles, 0);
                mesh.bounds = bounds;
            }

            private static Vector2[] CopyUvStream(Mesh mesh, int channel)
            {
                var source = new List<Vector2>();
                mesh.GetUVs(channel, source);
                return source.ToArray();
            }
        }
    }
}
#endif

#if UNITY_EDITOR
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public struct GrassBrushColorRematchResult
    {
        public readonly int pointCount;
        public readonly int pointUpdatedCount;
        public readonly int pointBakedShadowUpdatedCount;
        public readonly int meshCount;
        public readonly int meshUpdatedCount;
        public readonly int vertexUpdatedCount;
        public readonly int bakedShadowVertexUpdatedCount;

        public GrassBrushColorRematchResult(
            int pointCount,
            int pointUpdatedCount,
            int pointBakedShadowUpdatedCount,
            int meshCount,
            int meshUpdatedCount,
            int vertexUpdatedCount,
            int bakedShadowVertexUpdatedCount)
        {
            this.pointCount = pointCount;
            this.pointUpdatedCount = pointUpdatedCount;
            this.pointBakedShadowUpdatedCount = pointBakedShadowUpdatedCount;
            this.meshCount = meshCount;
            this.meshUpdatedCount = meshUpdatedCount;
            this.vertexUpdatedCount = vertexUpdatedCount;
            this.bakedShadowVertexUpdatedCount = bakedShadowVertexUpdatedCount;
        }

        public string ToMessage()
        {
            return $"已重新匹配草色和烘焙投影：草点颜色 {pointUpdatedCount}/{pointCount}，草点投影 {pointBakedShadowUpdatedCount}/{pointCount}，草块 Mesh {meshUpdatedCount}/{meshCount}，顶点颜色 {vertexUpdatedCount}，顶点投影 {bakedShadowVertexUpdatedCount}。";
        }
    }

    public static class GrassBrushColorRematcher
    {
        private const float GroundRayStartHeight = 5f;
        private const float GroundRayDistance = 20f;

        public static GrassBrushColorRematchResult Rematch(GrassBrushProfile profile, GrassBrushState state, Transform outputParent)
        {
            GroundColorSampler.ClearReadableTextureCache();
            GrassShadowMaskDebugSampler.ClearReadableTextureCache();

            var pointCount = state != null ? state.points.Count : 0;
            var pointUpdatedCount = RematchPoints(state, SampleBakedShadowOrNull, out var pointBakedShadowUpdatedCount);
            var meshes = CollectGeneratedMeshes(profile, outputParent);
            var meshUpdatedCount = 0;
            var vertexUpdatedCount = 0;
            var bakedShadowVertexUpdatedCount = 0;

            foreach (var meshEntry in meshes)
            {
                if (RematchMeshColors(
                    meshEntry.mesh,
                    meshEntry.localToWorld,
                    SampleBakedShadowOrNull,
                    out var updatedVertices,
                    out var updatedBakedShadowVertices))
                {
                    EditorUtility.SetDirty(meshEntry.mesh);
                    AssetDatabase.SaveAssetIfDirty(meshEntry.mesh);
                    meshUpdatedCount++;
                    vertexUpdatedCount += updatedVertices;
                    bakedShadowVertexUpdatedCount += updatedBakedShadowVertices;
                }
            }

            return new GrassBrushColorRematchResult(
                pointCount,
                pointUpdatedCount,
                pointBakedShadowUpdatedCount,
                meshes.Count,
                meshUpdatedCount,
                vertexUpdatedCount,
                bakedShadowVertexUpdatedCount);
        }

        internal static bool RematchMeshColors(Mesh mesh, Matrix4x4 localToWorld, out int updatedVertexCount)
        {
            return RematchMeshColors(
                mesh,
                localToWorld,
                SampleBakedShadowOrNull,
                out updatedVertexCount,
                out _);
        }

        internal static bool RematchMeshColors(
            Mesh mesh,
            Matrix4x4 localToWorld,
            System.Func<RaycastHit, float?> bakedShadowSampler,
            out int updatedVertexCount,
            out int updatedBakedShadowVertexCount)
        {
            updatedVertexCount = 0;
            updatedBakedShadowVertexCount = 0;
            if (mesh == null || mesh.vertexCount == 0)
            {
                return false;
            }

            var existingColors = mesh.colors;
            if (existingColors == null || existingColors.Length != mesh.vertexCount)
            {
                existingColors = GrassBrushMeshUtility.BuildVertexColors(Color.white, GrassBrushMeshUtility.AnalyzeColorData(mesh));
            }

            var colorData = GrassBrushMeshUtility.AnalyzeColorData(mesh);
            if (colorData.IslandCount == 0)
            {
                return false;
            }

            var islandColors = new Color[colorData.IslandCount];
            var islandSampled = new bool[colorData.IslandCount];
            var islandBakedShadows = new float[colorData.IslandCount];
            var islandBakedShadowSampled = new bool[colorData.IslandCount];
            for (var i = 0; i < islandColors.Length; i++)
            {
                if (TryRaycastGround(localToWorld.MultiplyPoint3x4(colorData.RootLocalPositions[i]), out var hit))
                {
                    var sample = GroundColorSampler.Sample(hit);
                    if (IsUsableGroundColor(sample.status))
                    {
                        islandColors[i] = sample.color;
                        islandSampled[i] = true;
                    }

                    var bakedShadow = bakedShadowSampler != null ? bakedShadowSampler(hit) : null;
                    if (bakedShadow.HasValue)
                    {
                        islandBakedShadows[i] = ClampBakedShadow(bakedShadow.Value);
                        islandBakedShadowSampled[i] = true;
                    }
                }
            }

            var colors = new Color[mesh.vertexCount];
            var bakedShadowUvs = GetExistingBakedShadowUvs(mesh);
            var changed = false;
            for (var i = 0; i < colors.Length; i++)
            {
                var oldColor = i < existingColors.Length ? existingColors[i] : Color.white;
                var islandIndex = i < colorData.IslandIndexByVertex.Length ? colorData.IslandIndexByVertex[i] : -1;
                if (islandIndex >= 0 && islandIndex < islandSampled.Length && islandSampled[islandIndex])
                {
                    var groundColor = islandColors[islandIndex];
                    colors[i] = new Color(groundColor.r, groundColor.g, groundColor.b, oldColor.a);
                    updatedVertexCount++;
                    if (!ApproximatelyEqual(oldColor, colors[i]))
                    {
                        changed = true;
                    }
                }
                else
                {
                    colors[i] = oldColor;
                }

                if (islandIndex >= 0 && islandIndex < islandBakedShadowSampled.Length && islandBakedShadowSampled[islandIndex])
                {
                    var oldUv = bakedShadowUvs[i];
                    bakedShadowUvs[i] = new Vector2(islandBakedShadows[islandIndex], oldUv.y);
                    updatedBakedShadowVertexCount++;
                    if (!Mathf.Approximately(oldUv.x, bakedShadowUvs[i].x))
                    {
                        changed = true;
                    }
                }
            }

            if (!changed)
            {
                updatedVertexCount = 0;
                updatedBakedShadowVertexCount = 0;
                return false;
            }

            mesh.SetColors(colors);
            mesh.SetUVs(1, bakedShadowUvs);
            return true;
        }

        internal static int RematchPoints(
            GrassBrushState state,
            System.Func<RaycastHit, float?> bakedShadowSampler,
            out int bakedShadowUpdatedCount)
        {
            bakedShadowUpdatedCount = 0;
            if (state == null || state.points == null)
            {
                return 0;
            }

            var updated = 0;
            for (var i = 0; i < state.points.Count; i++)
            {
                var point = state.points[i];
                if (!TryRaycastGround(point.position, out var hit))
                {
                    continue;
                }

                var changed = false;
                var sample = GroundColorSampler.Sample(hit);
                if (IsUsableGroundColor(sample.status))
                {
                    point.groundColor = sample.color;
                    updated++;
                    changed = true;
                }

                var bakedShadow = bakedShadowSampler != null ? bakedShadowSampler(hit) : null;
                if (bakedShadow.HasValue)
                {
                    point.bakedShadow = ClampBakedShadow(bakedShadow.Value);
                    point.hasBakedShadow = true;
                    bakedShadowUpdatedCount++;
                    changed = true;
                }

                if (!changed)
                {
                    continue;
                }

                state.points[i] = point;
            }

            return updated;
        }

        private static bool TryRaycastGround(Vector3 rootWorldPosition, out RaycastHit hit)
        {
            var origin = rootWorldPosition + Vector3.up * GroundRayStartHeight;
            return Physics.Raycast(origin, Vector3.down, out hit, GroundRayDistance);
        }

        private static bool IsUsableGroundColor(GroundColorSampleStatus status)
        {
            return status == GroundColorSampleStatus.Texture || status == GroundColorSampleStatus.MaterialColor;
        }

        private static float? SampleBakedShadowOrNull(RaycastHit hit)
        {
            var sample = GrassShadowMaskDebugSampler.Sample(hit);
            return sample.success ? ClampBakedShadow(sample.value) : (float?)null;
        }

        private static float ClampBakedShadow(float value)
        {
            return Mathf.Clamp(value, 0.0002f, 1f);
        }

        private static List<Vector2> GetExistingBakedShadowUvs(Mesh mesh)
        {
            var bakedShadowUvs = new List<Vector2>();
            mesh.GetUVs(1, bakedShadowUvs);
            while (bakedShadowUvs.Count < mesh.vertexCount)
            {
                bakedShadowUvs.Add(new Vector2(1f, 0f));
            }

            if (bakedShadowUvs.Count > mesh.vertexCount)
            {
                bakedShadowUvs.RemoveRange(mesh.vertexCount, bakedShadowUvs.Count - mesh.vertexCount);
            }

            return bakedShadowUvs;
        }

        private static List<GeneratedMeshEntry> CollectGeneratedMeshes(GrassBrushProfile profile, Transform outputParent)
        {
            var meshes = new List<GeneratedMeshEntry>();
            var seen = new HashSet<Mesh>();
            AddMeshesUnderParent(outputParent, meshes, seen);

            if (outputParent == null)
            {
                var defaultParent = GameObject.Find("GrassBrushGenerated");
                if (defaultParent != null)
                {
                    AddMeshesUnderParent(defaultParent.transform, meshes, seen);
                }
            }

            var outputFolder = NormalizeAssetFolder(profile != null ? profile.outputFolder : string.Empty);
            if (!string.IsNullOrEmpty(outputFolder))
            {
                foreach (var filter in Resources.FindObjectsOfTypeAll<MeshFilter>())
                {
                    if (!IsSceneObject(filter) || filter.sharedMesh == null || seen.Contains(filter.sharedMesh))
                    {
                        continue;
                    }

                    var meshPath = NormalizeAssetFolder(AssetDatabase.GetAssetPath(filter.sharedMesh));
                    if (IsAssetUnderFolder(meshPath, outputFolder) && IsGeneratedGrassMesh(filter, meshPath))
                    {
                        AddMesh(filter, meshes, seen);
                    }
                }
            }

            return meshes;
        }

        private static void AddMeshesUnderParent(Transform parent, List<GeneratedMeshEntry> meshes, HashSet<Mesh> seen)
        {
            if (parent == null)
            {
                return;
            }

            var filters = parent.GetComponentsInChildren<MeshFilter>(true);
            foreach (var filter in filters)
            {
                AddMesh(filter, meshes, seen);
            }
        }

        private static void AddMesh(MeshFilter filter, List<GeneratedMeshEntry> meshes, HashSet<Mesh> seen)
        {
            if (filter == null || filter.sharedMesh == null || !IsGeneratedGrassMesh(filter) || !seen.Add(filter.sharedMesh))
            {
                return;
            }

            meshes.Add(new GeneratedMeshEntry(filter.sharedMesh, filter.transform.localToWorldMatrix));
        }

        private static bool IsSceneObject(Component component)
        {
            return component != null && component.gameObject.scene.IsValid() && !EditorUtility.IsPersistent(component);
        }

        private static string NormalizeAssetFolder(string path)
        {
            return string.IsNullOrEmpty(path) ? string.Empty : path.Replace('\\', '/').TrimEnd('/');
        }

        private static bool IsAssetUnderFolder(string assetPath, string folder)
        {
            return !string.IsNullOrEmpty(assetPath)
                && !string.IsNullOrEmpty(folder)
                && assetPath.StartsWith(folder + "/", System.StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsGeneratedGrassMesh(MeshFilter filter)
        {
            var meshPath = NormalizeAssetFolder(AssetDatabase.GetAssetPath(filter.sharedMesh));
            return IsGeneratedGrassMesh(filter, meshPath);
        }

        private static bool IsGeneratedGrassMesh(MeshFilter filter, string meshPath)
        {
            if (filter == null || filter.sharedMesh == null)
            {
                return false;
            }

            if (StartsWithGrassBlockPrefix(filter.gameObject.name) || StartsWithGrassBlockPrefix(filter.sharedMesh.name))
            {
                return true;
            }

            if (string.IsNullOrEmpty(meshPath)
                || !meshPath.EndsWith(".asset", System.StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            var fileName = System.IO.Path.GetFileNameWithoutExtension(meshPath);
            return StartsWithGrassBlockPrefix(fileName);
        }

        private static bool StartsWithGrassBlockPrefix(string value)
        {
            return !string.IsNullOrEmpty(value)
                && value.StartsWith("GrassBlock_", System.StringComparison.OrdinalIgnoreCase);
        }

        private static bool ApproximatelyEqual(Color a, Color b)
        {
            return Mathf.Approximately(a.r, b.r)
                && Mathf.Approximately(a.g, b.g)
                && Mathf.Approximately(a.b, b.b)
                && Mathf.Approximately(a.a, b.a);
        }

        private struct GeneratedMeshEntry
        {
            public readonly Mesh mesh;
            public readonly Matrix4x4 localToWorld;

            public GeneratedMeshEntry(Mesh mesh, Matrix4x4 localToWorld)
            {
                this.mesh = mesh;
                this.localToWorld = localToWorld;
            }
        }
    }
}
#endif

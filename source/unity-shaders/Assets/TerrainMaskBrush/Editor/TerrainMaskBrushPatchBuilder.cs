#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush
{
    public static class TerrainMaskBrushPatchBuilder
    {
        public static Mesh CreatePatchMesh(float width, float length)
        {
            width = Mathf.Max(0.01f, width);
            length = Mathf.Max(0.01f, length);
            var halfWidth = width * 0.5f;
            var halfLength = length * 0.5f;
            var mesh = new Mesh
            {
                name = "TerrainMaskPatchMesh",
                vertices = new[]
                {
                    new Vector3(-halfWidth, 0f, -halfLength),
                    new Vector3(halfWidth, 0f, -halfLength),
                    new Vector3(-halfWidth, 0f, halfLength),
                    new Vector3(halfWidth, 0f, halfLength)
                },
                triangles = new[] { 0, 2, 1, 1, 2, 3 },
                uv = new[]
                {
                    new Vector2(0f, 0f),
                    new Vector2(1f, 0f),
                    new Vector2(0f, 1f),
                    new Vector2(1f, 1f)
                }
            };
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            mesh.RecalculateBounds();
            return mesh;
        }

        public static GameObject CreatePatchObject(string patchName, Vector3 center, float width, float length, Transform parent)
        {
            var patch = new GameObject(string.IsNullOrWhiteSpace(patchName) ? "TerrainMaskPatch" : patchName);
            Undo.RegisterCreatedObjectUndo(patch, "Create Terrain Mask Patch");
            patch.transform.SetParent(parent, false);
            patch.transform.position = center;

            var mesh = CreatePatchMesh(width, length);
            var meshFilter = patch.AddComponent<MeshFilter>();
            meshFilter.sharedMesh = mesh;
            patch.AddComponent<MeshRenderer>();
            var meshCollider = patch.AddComponent<MeshCollider>();
            meshCollider.sharedMesh = mesh;
            return patch;
        }

        public static void ResetProfileForPatch(TerrainMaskBrushProfile profile)
        {
        }
    }
}
#endif

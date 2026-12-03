using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class MeshLatticeWorkObjectOwner : IDisposable
    {
        public GameObject GameObject { get; private set; }
        public Mesh Mesh { get; private set; }
        public MeshCollider Collider { get; private set; }

        public static MeshLatticeWorkObjectOwner Create(CombinedMeshData data, Material[] materials)
        {
            var mesh = new Mesh { name = "MeshLattice_Work", hideFlags = HideFlags.DontSaveInEditor };
            if (data.Positions.Length > 65535) mesh.indexFormat = IndexFormat.UInt32;
            mesh.vertices = data.Positions;
            mesh.subMeshCount = data.SubMeshes.Count;
            for (var i = 0; i < data.SubMeshes.Count; i++) mesh.SetTriangles(data.SubMeshes[i], i);
            mesh.RecalculateNormals(); mesh.RecalculateTangents(); mesh.RecalculateBounds();
            var go = new GameObject("__MeshLattice_Work") { hideFlags = HideFlags.DontSaveInEditor };
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            go.AddComponent<MeshRenderer>().sharedMaterials = materials ?? Array.Empty<Material>();
            var collider = go.AddComponent<MeshCollider>(); collider.sharedMesh = mesh; collider.hideFlags = HideFlags.HideInInspector | HideFlags.DontSaveInEditor;
            return new MeshLatticeWorkObjectOwner { GameObject = go, Mesh = mesh, Collider = collider };
        }

        public void Dispose()
        {
            if (GameObject != null) UnityEngine.Object.DestroyImmediate(GameObject);
            if (Mesh != null) UnityEngine.Object.DestroyImmediate(Mesh);
            GameObject = null; Mesh = null;
        }
    }
}

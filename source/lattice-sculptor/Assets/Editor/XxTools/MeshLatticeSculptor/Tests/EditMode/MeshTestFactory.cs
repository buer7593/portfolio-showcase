using UnityEngine;

namespace XxTools.MeshLatticeSculptor.Tests
{
    internal static class MeshTestFactory
    {
        public static GameObject CreateTriangle(string name, Vector3 position, Vector3 scale)
        {
            var go = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            go.transform.position = position;
            go.transform.localScale = scale;
            var mesh = new Mesh { name = name + "Mesh" };
            mesh.vertices = new[] { Vector3.zero, Vector3.right, Vector3.up };
            mesh.triangles = new[] { 0, 1, 2 };
            mesh.RecalculateNormals();
            go.GetComponent<MeshFilter>().sharedMesh = mesh;
            return go;
        }
    }
}

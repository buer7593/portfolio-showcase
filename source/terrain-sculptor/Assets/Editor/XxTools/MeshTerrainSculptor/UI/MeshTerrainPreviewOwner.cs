using System;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainPreviewOwner : IDisposable
    {
        private GameObject preview;
        public GameObject Create(string name)
        {
            if (preview == null)
            {
                preview = new GameObject(name) { hideFlags = HideFlags.HideInHierarchy | HideFlags.DontSaveInEditor };
                preview.AddComponent<MeshFilter>();
                preview.AddComponent<MeshRenderer>();
            }
            else
            {
                preview.name = name;
            }
            return preview;
        }

        public GameObject Show(string name, Mesh mesh, Material material)
        {
            GameObject gameObject = Create(name);
            gameObject.GetComponent<MeshFilter>().sharedMesh = mesh;
            gameObject.GetComponent<MeshRenderer>().sharedMaterial = material;
            return gameObject;
        }
        public void Dispose()
        {
            if (preview != null) UnityEngine.Object.DestroyImmediate(preview);
            preview = null;
        }
    }
}

#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public readonly struct GrassBrushSourceRenderer
    {
        public readonly Mesh mesh;
        public readonly Matrix4x4 localMatrix;
        public readonly Material[] materials;

        public GrassBrushSourceRenderer(Mesh mesh, Matrix4x4 localMatrix, Material[] materials)
        {
            this.mesh = mesh;
            this.localMatrix = localMatrix;
            this.materials = materials;
        }
    }

    public sealed class GrassBrushSourceRendererSet : IDisposable
    {
        public readonly List<GrassBrushSourceRenderer> renderers = new List<GrassBrushSourceRenderer>();
        private readonly GameObject loadedPrefabRoot;

        public GrassBrushSourceRendererSet(GameObject loadedPrefabRoot)
        {
            this.loadedPrefabRoot = loadedPrefabRoot;
        }

        public void Dispose()
        {
            if (loadedPrefabRoot != null)
            {
                PrefabUtility.UnloadPrefabContents(loadedPrefabRoot);
            }
        }
    }

    public static class GrassBrushSourceUtility
    {
        public static GrassBrushSourceRendererSet CollectRenderers(GrassBrushItem item)
        {
            if (item.mesh != null)
            {
                var meshSet = new GrassBrushSourceRendererSet(null);
                meshSet.renderers.Add(new GrassBrushSourceRenderer(
                    item.mesh,
                    Matrix4x4.identity,
                    item.materialTemplate != null ? new[] { item.materialTemplate } : Array.Empty<Material>()));
                return meshSet;
            }

            if (item.prefab == null)
            {
                return new GrassBrushSourceRendererSet(null);
            }

            var prefabPath = AssetDatabase.GetAssetPath(item.prefab);
            var loadedRoot = !string.IsNullOrEmpty(prefabPath) ? PrefabUtility.LoadPrefabContents(prefabPath) : null;
            var root = loadedRoot != null ? loadedRoot : item.prefab;
            var renderers = new GrassBrushSourceRendererSet(loadedRoot);
            var filters = root.GetComponentsInChildren<MeshFilter>(true);
            foreach (var filter in filters)
            {
                if (filter.sharedMesh == null)
                {
                    continue;
                }

                var renderer = filter.GetComponent<MeshRenderer>();
                renderers.renderers.Add(new GrassBrushSourceRenderer(
                    filter.sharedMesh,
                    filter.transform.localToWorldMatrix,
                    renderer != null ? renderer.sharedMaterials : Array.Empty<Material>()));
            }

            return renderers;
        }

        public static Material ResolveMaterial(Material itemMaterial, IReadOnlyList<Material> sourceMaterials, int subMesh, Material fallbackMaterial)
        {
            if (itemMaterial != null)
            {
                return itemMaterial;
            }

            if (sourceMaterials != null
                && subMesh >= 0
                && subMesh < sourceMaterials.Count
                && sourceMaterials[subMesh] != null)
            {
                return sourceMaterials[subMesh];
            }

            return fallbackMaterial;
        }
    }
}
#endif

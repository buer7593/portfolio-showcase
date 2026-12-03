using System.Collections.Generic;
using UnityEngine;

namespace AdventurerGuild.SceneInteraction
{
    public sealed class GuildSelectionOutline : MonoBehaviour
    {
        private const string OutlineShaderName = "Xx/Selection/RuntimeOutline";

        [SerializeField] private Color outlineColor = new Color(1f, 0.78f, 0.18f, 0.9f);
        [SerializeField] private float outlineWidth = 0.014f;

        private readonly List<GameObject> outlineObjects = new List<GameObject>();
        private Material outlineMaterial;

        public void Show()
        {
            if (outlineObjects.Count == 0)
            {
                BuildOutlineObjects();
            }

            for (int i = 0; i < outlineObjects.Count; i++)
            {
                outlineObjects[i].SetActive(true);
            }
        }

        public void Hide()
        {
            for (int i = 0; i < outlineObjects.Count; i++)
            {
                if (outlineObjects[i] != null)
                {
                    outlineObjects[i].SetActive(false);
                }
            }
        }

        private void OnDisable()
        {
            Hide();
        }

        private void OnDestroy()
        {
            for (int i = 0; i < outlineObjects.Count; i++)
            {
                if (outlineObjects[i] != null)
                {
                    Destroy(outlineObjects[i]);
                }
            }

            if (outlineMaterial != null)
            {
                Destroy(outlineMaterial);
            }
        }

        private void BuildOutlineObjects()
        {
            EnsureOutlineMaterial();

            MeshRenderer[] meshRenderers = GetComponentsInChildren<MeshRenderer>(true);
            for (int i = 0; i < meshRenderers.Length; i++)
            {
                if (!IsVisibleSourceRenderer(meshRenderers[i]))
                {
                    continue;
                }

                MeshFilter meshFilter = meshRenderers[i].GetComponent<MeshFilter>();
                if (meshFilter != null && meshFilter.sharedMesh != null)
                {
                    CreateMeshOutline(meshRenderers[i], meshFilter.sharedMesh);
                }
            }

            SkinnedMeshRenderer[] skinnedRenderers = GetComponentsInChildren<SkinnedMeshRenderer>(true);
            for (int i = 0; i < skinnedRenderers.Length; i++)
            {
                if (!IsVisibleSourceRenderer(skinnedRenderers[i]))
                {
                    continue;
                }

                if (skinnedRenderers[i].sharedMesh != null)
                {
                    CreateSkinnedMeshOutline(skinnedRenderers[i]);
                }
            }
        }

        private void EnsureOutlineMaterial()
        {
            if (outlineMaterial != null)
            {
                return;
            }

            Shader outlineShader = Shader.Find(OutlineShaderName);
            if (outlineShader == null)
            {
                Debug.LogWarning($"Missing outline shader: {OutlineShaderName}", this);
                return;
            }

            outlineMaterial = new Material(outlineShader)
            {
                name = "Runtime_SelectionOutline"
            };
            outlineMaterial.SetColor("_OutlineColor", outlineColor);
            outlineMaterial.SetFloat("_OutlineWidth", outlineWidth);
        }

        private void CreateMeshOutline(MeshRenderer sourceRenderer, Mesh sourceMesh)
        {
            if (outlineMaterial == null || sourceRenderer == null)
            {
                return;
            }

            GameObject outlineObject = new GameObject($"{sourceRenderer.name}_SelectionOutline");
            CopyTransform(sourceRenderer.transform, outlineObject.transform);
            outlineObject.layer = ResolveOutlineLayer(sourceRenderer.gameObject.layer);

            MeshFilter meshFilter = outlineObject.AddComponent<MeshFilter>();
            meshFilter.sharedMesh = sourceMesh;

            MeshRenderer outlineRenderer = outlineObject.AddComponent<MeshRenderer>();
            outlineRenderer.sharedMaterial = outlineMaterial;
            outlineRenderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            outlineRenderer.receiveShadows = false;
            outlineRenderer.lightProbeUsage = UnityEngine.Rendering.LightProbeUsage.Off;
            outlineRenderer.reflectionProbeUsage = UnityEngine.Rendering.ReflectionProbeUsage.Off;

            outlineObjects.Add(outlineObject);
        }

        private void CreateSkinnedMeshOutline(SkinnedMeshRenderer sourceRenderer)
        {
            if (outlineMaterial == null || sourceRenderer == null)
            {
                return;
            }

            GameObject outlineObject = new GameObject($"{sourceRenderer.name}_SelectionOutline");
            CopyTransform(sourceRenderer.transform, outlineObject.transform);
            outlineObject.layer = ResolveOutlineLayer(sourceRenderer.gameObject.layer);

            SkinnedMeshRenderer outlineRenderer = outlineObject.AddComponent<SkinnedMeshRenderer>();
            outlineRenderer.sharedMesh = sourceRenderer.sharedMesh;
            outlineRenderer.bones = sourceRenderer.bones;
            outlineRenderer.rootBone = sourceRenderer.rootBone;
            outlineRenderer.localBounds = sourceRenderer.localBounds;
            outlineRenderer.sharedMaterial = outlineMaterial;
            outlineRenderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            outlineRenderer.receiveShadows = false;
            outlineRenderer.lightProbeUsage = UnityEngine.Rendering.LightProbeUsage.Off;
            outlineRenderer.reflectionProbeUsage = UnityEngine.Rendering.ReflectionProbeUsage.Off;

            outlineObjects.Add(outlineObject);
        }

        private bool IsVisibleSourceRenderer(Renderer sourceRenderer)
        {
            return sourceRenderer != null
                && sourceRenderer.enabled
                && sourceRenderer.gameObject.activeInHierarchy
                && !sourceRenderer.name.EndsWith("_SelectionOutline", System.StringComparison.Ordinal);
        }

        private int ResolveOutlineLayer(int fallbackLayer)
        {
            int ignoreRaycastLayer = LayerMask.NameToLayer("Ignore Raycast");
            return ignoreRaycastLayer >= 0 ? ignoreRaycastLayer : fallbackLayer;
        }

        private void CopyTransform(Transform source, Transform target)
        {
            target.SetParent(source.parent, false);
            target.localPosition = source.localPosition;
            target.localRotation = source.localRotation;
            target.localScale = source.localScale;
        }
    }
}

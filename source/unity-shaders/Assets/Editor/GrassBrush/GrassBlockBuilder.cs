#if UNITY_EDITOR
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace SampleProject.EditorTools.GrassBrush
{
    public static class GrassBlockBuilder
    {
        private const int MaxVerticesPerMesh = 60000;
        private const string GrassBlockPrefix = "GrassBlock_";

        public static List<GameObject> BuildBlocks(GrassBrushProfile profile, IReadOnlyList<GrassScatterPoint> points, Transform parent)
        {
            var created = new List<GameObject>();
            if (profile == null || points == null || points.Count == 0)
            {
                return created;
            }

            EnsureFolder(profile.outputFolder);
            var shader = Shader.Find("SampleProject/Env/GrassBrushLit");
            var fallbackMaterial = (Material)null;
            var outputWorldToLocal = parent != null ? parent.worldToLocalMatrix : Matrix4x4.identity;
            var nextBlockIndex = GetNextGrassBlockIndex(profile.outputFolder);
            var batches = CreateBatches(profile, points, outputWorldToLocal, nextBlockIndex);

            foreach (var batch in batches)
            {
                var mesh = batch.BuildMesh();
                if (mesh.vertexCount == 0)
                {
                    Object.DestroyImmediate(mesh);
                    continue;
                }

                var meshPath = AssetDatabase.GenerateUniqueAssetPath($"{profile.outputFolder}/{batch.name}.asset");
                AssetDatabase.CreateAsset(mesh, meshPath);

                var block = new GameObject(batch.name);
                Undo.RegisterCreatedObjectUndo(block, "Create Grass Block");
                if (parent != null)
                {
                    block.transform.SetParent(parent, false);
                }

                var filter = block.AddComponent<MeshFilter>();
                var renderer = block.AddComponent<MeshRenderer>();
                filter.sharedMesh = mesh;
                GrassBrushShadowUtility.DisableShadowCasting(renderer);
                if (batch.material == null && fallbackMaterial == null)
                {
                    fallbackMaterial = GetOrCreateFallbackMaterial(profile, shader, points);
                }

                renderer.sharedMaterial = batch.material != null ? batch.material : fallbackMaterial;
                created.Add(block);
            }

            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            return created;
        }

        internal static Mesh BuildPreviewMesh(Mesh mesh, int subMesh, Matrix4x4 sourceLocalMatrix, GrassScatterPoint point)
        {
            if (mesh == null)
            {
                return null;
            }

            var batch = new GrassMeshBatch("GrassBrushPreviewMesh", null);
            batch.Add(mesh, subMesh, sourceLocalMatrix, point, Matrix4x4.identity);
            var previewMesh = batch.BuildMesh();
            previewMesh.hideFlags = HideFlags.HideAndDontSave;
            return previewMesh;
        }

        private static Material GetOrCreateFallbackMaterial(GrassBrushProfile profile, Shader shader, IReadOnlyList<GrassScatterPoint> points)
        {
            var matPath = $"{profile.outputFolder}/GrassBrushLit_Default.mat";
            var material = AssetDatabase.LoadAssetAtPath<Material>(matPath);
            if (material != null)
            {
                CopyFirstSourceBaseMap(profile, points, material);
                EnsureDefaultGrassBrushSettings(material);
                EditorUtility.SetDirty(material);
                return material;
            }

            material = new Material(shader != null ? shader : Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushLit_Default"
            };
            CopyFirstSourceBaseMap(profile, points, material);
            EnsureDefaultGrassBrushSettings(material);
            AssetDatabase.CreateAsset(material, matPath);
            return material;
        }

        private static void EnsureDefaultGrassBrushSettings(Material material)
        {
            if (material == null)
            {
                return;
            }

            if (material.HasProperty("_OutlineIntensity"))
            {
                material.SetFloat("_OutlineIntensity", 1f);
            }

            if (material.HasProperty("_ColorStrength"))
            {
                material.SetFloat("_ColorStrength", 1f);
            }
        }

        private static void CopyFirstSourceBaseMap(GrassBrushProfile profile, IReadOnlyList<GrassScatterPoint> points, Material material)
        {
            foreach (var point in points)
            {
                if (point.itemIndex < 0 || point.itemIndex >= profile.items.Count)
                {
                    continue;
                }

                var item = profile.items[point.itemIndex];
                var template = item.materialTemplate;
                if (template == null)
                {
                    using (var sources = GrassBrushSourceUtility.CollectRenderers(item))
                    {
                        foreach (var source in sources.renderers)
                        {
                            if (source.materials != null && source.materials.Length > 0 && source.materials[0] != null)
                            {
                                template = source.materials[0];
                                break;
                            }
                        }
                    }
                }

                if (template == null)
                {
                    continue;
                }

                var textureProperty = template.HasProperty("_BaseMap") ? "_BaseMap" : template.HasProperty("_MainTex") ? "_MainTex" : string.Empty;
                var texture = !string.IsNullOrEmpty(textureProperty) ? template.GetTexture(textureProperty) : template.mainTexture;
                if (texture != null && material.HasProperty("_BaseMap"))
                {
                    material.SetTexture("_BaseMap", texture);
                    if (!string.IsNullOrEmpty(textureProperty))
                    {
                        material.SetTextureScale("_BaseMap", template.GetTextureScale(textureProperty));
                        material.SetTextureOffset("_BaseMap", template.GetTextureOffset(textureProperty));
                    }

                    return;
                }
            }
        }

        private static List<GrassMeshBatch> CreateBatches(
            GrassBrushProfile profile,
            IReadOnlyList<GrassScatterPoint> points,
            Matrix4x4 outputWorldToLocal,
            int firstBlockIndex)
        {
            var batches = new List<GrassMeshBatch>();
            var currentByMaterial = new Dictionary<Material, GrassMeshBatch>();
            var currentWithoutMaterial = (GrassMeshBatch)null;
            var nextBlockIndex = Mathf.Max(1, firstBlockIndex);

            for (var i = 0; i < points.Count; i++)
            {
                var point = points[i];
                if (point.itemIndex < 0 || point.itemIndex >= profile.items.Count)
                {
                    continue;
                }

                var item = profile.items[point.itemIndex];
                using (var sources = GrassBrushSourceUtility.CollectRenderers(item))
                {
                    foreach (var source in sources.renderers)
                    {
                        var subMeshCount = Mathf.Max(1, source.mesh.subMeshCount);
                        for (var subMesh = 0; subMesh < subMeshCount; subMesh++)
                        {
                            var material = ResolveSourceMaterial(item, source, subMesh);
                            var current = (GrassMeshBatch)null;
                            if (material == null)
                            {
                                current = currentWithoutMaterial;
                            }
                            else
                            {
                                currentByMaterial.TryGetValue(material, out current);
                            }

                            if (current == null)
                            {
                                current = new GrassMeshBatch(FormatGrassBlockName(nextBlockIndex++), material);
                                if (material == null)
                                {
                                    currentWithoutMaterial = current;
                                }
                                else
                                {
                                    currentByMaterial.Add(material, current);
                                }

                                batches.Add(current);
                            }

                            if (current.VertexCount + source.mesh.vertexCount > MaxVerticesPerMesh)
                            {
                                current = new GrassMeshBatch(FormatGrassBlockName(nextBlockIndex++), material);
                                if (material == null)
                                {
                                    currentWithoutMaterial = current;
                                }
                                else
                                {
                                    currentByMaterial[material] = current;
                                }

                                batches.Add(current);
                            }

                            current.Add(source.mesh, subMesh, source.localMatrix, point, outputWorldToLocal);
                        }
                    }
                }
            }

            return batches;
        }

        internal static int GetNextGrassBlockIndex(string outputFolder)
        {
            var normalizedOutput = NormalizeAssetFolder(outputFolder);
            if (string.IsNullOrEmpty(normalizedOutput) || !AssetDatabase.IsValidFolder(normalizedOutput))
            {
                return 1;
            }

            var maxIndex = 0;
            var guids = AssetDatabase.FindAssets("t:Mesh", new[] { normalizedOutput });
            foreach (var guid in guids)
            {
                var path = NormalizeAssetFolder(AssetDatabase.GUIDToAssetPath(guid));
                if (!path.EndsWith(".asset", System.StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var fileName = Path.GetFileNameWithoutExtension(path);
                if (string.IsNullOrEmpty(fileName)
                    || !fileName.StartsWith(GrassBlockPrefix, System.StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var suffix = fileName.Substring(GrassBlockPrefix.Length);
                if (int.TryParse(suffix, out var index) && index > maxIndex)
                {
                    maxIndex = index;
                }
            }

            return maxIndex + 1;
        }

        private static string FormatGrassBlockName(int index)
        {
            return $"{GrassBlockPrefix}{Mathf.Max(1, index):D2}";
        }

        private static string NormalizeAssetFolder(string path)
        {
            return string.IsNullOrEmpty(path)
                ? string.Empty
                : path.Replace('\\', '/').TrimEnd('/');
        }

        private static Material ResolveSourceMaterial(GrassBrushItem item, GrassBrushSourceRenderer source, int subMesh)
        {
            return GrassBrushSourceUtility.ResolveMaterial(item.materialTemplate, source.materials, subMesh, null);
        }

        private static void EnsureFolder(string folder)
        {
            if (AssetDatabase.IsValidFolder(folder))
            {
                return;
            }

            var parts = folder.Split('/');
            var current = parts[0];
            for (var i = 1; i < parts.Length; i++)
            {
                var next = $"{current}/{parts[i]}";
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, parts[i]);
                }

                current = next;
            }
        }

        private sealed class GrassMeshBatch
        {
            private const float DefaultBakedShadow = 1f;

            public readonly string name;
            public readonly Material material;
            private readonly List<Vector3> vertices = new List<Vector3>();
            private readonly List<Vector3> normals = new List<Vector3>();
            private readonly List<Vector4> tangents = new List<Vector4>();
            private readonly List<Vector2> uvs = new List<Vector2>();
            private readonly List<Vector2> bakedShadowUvs = new List<Vector2>();
            private readonly List<Color> colors = new List<Color>();
            private readonly List<int> triangles = new List<int>();
            private readonly Dictionary<Mesh, GrassBrushMeshColorData> colorDataCache = new Dictionary<Mesh, GrassBrushMeshColorData>();

            public int VertexCount => vertices.Count;

            public GrassMeshBatch(string name, Material material)
            {
                this.name = name;
                this.material = material;
            }

            public void Add(
                Mesh mesh,
                int subMesh,
                Matrix4x4 sourceLocalMatrix,
                GrassScatterPoint point,
                Matrix4x4 outputWorldToLocal)
            {
                var baseVertex = vertices.Count;
                var sourceVertices = mesh.vertices;
                var sourceNormals = mesh.normals;
                var sourceTangents = mesh.tangents;
                var sourceUvs = mesh.uv;
                var sourceToWorld = Matrix4x4.TRS(point.position, point.rotation, point.scale) * sourceLocalMatrix;
                var matrix = outputWorldToLocal * sourceToWorld;
                var normalMatrix = matrix.inverse.transpose;
                if (!colorDataCache.TryGetValue(mesh, out var colorData) || colorData == null)
                {
                    colorData = GrassBrushMeshUtility.AnalyzeColorData(mesh);
                    colorDataCache[mesh] = colorData;
                }

                var vertexColors = GrassBrushMeshUtility.BuildVertexColors(point.groundColor, colorData, sourceToWorld);
                var bakedShadow = GetSafeBakedShadow(point);

                for (var i = 0; i < sourceVertices.Length; i++)
                {
                    vertices.Add(matrix.MultiplyPoint3x4(sourceVertices[i]));
                    normals.Add(sourceNormals.Length == sourceVertices.Length
                        ? normalMatrix.MultiplyVector(sourceNormals[i]).normalized
                        : point.normal);
                    tangents.Add(sourceTangents.Length == sourceVertices.Length ? sourceTangents[i] : new Vector4(1f, 0f, 0f, 1f));
                    uvs.Add(sourceUvs.Length == sourceVertices.Length ? sourceUvs[i] : Vector2.zero);
                    bakedShadowUvs.Add(new Vector2(bakedShadow, 0f));
                    colors.Add(vertexColors[i]);
                }

                var sourceTriangles = subMesh >= 0 && subMesh < mesh.subMeshCount
                    ? mesh.GetTriangles(subMesh)
                    : mesh.triangles;
                for (var i = 0; i < sourceTriangles.Length; i++)
                {
                    triangles.Add(baseVertex + sourceTriangles[i]);
                }
            }

            public Mesh BuildMesh()
            {
                var mesh = new Mesh
                {
                    name = name
                };
                mesh.SetVertices(vertices);
                mesh.SetNormals(normals);
                mesh.SetTangents(tangents);
                mesh.SetUVs(0, uvs);
                mesh.SetUVs(1, bakedShadowUvs);
                mesh.SetColors(colors);
                mesh.SetTriangles(triangles, 0);
                mesh.RecalculateBounds();
                return mesh;
            }

            private static float GetSafeBakedShadow(GrassScatterPoint point)
            {
                if (!point.hasBakedShadow || float.IsNaN(point.bakedShadow))
                {
                    return DefaultBakedShadow;
                }

                return Mathf.Clamp(point.bakedShadow, 0.0002f, 1f);
            }
        }
    }

    public static class GrassBrushShadowUtility
    {
        public static void DisableShadowCasting(MeshRenderer renderer)
        {
            if (renderer == null)
            {
                return;
            }

            renderer.shadowCastingMode = ShadowCastingMode.Off;
            renderer.lightProbeUsage = LightProbeUsage.BlendProbes;
        }

        public static int RepairGeneratedRenderers(GrassBrushProfile profile, Transform outputParent)
        {
            var renderers = CollectGeneratedRenderers(profile, outputParent);
            var repaired = 0;
            foreach (var renderer in renderers)
            {
                var needsRepair = renderer.shadowCastingMode != ShadowCastingMode.Off
                    || renderer.lightProbeUsage != LightProbeUsage.BlendProbes;
                if (!needsRepair)
                {
                    continue;
                }

                Undo.RecordObject(renderer, "Repair Grass Brush Shadow Casting");
                DisableShadowCasting(renderer);
                EditorUtility.SetDirty(renderer);
                repaired++;
            }

            if (repaired > 0)
            {
                EditorSceneManager.MarkSceneDirty(SceneManager.GetActiveScene());
            }

            return repaired;
        }

        private static HashSet<MeshRenderer> CollectGeneratedRenderers(GrassBrushProfile profile, Transform outputParent)
        {
            var renderers = new HashSet<MeshRenderer>();
            var outputFolder = NormalizeAssetFolder(profile != null ? profile.outputFolder : string.Empty);
            if (string.IsNullOrEmpty(outputFolder))
            {
                return renderers;
            }

            AddOutputFolderRenderersUnderParent(outputParent, outputFolder, renderers);

            if (outputParent == null)
            {
                var defaultParent = GameObject.Find("GrassBrushGenerated");
                if (defaultParent != null)
                {
                    AddOutputFolderRenderersUnderParent(defaultParent.transform, outputFolder, renderers);
                }
            }

            return renderers;
        }

        private static void AddOutputFolderRenderersUnderParent(Transform parent, string outputFolder, HashSet<MeshRenderer> renderers)
        {
            if (parent == null)
            {
                return;
            }

            foreach (var renderer in parent.GetComponentsInChildren<MeshRenderer>(true))
            {
                if (!IsSceneObject(renderer))
                {
                    continue;
                }

                var filter = renderer.GetComponent<MeshFilter>();
                var meshPath = filter != null && filter.sharedMesh != null
                    ? NormalizeAssetFolder(AssetDatabase.GetAssetPath(filter.sharedMesh))
                    : string.Empty;
                if (IsAssetUnderFolder(meshPath, outputFolder))
                {
                    renderers.Add(renderer);
                }
            }
        }

        private static bool IsSceneObject(Component component)
        {
            return component != null
                && component.gameObject != null
                && component.gameObject.scene.IsValid()
                && !EditorUtility.IsPersistent(component);
        }

        private static bool IsAssetUnderFolder(string assetPath, string folder)
        {
            return assetPath.Equals(folder, System.StringComparison.OrdinalIgnoreCase)
                || assetPath.StartsWith(folder + "/", System.StringComparison.OrdinalIgnoreCase);
        }

        private static string NormalizeAssetFolder(string path)
        {
            return string.IsNullOrEmpty(path)
                ? string.Empty
                : path.Replace('\\', '/').TrimEnd('/');
        }
    }
}
#endif

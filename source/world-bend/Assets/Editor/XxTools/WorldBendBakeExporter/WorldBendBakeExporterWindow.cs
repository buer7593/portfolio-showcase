using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using Unity.Collections;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace XxTools.WorldBendBakeExporter
{
    internal readonly struct WorldBendSnapshot
    {
        public readonly bool Enabled;
        public readonly Vector3 Origin;
        public readonly float Strength;
        public readonly float StartDistance;
        public readonly float MaxOffset;
        public readonly int Mode;
        public readonly Vector2 AxisXZ;

        public WorldBendSnapshot(bool enabled, Vector3 origin, float strength, float startDistance, float maxOffset, int mode, Vector2 axisXZ)
        {
            Enabled = enabled;
            Origin = origin;
            Strength = strength;
            StartDistance = Mathf.Max(0f, startDistance);
            MaxOffset = Mathf.Max(0f, maxOffset);
            Mode = mode;
            AxisXZ = axisXZ.sqrMagnitude > 0.0001f ? axisXZ.normalized : Vector2.up;
        }

        public static WorldBendSnapshot Capture()
        {
            var origin = Shader.GetGlobalVector("_WorldBendOrigin");
            var parameters = Shader.GetGlobalVector("_WorldBendParams");
            var axis = Shader.GetGlobalVector("_WorldBendAxis");
            var force = Shader.GetGlobalFloat("_WorldBendForce");
            var enabled = Mathf.Clamp01(Mathf.Max(0f, force) * origin.w) > 0f && Mathf.Abs(parameters.x) > 0.000001f;
            return new WorldBendSnapshot(enabled, new Vector3(origin.x, origin.y, origin.z), parameters.x * Mathf.Clamp01(Mathf.Max(0f, force) * origin.w), parameters.y, parameters.z, Mathf.RoundToInt(parameters.w), new Vector2(axis.x, axis.z));
        }

        public Vector3 Apply(Vector3 positionWS)
        {
            if (!Enabled)
            {
                return positionWS;
            }

            var delta = new Vector2(positionWS.x - Origin.x, positionWS.z - Origin.z);
            var distance = Mode == 0 ? delta.magnitude : Mathf.Abs(Vector2.Dot(delta, AxisXZ));
            distance = Mathf.Max(0f, distance - StartDistance);
            var offset = distance * distance * Strength;
            if (MaxOffset > 0f)
            {
                offset = Mathf.Clamp(offset, -MaxOffset, MaxOffset);
            }

            positionWS.y -= offset;
            return positionWS;
        }
    }

    internal static class WorldBendMeshBaker
    {
        public static Mesh BakeToWorldMesh(Mesh source, Matrix4x4 localToWorld, WorldBendSnapshot bend)
        {
            if (source == null)
            {
                throw new ArgumentNullException(nameof(source));
            }

            using (var meshDataArray = UnityEditor.MeshUtility.AcquireReadOnlyMeshData(source))
            {
                var sourceData = meshDataArray[0];
                if (sourceData.vertexCount == 0)
                {
                    throw new InvalidOperationException("Mesh 没有顶点：" + source.name);
                }

                var baked = new Mesh
                {
                    name = source.name + "_WorldBendBaked",
                    indexFormat = sourceData.indexFormat
                };

                using (var sourceVertices = new NativeArray<Vector3>(sourceData.vertexCount, Allocator.Temp, NativeArrayOptions.UninitializedMemory))
                {
                    sourceData.GetVertices(sourceVertices);
                    var vertices = new Vector3[sourceVertices.Length];
                    for (var i = 0; i < vertices.Length; i++)
                    {
                        vertices[i] = bend.Apply(localToWorld.MultiplyPoint3x4(sourceVertices[i]));
                    }

                    baked.vertices = vertices;
                }

                CopyVertexChannels(sourceData, baked);
                baked.subMeshCount = sourceData.subMeshCount;
                for (var subMesh = 0; subMesh < sourceData.subMeshCount; subMesh++)
                {
                    var descriptor = sourceData.GetSubMesh(subMesh);
                    using (var indices = new NativeArray<int>(descriptor.indexCount, Allocator.Temp, NativeArrayOptions.UninitializedMemory))
                    {
                        sourceData.GetIndices(indices, subMesh, true);
                        var bakedIndices = indices.ToArray();
                        WorldBendWinding.CorrectForTransform(bakedIndices, descriptor.topology, localToWorld.determinant);
                        baked.SetIndices(bakedIndices, descriptor.topology, subMesh, false);
                    }
                }

                baked.RecalculateNormals();
                if (sourceData.HasVertexAttribute(VertexAttribute.TexCoord0))
                {
                    baked.RecalculateTangents();
                }

                baked.RecalculateBounds();
                return baked;
            }
        }

        private static void CopyVertexChannels(Mesh.MeshData sourceData, Mesh destination)
        {
            if (sourceData.HasVertexAttribute(VertexAttribute.Color))
            {
                using (var colors = new NativeArray<Color32>(sourceData.vertexCount, Allocator.Temp, NativeArrayOptions.UninitializedMemory))
                {
                    sourceData.GetColors(colors);
                    destination.colors32 = colors.ToArray();
                }
            }

            for (var channel = 0; channel < 8; channel++)
            {
                var attribute = (VertexAttribute)((int)VertexAttribute.TexCoord0 + channel);
                if (!sourceData.HasVertexAttribute(attribute))
                {
                    continue;
                }

                using (var uvs = new NativeArray<Vector4>(sourceData.vertexCount, Allocator.Temp, NativeArrayOptions.UninitializedMemory))
                {
                    sourceData.GetUVs(channel, uvs);
                    destination.SetUVs(channel, uvs.ToArray());
                }
            }
        }
    }

    internal static class WorldBendFbxExporter
    {
        private const string FbxExporterTypeName = "UnityEditor.Formats.Fbx.Exporter.ModelExporter, Unity.Formats.Fbx.Editor";

        public static string ExportSelected(string outputName)
        {
            var bend = WorldBendSnapshot.Capture();
            if (!bend.Enabled)
            {
                throw new InvalidOperationException("当前 World Bend 未启用，或强度为 0。");
            }

            var filters = Selection.gameObjects
                .Where(item => item != null)
                .SelectMany(item => item.GetComponentsInChildren<MeshFilter>(true))
                .Where(filter => filter != null && filter.sharedMesh != null && filter.GetComponent<MeshRenderer>() != null)
                .Distinct()
                .ToArray();
            if (filters.Length == 0)
            {
                throw new InvalidOperationException("请先选择一个或多个包含 MeshFilter + MeshRenderer 的场景对象或父层级。");
            }

            var scene = SceneManager.GetActiveScene();
            if (string.IsNullOrWhiteSpace(scene.path))
            {
                throw new InvalidOperationException("请先保存当前场景，再执行导出。");
            }

            var safeName = Sanitize(string.IsNullOrWhiteSpace(outputName) ? scene.name + "_WorldBend" : outputName);
            var rootFolder = $"Assets/Res/Art/Maps/BattleMap/{Sanitize(scene.name)}/Models";
            EnsureFolders(rootFolder);
            var folder = AssetDatabase.GenerateUniqueAssetPath($"{rootFolder}/{DateTime.Now:yyyyMMdd_HHmmss}_{safeName}");
            EnsureFolders(folder);

            var exportRoot = new GameObject(safeName);
            try
            {
                foreach (var filter in filters)
                {
                    var bakedMesh = WorldBendMeshBaker.BakeToWorldMesh(filter.sharedMesh, filter.transform.localToWorldMatrix, bend);
                    var meshPath = AssetDatabase.GenerateUniqueAssetPath($"{folder}/{Sanitize(filter.name)}_Baked.asset");
                    AssetDatabase.CreateAsset(bakedMesh, meshPath);

                    var child = new GameObject(filter.name);
                    child.transform.SetParent(exportRoot.transform, false);
                    child.AddComponent<MeshFilter>().sharedMesh = bakedMesh;
                    child.AddComponent<MeshRenderer>().sharedMaterials = filter.GetComponent<MeshRenderer>().sharedMaterials;
                }

                AssetDatabase.SaveAssets();
                var fbxPath = $"{folder}/{safeName}.fbx";
                ExportWithUnityFbx(exportRoot, fbxPath);
                AssetDatabase.ImportAsset(fbxPath, ImportAssetOptions.ForceUpdate);
                AssetDatabase.SaveAssets();
                Selection.activeObject = AssetDatabase.LoadMainAssetAtPath(fbxPath);
                return fbxPath;
            }
            catch
            {
                if (AssetDatabase.IsValidFolder(folder) && AssetDatabase.FindAssets(string.Empty, new[] { folder }).Length == 0)
                {
                    AssetDatabase.DeleteAsset(folder);
                }

                throw;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(exportRoot);
            }
        }

        private static void ExportWithUnityFbx(GameObject exportRoot, string assetPath)
        {
            var exporterType = Type.GetType(FbxExporterTypeName);
            if (exporterType == null)
            {
                throw new InvalidOperationException("未找到 Unity FBX Exporter，请确认 Package Manager 已安装 com.unity.formats.fbx。");
            }

            var method = exporterType.GetMethods(BindingFlags.Public | BindingFlags.Static)
                .FirstOrDefault(candidate =>
                {
                    if (candidate.Name != "ExportObject")
                    {
                        return false;
                    }

                    var parameters = candidate.GetParameters();
                    return parameters.Length == 2 && parameters[0].ParameterType == typeof(string) && parameters[1].ParameterType.IsAssignableFrom(typeof(GameObject));
                });
            if (method == null)
            {
                throw new MissingMethodException("Unity FBX Exporter 缺少 ExportObject(string, Object) 接口。");
            }

            var absolutePath = Path.GetFullPath(assetPath);
            var result = method.Invoke(null, new object[] { absolutePath, exportRoot }) as string;
            if (string.IsNullOrWhiteSpace(result) && !File.Exists(absolutePath))
            {
                throw new IOException("FBX Exporter 未生成文件：" + assetPath);
            }
        }

        private static void EnsureFolders(string assetPath)
        {
            var parts = assetPath.Replace('\\', '/').Split('/');
            var current = parts[0];
            for (var i = 1; i < parts.Length; i++)
            {
                var next = current + "/" + parts[i];
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, parts[i]);
                }

                current = next;
            }
        }

        private static string Sanitize(string value)
        {
            var invalid = Path.GetInvalidFileNameChars();
            var cleaned = new string(value.Select(ch => invalid.Contains(ch) ? '_' : ch).ToArray()).Trim();
            return string.IsNullOrWhiteSpace(cleaned) ? "WorldBendBaked" : cleaned;
        }
    }

    public sealed class WorldBendBakeExporterWindow : EditorWindow
    {
        [SerializeField] private string outputName = "WorldBend_Baked";

        [MenuItem("Tools/Xx工具箱/World Bend形变烘焙导出器")]
        public static void Open()
        {
            GetWindow<WorldBendBakeExporterWindow>("World Bend烘焙");
        }

        private void OnGUI()
        {
            EditorGUILayout.LabelField("World Bend 形变烘焙导出", EditorStyles.boldLabel);
            EditorGUILayout.HelpBox("选择场景对象或父层级。工具读取当前全局 World Bend 参数，把画面中的弯曲写入新的世界坐标 Mesh，并导出一个 FBX；源 Mesh 和场景对象不会被修改。", MessageType.Info);

            var bend = WorldBendSnapshot.Capture();
            EditorGUILayout.LabelField("当前状态", bend.Enabled ? "已启用" : "未启用");
            EditorGUILayout.LabelField("模式", bend.Mode == 0 ? "Spherical" : "Horizontal");
            EditorGUILayout.Vector3Field("Origin", bend.Origin);
            EditorGUILayout.FloatField("Shader Strength", bend.Strength);
            EditorGUILayout.FloatField("Start Distance", bend.StartDistance);
            EditorGUILayout.FloatField("Max Offset", bend.MaxOffset);
            EditorGUILayout.Space();

            outputName = EditorGUILayout.TextField("输出名称", outputName);
            var selectedCount = Selection.gameObjects.Length;
            EditorGUILayout.LabelField("当前选择", selectedCount + " 个根对象");

            using (new EditorGUI.DisabledScope(!bend.Enabled || selectedCount == 0))
            {
                if (GUILayout.Button("烘焙当前形变并导出 FBX", GUILayout.Height(32f)))
                {
                    try
                    {
                        var path = WorldBendFbxExporter.ExportSelected(outputName);
                        EditorUtility.DisplayDialog("导出完成", path, "确定");
                    }
                    catch (Exception exception)
                    {
                        Debug.LogException(exception);
                        EditorUtility.DisplayDialog("导出失败", exception.GetBaseException().Message, "确定");
                    }
                }
            }
        }
    }
}

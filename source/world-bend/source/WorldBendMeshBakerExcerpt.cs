using System;
using Unity.Collections;
using UnityEngine;
using UnityEngine.Rendering;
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
}

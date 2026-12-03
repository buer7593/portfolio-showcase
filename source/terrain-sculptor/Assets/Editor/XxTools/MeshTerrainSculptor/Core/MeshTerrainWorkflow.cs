using System;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainWorkflowResult : IDisposable
    {
        internal MeshTerrainWorkflowResult(bool success,string error,Mesh ground,Mesh cliff,Texture2D controlMap,float[] heights)
        { Success=success;Error=error;Ground=ground;Cliff=cliff;ControlMap=controlMap;Heights=heights; }
        public bool Success{get;} public string Error{get;} public Mesh Ground{get;} public Mesh Cliff{get;} public Texture2D ControlMap{get;} public float[] Heights{get;}
        public void Dispose(){if(Ground!=null)UnityEngine.Object.DestroyImmediate(Ground);if(Cliff!=null)UnityEngine.Object.DestroyImmediate(Cliff);if(ControlMap!=null)UnityEngine.Object.DestroyImmediate(ControlMap);}
    }

    public static class MeshTerrainWorkflow
    {
        public static MeshTerrainWorkflowResult Build(MeshTerrainSculptSession session)
        {
            Mesh ground=null; Mesh cliff=null; Texture2D map=null;
            try
            {
                if(!MeshTerrainSessionRebuilder.TryRebuild(session,out float[] heights,out string error))return Failed(error);
                ground=MeshTerrainGridBuilder.Build(session.Canvas.Width,session.Canvas.Length,session.Canvas.Resolution);
                Vector3[] vertices=ground.vertices; for(int i=0;i<vertices.Length;i++)vertices[i].y=heights[i]; ground.vertices=vertices; ground.RecalculateNormals(); ground.RecalculateBounds();
                if(session.Cliffs!=null&&session.Cliffs.Count>0)
                {
                    MeshTerrainCliffBuildResult built=MeshTerrainCliffBuilder.Build(session.Cliffs[0],session.Canvas.SeaLevel);
                    if(!built.Success){UnityEngine.Object.DestroyImmediate(ground);return Failed(built.Error);} cliff=built.Mesh;
                }
                Vector4[] weights=MeshTerrainMaterialWeights.BuildWeights(heights,ground.normals,session.MaterialSettings);
                map=MeshTerrainMaterialWeights.BuildControlMap(weights,session.Canvas.Resolution,session.Canvas.Resolution);
                ground.colors32=MeshTerrainMaterialWeights.BuildVertexColors(weights);
                return new MeshTerrainWorkflowResult(true,string.Empty,ground,cliff,map,heights);
            }
            catch(Exception exception)
            {
                if(ground!=null)UnityEngine.Object.DestroyImmediate(ground);if(cliff!=null)UnityEngine.Object.DestroyImmediate(cliff);if(map!=null)UnityEngine.Object.DestroyImmediate(map);
                return Failed($"Workflow failed: {exception.Message}");
            }
        }
        private static MeshTerrainWorkflowResult Failed(string error)=>new MeshTerrainWorkflowResult(false,error,null,null,null,Array.Empty<float>());
    }
}

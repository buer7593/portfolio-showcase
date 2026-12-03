using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainCliffEditor
    {
        private readonly MeshTerrainSculptSession session;
        public MeshTerrainCliffEditor(MeshTerrainSculptSession session) { this.session = session; }
        public Mesh WorkingCliff { get; set; }
        public MeshTerrainCliffPath ActivePath => session != null && session.Cliffs.Count > 0 ? session.Cliffs[session.Cliffs.Count - 1] : null;

        public void AddPoint(Vector3 point)
        {
            if (session == null) return;
            BeginUndo("Add Cliff Point");
            if (session.Cliffs.Count == 0) session.Cliffs.Add(new MeshTerrainCliffPath());
            session.Cliffs[session.Cliffs.Count - 1].ControlPoints.Add(point);
            EndUndo();
        }
        public void MovePoint(int index, Vector3 point)
        {
            if (ActivePath == null || (uint)index >= ActivePath.ControlPoints.Count) return;
            BeginUndo("Move Cliff Point"); ActivePath.ControlPoints[index]=point; EndUndo();
        }
        public void FlipSeaSide()
        {
            if (ActivePath == null) return;
            BeginUndo("Flip Cliff Sea Side"); ActivePath.FlipSeaSide=!ActivePath.FlipSeaSide; EndUndo();
        }
        public void DeletePath()
        {
            if (ActivePath == null) return;
            BeginUndo("Delete Cliff Path"); session.Cliffs.RemoveAt(session.Cliffs.Count-1); EndUndo();
        }
        public bool TryConfirm(out string error)
        {
            error = string.Empty;
            if (ActivePath == null) { error="No active cliff path."; return false; }
            MeshTerrainCliffBuildResult build=MeshTerrainCliffBuilder.Build(ActivePath,session.Canvas.SeaLevel);
            if(!build.Success){error=build.Error;return false;}
            var flatten=new MeshTerrainStroke{Kind=MeshTerrainBrushKind.Flatten,Radius=Mathf.Max(0.1f,ActivePath.Thickness),Strength=1f,Hardness=0.8f,TargetHeight=0f};
            for(int i=0;i<build.PlateauEdge.Length;i++){Vector3 p=build.PlateauEdge[i];flatten.TargetHeight+=p.y;flatten.Samples.Add(new MeshTerrainStrokeSample{LocalPosition=p,Pressure=1f});}
            flatten.TargetHeight/=build.PlateauEdge.Length;
            var probe=new float[session.Canvas.Resolution*session.Canvas.Resolution];
            if(!MeshTerrainBrushEvaluator.TryApply(session.Canvas,flatten,probe,new float[probe.Length],out error)){Object.DestroyImmediate(build.Mesh);return false;}
            Undo.RecordObject(session,"Confirm Cliff"); session.Strokes.Add(flatten); EditorUtility.SetDirty(session);
            Mesh old=WorkingCliff; WorkingCliff=build.Mesh; if(old!=null&&!AssetDatabase.Contains(old))Object.DestroyImmediate(old);
            return true;
        }

        private void BeginUndo(string name)
        {
            Undo.IncrementCurrentGroup();
            Undo.SetCurrentGroupName(name);
            Undo.RecordObject(session, name);
        }

        private void EndUndo()
        {
            EditorUtility.SetDirty(session);
            Undo.FlushUndoRecordObjects();
            Undo.IncrementCurrentGroup();
        }
    }
}

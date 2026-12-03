using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainSceneTool
    {
        public enum State { Idle, Painting }
        public State CurrentState { get; private set; }
        public MeshTerrainStroke CurrentStroke { get; private set; }

        public static void CommitStroke(MeshTerrainSculptSession session, MeshTerrainStroke stroke)
        {
            if (session == null || stroke == null) return;
            Undo.SetCurrentGroupName("Mesh Terrain Stroke");
            Undo.RegisterCompleteObjectUndo(session, "Mesh Terrain Stroke");
            session.Strokes.Add(stroke);
            EditorUtility.SetDirty(session);
        }

        public void Begin(MeshTerrainStroke template, Vector3 localPosition)
        {
            if (CurrentState != State.Idle) return;
            CurrentStroke = new MeshTerrainStroke { Kind=template.Kind, Radius=template.Radius, Strength=template.Strength, Hardness=template.Hardness, TargetHeight=template.TargetHeight, Noise=template.Noise, NoiseSeed=template.NoiseSeed, CoastDirection=template.CoastDirection };
            CurrentStroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition = localPosition, Pressure = 1f });
            CurrentState = State.Painting;
        }
        public void Add(Vector3 localPosition)
        {
            if (CurrentState != State.Painting) return;
            float spacing = Mathf.Max(0.05f, CurrentStroke.Radius * 0.08f);
            Vector3 previous = CurrentStroke.Samples[CurrentStroke.Samples.Count - 1].LocalPosition;
            if ((localPosition - previous).sqrMagnitude < spacing * spacing) return;
            CurrentStroke.Samples.Add(new MeshTerrainStrokeSample { LocalPosition=localPosition, Pressure=1f });
        }
        public MeshTerrainStroke Commit(MeshTerrainSculptSession session)
        {
            if (CurrentState != State.Painting) return null;
            MeshTerrainStroke committed = CurrentStroke;
            CommitStroke(session, committed);
            Cancel();
            return committed;
        }
        public void Cancel() { CurrentStroke=null; CurrentState=State.Idle; }
    }
}

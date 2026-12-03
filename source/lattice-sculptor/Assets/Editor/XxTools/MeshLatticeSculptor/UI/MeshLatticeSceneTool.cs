using System.Linq;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class MeshLatticeSceneTool
    {
        private static readonly int BoxSelectionHint = "MeshLatticeBoxSelection".GetHashCode();
        private readonly MeshLatticeSession session; private readonly MeshLatticeWorkObjectOwner owner; private readonly System.Action rebuild;
        private readonly LatticePointSelection selection = new LatticePointSelection();
        private Vector2 dragStart;
        private Vector2 dragCurrent;
        private bool isBoxSelecting;
        public bool BrushMode; public SurfaceBrushKind BrushKind = SurfaceBrushKind.Inflate; public float Radius = 2f; public float Strength = 0.2f;

        public MeshLatticeSceneTool(MeshLatticeSession session, MeshLatticeWorkObjectOwner owner, System.Action rebuild) { this.session = session; this.owner = owner; this.rebuild = rebuild; }

        public void OnSceneGUI(SceneView view)
        {
            if (owner?.GameObject == null) return;
            if (BrushMode) DrawBrush(); else DrawLattice();
        }

        private void DrawLattice()
        {
            var transform = owner.GameObject.transform;
            var guiPoints = new Vector2[session.Lattice.ControlPoints.Length];
            for (var i = 0; i < session.Lattice.ControlPoints.Length; i++)
            {
                var world = transform.TransformPoint(session.Lattice.ControlPoints[i]);
                guiPoints[i] = HandleUtility.WorldToGUIPoint(world);
                Handles.color = selection.Contains(i) ? new Color(1f, .55f, .08f, 1f) : Color.white;
                var size = HandleUtility.GetHandleSize(world) * 0.045f;
                if (Handles.Button(world, Quaternion.identity, size, size * 1.35f, Handles.DotHandleCap))
                {
                    selection.SelectPoint(i, SelectionMode(Event.current));
                    SceneView.RepaintAll();
                }
            }
            Handles.color = Color.white;

            DrawSelectionHandle(transform);
            DrawBoxSelection(guiPoints);
        }

        private void DrawSelectionHandle(Transform transform)
        {
            if (selection.Count == 0 || isBoxSelecting) return;
            var pivot = selection.Indices
                .Select(index => transform.TransformPoint(session.Lattice.ControlPoints[index]))
                .Aggregate(Vector3.zero, (sum, point) => sum + point) / selection.Count;
            EditorGUI.BeginChangeCheck();
            var nextPivot = Handles.PositionHandle(pivot, Quaternion.identity);
            if (!EditorGUI.EndChangeCheck()) return;

            var delta = nextPivot - pivot;
            Undo.RecordObject(session, "移动多个 Mesh 晶格控制点");
            selection.TranslateSelected(session.Lattice.ControlPoints, transform.InverseTransformVector(delta));
            rebuild();
        }

        private void DrawBoxSelection(Vector2[] guiPoints)
        {
            var e = Event.current;
            var controlId = GUIUtility.GetControlID(BoxSelectionHint, FocusType.Passive);
            if (e.type == EventType.Layout) HandleUtility.AddDefaultControl(controlId);

            switch (e.GetTypeForControl(controlId))
            {
                case EventType.MouseDown when e.button == 0 && !e.alt && HandleUtility.nearestControl == controlId:
                    GUIUtility.hotControl = controlId;
                    dragStart = dragCurrent = e.mousePosition;
                    isBoxSelecting = true;
                    e.Use();
                    break;
                case EventType.MouseDrag when e.button == 0 && GUIUtility.hotControl == controlId:
                    dragCurrent = e.mousePosition;
                    e.Use();
                    SceneView.RepaintAll();
                    break;
                case EventType.MouseUp when e.button == 0 && GUIUtility.hotControl == controlId:
                    dragCurrent = e.mousePosition;
                    selection.ApplyRectangle(LatticePointSelection.RectangleFromCorners(dragStart, dragCurrent), guiPoints, SelectionMode(e));
                    GUIUtility.hotControl = 0;
                    isBoxSelecting = false;
                    e.Use();
                    SceneView.RepaintAll();
                    break;
                case EventType.Repaint when isBoxSelecting:
                    DrawSelectionRectangle(LatticePointSelection.RectangleFromCorners(dragStart, dragCurrent));
                    break;
            }
        }

        private static LatticeSelectionMode SelectionMode(Event e)
        {
            if (e.control || e.command) return LatticeSelectionMode.Subtract;
            return e.shift ? LatticeSelectionMode.Add : LatticeSelectionMode.Replace;
        }

        private static void DrawSelectionRectangle(Rect rectangle)
        {
            Handles.BeginGUI();
            EditorGUI.DrawRect(rectangle, new Color(.2f, .55f, 1f, .12f));
            EditorGUI.DrawRect(new Rect(rectangle.xMin, rectangle.yMin, rectangle.width, 1f), new Color(.35f, .7f, 1f, .95f));
            EditorGUI.DrawRect(new Rect(rectangle.xMin, rectangle.yMax - 1f, rectangle.width, 1f), new Color(.35f, .7f, 1f, .95f));
            EditorGUI.DrawRect(new Rect(rectangle.xMin, rectangle.yMin, 1f, rectangle.height), new Color(.35f, .7f, 1f, .95f));
            EditorGUI.DrawRect(new Rect(rectangle.xMax - 1f, rectangle.yMin, 1f, rectangle.height), new Color(.35f, .7f, 1f, .95f));
            Handles.EndGUI();
        }

        private void DrawBrush()
        {
            var e = Event.current; if (e.alt) return;
            var ray = HandleUtility.GUIPointToWorldRay(e.mousePosition);
            if (!owner.Collider.Raycast(ray, out var hit, 100000f)) return;
            Handles.color = new Color(1f, .6f, .1f, .9f); Handles.DrawWireDisc(hit.point, hit.normal, Radius);
            if ((e.type != EventType.MouseDown && e.type != EventType.MouseDrag) || e.button != 0) return;
            var kind = e.control ? SurfaceBrushKind.Smooth : (e.shift && BrushKind == SurfaceBrushKind.Inflate ? SurfaceBrushKind.Deflate : BrushKind);
            Undo.RecordObject(session, "Mesh 法线笔刷");
            session.Strokes.Add(BrushStroke.Single(kind, owner.GameObject.transform.InverseTransformPoint(hit.point), Radius, Strength)); rebuild(); e.Use();
        }
    }
}

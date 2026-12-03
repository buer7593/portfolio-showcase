using System;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class MeshLatticeSculptWindow : EditorWindow
    {
        private MeshLatticeWorkObjectOwner owner; private MeshLatticeSession session; private MeshLatticeSceneTool sceneTool; private GameObject[] sources = Array.Empty<GameObject>(); private Material[] materials = Array.Empty<Material>();
        private int rx = 4, ry = 4, rz = 4; private string outputName = "BentMesh"; private Vector2 scroll;

        [MenuItem("Tools/Xx工具箱/Mesh晶格弯曲与笔刷雕刻工具")]
        public static void Open() => GetWindow<MeshLatticeSculptWindow>("Mesh 晶格雕刻");

        private void OnEnable() => SceneView.duringSceneGui += OnSceneGUI;
        private void OnDisable() { SceneView.duringSceneGui -= OnSceneGUI; DisposeWork(); }
        private void OnSceneGUI(SceneView view) => sceneTool?.OnSceneGUI(view);

        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField("1. 来源", EditorStyles.boldLabel); EditorGUILayout.HelpBox("选择一个层级或多个静态 Mesh。源资源不会被覆盖。", MessageType.Info);
            rx = EditorGUILayout.IntSlider("晶格 X", rx, 2, 8); ry = EditorGUILayout.IntSlider("晶格 Y", ry, 2, 8); rz = EditorGUILayout.IntSlider("晶格 Z", rz, 2, 8);
            if (GUILayout.Button("创建合并工作 Mesh")) CreateWork();
            using (new EditorGUI.DisabledScope(owner == null))
            {
                EditorGUILayout.Space(); EditorGUILayout.LabelField("2. 编辑", EditorStyles.boldLabel);
                EditorGUILayout.HelpBox("晶格模式：拖框多选；Shift 追加，Ctrl/Cmd 减选；拖动橙色选区中心的移动手柄可整体变形。", MessageType.None);
                if (sceneTool != null) { sceneTool.BrushMode = GUILayout.Toggle(sceneTool.BrushMode, "法线笔刷模式", "Button"); sceneTool.BrushKind = (SurfaceBrushKind)EditorGUILayout.EnumPopup("笔刷", sceneTool.BrushKind); sceneTool.Radius = EditorGUILayout.Slider("半径", sceneTool.Radius, .05f, 100f); sceneTool.Strength = EditorGUILayout.Slider("强度", sceneTool.Strength, .001f, 10f); }
                if (GUILayout.Button("撤销最后一笔")) { if (session.Strokes.Count > 0) { Undo.RecordObject(session, "撤销最后一笔"); session.Strokes.RemoveAt(session.Strokes.Count - 1); Rebuild(); } }
                outputName = EditorGUILayout.TextField("输出名称", outputName);
                if (GUILayout.Button("保存新 Mesh 并导出 FBX")) Save();
            }
            EditorGUILayout.EndScrollView();
        }

        private void CreateWork()
        {
            DisposeWork(); sources = Selection.gameObjects;
            var collected = MeshSourceCollector.Collect(sources); if (!collected.Success) { EditorUtility.DisplayDialog("无法创建", collected.Error, "确定"); return; }
            var combined = MeshCombiner.Combine(collected.Snapshots); materials = collected.Snapshots.SelectMany(x => x.Materials).ToArray();
            owner = MeshLatticeWorkObjectOwner.Create(combined.MeshData, materials); owner.GameObject.transform.position = combined.WorkOrigin;
            session = CreateInstance<MeshLatticeSession>(); session.hideFlags = HideFlags.DontSaveInEditor; session.SourcePositions = (Vector3[])combined.MeshData.Positions.Clone(); session.Normals = owner.Mesh.normals; session.Triangles = combined.MeshData.SubMeshes.SelectMany(x => x).ToArray(); session.Lattice = FfdLattice.Create(owner.Mesh.bounds, new LatticeResolution(rx, ry, rz));
            sceneTool = new MeshLatticeSceneTool(session, owner, Rebuild); Selection.activeGameObject = owner.GameObject; SceneView.RepaintAll();
        }

        private void Rebuild()
        {
            var vertices = MeshDeformationPipeline.Rebuild(session); owner.Mesh.vertices = vertices; owner.Mesh.RecalculateNormals(); owner.Mesh.RecalculateTangents(); owner.Mesh.RecalculateBounds(); owner.Collider.sharedMesh = null; owner.Collider.sharedMesh = owner.Mesh; SceneView.RepaintAll();
        }

        private void Save()
        {
            try { var path = MeshLatticeVersionSaver.Save(owner.Mesh, materials, session, string.IsNullOrWhiteSpace(outputName) ? "BentMesh" : outputName.Trim()); EditorUtility.DisplayDialog("保存完成", path, "确定"); }
            catch (Exception ex) { Debug.LogException(ex); EditorUtility.DisplayDialog("保存失败", ex.Message, "确定"); }
        }

        private void DisposeWork() { sceneTool = null; owner?.Dispose(); owner = null; if (session != null) DestroyImmediate(session); session = null; }
    }
}

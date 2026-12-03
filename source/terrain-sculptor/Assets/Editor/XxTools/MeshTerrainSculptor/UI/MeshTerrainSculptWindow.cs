using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainSculptWindow : EditorWindow
    {
        private MeshTerrainSculptSession session;
        private readonly MeshTerrainPreviewOwner preview = new MeshTerrainPreviewOwner();
        private readonly MeshTerrainSceneTool sceneTool = new MeshTerrainSceneTool();
        private MeshTerrainStroke brush = new MeshTerrainStroke();
        private MeshTerrainCliffEditor cliffEditor;
        private Vector2 scroll;
        private Material terrainMaterial;
        private Material previewMaterial;
        private float[] previewHeights;

        [MenuItem("Tools/Xx工具箱/Mesh地形雕刻工具")]
        public static void Open() { GetWindow<MeshTerrainSculptWindow>("Mesh地形雕刻"); }

        private void OnEnable() { SceneView.duringSceneGui += OnSceneGUI; Undo.undoRedoPerformed += OnUndoRedo; }
        private void OnDisable()
        {
            SceneView.duringSceneGui -= OnSceneGUI;
            Undo.undoRedoPerformed -= OnUndoRedo;
            sceneTool.Cancel();
            preview.Dispose();
            if (previewMaterial != null) DestroyImmediate(previewMaterial);
            previewMaterial = null;
            previewHeights = null;
        }
        private void OnGUI()
        {
            scroll = EditorGUILayout.BeginScrollView(scroll);
            EditorGUILayout.LabelField("Mesh 地形雕刻工具", EditorStyles.boldLabel);
            MeshTerrainSculptSession selected = (MeshTerrainSculptSession)EditorGUILayout.ObjectField("编辑会话", session, typeof(MeshTerrainSculptSession), false);
            if (selected != session) { session = selected; cliffEditor = session == null ? null : new MeshTerrainCliffEditor(session); }
            if (GUILayout.Button("创建新会话资产")) CreateSessionAsset();
            Section("一、画布");
            if (session != null) { session.Canvas.Width=EditorGUILayout.FloatField("宽度",session.Canvas.Width); session.Canvas.Length=EditorGUILayout.FloatField("长度",session.Canvas.Length); session.Canvas.Resolution=EditorGUILayout.IntPopup("分辨率",session.Canvas.Resolution,new[]{"129","257","513"},new[]{129,257,513}); session.Canvas.SeaLevel=EditorGUILayout.FloatField("海平面",session.Canvas.SeaLevel); }
            if (GUILayout.Button("新建临时预览平面") && session != null) CreatePreview();
            if (GUILayout.Button("根据笔刷重建预览") && session != null) RefreshPreview();
            Section("二、雕刻笔刷");
            brush.Kind=(MeshTerrainBrushKind)EditorGUILayout.EnumPopup("类型",brush.Kind); brush.Radius=EditorGUILayout.Slider("半径",brush.Radius,0.1f,100f); brush.Strength=EditorGUILayout.Slider("强度",brush.Strength,0f,1f); brush.Hardness=EditorGUILayout.Slider("硬度",brush.Hardness,0f,1f); brush.TargetHeight=EditorGUILayout.FloatField("目标高度",brush.TargetHeight); brush.Noise=EditorGUILayout.Slider("扰动",brush.Noise,0f,1f);
            EditorGUILayout.HelpBox("Scene视图：左键绘制，Shift反向，Ctrl临时平滑，Esc取消。",MessageType.Info);
            Section("三、断崖曲线"); EditorGUILayout.LabelField("在Scene视图取点后可编辑控制点、翻转海侧并确认生成独立崖壁 Mesh。",EditorStyles.wordWrappedLabel);
            if(cliffEditor!=null){EditorGUILayout.BeginHorizontal();if(GUILayout.Button("添加原点"))cliffEditor.AddPoint(Vector3.zero);if(GUILayout.Button("翻转海侧"))cliffEditor.FlipSeaSide();if(GUILayout.Button("确认生成")){if(!cliffEditor.TryConfirm(out string cliffError))ShowNotification(new GUIContent(cliffError));}EditorGUILayout.EndHorizontal();}
            Section("四、保存"); EditorGUILayout.LabelField("保存新版本到当前场景 TerrainGenerated 目录；不会覆盖旧版本。",EditorStyles.wordWrappedLabel);
            Material selectedMaterial=(Material)EditorGUILayout.ObjectField("地面材质（可选）",terrainMaterial,typeof(Material),false);
            if(selectedMaterial!=terrainMaterial){terrainMaterial=selectedMaterial;if(session!=null&&session.WorkingPreviewMesh!=null)preview.Show("MeshTerrainPreview",session.WorkingPreviewMesh,GetPreviewMaterial());}
            GUI.enabled=session!=null;if(GUILayout.Button("保存新版本"))SaveNewVersion();GUI.enabled=true;
            EditorGUILayout.EndScrollView();
        }
        private static void Section(string title) { EditorGUILayout.Space(8); EditorGUILayout.LabelField(title,EditorStyles.boldLabel); }
        private void CreatePreview()
        {
            if(session.WorkingPreviewMesh!=null&&!AssetDatabase.Contains(session.WorkingPreviewMesh))DestroyImmediate(session.WorkingPreviewMesh);
            session.WorkingPreviewMesh=MeshTerrainGridBuilder.Build(session.Canvas.Width,session.Canvas.Length,session.Canvas.Resolution);
            RefreshPreview();
            SceneView.lastActiveSceneView?.FrameSelected();
        }
        private void CreateSessionAsset()
        {
            string path=EditorUtility.SaveFilePanelInProject("创建地形会话","MeshTerrainSession","asset","请选择会话保存位置");if(string.IsNullOrEmpty(path))return;
            session=CreateInstance<MeshTerrainSculptSession>();session.BaseHeights=new float[session.Canvas.Resolution*session.Canvas.Resolution];AssetDatabase.CreateAsset(session,path);AssetDatabase.SaveAssets();cliffEditor=new MeshTerrainCliffEditor(session);Selection.activeObject=session;
        }
        private void RefreshPreview()
        {
            if(!MeshTerrainSessionRebuilder.TryRebuild(session,out float[] heights,out string error)){ShowNotification(new GUIContent(error));return;}
            int expected=session.Canvas.Resolution*session.Canvas.Resolution;
            Mesh mesh=session.WorkingPreviewMesh;
            if(mesh==null||mesh.vertexCount!=expected)
            {
                if(mesh!=null&&!AssetDatabase.Contains(mesh))DestroyImmediate(mesh);
                mesh=MeshTerrainGridBuilder.Build(session.Canvas.Width,session.Canvas.Length,session.Canvas.Resolution);
                session.WorkingPreviewMesh=mesh;
            }
            UpdatePreviewMesh(mesh,heights);
            previewHeights=heights;
            preview.Show("MeshTerrainPreview",mesh,GetPreviewMaterial());
        }
        private void SaveNewVersion()
        {
            MeshTerrainWorkflowResult result=MeshTerrainWorkflow.Build(session);if(!result.Success){ShowNotification(new GUIContent(result.Error));return;}
            Shader defaultShader=FindDefaultTerrainShader();
            if(terrainMaterial==null&&defaultShader==null){result.Dispose();ShowNotification(new GUIContent("找不到兼容的地形 Shader。"));return;}
            Material material=terrainMaterial!=null?terrainMaterial:new Material(defaultShader);
            var request=new MeshTerrainSaveRequest{ScenePath=EditorSceneManager.GetActiveScene().path,Timestamp=System.DateTime.Now,Ground=result.Ground,Cliff=result.Cliff,ControlMap=result.ControlMap,Material=material,Session=session};
            MeshTerrainSaveResult saved=MeshTerrainVersionSaver.Save(request);result.Dispose();if(terrainMaterial==null)DestroyImmediate(material);
            ShowNotification(new GUIContent(saved.Success?"已保存："+saved.VersionFolder:saved.Error));
        }
        private void OnUndoRedo()
        {
            if(session==null||session.WorkingPreviewMesh==null)return;
            RefreshPreview();
            Repaint();
            SceneView.RepaintAll();
        }
        private bool TryApplyCommittedStroke(MeshTerrainStroke stroke)
        {
            Mesh mesh=session==null?null:session.WorkingPreviewMesh;
            if(stroke==null||mesh==null||previewHeights==null||previewHeights.Length!=mesh.vertexCount)return false;
            var next=new float[previewHeights.Length];
            if(!MeshTerrainBrushEvaluator.TryApply(session.Canvas,stroke,previewHeights,next,out string error)){ShowNotification(new GUIContent(error));return false;}
            UpdatePreviewMesh(mesh,next);
            previewHeights=next;
            preview.Show("MeshTerrainPreview",mesh,GetPreviewMaterial());
            return true;
        }
        private void UpdatePreviewMesh(Mesh mesh,float[] heights)
        {
            Vector3[] vertices=mesh.vertices;
            if(vertices.Length!=heights.Length)return;
            for(int i=0;i<vertices.Length;i++)vertices[i].y=heights[i];
            mesh.vertices=vertices;
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();
            Vector4[] weights=MeshTerrainMaterialWeights.BuildWeights(heights,mesh.normals,session.MaterialSettings);
            mesh.colors32=MeshTerrainMaterialWeights.BuildVertexColors(weights);
        }
        private Material GetPreviewMaterial()
        {
            if(terrainMaterial!=null)return terrainMaterial;
            if(previewMaterial==null)
            {
                Shader shader=FindDefaultTerrainShader();
                if(shader==null||!shader.isSupported)shader=Shader.Find("Hidden/Internal-Colored");
                previewMaterial=new Material(shader){hideFlags=HideFlags.HideAndDontSave};
                if(previewMaterial.HasProperty("_UseVertexColor"))previewMaterial.SetFloat("_UseVertexColor",1f);
            }
            return previewMaterial;
        }
        private static Shader FindDefaultTerrainShader()
        {
            string shaderName=GraphicsSettings.currentRenderPipeline==null?"XxTools/MeshTerrainBlendBuiltIn":"XxTools/MeshTerrainBlendSRP";
            return Shader.Find(shaderName);
        }
        private void OnSceneGUI(SceneView view)
        {
            if (session == null || session.WorkingPreviewMesh == null) return;
            Event e=Event.current; if(e.type==EventType.KeyDown && e.keyCode==KeyCode.Escape){sceneTool.Cancel();e.Use();return;}
            Ray ray=HandleUtility.GUIPointToWorldRay(e.mousePosition); Plane plane=new Plane(Vector3.up,Vector3.zero); if(!plane.Raycast(ray,out float enter))return; Vector3 point=ray.GetPoint(enter);
            Handles.color=new Color(0.2f,0.8f,1f,0.8f); Handles.DrawWireDisc(point,Vector3.up,brush.Radius);
            if(e.button!=0||e.alt)return;
            if(e.type==EventType.MouseDown){MeshTerrainStroke active=brush; if(e.control){active=new MeshTerrainStroke{Kind=MeshTerrainBrushKind.Smooth,Radius=brush.Radius,Strength=brush.Strength,Hardness=brush.Hardness};} else if(e.shift){active=new MeshTerrainStroke{Kind=brush.Kind,Radius=brush.Radius,Strength=brush.Strength,Hardness=brush.Hardness,TargetHeight=brush.TargetHeight,Noise=brush.Noise}; if(active.Kind==MeshTerrainBrushKind.Raise)active.Kind=MeshTerrainBrushKind.Lower;else if(active.Kind==MeshTerrainBrushKind.Lower)active.Kind=MeshTerrainBrushKind.Raise;} sceneTool.Begin(active,point);e.Use();}
            else if(e.type==EventType.MouseDrag && sceneTool.CurrentState==MeshTerrainSceneTool.State.Painting){sceneTool.Add(point);e.Use();}
            else if(e.type==EventType.MouseUp && sceneTool.CurrentState==MeshTerrainSceneTool.State.Painting){MeshTerrainStroke committed=sceneTool.Commit(session);if(!TryApplyCommittedStroke(committed))RefreshPreview();e.Use();Repaint();}
        }
    }
}

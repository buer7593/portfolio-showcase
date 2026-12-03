using System;
using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainSculptSession : ScriptableObject
    {
        public MeshTerrainCanvasSettings Canvas = MeshTerrainCanvasSettings.Default;
        public MeshTerrainMaterialMode MaterialMode = MeshTerrainMaterialMode.ControlMap;
        public MeshTerrainMaterialSettings MaterialSettings = new MeshTerrainMaterialSettings();
        public List<MeshTerrainStroke> Strokes = new List<MeshTerrainStroke>();
        public List<MeshTerrainCliffPath> Cliffs = new List<MeshTerrainCliffPath>();

        public float[] BaseHeights = Array.Empty<float>();
        public float[] MaterialWeights = Array.Empty<float>();
        public string InputMeshGuid = string.Empty;
        public Mesh WorkingPreviewMesh;
    }
}

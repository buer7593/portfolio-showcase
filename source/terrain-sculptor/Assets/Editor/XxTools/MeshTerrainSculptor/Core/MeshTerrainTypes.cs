using System;
using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public enum MeshTerrainBrushKind
    {
        CoastTransition,
        Hill,
        Raise,
        Lower,
        Smooth,
        Flatten
    }

    public enum MeshTerrainMaterialMode
    {
        ControlMap,
        VertexColor
    }

    [Serializable]
    public sealed class MeshTerrainMaterialSettings
    {
        public float WetSandHeight = 1f;
        public float RockSlopeDegrees = 42f;
        public float HighGroundHeight = 12f;
    }

    [Serializable]
    public sealed class MeshTerrainCanvasSettings
    {
        public float Width = 200f;
        public float Length = 200f;
        public int Resolution = 257;
        public float SeaLevel;

        public static MeshTerrainCanvasSettings Default => new MeshTerrainCanvasSettings();
    }

    [Serializable]
    public sealed class MeshTerrainStrokeSample
    {
        public Vector3 LocalPosition;
        public float Pressure;
    }

    [Serializable]
    public sealed class MeshTerrainStroke
    {
        public MeshTerrainBrushKind Kind;
        public float Radius = 24f;
        public float Strength = 0.38f;
        public float Hardness = 0.22f;
        public float TargetHeight = 8f;
        public float Noise = 0.2f;
        public int NoiseSeed;
        public Vector2 CoastDirection = Vector2.up;
        public bool Enabled = true;
        public List<MeshTerrainStrokeSample> Samples = new List<MeshTerrainStrokeSample>();
    }

    [Serializable]
    public sealed class MeshTerrainCliffPath
    {
        public List<Vector3> ControlPoints = new List<Vector3>();
        public float Height = 18f;
        public float Thickness = 8f;
        public float SideNoise = 0.25f;
        public float SampleSpacing = 2f;
        public bool FlipSeaSide;
        public bool Enabled = true;
    }
}

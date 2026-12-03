using System;
using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public sealed class MeshLatticeSession : ScriptableObject
    {
        public Vector3[] SourcePositions = Array.Empty<Vector3>();
        public Vector3[] Normals = Array.Empty<Vector3>();
        public int[] Triangles = Array.Empty<int>();
        public FfdLattice Lattice = new FfdLattice();
        public List<BrushStroke> Strokes = new List<BrushStroke>();
    }
}

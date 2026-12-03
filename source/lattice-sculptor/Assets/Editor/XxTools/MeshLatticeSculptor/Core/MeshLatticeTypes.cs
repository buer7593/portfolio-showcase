using System;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public enum SurfaceBrushKind
    {
        Inflate,
        Deflate,
        Smooth,
        Restore
    }

    [Serializable]
    public readonly struct LatticeResolution
    {
        public readonly int X;
        public readonly int Y;
        public readonly int Z;

        public LatticeResolution(int x, int y, int z)
        {
            X = x;
            Y = y;
            Z = z;
        }

        public bool IsValid => X >= 2 && X <= 8 && Y >= 2 && Y <= 8 && Z >= 2 && Z <= 8;
        public int PointCount => X * Y * Z;
    }

    [Serializable]
    public sealed class BrushStroke
    {
        public SurfaceBrushKind Kind;
        public Vector3 Center;
        public float Radius;
        public float Strength;
        public float Hardness = 0.5f;

        public static BrushStroke Single(SurfaceBrushKind kind, Vector3 center, float radius, float strength)
            => new BrushStroke { Kind = kind, Center = center, Radius = radius, Strength = strength };
    }
}

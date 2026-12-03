using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public enum LatticeSelectionMode
    {
        Replace,
        Add,
        Subtract
    }

    public sealed class LatticePointSelection
    {
        private readonly HashSet<int> indices = new HashSet<int>();

        public IReadOnlyCollection<int> Indices => indices;
        public int Count => indices.Count;

        public bool Contains(int index) => indices.Contains(index);

        public void SelectPoint(int index, LatticeSelectionMode mode)
        {
            if (mode == LatticeSelectionMode.Replace) indices.Clear();
            if (mode == LatticeSelectionMode.Subtract) indices.Remove(index);
            else indices.Add(index);
        }

        public void ApplyRectangle(Rect rectangle, IReadOnlyList<Vector2> guiPoints, LatticeSelectionMode mode)
        {
            if (mode == LatticeSelectionMode.Replace) indices.Clear();
            foreach (var index in Enumerable.Range(0, guiPoints.Count).Where(x => rectangle.Contains(guiPoints[x])))
            {
                if (mode == LatticeSelectionMode.Subtract) indices.Remove(index);
                else indices.Add(index);
            }
        }

        public static Rect RectangleFromCorners(Vector2 first, Vector2 second) => Rect.MinMaxRect(
            Mathf.Min(first.x, second.x),
            Mathf.Min(first.y, second.y),
            Mathf.Max(first.x, second.x),
            Mathf.Max(first.y, second.y));

        public void TranslateSelected(Vector3[] controlPoints, Vector3 localDelta)
        {
            foreach (var index in indices)
            {
                if (index >= 0 && index < controlPoints.Length) controlPoints[index] += localDelta;
            }
        }
    }
}

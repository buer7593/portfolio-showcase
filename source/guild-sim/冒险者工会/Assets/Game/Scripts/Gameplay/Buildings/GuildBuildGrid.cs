using System;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Settlement
{
    public static class GuildBuildGrid
    {
        public static Vector3 Snap(Vector3 worldPosition, float gridSize)
        {
            if (gridSize <= 0f)
            {
                throw new ArgumentOutOfRangeException(nameof(gridSize));
            }

            worldPosition.x = Mathf.Round(worldPosition.x / gridSize) * gridSize;
            worldPosition.z = Mathf.Round(worldPosition.z / gridSize) * gridSize;
            return worldPosition;
        }
    }
}

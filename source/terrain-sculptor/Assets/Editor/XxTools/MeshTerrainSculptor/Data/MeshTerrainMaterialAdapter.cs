using System.Collections.Generic;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainMaterialAdapter
    {
        private static readonly string[] RequiredProperties = { "_ControlMap", "_Layer0", "_Layer1", "_Layer2", "_Layer3" };

        public static string[] GetMissingProperties(Material material)
        {
            var missing = new List<string>();
            if (material == null) return (string[])RequiredProperties.Clone();
            for (int i = 0; i < RequiredProperties.Length; i++)
                if (!material.HasProperty(RequiredProperties[i])) missing.Add(RequiredProperties[i]);
            return missing.ToArray();
        }
    }
}

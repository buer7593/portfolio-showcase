using System.Globalization;
using UnityEngine;

namespace XxTools.UnityToSubstancePainter
{
    internal static class PainterMaterialSelectionExcerpt
    {
        private static readonly string[] ColorTextureProperties =
        {
            "_BaseMap", "_MainTex", "_BaseColorMap", "_AlbedoMap", "_DiffuseMap", "_ColorMap"
        };

        private static readonly string[] ColorProperties = { "_BaseColor", "_Color" };

        private static Texture GetColorTexture(Material material)
        {
            foreach (var propertyName in ColorTextureProperties)
            {
                if (material.HasProperty(propertyName))
                {
                    var texture = material.GetTexture(propertyName);
                    if (texture != null)
                    {
                        return texture;
                    }
                }
            }

            return null;
        }

        private static bool TryGetMaterialColor(Material material, out Color color)
        {
            foreach (var propertyName in ColorProperties)
            {
                if (material.HasProperty(propertyName))
                {
                    color = material.GetColor(propertyName);
                    return true;
                }
            }

            color = Color.white;
            return false;
        }

        private static bool TryParseUdim(string materialName, out int udim)
        {
            udim = 0;
            if (string.IsNullOrEmpty(materialName) || materialName.Length < 4)
            {
                return false;
            }

            var start = materialName.Length - 4;
            if (start > 0 && materialName[start - 1] != '_')
            {
                return false;
            }

            if (!int.TryParse(materialName.Substring(start, 4), NumberStyles.Integer, CultureInfo.InvariantCulture, out var value))
            {
                return false;
            }

            if (value < 1001 || value > 1999)
            {
                return false;
            }

            udim = value;
            return true;
        }
    }
}

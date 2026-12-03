#if UNITY_EDITOR
using System.Collections.Generic;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    [CreateAssetMenu(fileName = "GrassBrushProfile", menuName = "Xx工具箱/草刷工具配置")]
    public class GrassBrushProfile : ScriptableObject
    {
        public const string MapRoot = "Assets/Res/Art/Maps/BattleMap";
        public const string DefaultMapPath = MapRoot + "/Scene_ZD_HML1_xbxIcjc";
        public const string DefaultOutputFolder = DefaultMapPath + "/Models";

        public string scanRoot = DefaultMapPath;
        public string outputFolder = DefaultOutputFolder;
        public float brushRadius = 2.5f;
        public float density = 8f;
        public float minPointSpacing = 0.25f;
        public float randomYaw = 180f;
        public float maxSlope = 55f;
        public bool alignToNormal = true;
        public List<GrassBrushItem> items = new List<GrassBrushItem>();
    }
}
#endif

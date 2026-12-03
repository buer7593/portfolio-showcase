using System;
using System.Reflection;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public static class UnityFbxExporterAdapter
    {
        private static readonly Type ExporterType = Type.GetType("UnityEditor.Formats.Fbx.Exporter.ModelExporter, Unity.Formats.Fbx.Editor");
        private static readonly MethodInfo ExportMethod = ExporterType?.GetMethod("ExportObject", BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(string), typeof(UnityEngine.Object) }, null);
        public static bool IsAvailable => ExportMethod != null;

        public static void Export(GameObject gameObject, string path)
        {
            if (!IsAvailable) throw new InvalidOperationException("未安装 Unity FBX Exporter 4.x。");
            ExportMethod.Invoke(null, new object[] { path, gameObject });
        }
    }
}

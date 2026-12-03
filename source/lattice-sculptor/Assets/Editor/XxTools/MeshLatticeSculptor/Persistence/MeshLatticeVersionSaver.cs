using System;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshLatticeSculptor
{
    public static class MeshLatticeVersionSaver
    {
        public static string Save(Mesh mesh, Material[] materials, MeshLatticeSession session, string name)
        {
            var scene = UnityEngine.SceneManagement.SceneManager.GetActiveScene();
            if (string.IsNullOrWhiteSpace(scene.path)) throw new InvalidOperationException("请先保存当前场景。");
            var directory = MeshLatticeOutputPath.Build(scene.name, name, DateTime.Now, AssetDatabase.IsValidFolder);
            EnsureFolders(directory);
            var meshCopy = UnityEngine.Object.Instantiate(mesh); meshCopy.name = name + "_Mesh";
            AssetDatabase.CreateAsset(meshCopy, directory + "/" + name + "_Mesh.asset");
            var sessionCopy = UnityEngine.Object.Instantiate(session); sessionCopy.name = name + "_Session";
            AssetDatabase.CreateAsset(sessionCopy, directory + "/" + name + "_Session.asset");
            var exportGo = new GameObject(name, typeof(MeshFilter), typeof(MeshRenderer));
            exportGo.GetComponent<MeshFilter>().sharedMesh = meshCopy; exportGo.GetComponent<MeshRenderer>().sharedMaterials = materials;
            try { UnityFbxExporterAdapter.Export(exportGo, directory + "/" + name + ".fbx"); }
            finally { UnityEngine.Object.DestroyImmediate(exportGo); }
            AssetDatabase.SaveAssets(); AssetDatabase.Refresh();
            return directory;
        }

        private static void EnsureFolders(string path)
        {
            var parts = path.Split('/'); var current = parts[0];
            for (var i = 1; i < parts.Length; i++) { var next = current + "/" + parts[i]; if (!AssetDatabase.IsValidFolder(next)) AssetDatabase.CreateFolder(current, parts[i]); current = next; }
        }
    }
}

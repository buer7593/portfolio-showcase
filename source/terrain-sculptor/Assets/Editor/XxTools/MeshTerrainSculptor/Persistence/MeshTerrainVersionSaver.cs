using System;
using UnityEditor;
using UnityEngine;

namespace XxTools.MeshTerrainSculptor
{
    public sealed class MeshTerrainSaveRequest
    {
        public string ScenePath;
        public DateTime Timestamp;
        public Mesh Ground;
        public Mesh Cliff;
        public Texture2D ControlMap;
        public Material Material;
        public MeshTerrainSculptSession Session;
        public Action BeforeFinalize;
    }

    public sealed class MeshTerrainSaveResult
    {
        internal MeshTerrainSaveResult(bool success, string error, string versionFolder)
        {
            Success = success; Error = error; VersionFolder = versionFolder;
        }
        public bool Success { get; }
        public string Error { get; }
        public string VersionFolder { get; }
    }

    public static class MeshTerrainVersionSaver
    {
        public static MeshTerrainSaveResult Save(MeshTerrainSaveRequest request)
        {
            string candidate = string.Empty;
            UnityEngine.Object[] clones = null;
            try
            {
                string validation = Validate(request);
                if (validation != null) return Failed(validation);
                if (!MeshTerrainOutputPath.TryCreate(request.ScenePath, request.Timestamp, AssetDatabase.IsValidFolder, out candidate, out string error))
                    return Failed(error);

                Mesh ground = UnityEngine.Object.Instantiate(request.Ground);
                Mesh cliff = request.Cliff == null ? null : UnityEngine.Object.Instantiate(request.Cliff);
                Texture2D controlMap = UnityEngine.Object.Instantiate(request.ControlMap);
                Material material = UnityEngine.Object.Instantiate(request.Material);
                MeshTerrainSculptSession session = UnityEngine.Object.Instantiate(request.Session);
                clones = new UnityEngine.Object[] { ground, cliff, controlMap, material, session };

                EnsureFolder(candidate);
                AssetDatabase.CreateAsset(ground, candidate + "/Ground.asset");
                if (cliff != null) AssetDatabase.CreateAsset(cliff, candidate + "/Cliff.asset");
                AssetDatabase.CreateAsset(controlMap, candidate + "/ControlMap.asset");
                AssetDatabase.CreateAsset(material, candidate + "/Material.mat");
                AssetDatabase.CreateAsset(session, candidate + "/Session.asset");
                request.BeforeFinalize?.Invoke();
                AssetDatabase.SaveAssets();
                AssetDatabase.Refresh();
                clones = null;
                return new MeshTerrainSaveResult(true, string.Empty, candidate);
            }
            catch (Exception exception)
            {
                if (IsExactCandidate(candidate)) AssetDatabase.DeleteAsset(candidate);
                if (clones != null)
                    for (int i = 0; i < clones.Length; i++)
                        if (clones[i] != null && !AssetDatabase.Contains(clones[i])) UnityEngine.Object.DestroyImmediate(clones[i]);
                return Failed($"Version save failed: {exception.Message}");
            }
        }

        private static string Validate(MeshTerrainSaveRequest request)
        {
            if (request == null) return "Save request is required.";
            if (request.Ground == null) return "Ground mesh is required.";
            if (request.ControlMap == null) return "Control map is required.";
            if (request.Material == null) return "Material is required.";
            if (request.Session == null) return "Session is required.";
            return null;
        }

        private static void EnsureFolder(string assetPath)
        {
            string[] parts = assetPath.Split('/');
            string current = parts[0];
            for (int i = 1; i < parts.Length; i++)
            {
                string next = current + "/" + parts[i];
                if (!AssetDatabase.IsValidFolder(next)) AssetDatabase.CreateFolder(current, parts[i]);
                current = next;
            }
        }

        private static bool IsExactCandidate(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Contains("..")) return false;
            string marker = "/TerrainGenerated/";
            int index = path.IndexOf(marker, StringComparison.Ordinal);
            return path.StartsWith("Assets/Res/Art/Maps/BattleMap/", StringComparison.Ordinal)
                && index > 0 && path.IndexOf('/', index + marker.Length) < 0;
        }

        private static MeshTerrainSaveResult Failed(string error)
        {
            return new MeshTerrainSaveResult(false, error, string.Empty);
        }
    }
}

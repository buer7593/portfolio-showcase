using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace TripoSmartMesh.Editor
{
    internal static class ReferenceLayoutPlacer
    {
        [Serializable]
        internal sealed class ReferenceLayoutResponse
        {
            public ReferenceLayoutObject[] objects;
        }

        [Serializable]
        internal sealed class ReferenceLayoutObject
        {
            public string name;
            public string category;
            public string asset_name;
            public float x = 0.5f;
            public float y = 0.5f;
            public float width = 0.1f;
            public float height = 0.1f;
            public int count = 1;
            public float yaw;
            public float confidence;
        }

        [Serializable]
        private sealed class Manifest
        {
            public ManifestItem[] tasks;
        }

        [Serializable]
        private sealed class ManifestItem
        {
            public string job_name;
            public string status;
            public string model_path;
            public string model_asset_path;
            public string prefab_path;
        }

        internal sealed class PlacementAsset
        {
            public string Name;
            public string ModelPath;
            public string ModelAssetPath;
            public string PrefabPath;
        }

        internal sealed class PlacementResult
        {
            public GameObject Parent;
            public string Report;
            public int PlacedCount;
            public int UnmatchedCount;
        }

        internal sealed class MatchPreview
        {
            public string Report;
            public int ObjectCount;
            public int MatchedCount;
            public int UnmatchedCount;
        }

        internal sealed class PlacementSettings
        {
            public float PlaneWidth = 30f;
            public float PlaneDepth = 30f;
            public float GroundY;
        }

        private sealed class GameViewPlacementContext
        {
            public Camera Camera;
            public Plane GroundPlane;
        }

        public static PlacementAsset[] LoadAssetsFromManifest(string manifestPath)
        {
            if (string.IsNullOrWhiteSpace(manifestPath) || !File.Exists(manifestPath))
            {
                return Array.Empty<PlacementAsset>();
            }

            var manifest = JsonUtility.FromJson<Manifest>(File.ReadAllText(manifestPath));
            return (manifest?.tasks ?? Array.Empty<ManifestItem>())
                .Where(item => item != null && string.Equals(item.status, "success", StringComparison.OrdinalIgnoreCase))
                .Select(item => new PlacementAsset
                {
                    Name = item.job_name,
                    ModelPath = item.model_path,
                    ModelAssetPath = item.model_asset_path,
                    PrefabPath = item.prefab_path
                })
                .Where(asset => !string.IsNullOrWhiteSpace(asset.Name)
                                && (!string.IsNullOrWhiteSpace(asset.ModelAssetPath)
                                    || !string.IsNullOrWhiteSpace(asset.ModelPath)
                                    || !string.IsNullOrWhiteSpace(asset.PrefabPath)))
                .ToArray();
        }

        public static PlacementAsset[] LoadAssetsFromFolder(string folderPath)
        {
            if (string.IsNullOrWhiteSpace(folderPath) || !Directory.Exists(folderPath))
            {
                return Array.Empty<PlacementAsset>();
            }

            return Directory.GetFiles(folderPath, "*.*", SearchOption.AllDirectories)
                .Where(IsSupportedModelPath)
                .Where(IsPlacementCandidateModelPath)
                .Select(path =>
                {
                    var assetPath = ToAssetPath(path);
                    return new PlacementAsset
                    {
                        Name = BuildAssetDisplayName(path),
                        ModelPath = string.IsNullOrWhiteSpace(assetPath) ? path : string.Empty,
                        ModelAssetPath = assetPath,
                        PrefabPath = string.Empty
                    };
                })
                .Where(asset => !string.IsNullOrWhiteSpace(asset.Name)
                                && (!string.IsNullOrWhiteSpace(asset.ModelAssetPath)
                                    || !string.IsNullOrWhiteSpace(asset.ModelPath)))
                .OrderBy(asset => asset.Name, StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        public static PlacementResult Place(string layoutJson, PlacementAsset[] assets, PlacementSettings settings)
        {
            var layout = ParseLayout(layoutJson);
            if (layout.objects == null || layout.objects.Length == 0)
            {
                throw new InvalidOperationException("识别 JSON 中没有 objects。");
            }

            var scene = SceneManager.GetActiveScene();
            if (!scene.IsValid() || !scene.isLoaded)
            {
                throw new InvalidOperationException("当前没有可用的活动场景。");
            }

            settings ??= new PlacementSettings();
            var placementContext = CreateGameViewPlacementContext(settings);
            var parent = new GameObject("AI_ReferenceLayout_" + DateTime.Now.ToString("yyyyMMdd_HHmmss"));
            SceneManager.MoveGameObjectToScene(parent, scene);
            Undo.RegisterCreatedObjectUndo(parent, "Create Reference Layout Parent");

            var report = new List<string>();
            var occupied = new List<Rect>();
            var placed = 0;
            var unmatched = 0;
            foreach (var item in layout.objects)
            {
                if (item == null)
                {
                    continue;
                }

                var asset = FindBestAsset(item, assets);
                if (asset == null)
                {
                    unmatched++;
                    report.Add(BuildReportLine("未匹配", item, null, "没有找到匹配模型"));
                    continue;
                }

                var modelAssetPath = ResolveModelAssetPath(asset);
                if (string.IsNullOrWhiteSpace(modelAssetPath))
                {
                    unmatched++;
                    report.Add(BuildReportLine("失败", item, asset, "无法导入模型"));
                    continue;
                }

                if (!TryProjectObjectCenter(item, placementContext, out var worldPosition))
                {
                    unmatched++;
                    report.Add(BuildReportLine("失败", item, asset, "无法按当前 Game 视图投射到地面"));
                    continue;
                }

                var instance = HybridUnityAssetImporter.InstantiateModelAssetInScene(modelAssetPath, asset.ModelPath, SafeObjectName(item.name, asset.Name), parent.transform);
                if (instance == null)
                {
                    unmatched++;
                    report.Add(BuildReportLine("失败", item, asset, "实例化失败"));
                    continue;
                }

                HybridUnityAssetImporter.ApplyBestAvailableMaterials(instance, modelAssetPath, asset.ModelPath);
                PlaceInstance(instance, item, settings, worldPosition, occupied);
                placed++;
                report.Add(BuildReportLine("已摆放", item, asset, "已创建场景实例"));
            }

            Selection.activeObject = parent;
            EditorGUIUtility.PingObject(parent);
            EditorSceneManager.MarkSceneDirty(scene);
            return new PlacementResult
            {
                Parent = parent,
                Report = string.Join("\n", report),
                PlacedCount = placed,
                UnmatchedCount = unmatched
            };
        }

        public static MatchPreview PreviewMatches(string layoutJson, PlacementAsset[] assets)
        {
            var layout = ParseLayout(layoutJson);
            if (layout.objects == null || layout.objects.Length == 0)
            {
                return new MatchPreview
                {
                    Report = "识别 JSON 中没有 objects。",
                    ObjectCount = 0,
                    MatchedCount = 0,
                    UnmatchedCount = 0
                };
            }

            var report = new List<string>();
            var matched = 0;
            var unmatched = 0;
            foreach (var item in layout.objects)
            {
                if (item == null)
                {
                    continue;
                }

                var asset = FindBestAsset(item, assets);
                if (asset == null)
                {
                    unmatched++;
                    report.Add(BuildReportLine("未匹配", item, null, "没有找到匹配模型"));
                }
                else
                {
                    matched++;
                    report.Add(BuildReportLine("可匹配", item, asset, "等待生成草稿"));
                }
            }

            return new MatchPreview
            {
                Report = string.Join("\n", report),
                ObjectCount = layout.objects.Count(item => item != null),
                MatchedCount = matched,
                UnmatchedCount = unmatched
            };
        }

        private static ReferenceLayoutResponse ParseLayout(string layoutJson)
        {
            if (string.IsNullOrWhiteSpace(layoutJson))
            {
                throw new InvalidOperationException("识别 JSON 为空。请先调用识别服务，或手动粘贴本地测试 JSON。");
            }

            try
            {
                var layout = JsonUtility.FromJson<ReferenceLayoutResponse>(layoutJson);
                if (layout == null)
                {
                    throw new InvalidOperationException("识别 JSON 无法解析。");
                }

                return layout;
            }
            catch (Exception exception)
            {
                throw new InvalidOperationException("识别 JSON 解析失败：" + exception.Message, exception);
            }
        }

        private static PlacementAsset FindBestAsset(ReferenceLayoutObject item, PlacementAsset[] assets)
        {
            if (assets == null || assets.Length == 0)
            {
                return null;
            }

            var exact = FindAssetByRequestedName(item.asset_name, assets);
            if (exact != null)
            {
                return exact;
            }

            var objectTokens = BuildTokens(item.name, item.category);
            PlacementAsset best = null;
            var bestScore = 0;
            foreach (var asset in assets)
            {
                var score = ScoreAsset(objectTokens, asset);
                if (score > bestScore)
                {
                    bestScore = score;
                    best = asset;
                }
            }

            return bestScore > 0 ? best : null;
        }

        private static PlacementAsset FindAssetByRequestedName(string requestedName, PlacementAsset[] assets)
        {
            if (string.IsNullOrWhiteSpace(requestedName) || assets == null || assets.Length == 0)
            {
                return null;
            }

            var requested = Normalize(requestedName);
            foreach (var asset in assets)
            {
                if (string.Equals(Normalize(asset.Name), requested, StringComparison.OrdinalIgnoreCase))
                {
                    return asset;
                }
            }

            foreach (var asset in assets)
            {
                var assetText = Normalize(string.Join(" ", asset.Name, Path.GetFileNameWithoutExtension(asset.ModelPath), Path.GetFileNameWithoutExtension(asset.ModelAssetPath)));
                if (assetText.Contains(requested) || requested.Contains(assetText))
                {
                    return asset;
                }
            }

            return null;
        }

        private static int ScoreAsset(string[] objectTokens, PlacementAsset asset)
        {
            var assetText = Normalize(string.Join(" ", asset.Name, Path.GetFileNameWithoutExtension(asset.ModelPath), Path.GetFileNameWithoutExtension(asset.ModelAssetPath)));
            var score = 0;
            foreach (var token in objectTokens)
            {
                if (token.Length == 0)
                {
                    continue;
                }

                if (assetText == token)
                {
                    score += 100;
                }
                else if (assetText.Contains(token) || token.Contains(assetText))
                {
                    score += token.Length >= 2 ? 30 : 5;
                }
            }

            return score;
        }

        private static string ResolveModelAssetPath(PlacementAsset asset)
        {
            if (!string.IsNullOrWhiteSpace(asset.ModelAssetPath) && AssetDatabase.LoadAssetAtPath<GameObject>(asset.ModelAssetPath) != null)
            {
                return asset.ModelAssetPath;
            }

            if (!string.IsNullOrWhiteSpace(asset.PrefabPath) && AssetDatabase.LoadAssetAtPath<GameObject>(asset.PrefabPath) != null)
            {
                return asset.PrefabPath;
            }

            return HybridUnityAssetImporter.EnsureModelAssetPath(asset.ModelPath, asset.Name);
        }

        private static bool IsSupportedModelPath(string path)
        {
            switch (Path.GetExtension(path).ToLowerInvariant())
            {
                case ".fbx":
                case ".glb":
                case ".gltf":
                case ".obj":
                case ".stl":
                case ".3mf":
                case ".usdz":
                    return true;
                default:
                    return false;
            }
        }

        private static bool IsPlacementCandidateModelPath(string path)
        {
            var text = Normalize(string.Join(" ",
                path,
                Path.GetFileNameWithoutExtension(path),
                Path.GetFileName(Path.GetDirectoryName(path) ?? string.Empty)));

            var excludedKeywords = new[]
            {
                "grass",
                "grassblock",
                "caocong",
                "caodi",
                "brushgrass",
                "草",
                "草丛",
                "草地",
                "刷草"
            };

            return !excludedKeywords.Any(keyword => text.Contains(Normalize(keyword)));
        }

        private static string BuildAssetDisplayName(string path)
        {
            var fileName = Path.GetFileNameWithoutExtension(path);
            var folderName = Path.GetFileName(Path.GetDirectoryName(path) ?? string.Empty);
            if (string.IsNullOrWhiteSpace(folderName) || string.Equals(folderName, fileName, StringComparison.OrdinalIgnoreCase))
            {
                return fileName;
            }

            return folderName + "_" + fileName;
        }

        private static string ToAssetPath(string absolutePath)
        {
            if (string.IsNullOrWhiteSpace(absolutePath))
            {
                return string.Empty;
            }

            var fullPath = Path.GetFullPath(absolutePath).Replace('\\', '/');
            var assetsRoot = Path.GetFullPath(Application.dataPath).Replace('\\', '/');
            if (!fullPath.StartsWith(assetsRoot + "/", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(fullPath, assetsRoot, StringComparison.OrdinalIgnoreCase))
            {
                return string.Empty;
            }

            return "Assets" + fullPath.Substring(assetsRoot.Length);
        }

        private static GameViewPlacementContext CreateGameViewPlacementContext(PlacementSettings settings)
        {
            var camera = Camera.main;
            if (camera == null)
            {
                camera = UnityEngine.Object.FindObjectOfType<Camera>();
            }

            if (camera == null)
            {
                throw new InvalidOperationException("当前场景没有可用于 Game 视图投射的 Camera。请先设置 MainCamera。");
            }

            return new GameViewPlacementContext
            {
                Camera = camera,
                GroundPlane = new Plane(Vector3.up, new Vector3(0f, settings.GroundY, 0f))
            };
        }

        private static bool TryProjectObjectCenter(ReferenceLayoutObject item, GameViewPlacementContext context, out Vector3 worldPosition)
        {
            return TryProjectViewportPoint(
                Mathf.Clamp01(item.x),
                1f - Mathf.Clamp01(item.y),
                context,
                out worldPosition);
        }

        private static bool TryProjectViewportPoint(float viewportX, float viewportY, GameViewPlacementContext context, out Vector3 worldPosition)
        {
            worldPosition = default;
            if (context?.Camera == null)
            {
                return false;
            }

            var ray = context.Camera.ViewportPointToRay(new Vector3(
                Mathf.Clamp01(viewportX),
                Mathf.Clamp01(viewportY),
                0f));
            if (!context.GroundPlane.Raycast(ray, out var enter) || enter < 0f)
            {
                return false;
            }

            worldPosition = ray.GetPoint(enter);
            return true;
        }

        private static void PlaceInstance(GameObject instance, ReferenceLayoutObject item, PlacementSettings settings, Vector3 worldPosition, List<Rect> occupied)
        {
            instance.transform.SetPositionAndRotation(worldPosition, Quaternion.Euler(0f, item.yaw, 0f));
            instance.transform.localScale = Vector3.one;

            if (TryCalculateBounds(instance, out var bounds))
            {
                var rect = new Rect(bounds.min.x, bounds.min.z, Mathf.Max(0.2f, bounds.size.x), Mathf.Max(0.2f, bounds.size.z));
                var spacing = Mathf.Max(0.2f, Mathf.Min(settings.PlaneWidth, settings.PlaneDepth) * 0.015f);
                var attempts = 0;
                while (occupied.Any(existing => Overlaps(existing, rect, spacing)) && attempts < 12)
                {
                    var offset = spacing * (attempts + 1);
                    instance.transform.position += new Vector3(offset, 0f, 0f);
                    rect.position += new Vector2(offset, 0f);
                    attempts++;
                }

                occupied.Add(rect);
            }
        }

        private static bool TryCalculateBounds(GameObject instance, out Bounds bounds)
        {
            bounds = default;
            var renderers = instance == null ? Array.Empty<Renderer>() : instance.GetComponentsInChildren<Renderer>(true);
            var initialized = false;
            foreach (var renderer in renderers)
            {
                if (renderer == null)
                {
                    continue;
                }

                if (!initialized)
                {
                    bounds = renderer.bounds;
                    initialized = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return initialized;
        }

        private static bool Overlaps(Rect a, Rect b, float spacing)
        {
            a.xMin -= spacing;
            a.yMin -= spacing;
            a.xMax += spacing;
            a.yMax += spacing;
            return a.Overlaps(b);
        }

        private static string[] BuildTokens(params string[] values)
        {
            return values
                .Where(value => !string.IsNullOrWhiteSpace(value))
                .SelectMany(value => Normalize(value).Split(new[] { ' ', '_', '-' }, StringSplitOptions.RemoveEmptyEntries))
                .Where(value => value.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
        }

        private static string Normalize(string value)
        {
            return Regex.Replace(value ?? string.Empty, @"[\s\\/_\-\(\)\[\]【】]+", " ").Trim().ToLowerInvariant();
        }

        private static string BuildReportLine(string state, ReferenceLayoutObject item, PlacementAsset asset, string detail)
        {
            return state
                   + "｜识别物体：" + DisplayName(item)
                   + "｜请求模型：" + (string.IsNullOrWhiteSpace(item.asset_name) ? "未指定" : item.asset_name)
                   + "｜最终匹配：" + (asset == null ? "无" : asset.Name)
                   + "｜原因：" + detail;
        }

        private static string DisplayName(ReferenceLayoutObject item)
        {
            return string.IsNullOrWhiteSpace(item.name) ? item.category ?? "未命名物体" : item.name;
        }

        private static string SafeObjectName(string preferred, string fallback)
        {
            var name = string.IsNullOrWhiteSpace(preferred) ? fallback : preferred;
            return string.IsNullOrWhiteSpace(name) ? "AI_Placed_Model" : "AI_" + name.Trim();
        }
    }
}

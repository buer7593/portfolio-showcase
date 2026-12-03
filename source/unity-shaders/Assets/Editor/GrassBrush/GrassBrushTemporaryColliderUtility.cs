#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.GrassBrush
{
    public static class GrassBrushTemporaryColliderUtility
    {
        public struct AddResult
        {
            public int selectedObjects;
            public int prefabAssetObjects;
            public int meshFilters;
            public int alreadyHasCollider;
            public int added;

            public string ToMessage()
            {
                if (selectedObjects == 0)
                {
                    return "没有选中场景里的地面物体。请先在 Hierarchy 或 Scene 里选中地面。";
                }

                if (prefabAssetObjects > 0 && meshFilters == 0)
                {
                    return "当前选中的是 Project 里的资源，不是场景里的地面物体。请在 Hierarchy 或 Scene 里选中地面实例。";
                }

                if (meshFilters == 0)
                {
                    return $"已选中 {selectedObjects} 个物体，但下面没有找到 MeshFilter。请选中真正的地面模型节点或它的父节点。";
                }

                if (added == 0 && alreadyHasCollider > 0)
                {
                    return $"找到 {meshFilters} 个 MeshFilter，其中 {alreadyHasCollider} 个已经有 Collider，所以没有新增。";
                }

                return $"已选中 {selectedObjects} 个物体，找到 {meshFilters} 个 MeshFilter，已有 Collider {alreadyHasCollider} 个，新增临时碰撞体 {added} 个。";
            }
        }

        public static int AddTemporaryColliders(GameObject[] roots)
        {
            return AddTemporaryCollidersDetailed(roots).added;
        }

        public static AddResult AddTemporaryCollidersDetailed(GameObject[] roots)
        {
            var result = new AddResult
            {
                selectedObjects = roots != null ? roots.Length : 0
            };

            if (roots == null)
            {
                return result;
            }

            foreach (var root in roots)
            {
                if (root == null)
                {
                    continue;
                }

                if (EditorUtility.IsPersistent(root))
                {
                    result.prefabAssetObjects++;
                    continue;
                }

                var filters = root.GetComponentsInChildren<MeshFilter>(true);
                foreach (var filter in filters)
                {
                    result.meshFilters++;
                    if (filter.sharedMesh == null)
                    {
                        continue;
                    }

                    if (filter.GetComponent<Collider>() != null)
                    {
                        result.alreadyHasCollider++;
                        continue;
                    }

                    Undo.RegisterCompleteObjectUndo(filter.gameObject, "添加临时碰撞体");
                    var collider = Undo.AddComponent<MeshCollider>(filter.gameObject);
                    collider.sharedMesh = filter.sharedMesh;
                    Undo.AddComponent<GrassBrushTemporaryColliderMarker>(filter.gameObject);
                    result.added++;
                }
            }

            return result;
        }

        public static int ClearTemporaryColliders()
        {
            var markers = Object.FindObjectsOfType<GrassBrushTemporaryColliderMarker>(true);
            var removed = ClearTemporaryColliderMarkers(markers);
            removed += ClearEmptyTemporaryShells(null);
            return removed;
        }

        public static int ClearTemporaryColliders(GameObject[] roots)
        {
            if (roots == null)
            {
                return 0;
            }

            var removed = 0;
            foreach (var root in roots)
            {
                if (root == null)
                {
                    continue;
                }

                var markers = root.GetComponentsInChildren<GrassBrushTemporaryColliderMarker>(true);
                removed += ClearTemporaryColliderMarkers(markers);
            }

            removed += ClearEmptyTemporaryShells(roots);
            return removed;
        }

        private static int ClearTemporaryColliderMarkers(GrassBrushTemporaryColliderMarker[] markers)
        {
            var removed = 0;
            foreach (var marker in markers)
            {
                if (marker == null)
                {
                    continue;
                }

                var collider = marker.GetComponent<MeshCollider>();
                if (collider != null)
                {
                    Undo.DestroyObjectImmediate(collider);
                    removed++;
                }

                var gameObject = marker.gameObject;
                Undo.DestroyObjectImmediate(marker);
                if (IsDisposableTemporaryShell(gameObject))
                {
                    Undo.DestroyObjectImmediate(gameObject);
                }
            }

            return removed;
        }

        private static int ClearEmptyTemporaryShells(GameObject[] roots)
        {
            var removed = 0;
            var candidates = roots == null
                ? Object.FindObjectsOfType<GameObject>(true)
                : CollectChildrenIncludingRoots(roots);
            foreach (var candidate in candidates)
            {
                if (IsDisposableTemporaryShell(candidate))
                {
                    Undo.DestroyObjectImmediate(candidate);
                    removed++;
                }
            }

            return removed;
        }

        private static GameObject[] CollectChildrenIncludingRoots(GameObject[] roots)
        {
            var objects = new System.Collections.Generic.List<GameObject>();
            foreach (var root in roots)
            {
                if (root == null)
                {
                    continue;
                }

                foreach (var transform in root.GetComponentsInChildren<Transform>(true))
                {
                    objects.Add(transform.gameObject);
                }
            }

            return objects.ToArray();
        }

        private static bool IsDisposableTemporaryShell(GameObject gameObject)
        {
            if (gameObject == null
                || EditorUtility.IsPersistent(gameObject)
                || gameObject.transform.childCount > 0
                || !IsTemporaryShellName(gameObject.name))
            {
                return false;
            }

            var components = gameObject.GetComponents<Component>();
            foreach (var component in components)
            {
                if (component == null || component is Transform)
                {
                    continue;
                }

                if (component is GrassBrushTemporaryColliderMarker)
                {
                    continue;
                }

                if (component is MeshCollider meshCollider && meshCollider.sharedMesh == null)
                {
                    continue;
                }

                if (component is MeshFilter meshFilter && meshFilter.sharedMesh == null)
                {
                    continue;
                }

                return false;
            }

            return true;
        }

        private static bool IsTemporaryShellName(string name)
        {
            return name == "marked" || name == "missing";
        }
    }
}
#endif

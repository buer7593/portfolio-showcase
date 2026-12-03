using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace XxTools.GlobalColorGradingTool.Editor
{
    [InitializeOnLoad]
    internal static class MaterialPreviewRecoveryJournal
    {
        private const string PreviewMaterialSuffix = "_GlobalColorPreview";

        internal static string JournalPathOverride { get; set; }

        static MaterialPreviewRecoveryJournal()
        {
            EditorApplication.delayCall += RecoverAfterEditorLoad;
            EditorSceneManager.sceneOpened += OnSceneOpened;
        }

        public static bool HasPendingEntries
        {
            get { return File.Exists(GetJournalPath()); }
        }

        public static string GetRendererId(Renderer renderer)
        {
            return renderer == null ? string.Empty : GlobalObjectId.GetGlobalObjectIdSlow(renderer).ToString();
        }

        public static bool Record(Renderer renderer, int materialSlot, Material originalMaterial)
        {
            if (renderer == null || materialSlot < 0)
            {
                return false;
            }

            var rendererGlobalId = GlobalObjectId.GetGlobalObjectIdSlow(renderer);
            if (rendererGlobalId.identifierType == 0)
            {
                return false;
            }
            var rendererId = rendererGlobalId.ToString();

            var originalMaterialId = string.Empty;
            if (originalMaterial != null)
            {
                var materialGlobalId = GlobalObjectId.GetGlobalObjectIdSlow(originalMaterial);
                if (materialGlobalId.identifierType == 0)
                {
                    return false;
                }
                originalMaterialId = materialGlobalId.ToString();
            }

            var journal = LoadOrCreate();
            for (var i = 0; i < journal.Entries.Count; i++)
            {
                var existing = journal.Entries[i];
                if (existing.RendererId == rendererId && existing.MaterialSlot == materialSlot)
                {
                    return true;
                }
            }

            journal.Entries.Add(new JournalEntry
            {
                RendererId = rendererId,
                MaterialSlot = materialSlot,
                OriginalMaterialId = originalMaterialId
            });
            Save(journal);
            return true;
        }

        public static void RemoveRenderer(string rendererId)
        {
            if (string.IsNullOrEmpty(rendererId) || !TryLoad(out var journal))
            {
                return;
            }

            journal.Entries.RemoveAll(entry => entry.RendererId == rendererId);
            SaveOrDelete(journal);
        }

        public static RecoveryResult TryRecoverPending()
        {
            if (!TryLoad(out var journal))
            {
                return RecoveryResult.Empty;
            }

            var result = new RecoveryResult();
            var unresolved = new List<JournalEntry>();
            for (var i = 0; i < journal.Entries.Count; i++)
            {
                var entry = journal.Entries[i];
                if (!TryResolveObject(entry.RendererId, out Renderer renderer) || renderer == null)
                {
                    unresolved.Add(entry);
                    result.Unresolved++;
                    continue;
                }

                var materials = renderer.sharedMaterials;
                if (entry.MaterialSlot < 0 || entry.MaterialSlot >= materials.Length)
                {
                    result.Skipped++;
                    continue;
                }

                Material originalMaterial = null;
                if (!string.IsNullOrEmpty(entry.OriginalMaterialId)
                    && !TryResolveObject(entry.OriginalMaterialId, out originalMaterial))
                {
                    unresolved.Add(entry);
                    result.Unresolved++;
                    continue;
                }

                var currentMaterial = materials[entry.MaterialSlot];
                if (currentMaterial == originalMaterial)
                {
                    result.AlreadyRestored++;
                    continue;
                }

                if (!IsRecoverablePreviewReference(currentMaterial))
                {
                    result.PreservedExternal++;
                    continue;
                }

                materials[entry.MaterialSlot] = originalMaterial;
                renderer.sharedMaterials = materials;
                result.Restored++;
            }

            journal.Entries = unresolved;
            SaveOrDelete(journal);
            if (result.Restored > 0)
            {
                SceneView.RepaintAll();
            }
            return result;
        }

        internal static void ClearForTests()
        {
            var path = GetJournalPath();
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }

        private static bool IsRecoverablePreviewReference(Material material)
        {
            if (material == null)
            {
                return true;
            }

            return material.name.EndsWith(PreviewMaterialSuffix, StringComparison.Ordinal)
                || (material.hideFlags & HideFlags.DontSave) != 0;
        }

        private static void RecoverAfterEditorLoad()
        {
            var result = TryRecoverPending();
            if (result.Restored > 0)
            {
                Debug.LogWarning("Unity全局调色工具已从恢复清单修复临时材质槽：" + result.Restored + " 个。");
            }
        }

        private static void OnSceneOpened(Scene scene, OpenSceneMode mode)
        {
            RecoverAfterEditorLoad();
        }

        private static bool TryResolveObject<T>(string globalIdText, out T value) where T : UnityEngine.Object
        {
            value = null;
            if (string.IsNullOrEmpty(globalIdText) || !GlobalObjectId.TryParse(globalIdText, out var globalId))
            {
                return false;
            }

            value = GlobalObjectId.GlobalObjectIdentifierToObjectSlow(globalId) as T;
            return value != null;
        }

        private static JournalData LoadOrCreate()
        {
            return TryLoad(out var journal) ? journal : new JournalData();
        }

        private static bool TryLoad(out JournalData journal)
        {
            journal = null;
            var path = GetJournalPath();
            if (!File.Exists(path))
            {
                return false;
            }

            try
            {
                journal = JsonUtility.FromJson<JournalData>(File.ReadAllText(path, Encoding.UTF8));
                if (journal == null)
                {
                    journal = new JournalData();
                }
                if (journal.Entries == null)
                {
                    journal.Entries = new List<JournalEntry>();
                }
                return true;
            }
            catch (Exception ex)
            {
                Debug.LogError("Unity全局调色工具读取材质恢复清单失败：" + ex.Message);
                return false;
            }
        }

        private static void SaveOrDelete(JournalData journal)
        {
            if (journal == null || journal.Entries == null || journal.Entries.Count == 0)
            {
                var path = GetJournalPath();
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
                return;
            }
            Save(journal);
        }

        private static void Save(JournalData journal)
        {
            var bytes = Encoding.UTF8.GetBytes(JsonUtility.ToJson(journal, true));
            TextureFileUtility.WriteAllBytesAtomically(GetJournalPath(), bytes);
        }

        private static string GetJournalPath()
        {
            if (!string.IsNullOrEmpty(JournalPathOverride))
            {
                return JournalPathOverride;
            }

            var projectRoot = Directory.GetParent(Application.dataPath).FullName;
            return Path.Combine(projectRoot, "Library", "XxTools", "GlobalColorGradingRecovery", "material-preview.json");
        }

        [Serializable]
        private sealed class JournalData
        {
            public List<JournalEntry> Entries = new List<JournalEntry>();
        }

        [Serializable]
        private sealed class JournalEntry
        {
            public string RendererId;
            public int MaterialSlot;
            public string OriginalMaterialId;
        }

        internal struct RecoveryResult
        {
            public static RecoveryResult Empty { get { return new RecoveryResult(); } }

            public int Restored;
            public int AlreadyRestored;
            public int PreservedExternal;
            public int Skipped;
            public int Unresolved;
        }
    }
}

using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace AdventurerGuild.EditorTools
{
    /// <summary>
    /// 场景模块化工具。
    /// 作用：把当前 Main 场景里直接摆放的大块对象保存成 Prefab，让 Main 只负责组装和启动。
    /// </summary>
    public static class GuildSceneModularizer
    {
        private const string MainScenePath = "Assets/Game/ArtEx/Scenes/Main.unity";
        private const string ArtPrefabRoot = "Assets/Game/Art/Prefabs";
        private const string ArtExRoot = "Assets/Game/ArtEx";
        private const string ScenePrefabFolder = ArtExRoot + "/ScenePrefabs";
        private const string CharacterPrefabFolder = ArtPrefabRoot + "/Characters";
        private const string UiPrefabFolder = ArtPrefabRoot + "/UI";

        private const string GuildBaseObjectName = "HD2D_Landscape_GuildBase";
        private const string HudObjectName = "Canvas_LandscapeHud";
        private const string CharacterGroupName = "Guild_AdventurerGroup";

        [MenuItem("冒险者工会/工程整理/模块化Main场景（生成Prefab引用）")]
        public static void ModularizeMainSceneWithDialog()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "模块化 Main 场景",
                "这个操作会把 Main 场景里的据点地图、HUD、角色保存为 Prefab，并让 Main 改为引用这些 Prefab。\n\n" +
                "不会删除场景内容，但会改变对象与 Prefab 的关联关系。建议在 Git 已提交或可回退时执行。",
                "开始整理",
                "取消");

            if (!confirmed)
            {
                return;
            }

            ModularizeMainScene();
            EditorUtility.DisplayDialog("冒险者工会", "Main 场景模块化完成。", "好的");
        }

        public static void ModularizeMainScene()
        {
            EnsureFolders();

            // 打开 Main 场景，确保保存的是当前主场景结构。
            Scene scene = EditorSceneManager.OpenScene(MainScenePath, OpenSceneMode.Single);

            SaveRootAsPrefab(GuildBaseObjectName, ScenePrefabFolder + "/GuildBase_Whitebox.prefab");
            SaveRootAsPrefab(HudObjectName, UiPrefabFolder + "/GuildLandscapeHud.prefab");
            BuildCharacterGroupPrefab();

            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static void BuildCharacterGroupPrefab()
        {
            GameObject group = GameObject.Find(CharacterGroupName);
            if (group == null)
            {
                group = new GameObject(CharacterGroupName);
            }

            // 把当前场景中的角色对象收拢到角色组下面，后续人物系统可以统一管理。
            MoveCharacterUnderGroup("Adventurer_Warrior", group.transform);
            MoveCharacterUnderGroup("Adventurer_Hunter", group.transform);
            MoveCharacterUnderGroup("Adventurer_Mage", group.transform);

            // 先保存每个角色的独立 Prefab，再保存角色组 Prefab。
            SaveChildAsPrefab(group.transform, "Adventurer_Warrior", CharacterPrefabFolder + "/Adventurer_Warrior.prefab");
            SaveChildAsPrefab(group.transform, "Adventurer_Hunter", CharacterPrefabFolder + "/Adventurer_Hunter.prefab");
            SaveChildAsPrefab(group.transform, "Adventurer_Mage", CharacterPrefabFolder + "/Adventurer_Mage.prefab");
            SaveRootAsPrefab(CharacterGroupName, CharacterPrefabFolder + "/GuildAdventurerGroup.prefab");
        }

        private static void MoveCharacterUnderGroup(string objectName, Transform group)
        {
            GameObject character = GameObject.Find(objectName);
            if (character == null)
            {
                Debug.LogWarning($"未找到角色对象：{objectName}");
                return;
            }

            // worldPositionStays=true，保持角色在场景中的世界坐标不变。
            character.transform.SetParent(group, true);
        }

        private static void SaveRootAsPrefab(string objectName, string prefabPath)
        {
            GameObject root = GameObject.Find(objectName);
            if (root == null)
            {
                Debug.LogWarning($"未找到场景对象：{objectName}");
                return;
            }

            SaveAsPrefabAndReconnect(root, prefabPath);
        }

        private static void SaveChildAsPrefab(Transform parent, string childName, string prefabPath)
        {
            Transform child = parent.Find(childName);
            if (child == null)
            {
                Debug.LogWarning($"未找到子对象：{childName}");
                return;
            }

            SaveAsPrefabAndReconnect(child.gameObject, prefabPath);
        }

        private static void SaveAsPrefabAndReconnect(GameObject sceneObject, string prefabPath)
        {
            string fullDirectory = Path.GetDirectoryName(prefabPath);
            if (!string.IsNullOrEmpty(fullDirectory))
            {
                EnsureAssetFolder(fullDirectory);
            }

            // SaveAsPrefabAssetAndConnect 会保存 Prefab，并把场景对象连接到该 Prefab。
            PrefabUtility.SaveAsPrefabAssetAndConnect(sceneObject, prefabPath, InteractionMode.AutomatedAction);
            Debug.Log($"已保存并连接 Prefab：{prefabPath}");
        }

        private static void EnsureFolders()
        {
            EnsureAssetFolder(ScenePrefabFolder);
            EnsureAssetFolder(CharacterPrefabFolder);
            EnsureAssetFolder(UiPrefabFolder);
        }

        private static void EnsureAssetFolder(string assetFolder)
        {
            string normalizedPath = assetFolder.Replace("\\", "/");
            string[] parts = normalizedPath.Split('/');
            if (parts.Length == 0 || parts[0] != "Assets")
            {
                return;
            }

            string current = "Assets";
            for (int i = 1; i < parts.Length; i++)
            {
                string next = current + "/" + parts[i];
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, parts[i]);
                }

                current = next;
            }
        }
    }
}

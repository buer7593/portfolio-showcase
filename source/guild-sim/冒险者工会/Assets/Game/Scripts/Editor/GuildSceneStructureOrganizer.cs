using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace AdventurerGuild.EditorTools
{
    /// <summary>
    /// Disney风格场景节点整理工具。
    /// 目标：让 Main 场景只负责组装，把地图、人物、UI、镜头、灯光、逻辑分别放到稳定节点下。
    /// </summary>
    public static class GuildSceneStructureOrganizer
    {
        private const string MainScenePath = "Assets/Game/ArtEx/Scenes/Main.unity";

        [MenuItem("冒险者工会/工程整理/按Disney结构整理Main场景节点")]
        public static void OrganizeMainSceneWithDialog()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "整理 Main 场景节点",
                "这个操作会参考 Disney 模拟经营场景结构，把 Main 场景对象整理到功能节点下。\n\n" +
                "会创建：\n" +
                "1. GuildSceneRoot\n" +
                "2. GuildBaseNode / GuildCharacterNode / GuildCameraNode\n" +
                "3. GuildUINode / GuildLightingNode / GuildLogicNode\n\n" +
                "不会重建场景，不会删除对象，只会调整层级归属。",
                "开始整理",
                "取消");

            if (!confirmed)
            {
                return;
            }

            OrganizeMainScene();
            EditorUtility.DisplayDialog("冒险者工会", "Main 场景节点整理完成。", "好的");
        }

        public static void OrganizeMainScene()
        {
            Scene scene = EditorSceneManager.OpenScene(MainScenePath, OpenSceneMode.Single);

            Transform sceneRoot = EnsureRoot("GuildSceneRoot");

            Transform baseNode = EnsureNode(sceneRoot, "GuildBaseNode");
            EnsureNode(baseNode, "LandRoot");
            EnsureNode(baseNode, "RoadRoot");
            EnsureNode(baseNode, "BuildingRoot");
            EnsureNode(baseNode, "DecorationRoot");
            Transform interactionRoot = EnsureNode(baseNode, "InteractionRoot");

            Transform characterNode = EnsureNode(sceneRoot, "GuildCharacterNode");
            Transform adventurerSpawnRoot = EnsureNode(characterNode, "AdventurerSpawnRoot");
            Transform activeAdventurerRoot = EnsureNode(characterNode, "ActiveAdventurerRoot");

            Transform cameraNode = EnsureNode(sceneRoot, "GuildCameraNode");
            Transform cameraBounds = EnsureNode(cameraNode, "CameraBounds");

            Transform uiNode = EnsureNode(sceneRoot, "GuildUINode");
            Transform lightingNode = EnsureNode(sceneRoot, "GuildLightingNode");
            Transform logicNode = EnsureNode(sceneRoot, "GuildLogicNode");

            MoveIfRootExists("HD2D_Landscape_GuildBase", baseNode);

            // 白盒大厅内部对象先保留在地图根节点里，避免整理层级时拆散已经摆好的场景。
            MoveRootByPrefix("Interactable_", interactionRoot);
            MoveRootByPrefix("Label_", interactionRoot);

            MoveIfRootExists("Adventurer_Warrior", activeAdventurerRoot);
            MoveIfRootExists("Adventurer_Hunter", activeAdventurerRoot);
            MoveIfRootExists("Adventurer_Mage", activeAdventurerRoot);
            MoveIfRootExists("Guild_AdventurerGroup", activeAdventurerRoot);

            MoveIfRootExists("Main Camera", cameraNode);
            MoveIfRootExists("Canvas_LandscapeHud", uiNode);
            MoveIfRootExists("EventSystem", uiNode);
            MoveIfRootExists("Directional Light", lightingNode);
            MoveIfRootExists("Guild_GlobalVolume", lightingNode);
            MoveIfRootExists("GuildInteractionRaycaster", logicNode);

            // 预留挂点：后续角色出生点、相机边界、任务系统都可以配置在这些节点上。
            adventurerSpawnRoot.localPosition = Vector3.zero;
            cameraBounds.localPosition = Vector3.zero;

            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static Transform EnsureRoot(string name)
        {
            GameObject rootObject = GameObject.Find(name);
            if (rootObject == null)
            {
                rootObject = new GameObject(name);
                rootObject.transform.position = Vector3.zero;
                rootObject.transform.rotation = Quaternion.identity;
                rootObject.transform.localScale = Vector3.one;
            }

            return rootObject.transform;
        }

        private static Transform EnsureNode(Transform parent, string name)
        {
            Transform existing = parent.Find(name);
            if (existing != null)
            {
                return existing;
            }

            GameObject nodeObject = new GameObject(name);
            Transform node = nodeObject.transform;
            node.SetParent(parent, false);
            node.localPosition = Vector3.zero;
            node.localRotation = Quaternion.identity;
            node.localScale = Vector3.one;
            return node;
        }

        private static void MoveIfRootExists(string objectName, Transform targetParent)
        {
            GameObject target = GameObject.Find(objectName);
            if (target == null)
            {
                return;
            }

            if (target.transform.parent != null)
            {
                return;
            }

            // worldPositionStays=true，整理层级时不改变对象在场景中的实际位置。
            target.transform.SetParent(targetParent, true);
        }

        private static void MoveRootByPrefix(string prefix, Transform targetParent)
        {
            GameObject[] allObjects = Object.FindObjectsOfType<GameObject>(true);
            foreach (GameObject obj in allObjects)
            {
                if (obj.transform.parent == null && obj.name.StartsWith(prefix))
                {
                    obj.transform.SetParent(targetParent, true);
                }
            }
        }
    }
}

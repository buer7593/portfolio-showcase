using AdventurerGuild.Gameplay.Settlement;
using AdventurerGuild.Gameplay.Tasks;
using AdventurerGuild.UI;
using AdventurerGuild.UI.Buildings;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace AdventurerGuild.EditorTools
{
    public static class GuildConstructionVerticalSliceInstaller
    {
        private const string MenuPath = "冒险者工会/玩法/安装建造优先垂直切片";

        [MenuItem(MenuPath)]
        public static void Install()
        {
            Scene scene = SceneManager.GetActiveScene();
            if (!scene.IsValid() || !scene.isLoaded)
            {
                Debug.LogError("Load Main.unity before installing the construction vertical slice.");
                return;
            }

            Transform sceneRoot = FindSceneTransform(scene, "Root");
            if (sceneRoot == null)
            {
                Debug.LogError("Main scene is missing the Root object.");
                return;
            }

            Transform baseNode = EnsureChild(sceneRoot, "GuildBaseNode");
            Transform productionRoot = EnsureChild(baseNode, "ProductionRoot");
            Transform buildingRoot = EnsureChild(baseNode, "BuildingRoot");
            Transform logicNode = EnsureChild(sceneRoot, "GuildLogicNode");

            GuildMainHud mainHud = FindSceneComponent<GuildMainHud>(scene);
            if (mainHud == null)
            {
                Debug.LogError("Main scene is missing GuildMainHud.");
                return;
            }

            GuildSettlementHud settlementHud = mainHud.GetComponent<GuildSettlementHud>();
            if (settlementHud == null)
            {
                settlementHud = Undo.AddComponent<GuildSettlementHud>(mainHud.gameObject);
            }

            Transform runtimeTransform = EnsureChild(logicNode, "GuildSettlementRuntime");
            GuildSettlementRuntimeController controller =
                runtimeTransform.GetComponent<GuildSettlementRuntimeController>();
            if (controller == null)
            {
                controller = Undo.AddComponent<GuildSettlementRuntimeController>(runtimeTransform.gameObject);
            }

            Transform anna = FindSceneTransform(scene, "H_Anna");
            Undo.RecordObject(controller, "Configure guild settlement runtime");
            controller.Configure(
                Camera.main,
                anna,
                productionRoot,
                buildingRoot,
                settlementHud);
            EditorUtility.SetDirty(controller);
            EditorUtility.SetDirty(settlementHud);

            DisableFutureTaskObjects(scene);

            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            Debug.Log("[GuildConstructionVerticalSliceInstaller] Construction-first vertical slice installed.");
        }

        private static void DisableFutureTaskObjects(Scene scene)
        {
            Transform taskBoard = FindSceneTransform(scene, "TaskBoardEntrance");
            if (taskBoard != null && taskBoard.gameObject.activeSelf)
            {
                Undo.RecordObject(taskBoard.gameObject, "Disable task board until guild hall unlock");
                taskBoard.gameObject.SetActive(false);
                EditorUtility.SetDirty(taskBoard.gameObject);
            }

            GuildTaskRuntimeController taskController =
                FindSceneComponent<GuildTaskRuntimeController>(scene);
            if (taskController != null && taskController.gameObject.activeSelf)
            {
                Undo.RecordObject(taskController.gameObject, "Disable task runtime until guild hall unlock");
                taskController.gameObject.SetActive(false);
                EditorUtility.SetDirty(taskController.gameObject);
            }
        }

        private static Transform EnsureChild(Transform parent, string childName)
        {
            Transform child = parent.Find(childName);
            if (child != null)
            {
                return child;
            }

            GameObject childObject = new GameObject(childName);
            Undo.RegisterCreatedObjectUndo(childObject, $"Create {childName}");
            childObject.transform.SetParent(parent, false);
            return childObject.transform;
        }

        private static Transform FindSceneTransform(Scene scene, string objectName)
        {
            Transform[] transforms = Resources.FindObjectsOfTypeAll<Transform>();
            for (int i = 0; i < transforms.Length; i++)
            {
                Transform transform = transforms[i];
                if (transform.gameObject.scene == scene && transform.name == objectName)
                {
                    return transform;
                }
            }

            return null;
        }

        private static T FindSceneComponent<T>(Scene scene) where T : Component
        {
            T[] components = Resources.FindObjectsOfTypeAll<T>();
            for (int i = 0; i < components.Length; i++)
            {
                if (components[i].gameObject.scene == scene)
                {
                    return components[i];
                }
            }

            return null;
        }
    }
}

#if UNITY_EDITOR
using System;
using AdventurerGuild.Gameplay.Tasks;
using AdventurerGuild.SceneInteraction;
using AdventurerGuild.UI;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;

namespace AdventurerGuild.EditorTools
{
    public static class GuildTaskVerticalSliceInstaller
    {
        private const string MainScenePath = "Assets/Game/ArtEx/Maps/Main.unity";
        private const string HudPrefabPath = "Assets/Game/Art/UI/GuildLandscapeHud.prefab";
        private const string TaskCatalogPath = "Assets/Game/Data/Configs/guild_tasks.json";
        private const string BoardMaterialPath = "Assets/Game/Art/Environment/TaskBoardPrototype.mat";
        private const string MarkerMaterialPath = "Assets/Game/Art/Environment/TaskBoardMarkerPrototype.mat";

        [MenuItem("冒险者工会/玩法/安装任务派遣闭环")]
        public static void Install()
        {
            Scene scene = EditorSceneManager.GetActiveScene();
            if (scene.path != MainScenePath)
            {
                scene = EditorSceneManager.OpenScene(MainScenePath, OpenSceneMode.Single);
            }

            GameObject root = FindRoot(scene, "Root");
            if (root == null)
            {
                throw new InvalidOperationException("Main scene is missing the Root object.");
            }

            FixHudPrefabScale();

            Transform baseNode = FindOrCreateChild(root.transform, "GuildBaseNode");
            Transform interactionRoot = FindOrCreateChild(baseNode, "InteractionRoot");
            Transform uiNode = FindOrCreateChild(root.transform, "GuildUINode");
            Transform logicNode = FindOrCreateChild(root.transform, "GuildLogicNode");

            GuildMainHud hud = FindSceneComponent<GuildMainHud>(scene);
            if (hud == null)
            {
                GameObject hudPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(HudPrefabPath);
                if (hudPrefab == null)
                {
                    throw new InvalidOperationException("GuildLandscapeHud prefab is missing.");
                }

                GameObject hudInstance = PrefabUtility.InstantiatePrefab(hudPrefab) as GameObject;
                hud = hudInstance != null ? hudInstance.GetComponent<GuildMainHud>() : null;
            }

            if (hud == null)
            {
                throw new InvalidOperationException("GuildMainHud component could not be created.");
            }

            hud.transform.SetParent(uiNode, false);
            hud.transform.localScale = Vector3.one;
            hud.gameObject.SetActive(true);

            EnsureEventSystem(uiNode);
            EnsureLogicComponents(logicNode);

            GuildTaskRuntimeController runtimeController = EnsureRuntimeController(
                logicNode,
                hud,
                FindRoot(scene, "H_Anna"));
            EnsureTaskBoard(interactionRoot, runtimeController);

            EditorUtility.SetDirty(hud.gameObject);
            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            Debug.Log("[GuildTaskVerticalSliceInstaller] Task dispatch vertical slice installed.");
        }

        private static void FixHudPrefabScale()
        {
            GameObject prefabRoot = PrefabUtility.LoadPrefabContents(HudPrefabPath);
            try
            {
                prefabRoot.transform.localScale = Vector3.one;
                PrefabUtility.SaveAsPrefabAsset(prefabRoot, HudPrefabPath);
            }
            finally
            {
                PrefabUtility.UnloadPrefabContents(prefabRoot);
            }
        }

        private static void EnsureEventSystem(Transform uiNode)
        {
            EventSystem eventSystem = FindSceneComponent<EventSystem>(uiNode.gameObject.scene);
            if (eventSystem != null)
            {
                eventSystem.transform.SetParent(uiNode, false);
                return;
            }

            GameObject eventSystemObject = new GameObject(
                "EventSystem",
                typeof(EventSystem),
                typeof(StandaloneInputModule));
            eventSystemObject.transform.SetParent(uiNode, false);
        }

        private static void EnsureLogicComponents(Transform logicNode)
        {
            if (logicNode.GetComponent<GuildInteractionRaycaster>() == null)
            {
                logicNode.gameObject.AddComponent<GuildInteractionRaycaster>();
            }

            if (logicNode.GetComponent<GuildSelectionController>() == null)
            {
                logicNode.gameObject.AddComponent<GuildSelectionController>();
            }
        }

        private static GuildTaskRuntimeController EnsureRuntimeController(
            Transform logicNode,
            GuildMainHud hud,
            GameObject annaRoot)
        {
            Transform controllerTransform = FindOrCreateChild(logicNode, "GuildTaskDispatchController");
            GuildTaskRuntimeController controller =
                controllerTransform.GetComponent<GuildTaskRuntimeController>();
            if (controller == null)
            {
                controller = controllerTransform.gameObject.AddComponent<GuildTaskRuntimeController>();
            }

            TextAsset taskCatalog = AssetDatabase.LoadAssetAtPath<TextAsset>(TaskCatalogPath);
            if (taskCatalog == null)
            {
                throw new InvalidOperationException("guild_tasks.json could not be loaded as TextAsset.");
            }

            SerializedObject serializedController = new SerializedObject(controller);
            serializedController.FindProperty("taskCatalog").objectReferenceValue = taskCatalog;
            serializedController.FindProperty("hud").objectReferenceValue = hud;
            serializedController.FindProperty("annaSceneRoot").objectReferenceValue =
                annaRoot != null ? annaRoot.transform : null;
            serializedController.ApplyModifiedPropertiesWithoutUndo();
            return controller;
        }

        private static void EnsureTaskBoard(
            Transform interactionRoot,
            GuildTaskRuntimeController runtimeController)
        {
            Transform boardTransform = interactionRoot.Find("TaskBoardEntrance");
            GameObject boardRoot;
            if (boardTransform == null)
            {
                boardRoot = new GameObject("TaskBoardEntrance");
                boardRoot.transform.SetParent(interactionRoot, false);
            }
            else
            {
                boardRoot = boardTransform.gameObject;
            }

            boardRoot.transform.localPosition = new Vector3(4f, 0f, 3f);
            boardRoot.transform.localRotation = Quaternion.identity;
            boardRoot.transform.localScale = Vector3.one;

            BoxCollider collider = boardRoot.GetComponent<BoxCollider>();
            if (collider == null)
            {
                collider = boardRoot.AddComponent<BoxCollider>();
            }

            collider.center = new Vector3(0f, 1.6f, 0f);
            collider.size = new Vector3(2.8f, 1.8f, 0.35f);

            Material boardMaterial = LoadOrCreateMaterial(
                BoardMaterialPath,
                new Color(0.29f, 0.13f, 0.055f, 1f));
            Material markerMaterial = LoadOrCreateMaterial(
                MarkerMaterialPath,
                new Color(1f, 0.62f, 0.08f, 1f));

            CreateOrUpdateCube(
                boardRoot.transform,
                "BoardFace",
                new Vector3(0f, 1.6f, 0f),
                new Vector3(2.8f, 1.8f, 0.3f),
                boardMaterial);
            CreateOrUpdateCube(
                boardRoot.transform,
                "LeftPost",
                new Vector3(-1.05f, 0.55f, 0f),
                new Vector3(0.22f, 1.35f, 0.22f),
                boardMaterial);
            CreateOrUpdateCube(
                boardRoot.transform,
                "RightPost",
                new Vector3(1.05f, 0.55f, 0f),
                new Vector3(0.22f, 1.35f, 0.22f),
                boardMaterial);
            CreateOrUpdateCube(
                boardRoot.transform,
                "QuestMarker",
                new Vector3(0f, 2.95f, 0f),
                new Vector3(0.48f, 0.48f, 0.48f),
                markerMaterial);

            GuildInteractable interactable = boardRoot.GetComponent<GuildInteractable>();
            if (interactable == null)
            {
                interactable = boardRoot.AddComponent<GuildInteractable>();
            }

            SerializedObject serializedInteractable = new SerializedObject(interactable);
            serializedInteractable.FindProperty("interactableId").stringValue = "task-board";
            serializedInteractable.FindProperty("displayName").stringValue = "任务公告板";
            serializedInteractable.FindProperty("description").stringValue =
                "查看当前可执行任务并派遣冒险者。";
            serializedInteractable.ApplyModifiedPropertiesWithoutUndo();

            GuildTaskEntrance entrance = boardRoot.GetComponent<GuildTaskEntrance>();
            if (entrance == null)
            {
                entrance = boardRoot.AddComponent<GuildTaskEntrance>();
            }

            SerializedObject serializedEntrance = new SerializedObject(entrance);
            serializedEntrance.FindProperty("runtimeController").objectReferenceValue = runtimeController;
            serializedEntrance.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void CreateOrUpdateCube(
            Transform parent,
            string name,
            Vector3 localPosition,
            Vector3 localScale,
            Material material)
        {
            Transform child = parent.Find(name);
            GameObject cube;
            if (child == null)
            {
                cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
                cube.name = name;
                cube.transform.SetParent(parent, false);
            }
            else
            {
                cube = child.gameObject;
            }

            cube.transform.localPosition = localPosition;
            cube.transform.localRotation = Quaternion.identity;
            cube.transform.localScale = localScale;

            Collider childCollider = cube.GetComponent<Collider>();
            if (childCollider != null)
            {
                UnityEngine.Object.DestroyImmediate(childCollider);
            }

            MeshRenderer renderer = cube.GetComponent<MeshRenderer>();
            if (renderer != null)
            {
                renderer.sharedMaterial = material;
            }
        }

        private static Material LoadOrCreateMaterial(string path, Color color)
        {
            Material material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material == null)
            {
                Shader shader = Shader.Find("Universal Render Pipeline/Lit");
                if (shader == null)
                {
                    throw new InvalidOperationException("URP Lit shader is unavailable.");
                }

                material = new Material(shader);
                AssetDatabase.CreateAsset(material, path);
            }

            if (material.HasProperty("_BaseColor"))
            {
                material.SetColor("_BaseColor", color);
            }

            material.color = color;
            EditorUtility.SetDirty(material);
            return material;
        }

        private static Transform FindOrCreateChild(Transform parent, string name)
        {
            Transform child = parent.Find(name);
            if (child != null)
            {
                return child;
            }

            GameObject childObject = new GameObject(name);
            childObject.transform.SetParent(parent, false);
            return childObject.transform;
        }

        private static GameObject FindRoot(Scene scene, string name)
        {
            GameObject[] roots = scene.GetRootGameObjects();
            for (int i = 0; i < roots.Length; i++)
            {
                if (roots[i].name == name)
                {
                    return roots[i];
                }
            }

            return null;
        }

        private static T FindSceneComponent<T>(Scene scene) where T : Component
        {
            T[] components = UnityEngine.Resources.FindObjectsOfTypeAll<T>();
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
#endif

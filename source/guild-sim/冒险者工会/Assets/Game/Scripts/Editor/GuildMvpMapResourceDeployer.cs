using AdventurerGuild.CameraSystem;
using AdventurerGuild.Characters;
using AdventurerGuild.SceneInteraction;
using AdventurerGuild.UI;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace AdventurerGuild.EditorTools
{
    /// <summary>
    /// 按 MVP 地图尺寸规格部署一版可读的正俯视据点资源层。
    /// </summary>
    public static class GuildMvpMapResourceDeployer
    {
        private const string MainScenePath = "Assets/Game/ArtEx/Maps/Main.unity";
        private const float TileSize = 4f;
        private const float MapSize = 80f;

        [MenuItem("冒险者工会/MVP地图/部署80m正俯视据点资源")]
        public static void DeployWithDialog()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "部署 MVP 据点资源",
                "将在 Main.unity 中部署一层 80m x 80m 的正俯视据点资源。\n\n" +
                "不会删除旧白盒，会清理并重建 MVP_ 前缀的部署对象。",
                "部署",
                "取消");

            if (!confirmed)
            {
                return;
            }

            DeploySilently();
            EditorUtility.DisplayDialog("冒险者工会", "MVP 据点资源部署完成。", "好的");
        }

        public static void DeploySilently()
        {
            GuildProjectSetup.InitializeProjectSettingsWithoutDialog();
            GuildSceneStructureOrganizer.OrganizeMainScene();

            Scene scene = EditorSceneManager.OpenScene(MainScenePath, OpenSceneMode.Single);

            Transform sceneRoot = EnsureRoot("GuildSceneRoot");
            Transform baseNode = EnsureNode(sceneRoot, "GuildBaseNode");
            Transform landRoot = EnsureNode(baseNode, "LandRoot");
            Transform roadRoot = EnsureNode(baseNode, "RoadRoot");
            Transform buildingRoot = EnsureNode(baseNode, "BuildingRoot");
            Transform decorationRoot = EnsureNode(baseNode, "DecorationRoot");
            Transform interactionRoot = EnsureNode(baseNode, "InteractionRoot");

            Transform characterNode = EnsureNode(sceneRoot, "GuildCharacterNode");
            Transform activeAdventurerRoot = EnsureNode(characterNode, "ActiveAdventurerRoot");
            Transform cameraNode = EnsureNode(sceneRoot, "GuildCameraNode");
            Transform lightingNode = EnsureNode(sceneRoot, "GuildLightingNode");
            Transform uiNode = EnsureNode(sceneRoot, "GuildUINode");
            Transform logicNode = EnsureNode(sceneRoot, "GuildLogicNode");

            ClearMvpChildren(landRoot);
            ClearMvpChildren(roadRoot);
            ClearMvpChildren(buildingRoot);
            ClearMvpChildren(decorationRoot);
            ClearMvpChildren(interactionRoot);
            ClearMvpChildren(activeAdventurerRoot);

            Materials materials = LoadMaterials();

            DeployLand(landRoot, materials);
            DeployRoads(roadRoot, materials);
            DeployBuildPlots(landRoot, materials);
            DeployBuildings(buildingRoot, interactionRoot, materials);
            DeployDecorations(decorationRoot, materials);
            DeployAdventurers(activeAdventurerRoot, materials);
            ConfigureCamera(cameraNode);
            ConfigureLighting(lightingNode);
            EnsureHud(uiNode);
            EnsureInteractionRaycaster(logicNode);

            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static void DeployLand(Transform landRoot, Materials materials)
        {
            CreateCube("MVP_Ground_80m_20x20Tiles", landRoot, new Vector3(0f, -0.08f, 0f), new Vector3(MapSize, 0.1f, MapSize), materials.Grass);
            CreateCube("MVP_CoreArea_48m_12x12Tiles", landRoot, new Vector3(0f, -0.02f, 0f), new Vector3(48f, 0.05f, 48f), materials.DarkGrass);
            CreateCube("MVP_Pond_East", landRoot, new Vector3(26f, 0.01f, 13f), new Vector3(10f, 0.06f, 7f), materials.Water);
        }

        private static void DeployRoads(Transform roadRoot, Materials materials)
        {
            CreateCube("MVP_Road_Main_EastWest_4m", roadRoot, new Vector3(0f, 0.03f, -8f), new Vector3(52f, 0.08f, TileSize), materials.Road);
            CreateCube("MVP_Road_Main_NorthSouth_4m", roadRoot, new Vector3(-8f, 0.04f, 4f), new Vector3(TileSize, 0.08f, 40f), materials.Road);
            CreateCube("MVP_Road_To_TaskHall", roadRoot, new Vector3(10f, 0.05f, 8f), new Vector3(TileSize, 0.08f, 32f), materials.Road);
            CreateCube("MVP_Road_To_Training", roadRoot, new Vector3(-20f, 0.05f, -2f), new Vector3(20f, 0.08f, TileSize), materials.Road);
        }

        private static void DeployBuildPlots(Transform landRoot, Materials materials)
        {
            CreatePlot("MVP_Plot_GuildHall_4x4_16m", landRoot, new Vector3(-8f, 0.04f, 10f), new Vector2(4f, 4f), materials.Plot);
            CreatePlot("MVP_Plot_Tavern_3x3_12m", landRoot, new Vector3(-24f, 0.04f, 10f), new Vector2(3f, 3f), materials.Plot);
            CreatePlot("MVP_Plot_TaskHall_2x2_8m", landRoot, new Vector3(10f, 0.04f, 20f), new Vector2(2f, 2f), materials.Plot);
            CreatePlot("MVP_Plot_Warehouse_3x3_12m", landRoot, new Vector3(14f, 0.04f, -8f), new Vector2(3f, 3f), materials.Plot);
            CreatePlot("MVP_Plot_Smithy_3x3_12m", landRoot, new Vector3(-8f, 0.04f, -20f), new Vector2(3f, 3f), materials.Plot);
            CreatePlot("MVP_Plot_TrainingYard_4x3_16x12m", landRoot, new Vector3(-28f, 0.04f, -8f), new Vector2(4f, 3f), materials.Plot);
            CreatePlot("MVP_Plot_Future_A_3x3_12m", landRoot, new Vector3(28f, 0.04f, 4f), new Vector2(3f, 3f), materials.Plot);
            CreatePlot("MVP_Plot_Future_B_2x2_8m", landRoot, new Vector3(2f, 0.04f, -24f), new Vector2(2f, 2f), materials.Plot);
        }

        private static void DeployBuildings(Transform buildingRoot, Transform interactionRoot, Materials materials)
        {
            CreateBuilding(buildingRoot, interactionRoot, "MVP_Building_GuildHall_4x4", "guild_hall", "冒险者工会", "4x4 地块，约 16m x 16m。开局核心建筑，后续承载工会等级、冒险者上限和主建筑内部入口。", new Vector3(-8f, 0f, 10f), new Vector3(12.5f, 3.2f, 10.5f), materials.Wall, materials.Roof);
            CreateBuilding(buildingRoot, interactionRoot, "MVP_Building_Tavern_3x3", "tavern", "酒馆", "3x3 地块，约 12m x 12m。用于招募冒险者。", new Vector3(-24f, 0f, 10f), new Vector3(8.5f, 2.6f, 7.5f), materials.Wood, materials.Roof);
            CreateBuilding(buildingRoot, interactionRoot, "MVP_Building_TaskHall_2x2", "task_board", "任务所", "2x2 地块，约 8m x 8m。MVP 任务列表入口。", new Vector3(10f, 0f, 20f), new Vector3(5.4f, 2.1f, 4.8f), materials.Wood, materials.Roof);
            CreateBuilding(buildingRoot, interactionRoot, "MVP_Building_Warehouse_3x3", "storage", "仓库", "3x3 地块，约 12m x 12m。资源库存和容量建筑。", new Vector3(14f, 0f, -8f), new Vector3(8.2f, 2.2f, 7.2f), materials.Wood, materials.Roof);
            CreateBuilding(buildingRoot, interactionRoot, "MVP_Building_Smithy_3x3", "smithy", "铁匠铺", "3x3 地块，约 12m x 12m。后续用于装备制作。", new Vector3(-8f, 0f, -20f), new Vector3(8.2f, 2.5f, 7.2f), materials.Wall, materials.Roof);
            CreateTrainingYard(buildingRoot, interactionRoot, materials);
        }

        private static void DeployDecorations(Transform decorationRoot, Materials materials)
        {
            Vector3[] trees =
            {
                new Vector3(-34f, 0f, 24f), new Vector3(-28f, 0f, 30f), new Vector3(-18f, 0f, 28f),
                new Vector3(22f, 0f, 28f), new Vector3(32f, 0f, 22f), new Vector3(35f, 0f, -16f),
                new Vector3(20f, 0f, -30f), new Vector3(-30f, 0f, -28f), new Vector3(-36f, 0f, -6f)
            };

            for (int i = 0; i < trees.Length; i++)
            {
                CreateTree($"MVP_Tree_{i:00}", decorationRoot, trees[i], i % 3 == 1 ? materials.AutumnTree : materials.Tree);
            }

            CreateRock("MVP_Rock_West_01", decorationRoot, new Vector3(-36f, 0.25f, 8f), materials.Wall);
            CreateRock("MVP_Rock_East_01", decorationRoot, new Vector3(34f, 0.25f, -2f), materials.Wall);
            CreateRock("MVP_Rock_South_01", decorationRoot, new Vector3(6f, 0.25f, -34f), materials.Wall);
        }

        private static void DeployAdventurers(Transform activeAdventurerRoot, Materials materials)
        {
            CreateAdventurer("MVP_Adventurer_Warrior", activeAdventurerRoot, new Vector3(-13f, 0.75f, -7f), materials.Character);
            CreateAdventurer("MVP_Adventurer_Hunter", activeAdventurerRoot, new Vector3(-6f, 0.75f, -8f), materials.Character);
            CreateAdventurer("MVP_Adventurer_Mage", activeAdventurerRoot, new Vector3(5f, 0.75f, -7f), materials.Character);
        }

        private static void ConfigureCamera(Transform cameraNode)
        {
            Transform rig = EnsureNode(cameraNode, "GuildCameraRig");
            Transform yawPivot = EnsureNode(rig, "YawPivot");
            Transform pitchPivot = EnsureNode(yawPivot, "PitchPivot");

            Camera camera = Camera.main;
            GameObject cameraObject;
            if (camera == null)
            {
                cameraObject = new GameObject("Main Camera");
                cameraObject.tag = "MainCamera";
                camera = cameraObject.AddComponent<Camera>();
                cameraObject.transform.SetParent(cameraNode, true);
            }
            else
            {
                cameraObject = camera.gameObject;
            }

            rig.position = Vector3.zero;
            rig.rotation = Quaternion.identity;
            yawPivot.localPosition = Vector3.zero;
            yawPivot.localRotation = Quaternion.Euler(0f, 0f, 0f);
            pitchPivot.localPosition = Vector3.zero;
            pitchPivot.localRotation = Quaternion.Euler(52f, 0f, 0f);
            cameraObject.transform.SetParent(pitchPivot, false);
            cameraObject.transform.localPosition = new Vector3(0f, 0f, -52f);
            cameraObject.transform.localRotation = Quaternion.identity;

            camera.orthographic = false;
            camera.fieldOfView = 38f;
            camera.nearClipPlane = 0.3f;
            camera.farClipPlane = 300f;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.10f, 0.12f, 0.10f);

            GuildCameraController oldController = cameraObject.GetComponent<GuildCameraController>();
            if (oldController != null)
            {
                Object.DestroyImmediate(oldController);
            }

            GuildCameraController controller = rig.GetComponent<GuildCameraController>();
            if (controller == null)
            {
                controller = rig.gameObject.AddComponent<GuildCameraController>();
            }

            SerializedObject serialized = new SerializedObject(controller);
            serialized.FindProperty("yawPivot").objectReferenceValue = yawPivot;
            serialized.FindProperty("pitchPivot").objectReferenceValue = pitchPivot;
            serialized.FindProperty("controlledCamera").objectReferenceValue = camera;
            serialized.FindProperty("minBounds").vector2Value = new Vector2(-34f, -34f);
            serialized.FindProperty("maxBounds").vector2Value = new Vector2(34f, 34f);
            serialized.FindProperty("framingPanSpeed").floatValue = 1f;
            serialized.FindProperty("framingSmoothTime").floatValue = 0.08f;
            serialized.FindProperty("maxFramingOffset").floatValue = 6f;
            serialized.FindProperty("defaultYaw").floatValue = 0f;
            serialized.FindProperty("defaultViewTilt").floatValue = 52f;
            serialized.FindProperty("rotationSpeed").floatValue = 0.126f;
            serialized.FindProperty("rotationSmoothTime").floatValue = 0.10f;
            serialized.FindProperty("dragThresholdPixels").floatValue = 6f;
            serialized.FindProperty("minViewTilt").floatValue = 5f;
            serialized.FindProperty("maxViewTilt").floatValue = 70f;
            serialized.FindProperty("defaultDistance").floatValue = 52f;
            serialized.FindProperty("zoomSmoothTime").floatValue = 0.14f;
            serialized.FindProperty("zoomScalePerWheelNotch").floatValue = 0.86f;
            serialized.FindProperty("minDistance").floatValue = 3f;
            serialized.FindProperty("maxDistance").floatValue = 72f;
            serialized.FindProperty("closeFocusDistance").floatValue = 3f;
            serialized.FindProperty("focusedMinDistance").floatValue = 3f;
            serialized.FindProperty("focusedCharacterMinDistance").floatValue = 1.2f;
            serialized.FindProperty("characterFaceFocusHeight").floatValue = 0.84f;
            serialized.FindProperty("closeFocusViewTilt").floatValue = 18f;
            serialized.FindProperty("closeFocusLerpSpeed").floatValue = 10f;
            serialized.FindProperty("logViewTiltDebug").boolValue = false;
            serialized.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void ConfigureLighting(Transform lightingNode)
        {
            Light directional = Object.FindObjectOfType<Light>();
            GameObject sunObject;
            if (directional == null || directional.type != LightType.Directional)
            {
                sunObject = new GameObject("Directional Light");
                directional = sunObject.AddComponent<Light>();
                directional.type = LightType.Directional;
            }
            else
            {
                sunObject = directional.gameObject;
            }

            sunObject.transform.SetParent(lightingNode, true);
            sunObject.transform.rotation = Quaternion.Euler(55f, -35f, 0f);
            directional.color = new Color(1f, 0.92f, 0.78f);
            directional.intensity = 1.25f;
        }

        private static void EnsureHud(Transform uiNode)
        {
            if (Object.FindObjectOfType<GuildMainHud>() != null)
            {
                MoveObjectToNode("Canvas_LandscapeHud", uiNode);
                MoveObjectToNode("EventSystem", uiNode);
                return;
            }

            GameObject canvasObject = new GameObject("Canvas_LandscapeHud");
            canvasObject.transform.SetParent(uiNode, false);
            Canvas canvas = canvasObject.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            CanvasScaler scaler = canvasObject.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            canvasObject.AddComponent<GraphicRaycaster>();

            Font font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            CreateHudText(canvasObject.transform, font);

            GameObject eventSystem = GameObject.Find("EventSystem");
            if (eventSystem == null)
            {
                eventSystem = new GameObject("EventSystem");
                eventSystem.AddComponent<EventSystem>();
                eventSystem.AddComponent<StandaloneInputModule>();
            }
            eventSystem.transform.SetParent(uiNode, true);
        }

        private static void EnsureInteractionRaycaster(Transform logicNode)
        {
            GameObject raycaster = GameObject.Find("GuildInteractionRaycaster");
            if (raycaster == null)
            {
                raycaster = new GameObject("GuildInteractionRaycaster");
                raycaster.AddComponent<GuildInteractionRaycaster>();
            }
            raycaster.transform.SetParent(logicNode, true);

            GameObject selectionController = GameObject.Find("GuildSelectionController");
            if (selectionController == null)
            {
                selectionController = new GameObject("GuildSelectionController");
                selectionController.AddComponent<GuildSelectionController>();
            }
            selectionController.transform.SetParent(logicNode, true);
        }

        private static void CreateTrainingYard(Transform buildingRoot, Transform interactionRoot, Materials materials)
        {
            GameObject root = new GameObject("MVP_Building_TrainingYard_4x3");
            root.transform.SetParent(buildingRoot, false);
            root.transform.position = new Vector3(-28f, 0f, -8f);

            CreateCube("Training_Ground", root.transform, Vector3.zero, new Vector3(12f, 0.18f, 8f), materials.Road);
            CreateCube("Target_A", root.transform, new Vector3(-3f, 1f, 2f), new Vector3(0.4f, 2f, 0.4f), materials.Wood);
            CreateCube("Target_B", root.transform, new Vector3(2.5f, 1f, -1.8f), new Vector3(0.4f, 2f, 0.4f), materials.Wood);

            AddInteractable(root, "training", "训练场", "4x3 地块，约 16m x 12m。后续用于冒险者训练。", new Vector3(12f, 2f, 8f));
            CreateWorldLabel("MVP_Label_TrainingYard", "训练场", interactionRoot, root.transform.position + new Vector3(0f, 3.2f, -2f));
        }

        private static void CreateBuilding(Transform buildingRoot, Transform interactionRoot, string name, string id, string displayName, string description, Vector3 position, Vector3 bodyScale, Material bodyMaterial, Material roofMaterial)
        {
            GameObject root = new GameObject(name);
            root.transform.SetParent(buildingRoot, false);
            root.transform.position = position;

            CreateCube("Body", root.transform, new Vector3(0f, bodyScale.y * 0.5f, 0f), bodyScale, bodyMaterial);
            CreateCube("Roof", root.transform, new Vector3(0f, bodyScale.y + 0.35f, 0f), new Vector3(bodyScale.x * 1.14f, 0.7f, bodyScale.z * 1.12f), roofMaterial);

            AddInteractable(root, id, displayName, description, new Vector3(bodyScale.x * 1.2f, bodyScale.y + 1.4f, bodyScale.z * 1.2f));
            CreateWorldLabel($"MVP_Label_{name}", displayName, interactionRoot, position + new Vector3(0f, bodyScale.y + 2f, -2f));
        }

        private static void AddInteractable(GameObject target, string id, string displayName, string description, Vector3 colliderSize)
        {
            BoxCollider collider = target.GetComponent<BoxCollider>();
            if (collider == null)
            {
                collider = target.AddComponent<BoxCollider>();
            }
            collider.center = new Vector3(0f, colliderSize.y * 0.35f, 0f);
            collider.size = colliderSize;

            GuildInteractable interactable = target.GetComponent<GuildInteractable>();
            if (interactable == null)
            {
                interactable = target.AddComponent<GuildInteractable>();
            }

            SerializedObject serialized = new SerializedObject(interactable);
            serialized.FindProperty("interactableId").stringValue = id;
            serialized.FindProperty("displayName").stringValue = displayName;
            serialized.FindProperty("description").stringValue = description;
            serialized.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void CreatePlot(string name, Transform parent, Vector3 position, Vector2 sizeInTiles, Material material)
        {
            CreateCube(name, parent, position, new Vector3(sizeInTiles.x * TileSize, 0.08f, sizeInTiles.y * TileSize), material);
        }

        private static void CreateTree(string name, Transform parent, Vector3 position, Material material)
        {
            GameObject trunk = CreateCube($"{name}_Trunk", parent, position + new Vector3(0f, 0.8f, 0f), new Vector3(0.55f, 1.6f, 0.55f), material);
            trunk.transform.localRotation = Quaternion.Euler(0f, 18f, 0f);

            GameObject crown = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            crown.name = $"{name}_Crown";
            crown.transform.SetParent(parent, false);
            crown.transform.position = position + new Vector3(0f, 2.0f, 0f);
            crown.transform.localScale = new Vector3(2.4f, 1.4f, 2.4f);
            crown.GetComponent<Renderer>().sharedMaterial = material;
        }

        private static void CreateRock(string name, Transform parent, Vector3 position, Material material)
        {
            GameObject rock = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            rock.name = name;
            rock.transform.SetParent(parent, false);
            rock.transform.position = position;
            rock.transform.localScale = new Vector3(2.2f, 0.8f, 1.6f);
            rock.GetComponent<Renderer>().sharedMaterial = material;
        }

        private static void CreateAdventurer(string name, Transform parent, Vector3 position, Material material)
        {
            GameObject adventurer = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            adventurer.name = name;
            adventurer.transform.SetParent(parent, false);
            adventurer.transform.position = position;
            adventurer.transform.localScale = new Vector3(0.8f, 1.4f, 0.35f);
            adventurer.GetComponent<Renderer>().sharedMaterial = material;
            CapsuleCollider collider = adventurer.GetComponent<CapsuleCollider>();
            collider.center = new Vector3(0f, 0.65f, 0f);
            collider.radius = 0.45f;
            collider.height = 1.8f;
            if (adventurer.GetComponent<PixelBillboardCharacter>() == null)
            {
                adventurer.AddComponent<PixelBillboardCharacter>();
            }
        }

        private static void CreateWorldLabel(string name, string text, Transform parent, Vector3 position)
        {
            GameObject label = new GameObject(name);
            label.transform.SetParent(parent, true);
            label.transform.position = position;
            label.transform.rotation = Quaternion.Euler(60f, 0f, 0f);
            TextMesh textMesh = label.AddComponent<TextMesh>();
            textMesh.text = text;
            textMesh.fontSize = 56;
            textMesh.characterSize = 0.08f;
            textMesh.anchor = TextAnchor.MiddleCenter;
            textMesh.alignment = TextAlignment.Center;
            textMesh.color = new Color(1f, 0.88f, 0.52f);
        }

        private static void CreateHudText(Transform parent, Font font)
        {
            GameObject topTextObject = new GameObject("TopResourceText");
            topTextObject.transform.SetParent(parent, false);
            RectTransform rect = topTextObject.AddComponent<RectTransform>();
            rect.anchorMin = new Vector2(0f, 1f);
            rect.anchorMax = new Vector2(1f, 1f);
            rect.pivot = new Vector2(0.5f, 1f);
            rect.anchoredPosition = new Vector2(0f, -30f);
            rect.sizeDelta = new Vector2(-80f, 60f);

            Text text = topTextObject.AddComponent<Text>();
            text.font = font;
            text.text = "冒险者工会  MVP地图  20x20地块  80m x 80m  金币 500  木材 100  石料 80";
            text.fontSize = 24;
            text.alignment = TextAnchor.MiddleLeft;
            text.color = new Color(1f, 0.88f, 0.62f);
        }

        private static GameObject CreateCube(string name, Transform parent, Vector3 localPosition, Vector3 scale, Material material)
        {
            GameObject cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.name = name;
            cube.transform.SetParent(parent, false);
            cube.transform.localPosition = localPosition;
            cube.transform.localScale = scale;
            cube.GetComponent<Renderer>().sharedMaterial = material;
            return cube;
        }

        private static void ClearMvpChildren(Transform parent)
        {
            for (int i = parent.childCount - 1; i >= 0; i--)
            {
                Transform child = parent.GetChild(i);
                if (child.name.StartsWith("MVP_"))
                {
                    Object.DestroyImmediate(child.gameObject);
                }
            }
        }

        private static void MoveObjectToNode(string objectName, Transform targetParent)
        {
            GameObject target = GameObject.Find(objectName);
            if (target != null)
            {
                target.transform.SetParent(targetParent, true);
            }
        }

        private static Transform EnsureRoot(string name)
        {
            GameObject root = GameObject.Find(name);
            if (root == null)
            {
                root = new GameObject(name);
            }
            return root.transform;
        }

        private static Transform EnsureNode(Transform parent, string name)
        {
            Transform existing = parent.Find(name);
            if (existing != null)
            {
                return existing;
            }

            GameObject nodeObject = new GameObject(name);
            nodeObject.transform.SetParent(parent, false);
            return nodeObject.transform;
        }

        private static Materials LoadMaterials()
        {
            return new Materials
            {
                Grass = LoadOrCreateMaterial("MAT_MVP_Grass_80m", new Color(0.34f, 0.50f, 0.28f)),
                DarkGrass = LoadOrCreateMaterial("MAT_MVP_CoreGrass_48m", new Color(0.29f, 0.43f, 0.23f)),
                Plot = LoadOrCreateMaterial("MAT_MVP_BuildPlot", new Color(0.63f, 0.58f, 0.42f)),
                Road = LoadOrCreateMaterial("MAT_MVP_Road_4m", new Color(0.54f, 0.46f, 0.34f)),
                Water = LoadOrCreateMaterial("MAT_MVP_Water", new Color(0.20f, 0.42f, 0.52f)),
                Wall = LoadOrCreateMaterial("MAT_MVP_Stone", new Color(0.47f, 0.43f, 0.36f)),
                Wood = LoadOrCreateMaterial("MAT_MVP_Wood", new Color(0.48f, 0.30f, 0.15f)),
                Roof = LoadOrCreateMaterial("MAT_MVP_Roof", new Color(0.55f, 0.22f, 0.14f)),
                Tree = LoadOrCreateMaterial("MAT_MVP_Tree", new Color(0.18f, 0.40f, 0.18f)),
                AutumnTree = LoadOrCreateMaterial("MAT_MVP_AutumnTree", new Color(0.62f, 0.32f, 0.12f)),
                Character = LoadOrCreateMaterial("MAT_MVP_Character", new Color(0.18f, 0.22f, 0.36f))
            };
        }

        private static Material LoadOrCreateMaterial(string name, Color color)
        {
            const string folder = "Assets/Game/Art/Materials";
            if (!AssetDatabase.IsValidFolder(folder))
            {
                AssetDatabase.CreateFolder("Assets/Game/Art", "Materials");
            }

            string path = $"{folder}/{name}.mat";
            Material material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material == null)
            {
                material = new Material(Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard"));
                AssetDatabase.CreateAsset(material, path);
            }

            material.shader = Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard");
            if (material.HasProperty("_BaseColor"))
            {
                material.SetColor("_BaseColor", color);
            }
            if (material.HasProperty("_Color"))
            {
                material.SetColor("_Color", color);
            }
            return material;
        }

        private sealed class Materials
        {
            public Material Grass;
            public Material DarkGrass;
            public Material Plot;
            public Material Road;
            public Material Water;
            public Material Wall;
            public Material Wood;
            public Material Roof;
            public Material Tree;
            public Material AutumnTree;
            public Material Character;
        }
    }
}

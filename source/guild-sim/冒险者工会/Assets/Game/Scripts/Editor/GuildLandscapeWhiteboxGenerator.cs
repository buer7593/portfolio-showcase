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
    public static class GuildLandscapeWhiteboxGenerator
    {
        private const string LandscapeScenePath = "Assets/Game/ArtEx/Scenes/Main.unity";

        [MenuItem("冒险者工会/横版据点/生成横版工会据点（新场景）")]
        public static void GenerateLandscapeBase()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "生成横版工会据点",
                "这会生成新的横版主场景：\nAssets/Game/ArtEx/Scenes/Main.unity\n\n当前 Main.unity 会被横版据点替换。",
                "生成",
                "取消");

            if (!confirmed)
            {
                return;
            }

            GuildProjectSetup.InitializeProjectSettingsWithoutDialog();
            GenerateScene();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            EditorSceneManager.OpenScene(LandscapeScenePath);
            EditorUtility.DisplayDialog("冒险者工会", "横版工会据点已生成。", "好的");
        }

        public static void GenerateLandscapeBaseSilently()
        {
            GuildProjectSetup.InitializeProjectSettingsWithoutDialog();
            GenerateScene();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
        }

        private static void GenerateScene()
        {
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            Material grass = CreateMaterial("MAT_Landscape_Grass", new Color(0.32f, 0.48f, 0.25f));
            Material darkGrass = CreateMaterial("MAT_Landscape_DarkGrass", new Color(0.22f, 0.36f, 0.19f));
            Material road = CreateMaterial("MAT_Landscape_Road", new Color(0.55f, 0.48f, 0.38f));
            Material water = CreateMaterial("MAT_Landscape_Water", new Color(0.18f, 0.36f, 0.46f));
            Material wall = CreateMaterial("MAT_Landscape_Wall", new Color(0.42f, 0.38f, 0.32f));
            Material roof = CreateMaterial("MAT_Landscape_Roof", new Color(0.58f, 0.24f, 0.14f));
            Material wood = CreateMaterial("MAT_Landscape_Wood", new Color(0.48f, 0.29f, 0.14f));
            Material tree = CreateMaterial("MAT_Landscape_Tree", new Color(0.2f, 0.42f, 0.18f));
            Material autumnTree = CreateMaterial("MAT_Landscape_AutumnTree", new Color(0.64f, 0.28f, 0.12f));
            Material character = CreateMaterial("MAT_Landscape_Character", new Color(0.18f, 0.22f, 0.36f));

            GameObject root = new GameObject("HD2D_Landscape_GuildBase");

            CreateCube("Ground_Grass", root.transform, new Vector3(0f, -0.05f, 0f), new Vector3(28f, 0.1f, 16f), grass);
            CreateCube("River_Left", root.transform, new Vector3(-13.2f, 0f, 0f), new Vector3(2.4f, 0.08f, 16f), water);
            CreateCube("Forest_Top", root.transform, new Vector3(4f, 0.01f, 6.3f), new Vector3(20f, 0.08f, 3.2f), darkGrass);
            CreateCube("Road_Main", root.transform, new Vector3(0f, 0.02f, -4.3f), new Vector3(24f, 0.08f, 1.1f), road);
            CreateCube("Road_Guild", root.transform, new Vector3(-5.6f, 0.03f, -1.2f), new Vector3(1.2f, 0.08f, 5.4f), road);
            CreateCube("Road_Branch", root.transform, new Vector3(2.8f, 0.03f, -0.4f), new Vector3(1.0f, 0.08f, 7.0f), road);

            CreateBuilding(root.transform, "GuildHall", "guild_hall", "冒险者工会", "工会核心建筑，后续用于管理等级、冒险者上限和工会信息。", new Vector3(-6.1f, 0.55f, 2.3f), new Vector3(3.6f, 1.1f, 2.2f), wall, roof);
            CreateBuilding(root.transform, "Tavern", "tavern", "酒馆", "招募冒险者，刷新候选角色。", new Vector3(-1.7f, 0.48f, 2.4f), new Vector3(2.2f, 0.95f, 1.8f), wood, roof);
            CreateBuilding(root.transform, "Smithy", "smithy", "铁匠铺", "制作和维护装备。", new Vector3(5.2f, 0.5f, 2.9f), new Vector3(2.4f, 1.0f, 1.9f), wall, roof);
            CreateBuilding(root.transform, "Warehouse", "storage", "仓库", "查看资源库存和背包。", new Vector3(6.8f, 0.45f, -0.2f), new Vector3(2.1f, 0.9f, 1.7f), wood, roof);
            CreateBuilding(root.transform, "TrainingYard", "training", "训练场", "训练冒险者，提升成长。", new Vector3(-2.4f, 0.35f, -1.7f), new Vector3(2.4f, 0.7f, 1.5f), road, wood);
            CreateBuilding(root.transform, "TaskBoard", "task_board", "任务公告板", "查看委托、选择队伍并派遣任务。", new Vector3(2.6f, 0.75f, -3.5f), new Vector3(1.4f, 1.5f, 0.2f), wood, wood);

            CreateForest(root.transform, tree, autumnTree);
            CreateWallAndGate(root.transform, wall, wood);
            CreateField(root.transform, road, darkGrass);

            CreateCharacter("Adventurer_Warrior", new Vector3(-4.7f, 0.55f, -1.2f), character);
            CreateCharacter("Adventurer_Hunter", new Vector3(0.4f, 0.55f, -3.7f), character);
            CreateCharacter("Adventurer_Mage", new Vector3(3.2f, 0.55f, 0.2f), character);

            CreateCamera();
            CreateLighting();
            CreateEventSystem();
            CreateLandscapeHud();
            CreateInteractionRaycaster();

            EditorSceneManager.SaveScene(scene, LandscapeScenePath);
        }

        private static void CreateBuilding(Transform parent, string name, string id, string displayName, string description, Vector3 position, Vector3 bodyScale, Material bodyMaterial, Material roofMaterial)
        {
            GameObject buildingRoot = new GameObject($"Interactable_{name}");
            buildingRoot.transform.SetParent(parent);
            buildingRoot.transform.position = position;

            CreateCube("Body", buildingRoot.transform, Vector3.zero, bodyScale, bodyMaterial);
            CreateCube("Roof", buildingRoot.transform, new Vector3(0f, bodyScale.y * 0.62f, 0f), new Vector3(bodyScale.x * 1.16f, 0.35f, bodyScale.z * 1.12f), roofMaterial);

            BoxCollider collider = buildingRoot.AddComponent<BoxCollider>();
            collider.center = new Vector3(0f, bodyScale.y * 0.35f, 0f);
            collider.size = new Vector3(bodyScale.x * 1.2f, bodyScale.y * 1.5f, bodyScale.z * 1.2f);

            GuildInteractable interactable = buildingRoot.AddComponent<GuildInteractable>();
            SerializedObject serializedObject = new SerializedObject(interactable);
            serializedObject.FindProperty("interactableId").stringValue = id;
            serializedObject.FindProperty("displayName").stringValue = displayName;
            serializedObject.FindProperty("description").stringValue = description;
            serializedObject.ApplyModifiedPropertiesWithoutUndo();

            CreateWorldLabel($"Label_{name}", displayName, position + new Vector3(0f, bodyScale.y + 0.7f, -0.3f));
        }

        private static void CreateForest(Transform parent, Material tree, Material autumnTree)
        {
            Vector3[] positions =
            {
                new Vector3(0f, 0.55f, 6.3f), new Vector3(2f, 0.55f, 6.1f), new Vector3(4.2f, 0.55f, 6.5f),
                new Vector3(7f, 0.55f, 5.9f), new Vector3(9.4f, 0.55f, 5.8f), new Vector3(10.6f, 0.55f, 3.1f),
                new Vector3(9.4f, 0.55f, 0.8f), new Vector3(10.8f, 0.55f, -2.2f), new Vector3(-9.8f, 0.55f, 5.5f)
            };

            for (int i = 0; i < positions.Length; i++)
            {
                Material material = i % 3 == 1 ? autumnTree : tree;
                CreateTree($"Tree_{i:00}", parent, positions[i], material);
            }
        }

        private static void CreateTree(string name, Transform parent, Vector3 position, Material material)
        {
            GameObject trunk = CreateCube($"{name}_Trunk", parent, position + new Vector3(0f, -0.15f, 0f), new Vector3(0.25f, 0.7f, 0.25f), material);
            GameObject crown = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            crown.name = $"{name}_Crown";
            crown.transform.SetParent(parent);
            crown.transform.position = position + new Vector3(0f, 0.6f, 0f);
            crown.transform.localScale = new Vector3(1.3f, 0.75f, 1.3f);
            crown.GetComponent<Renderer>().sharedMaterial = material;
        }

        private static void CreateWallAndGate(Transform parent, Material wall, Material wood)
        {
            CreateCube("Bottom_Wall_Left", parent, new Vector3(-8f, 0.45f, -5.85f), new Vector3(8f, 0.9f, 0.35f), wall);
            CreateCube("Bottom_Wall_Right", parent, new Vector3(6f, 0.45f, -5.85f), new Vector3(8f, 0.9f, 0.35f), wall);
            CreateCube("Gate_LeftTower", parent, new Vector3(-1.25f, 0.8f, -5.85f), new Vector3(0.8f, 1.6f, 0.8f), wall);
            CreateCube("Gate_RightTower", parent, new Vector3(1.25f, 0.8f, -5.85f), new Vector3(0.8f, 1.6f, 0.8f), wall);
            CreateCube("Gate_Door", parent, new Vector3(0f, 0.55f, -5.9f), new Vector3(1.6f, 1.1f, 0.2f), wood);
        }

        private static void CreateField(Transform parent, Material soil, Material crop)
        {
            CreateCube("Farm_Soil", parent, new Vector3(4.2f, 0.04f, -1.8f), new Vector3(2.4f, 0.08f, 1.6f), soil);
            for (int i = 0; i < 4; i++)
            {
                CreateCube($"Farm_Crop_{i}", parent, new Vector3(3.4f + i * 0.45f, 0.16f, -1.8f), new Vector3(0.12f, 0.24f, 1.3f), crop);
            }
        }

        private static void CreateCharacter(string name, Vector3 position, Material material)
        {
            GameObject character = GameObject.CreatePrimitive(PrimitiveType.Capsule);
            character.name = name;
            character.transform.position = position;
            character.transform.localScale = new Vector3(0.38f, 0.7f, 0.08f);
            character.GetComponent<Renderer>().sharedMaterial = material;
            CapsuleCollider collider = character.GetComponent<CapsuleCollider>();
            collider.center = new Vector3(0f, 0.65f, 0f);
            collider.radius = 0.45f;
            collider.height = 1.8f;
            character.AddComponent<PixelBillboardCharacter>();
        }

        private static void CreateCamera()
        {
            GameObject rigObject = new GameObject("GuildCameraRig");
            GameObject yawPivotObject = new GameObject("YawPivot");
            GameObject pitchPivotObject = new GameObject("PitchPivot");
            GameObject cameraObject = new GameObject("Main Camera");

            yawPivotObject.transform.SetParent(rigObject.transform, false);
            pitchPivotObject.transform.SetParent(yawPivotObject.transform, false);
            cameraObject.transform.SetParent(pitchPivotObject.transform, false);

            rigObject.transform.position = Vector3.zero;
            yawPivotObject.transform.localRotation = Quaternion.Euler(0f, 0f, 0f);
            pitchPivotObject.transform.localRotation = Quaternion.Euler(52f, 0f, 0f);
            cameraObject.transform.localPosition = new Vector3(0f, 0f, -52f);

            Camera camera = cameraObject.AddComponent<Camera>();
            cameraObject.tag = "MainCamera";
            camera.orthographic = false;
            camera.fieldOfView = 38f;
            camera.nearClipPlane = 0.3f;
            camera.farClipPlane = 300f;
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.11f, 0.12f, 0.11f);

            GuildCameraController controller = rigObject.AddComponent<GuildCameraController>();
            SerializedObject serialized = new SerializedObject(controller);
            serialized.FindProperty("yawPivot").objectReferenceValue = yawPivotObject.transform;
            serialized.FindProperty("pitchPivot").objectReferenceValue = pitchPivotObject.transform;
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

        private static void CreateLighting()
        {
            GameObject sun = new GameObject("Directional Light");
            Light directional = sun.AddComponent<Light>();
            directional.type = LightType.Directional;
            directional.color = new Color(1f, 0.9f, 0.72f);
            directional.intensity = 1.15f;
            sun.transform.rotation = Quaternion.Euler(55f, -35f, 0f);
        }

        private static void CreateEventSystem()
        {
            GameObject eventSystem = new GameObject("EventSystem");
            eventSystem.AddComponent<EventSystem>();
            eventSystem.AddComponent<StandaloneInputModule>();
        }

        private static void CreateInteractionRaycaster()
        {
            GameObject raycaster = new GameObject("GuildInteractionRaycaster");
            raycaster.AddComponent<GuildInteractionRaycaster>();

            GameObject selectionController = new GameObject("GuildSelectionController");
            selectionController.AddComponent<GuildSelectionController>();
        }

        private static void CreateLandscapeHud()
        {
            GameObject canvasObject = new GameObject("Canvas_LandscapeHud");
            Canvas canvas = canvasObject.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            CanvasScaler scaler = canvasObject.AddComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            canvasObject.AddComponent<GraphicRaycaster>();

            Font font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");

            CreatePanel(canvasObject.transform, "TopBar", new Vector2(0.5f, 1f), new Vector2(0.5f, 1f), new Vector2(0f, -32f), new Vector2(1760f, 58f), new Color(0.08f, 0.065f, 0.045f, 0.86f));
            Text topText = CreateText("TopResourceText", canvasObject.transform, font, "冒险者工会    工会Lv 1    冒险者 3/10    金币 500    木材 100    石料 80", 26, TextAnchor.MiddleLeft);
            topText.rectTransform.anchorMin = new Vector2(0f, 1f);
            topText.rectTransform.anchorMax = new Vector2(1f, 1f);
            topText.rectTransform.pivot = new Vector2(0.5f, 1f);
            topText.rectTransform.anchoredPosition = new Vector2(34f, -32f);
            topText.rectTransform.sizeDelta = new Vector2(-80f, 58f);
            topText.color = new Color(1f, 0.88f, 0.62f);

            CreatePanel(canvasObject.transform, "LeftTaskPanel", new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(145f, 0f), new Vector2(290f, 760f), new Color(0.06f, 0.075f, 0.07f, 0.82f));
            Text leftText = CreateText("LeftTaskText", canvasObject.transform, font, "优先生产中\n\n木材 0/10\n石料 0/10\n铁矿 0/10\n草药 0/10\n食物 0/10\n\n任务提示\n点击任务公告板开始派遣", 22, TextAnchor.UpperLeft);
            leftText.rectTransform.anchorMin = new Vector2(0f, 0.5f);
            leftText.rectTransform.anchorMax = new Vector2(0f, 0.5f);
            leftText.rectTransform.pivot = new Vector2(0f, 0.5f);
            leftText.rectTransform.anchoredPosition = new Vector2(28f, 280f);
            leftText.rectTransform.sizeDelta = new Vector2(240f, 680f);
            leftText.color = new Color(0.94f, 0.86f, 0.66f);

            CreatePanel(canvasObject.transform, "BottomNav", new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 34f), new Vector2(1880f, 68f), new Color(0.14f, 0.10f, 0.07f, 0.92f));
            Text navText = CreateText("BottomNavText", canvasObject.transform, font, "建造  |  村庄特性  |  收入  |  公会  |  战斗  |  炼金  |  烹饪  |  锻造  |  附魔", 24, TextAnchor.MiddleCenter);
            navText.rectTransform.anchorMin = new Vector2(0.5f, 0f);
            navText.rectTransform.anchorMax = new Vector2(0.5f, 0f);
            navText.rectTransform.anchoredPosition = new Vector2(0f, 34f);
            navText.rectTransform.sizeDelta = new Vector2(1780f, 64f);
            navText.color = new Color(1f, 0.84f, 0.56f);

            GameObject previewPanel = CreatePanel(canvasObject.transform, "Panel_ModulePreview", new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(700f, 420f), new Color(0.10f, 0.075f, 0.05f, 0.96f));
            Text title = CreateText("Title", previewPanel.transform, font, "模块", 34, TextAnchor.MiddleCenter);
            title.rectTransform.anchorMin = new Vector2(0f, 1f);
            title.rectTransform.anchorMax = new Vector2(1f, 1f);
            title.rectTransform.anchoredPosition = new Vector2(0f, -44f);
            title.rectTransform.sizeDelta = new Vector2(-80f, 68f);
            title.color = new Color(1f, 0.86f, 0.5f);
            title.fontStyle = FontStyle.Bold;

            Text body = CreateText("Body", previewPanel.transform, font, "", 24, TextAnchor.UpperLeft);
            body.rectTransform.anchorMin = Vector2.zero;
            body.rectTransform.anchorMax = Vector2.one;
            body.rectTransform.offsetMin = new Vector2(50f, 92f);
            body.rectTransform.offsetMax = new Vector2(-50f, -108f);
            body.color = new Color(0.95f, 0.9f, 0.78f);

            GameObject closeButtonObject = CreatePanel(previewPanel.transform, "CloseButton", new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 42f), new Vector2(180f, 56f), new Color(0.52f, 0.31f, 0.16f));
            Button closeButton = closeButtonObject.AddComponent<Button>();
            Text closeText = CreateText("Label", closeButtonObject.transform, font, "关闭", 24, TextAnchor.MiddleCenter);
            closeText.color = Color.white;

            GuildMainHud hud = canvasObject.AddComponent<GuildMainHud>();
            SerializedObject hudObject = new SerializedObject(hud);
            hudObject.FindProperty("panelRoot").objectReferenceValue = previewPanel;
            hudObject.FindProperty("panelTitle").objectReferenceValue = title;
            hudObject.FindProperty("panelBody").objectReferenceValue = body;
            hudObject.FindProperty("closeButton").objectReferenceValue = closeButton;
            hudObject.ApplyModifiedPropertiesWithoutUndo();

            previewPanel.SetActive(false);
        }

        private static GameObject CreatePanel(Transform parent, string name, Vector2 anchorMin, Vector2 anchorMax, Vector2 anchoredPosition, Vector2 size, Color color)
        {
            GameObject panel = new GameObject(name);
            panel.transform.SetParent(parent, false);
            RectTransform rect = panel.AddComponent<RectTransform>();
            rect.anchorMin = anchorMin;
            rect.anchorMax = anchorMax;
            rect.pivot = new Vector2(0.5f, 0.5f);
            rect.anchoredPosition = anchoredPosition;
            rect.sizeDelta = size;
            Image image = panel.AddComponent<Image>();
            image.color = color;
            return panel;
        }

        private static Text CreateText(string name, Transform parent, Font font, string content, int size, TextAnchor anchor)
        {
            GameObject textObject = new GameObject(name);
            textObject.transform.SetParent(parent, false);
            RectTransform rect = textObject.AddComponent<RectTransform>();
            rect.anchorMin = Vector2.zero;
            rect.anchorMax = Vector2.one;
            rect.offsetMin = Vector2.zero;
            rect.offsetMax = Vector2.zero;
            Text text = textObject.AddComponent<Text>();
            text.font = font;
            text.text = content;
            text.fontSize = size;
            text.alignment = anchor;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Overflow;
            return text;
        }

        private static GameObject CreateCube(string name, Transform parent, Vector3 localPosition, Vector3 scale, Material material)
        {
            GameObject cube = GameObject.CreatePrimitive(PrimitiveType.Cube);
            cube.name = name;
            cube.transform.SetParent(parent);
            cube.transform.localPosition = localPosition;
            cube.transform.localScale = scale;
            cube.GetComponent<Renderer>().sharedMaterial = material;
            return cube;
        }

        private static void CreateWorldLabel(string name, string text, Vector3 position)
        {
            GameObject labelObject = new GameObject(name);
            labelObject.transform.position = position;
            labelObject.transform.rotation = Quaternion.Euler(62f, 0f, 0f);
            TextMesh textMesh = labelObject.AddComponent<TextMesh>();
            textMesh.text = text;
            textMesh.fontSize = 44;
            textMesh.characterSize = 0.075f;
            textMesh.anchor = TextAnchor.MiddleCenter;
            textMesh.alignment = TextAlignment.Center;
            textMesh.color = new Color(1f, 0.88f, 0.52f);
        }

        private static Material CreateMaterial(string name, Color color)
        {
            const string materialFolder = "Assets/Game/Art/Materials";
            if (!AssetDatabase.IsValidFolder(materialFolder))
            {
                AssetDatabase.CreateFolder("Assets/Game/Art", "Materials");
            }

            string path = $"{materialFolder}/{name}.mat";
            Material material = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (material == null)
            {
                material = new Material(Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard"));
                AssetDatabase.CreateAsset(material, path);
            }

            Shader shader = Shader.Find("Universal Render Pipeline/Lit") ?? Shader.Find("Standard");
            material.shader = shader;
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
    }
}

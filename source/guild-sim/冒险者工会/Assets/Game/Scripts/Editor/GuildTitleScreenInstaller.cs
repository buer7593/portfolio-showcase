using System.Linq;
using AdventurerGuild.SaveSystem;
using AdventurerGuild.UI.Title;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace AdventurerGuild.EditorTools
{
    public static class GuildTitleScreenInstaller
    {
        private const string BootScenePath = "Assets/Game/ArtEx/Maps/Boot.unity";
        private const string CharacterCreationScenePath = "Assets/Game/ArtEx/Maps/CharacterCreation.unity";
        private const string MainScenePath = "Assets/Game/ArtEx/Maps/Main.unity";
        private const string BackgroundPath = "Assets/Game/Art/UI/Title/GuildTitleHall.png";

        private static readonly Color Gold = new Color(0.86f, 0.65f, 0.29f, 1f);
        private static readonly Color GoldHighlight = new Color(0.96f, 0.79f, 0.43f, 1f);
        private static readonly Color WarmWhite = new Color(1f, 0.96f, 0.84f, 1f);
        private static readonly Color MutedText = new Color(0.78f, 0.72f, 0.62f, 1f);
        private static readonly Color DarkBrown = new Color(0.13f, 0.09f, 0.045f, 0.92f);
        private static readonly Color PanelBrown = new Color(0.11f, 0.085f, 0.05f, 0.98f);

        [MenuItem("冒险者工会/界面/生成 C 方案启动界面")]
        public static void Generate()
        {
            Scene previousActiveScene = SceneManager.GetActiveScene();
            Scene loadedBootScene = SceneManager.GetSceneByPath(BootScenePath);
            int loadedSceneCountBefore = SceneManager.sceneCount;
            bool reopenBootScene = loadedBootScene.IsValid() && loadedBootScene.isLoaded;
            bool bootWasActive = reopenBootScene && previousActiveScene.path == BootScenePath;
            bool keepGeneratedSceneOpen = bootWasActive && loadedSceneCountBefore == 1;
            Scene generatedScene = default;

            try
            {
                ConfigureBackgroundImporter();
                Sprite backgroundSprite = AssetDatabase.LoadAssetAtPath<Sprite>(BackgroundPath);
                if (backgroundSprite == null)
                {
                    throw new System.InvalidOperationException($"Title background is missing: {BackgroundPath}");
                }

                generatedScene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Additive);
                EditorSceneManager.SetActiveScene(generatedScene);
                BuildBootScene(backgroundSprite);

                if (reopenBootScene)
                {
                    EditorSceneManager.CloseScene(loadedBootScene, true);
                }

                EditorSceneManager.SaveScene(generatedScene, BootScenePath);
                ConfigureBuildSettings();
                AssetDatabase.SaveAssets();
                Debug.Log($"Generated guild title scene: {BootScenePath}");
            }
            finally
            {
                if (generatedScene.IsValid() && generatedScene.isLoaded && !keepGeneratedSceneOpen)
                {
                    EditorSceneManager.CloseScene(generatedScene, true);
                }

                if (reopenBootScene && !keepGeneratedSceneOpen)
                {
                    Scene reopenedScene = EditorSceneManager.OpenScene(BootScenePath, OpenSceneMode.Additive);
                    if (bootWasActive)
                    {
                        EditorSceneManager.SetActiveScene(reopenedScene);
                    }
                }
                else if (previousActiveScene.IsValid() && previousActiveScene.isLoaded)
                {
                    EditorSceneManager.SetActiveScene(previousActiveScene);
                }
            }
        }

        private static void ConfigureBackgroundImporter()
        {
            AssetDatabase.ImportAsset(BackgroundPath, ImportAssetOptions.ForceUpdate);
            TextureImporter importer = AssetImporter.GetAtPath(BackgroundPath) as TextureImporter;
            if (importer == null)
            {
                return;
            }

            importer.textureType = TextureImporterType.Sprite;
            importer.spriteImportMode = SpriteImportMode.Single;
            importer.mipmapEnabled = false;
            importer.alphaIsTransparency = false;
            importer.textureCompression = TextureImporterCompression.CompressedHQ;
            importer.maxTextureSize = 2048;
            importer.SaveAndReimport();
        }

        private static void BuildBootScene(Sprite backgroundSprite)
        {
            Font font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            GameObject root = new GameObject("GuildBootRoot");

            GameObject cameraObject = new GameObject("Boot Camera", typeof(Camera));
            cameraObject.tag = "MainCamera";
            Camera camera = cameraObject.GetComponent<Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = Color.black;
            camera.cullingMask = 0;

            GameObject lightObject = new GameObject("Boot Directional Light", typeof(Light));
            Light light = lightObject.GetComponent<Light>();
            light.type = LightType.Directional;
            light.intensity = 0f;

            new GameObject("EventSystem", typeof(EventSystem), typeof(StandaloneInputModule));

            GameObject canvasObject = new GameObject("Canvas_Title", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasObject.transform.SetParent(root.transform, false);
            Canvas canvas = canvasObject.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            canvas.sortingOrder = 100;

            CanvasScaler scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1920f, 1080f);
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
            scaler.matchWidthOrHeight = 0.5f;

            RectTransform canvasRect = canvasObject.GetComponent<RectTransform>();
            RectTransform backgroundRect = CreateRect("Background", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            Image backgroundImage = backgroundRect.gameObject.AddComponent<Image>();
            backgroundImage.sprite = backgroundSprite;
            backgroundImage.preserveAspect = true;
            backgroundImage.raycastTarget = false;
            AspectRatioFitter backgroundFitter = backgroundRect.gameObject.AddComponent<AspectRatioFitter>();
            backgroundFitter.aspectMode = AspectRatioFitter.AspectMode.EnvelopeParent;
            backgroundFitter.aspectRatio = backgroundSprite.rect.width / backgroundSprite.rect.height;

            AddImage(CreateRect("AmbientShade", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero), new Color(0.03f, 0.02f, 0.01f, 0.24f), false);
            AddImage(CreateRect("LeftShade", canvasRect, new Vector2(0f, 0f), new Vector2(0.46f, 1f), new Vector2(0f, 0.5f), Vector2.zero, Vector2.zero), new Color(0.035f, 0.025f, 0.012f, 0.76f), false);

            RectTransform emblemRect = CreateRect("GuildMark", canvasRect, new Vector2(0.07f, 0.73f), new Vector2(0.07f, 0.73f), new Vector2(0f, 0.5f), new Vector2(32f, 0f), new Vector2(68f, 68f));
            AddImage(emblemRect, DarkBrown, false);
            AddOutline(emblemRect, GoldHighlight, new Vector2(2f, -2f));
            Text emblemText = CreateText("Label", emblemRect, font, "G", 38, TextAnchor.MiddleCenter, WarmWhite);
            emblemText.fontStyle = FontStyle.Bold;

            Text title = CreateTextAt("GameTitle", canvasRect, font, "冒险者工会", 82, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0.07f, 0.54f), new Vector2(0.43f, 0.72f), Vector2.zero, Vector2.zero);
            title.fontStyle = FontStyle.Bold;
            title.resizeTextForBestFit = true;
            title.resizeTextMinSize = 48;
            title.resizeTextMaxSize = 82;
            AddOutline(title.rectTransform, new Color(0.15f, 0.08f, 0.025f, 0.95f), new Vector2(3f, -3f));

            Text subtitle = CreateTextAt("Subtitle", canvasRect, font, "点亮炉火，召集第一批冒险者", 22, TextAnchor.MiddleLeft, new Color(0.94f, 0.84f, 0.64f, 1f),
                new Vector2(0.07f, 0.47f), new Vector2(0.43f, 0.55f), Vector2.zero, Vector2.zero);
            subtitle.resizeTextForBestFit = true;
            subtitle.resizeTextMinSize = 16;
            subtitle.resizeTextMaxSize = 22;

            Button continueButton = CreateButton("ContinueButton", canvasRect, font, "继续游戏", 25,
                new Vector2(0.07f, 0.38f), new Vector2(0.07f, 0.38f), new Vector2(0f, 0.5f), new Vector2(32f, 0f), new Vector2(420f, 62f), new Color(0.52f, 0.38f, 0.17f, 0.96f), WarmWhite);
            Button newGameButton = CreateButton("NewGameButton", canvasRect, font, "新游戏", 27,
                new Vector2(0.07f, 0.305f), new Vector2(0.07f, 0.305f), new Vector2(0f, 0.5f), new Vector2(32f, 0f), new Vector2(420f, 62f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));
            Button loadGameButton = CreateButton("LoadGameButton", canvasRect, font, "读取存档", 21,
                new Vector2(0.07f, 0.235f), new Vector2(0.07f, 0.235f), new Vector2(0f, 0.5f), new Vector2(32f, 0f), new Vector2(420f, 52f), new Color(0.11f, 0.09f, 0.06f, 0.9f), WarmWhite);
            Button settingsButton = CreateButton("SettingsButton", canvasRect, font, "设置", 18,
                new Vector2(0.07f, 0.16f), new Vector2(0.07f, 0.16f), new Vector2(0f, 0.5f), new Vector2(32f, 0f), new Vector2(196f, 46f), new Color(0.11f, 0.09f, 0.06f, 0.88f), WarmWhite);
            Button quitButton = CreateButton("QuitButton", canvasRect, font, "退出游戏", 18,
                new Vector2(0.07f, 0.16f), new Vector2(0.07f, 0.16f), new Vector2(0f, 0.5f), new Vector2(256f, 0f), new Vector2(196f, 46f), new Color(0.11f, 0.09f, 0.06f, 0.88f), WarmWhite);

            Button audioButton = CreateButton("AudioButton", canvasRect, font, "♪", 25,
                new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-92f, -36f), new Vector2(52f, 52f), new Color(0.07f, 0.065f, 0.05f, 0.78f), WarmWhite);
            Text audioLabel = audioButton.GetComponentInChildren<Text>();

            Text versionText = CreateTextAt("Version", canvasRect, font, "Ver. 0.1.0", 13, TextAnchor.LowerLeft, new Color(1f, 1f, 1f, 0.62f),
                Vector2.zero, Vector2.zero, new Vector2(18f, 14f), new Vector2(180f, 24f));
            versionText.raycastTarget = false;

            BuildSettingsPanel(canvasRect, font, out GameObject settingsPanel, out Slider volumeSlider, out Button closeSettingsButton);
            BuildSaveSlotPanel(canvasRect, font, out GameObject saveSlotPanel, out Text saveSlotPanelTitle, out Button closeSaveSlotPanelButton,
                out Button[] slotActionButtons, out Text[] slotTitleLabels, out Text[] slotDetailLabels, out Button[] slotDeleteButtons);
            BuildConfirmationPanel(canvasRect, font, out GameObject confirmationPanel, out Text confirmationTitle,
                out Text confirmationMessage, out Button confirmButton, out Button cancelButton);

            RectTransform stateRect = CreateRect("StateLabel", canvasRect, new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 56f), new Vector2(620f, 44f));
            Text stateLabel = CreateText("Text", stateRect, font, "正在进入公会...", 20, TextAnchor.MiddleCenter, WarmWhite);
            stateLabel.gameObject.SetActive(false);

            RectTransform fadeRect = CreateRect("Fade", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(fadeRect, Color.black, true);
            CanvasGroup fadeCanvasGroup = fadeRect.gameObject.AddComponent<CanvasGroup>();
            fadeCanvasGroup.alpha = 0f;
            fadeCanvasGroup.blocksRaycasts = false;

            GuildTitleScreen titleScreen = root.AddComponent<GuildTitleScreen>();
            SerializedObject serializedTitleScreen = new SerializedObject(titleScreen);
            serializedTitleScreen.FindProperty("continueButton").objectReferenceValue = continueButton;
            serializedTitleScreen.FindProperty("newGameButton").objectReferenceValue = newGameButton;
            serializedTitleScreen.FindProperty("loadGameButton").objectReferenceValue = loadGameButton;
            serializedTitleScreen.FindProperty("settingsButton").objectReferenceValue = settingsButton;
            serializedTitleScreen.FindProperty("quitButton").objectReferenceValue = quitButton;
            serializedTitleScreen.FindProperty("audioButton").objectReferenceValue = audioButton;
            serializedTitleScreen.FindProperty("audioButtonLabel").objectReferenceValue = audioLabel;
            serializedTitleScreen.FindProperty("masterVolumeSlider").objectReferenceValue = volumeSlider;
            serializedTitleScreen.FindProperty("saveSlotPanel").objectReferenceValue = saveSlotPanel;
            serializedTitleScreen.FindProperty("saveSlotPanelTitle").objectReferenceValue = saveSlotPanelTitle;
            serializedTitleScreen.FindProperty("closeSaveSlotPanelButton").objectReferenceValue = closeSaveSlotPanelButton;
            SetObjectArray(serializedTitleScreen.FindProperty("slotActionButtons"), slotActionButtons);
            SetObjectArray(serializedTitleScreen.FindProperty("slotTitleLabels"), slotTitleLabels);
            SetObjectArray(serializedTitleScreen.FindProperty("slotDetailLabels"), slotDetailLabels);
            SetObjectArray(serializedTitleScreen.FindProperty("slotDeleteButtons"), slotDeleteButtons);
            serializedTitleScreen.FindProperty("confirmationPanel").objectReferenceValue = confirmationPanel;
            serializedTitleScreen.FindProperty("confirmationTitle").objectReferenceValue = confirmationTitle;
            serializedTitleScreen.FindProperty("confirmationMessage").objectReferenceValue = confirmationMessage;
            serializedTitleScreen.FindProperty("confirmButton").objectReferenceValue = confirmButton;
            serializedTitleScreen.FindProperty("cancelButton").objectReferenceValue = cancelButton;
            serializedTitleScreen.FindProperty("settingsPanel").objectReferenceValue = settingsPanel;
            serializedTitleScreen.FindProperty("closeSettingsButton").objectReferenceValue = closeSettingsButton;
            serializedTitleScreen.FindProperty("fadeCanvasGroup").objectReferenceValue = fadeCanvasGroup;
            serializedTitleScreen.FindProperty("stateLabel").objectReferenceValue = stateLabel;
            serializedTitleScreen.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void BuildSettingsPanel(RectTransform canvasRect, Font font, out GameObject panel, out Slider volumeSlider, out Button closeButton)
        {
            RectTransform overlay = CreateRect("SettingsPanel", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(overlay, new Color(0.01f, 0.01f, 0.008f, 0.72f), true);

            RectTransform dialog = CreateRect("Dialog", overlay, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(560f, 310f));
            AddImage(dialog, PanelBrown, true);
            AddOutline(dialog, new Color(0.67f, 0.48f, 0.21f, 1f), new Vector2(2f, -2f));

            CreateTextAt("Title", dialog, font, "设置", 30, TextAnchor.MiddleCenter, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -48f), new Vector2(0f, 52f));
            CreateTextAt("VolumeLabel", dialog, font, "主音量", 20, TextAnchor.MiddleLeft, new Color(0.93f, 0.86f, 0.72f, 1f),
                new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(48f, 30f), new Vector2(120f, 40f));
            volumeSlider = CreateSlider("MasterVolume", dialog, new Vector2(90f, -12f));
            closeButton = CreateButton("CloseButton", dialog, font, "关闭", 19,
                new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 34f), new Vector2(180f, 48f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));
            panel = overlay.gameObject;
            panel.SetActive(false);
        }

        private static void BuildSaveSlotPanel(RectTransform canvasRect, Font font, out GameObject panel, out Text panelTitle, out Button closeButton,
            out Button[] actionButtons, out Text[] titleLabels, out Text[] detailLabels, out Button[] deleteButtons)
        {
            RectTransform overlay = CreateRect("SaveSlotPanel", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(overlay, new Color(0.01f, 0.01f, 0.008f, 0.76f), true);

            RectTransform dialog = CreateRect("Dialog", overlay, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(980f, 700f));
            AddImage(dialog, PanelBrown, true);
            AddOutline(dialog, new Color(0.67f, 0.48f, 0.21f, 1f), new Vector2(2f, -2f));

            panelTitle = CreateTextAt("Title", dialog, font, "选择新游戏存档", 32, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(52f, -52f), new Vector2(-150f, 56f));
            panelTitle.fontStyle = FontStyle.Bold;
            closeButton = CreateButton("CloseButton", dialog, font, "×", 28,
                new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(1f, 1f), new Vector2(-28f, -28f), new Vector2(52f, 52f), new Color(0.18f, 0.13f, 0.075f, 1f), WarmWhite);

            actionButtons = new Button[GuildSaveSlotService.SlotCount];
            titleLabels = new Text[GuildSaveSlotService.SlotCount];
            detailLabels = new Text[GuildSaveSlotService.SlotCount];
            deleteButtons = new Button[GuildSaveSlotService.SlotCount];
            float[] rowY = { 182f, 0f, -182f };
            for (int index = 0; index < GuildSaveSlotService.SlotCount; index++)
            {
                CreateSaveSlotRow(dialog, font, index + 1, rowY[index], out actionButtons[index], out titleLabels[index], out detailLabels[index], out deleteButtons[index]);
            }

            panel = overlay.gameObject;
            panel.SetActive(false);
        }

        private static void CreateSaveSlotRow(RectTransform parent, Font font, int slotIndex, float y,
            out Button actionButton, out Text titleLabel, out Text detailLabel, out Button deleteButton)
        {
            RectTransform row = CreateRect($"Slot{slotIndex}", parent, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0f, y - 18f), new Vector2(860f, 148f));
            AddImage(row, new Color(0.18f, 0.135f, 0.075f, 0.94f), true);
            AddOutline(row, new Color(0.42f, 0.31f, 0.16f, 1f), new Vector2(1f, -1f));

            titleLabel = CreateTextAt("Title", row, font, $"存档 {slotIndex}", 23, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(28f, -38f), new Vector2(570f, 40f));
            titleLabel.fontStyle = FontStyle.Bold;
            detailLabel = CreateTextAt("Details", row, font, "空存档", 16, TextAnchor.UpperLeft, MutedText,
                new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(28f, -76f), new Vector2(570f, 58f));

            actionButton = CreateButton("ActionButton", row, font, "选择", 18,
                new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-26f, 20f), new Vector2(150f, 48f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));
            deleteButton = CreateButton("DeleteButton", row, font, "删除", 15,
                new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(-26f, -40f), new Vector2(92f, 34f), new Color(0.24f, 0.11f, 0.075f, 1f), new Color(1f, 0.83f, 0.72f, 1f));
        }

        private static void BuildConfirmationPanel(RectTransform canvasRect, Font font, out GameObject panel, out Text title, out Text message,
            out Button confirmButton, out Button cancelButton)
        {
            RectTransform overlay = CreateRect("ConfirmationPanel", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(overlay, new Color(0f, 0f, 0f, 0.55f), true);

            RectTransform dialog = CreateRect("Dialog", overlay, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(560f, 280f));
            AddImage(dialog, PanelBrown, true);
            AddOutline(dialog, new Color(0.72f, 0.49f, 0.22f, 1f), new Vector2(2f, -2f));

            title = CreateTextAt("Title", dialog, font, "删除存档", 28, TextAnchor.MiddleCenter, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -46f), new Vector2(0f, 48f));
            title.fontStyle = FontStyle.Bold;
            message = CreateTextAt("Message", dialog, font, "确定删除这个存档？", 18, TextAnchor.MiddleCenter, MutedText,
                new Vector2(0f, 0.5f), new Vector2(1f, 0.5f), new Vector2(36f, 18f), new Vector2(-72f, 72f));
            cancelButton = CreateButton("CancelButton", dialog, font, "取消", 18,
                new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(1f, 0f), new Vector2(-12f, 34f), new Vector2(170f, 46f), new Color(0.18f, 0.14f, 0.09f, 1f), WarmWhite);
            confirmButton = CreateButton("ConfirmButton", dialog, font, "删除", 18,
                new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 0f), new Vector2(12f, 34f), new Vector2(170f, 46f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));

            panel = overlay.gameObject;
            panel.SetActive(false);
        }

        private static void ConfigureBuildSettings()
        {
            EditorBuildSettingsScene[] remainingScenes = EditorBuildSettings.scenes
                .Where(scene => scene.path != BootScenePath
                    && scene.path != CharacterCreationScenePath
                    && scene.path != MainScenePath)
                .ToArray();

            EditorBuildSettings.scenes = new[]
                {
                    new EditorBuildSettingsScene(BootScenePath, true),
                    new EditorBuildSettingsScene(CharacterCreationScenePath, true),
                    new EditorBuildSettingsScene(MainScenePath, true)
                }
                .Concat(remainingScenes)
                .ToArray();
        }

        private static void SetObjectArray<T>(SerializedProperty property, T[] values) where T : Object
        {
            property.arraySize = values.Length;
            for (int index = 0; index < values.Length; index++)
            {
                property.GetArrayElementAtIndex(index).objectReferenceValue = values[index];
            }
        }

        private static RectTransform CreateRect(string name, Transform parent, Vector2 anchorMin, Vector2 anchorMax, Vector2 pivot, Vector2 anchoredPosition, Vector2 sizeDelta)
        {
            GameObject gameObject = new GameObject(name, typeof(RectTransform));
            RectTransform rect = gameObject.GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            rect.anchorMin = anchorMin;
            rect.anchorMax = anchorMax;
            rect.pivot = pivot;
            rect.anchoredPosition = anchoredPosition;
            rect.sizeDelta = sizeDelta;
            return rect;
        }

        private static Image AddImage(RectTransform rect, Color color, bool raycastTarget)
        {
            Image image = rect.gameObject.AddComponent<Image>();
            image.color = color;
            image.raycastTarget = raycastTarget;
            return image;
        }

        private static void AddOutline(RectTransform rect, Color color, Vector2 distance)
        {
            Outline outline = rect.gameObject.AddComponent<Outline>();
            outline.effectColor = color;
            outline.effectDistance = distance;
        }

        private static Text CreateText(string name, Transform parent, Font font, string content, int fontSize, TextAnchor alignment, Color color)
        {
            RectTransform rect = CreateRect(name, parent, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            Text text = rect.gameObject.AddComponent<Text>();
            text.font = font;
            text.text = content;
            text.fontSize = fontSize;
            text.alignment = alignment;
            text.color = color;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Truncate;
            return text;
        }

        private static Text CreateTextAt(string name, Transform parent, Font font, string content, int fontSize, TextAnchor alignment, Color color,
            Vector2 anchorMin, Vector2 anchorMax, Vector2 anchoredPosition, Vector2 sizeDelta)
        {
            RectTransform rect = CreateRect(name, parent, anchorMin, anchorMax, new Vector2(anchorMin.x, anchorMin.y), anchoredPosition, sizeDelta);
            Text text = rect.gameObject.AddComponent<Text>();
            text.font = font;
            text.text = content;
            text.fontSize = fontSize;
            text.alignment = alignment;
            text.color = color;
            text.horizontalOverflow = HorizontalWrapMode.Wrap;
            text.verticalOverflow = VerticalWrapMode.Truncate;
            return text;
        }

        private static Button CreateButton(string name, Transform parent, Font font, string label, int fontSize,
            Vector2 anchorMin, Vector2 anchorMax, Vector2 pivot, Vector2 anchoredPosition, Vector2 sizeDelta, Color backgroundColor, Color textColor)
        {
            RectTransform rect = CreateRect(name, parent, anchorMin, anchorMax, pivot, anchoredPosition, sizeDelta);
            Image image = AddImage(rect, backgroundColor, true);
            Button button = rect.gameObject.AddComponent<Button>();
            button.targetGraphic = image;

            ColorBlock colors = button.colors;
            colors.normalColor = Color.white;
            colors.highlightedColor = new Color(1.12f, 1.12f, 1.12f, 1f);
            colors.pressedColor = new Color(0.82f, 0.82f, 0.82f, 1f);
            colors.disabledColor = new Color(0.45f, 0.45f, 0.45f, 0.7f);
            colors.colorMultiplier = 1f;
            button.colors = colors;

            Text text = CreateText("Label", rect, font, label, fontSize, TextAnchor.MiddleCenter, textColor);
            text.fontStyle = FontStyle.Bold;
            text.raycastTarget = false;
            return button;
        }

        private static Slider CreateSlider(string name, Transform parent, Vector2 anchoredPosition)
        {
            RectTransform root = CreateRect(name, parent, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), anchoredPosition, new Vector2(360f, 34f));
            RectTransform background = CreateRect("Background", root, new Vector2(0f, 0.5f), new Vector2(1f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(0f, 8f));
            AddImage(background, new Color(0.24f, 0.18f, 0.1f, 1f), true);
            RectTransform fillArea = CreateRect("Fill Area", root, new Vector2(0f, 0.5f), new Vector2(1f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(-24f, 8f));
            RectTransform fill = CreateRect("Fill", fillArea, Vector2.zero, Vector2.one, new Vector2(0f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(fill, Gold, false);
            RectTransform handleArea = CreateRect("Handle Slide Area", root, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(-24f, 0f));
            RectTransform handle = CreateRect("Handle", handleArea, new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(26f, 26f));
            Image handleImage = AddImage(handle, GoldHighlight, true);

            Slider slider = root.gameObject.AddComponent<Slider>();
            slider.fillRect = fill;
            slider.handleRect = handle;
            slider.targetGraphic = handleImage;
            slider.direction = Slider.Direction.LeftToRight;
            slider.minValue = 0f;
            slider.maxValue = 1f;
            slider.value = 0.8f;
            return slider;
        }
    }
}

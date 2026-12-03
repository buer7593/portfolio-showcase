using System;
using System.Collections.Generic;
using System.Linq;
using AdventurerGuild.Animation;
using AdventurerGuild.UI.Title;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using Object = UnityEngine.Object;

namespace AdventurerGuild.EditorTools
{
    public static class GuildCharacterCreationInstaller
    {
        private const string BootScenePath = "Assets/Game/ArtEx/Maps/Boot.unity";
        private const string CharacterCreationScenePath = "Assets/Game/ArtEx/Maps/CharacterCreation.unity";
        private const string MainScenePath = "Assets/Game/ArtEx/Maps/Main.unity";
        private const string BackgroundPath = "Assets/Game/Art/UI/Title/GuildTitleHall.png";
        private const string CandidatePrefabRoot = "Assets/Game/Art/Prefabs/Role/GuildMasters";
        private const string CandidateDataRoot = "Assets/Game/Data/CharacterCreation/GuildMasters";

        private static readonly Color Gold = new Color(0.86f, 0.65f, 0.29f, 1f);
        private static readonly Color WarmWhite = new Color(1f, 0.96f, 0.84f, 1f);
        private static readonly Color MutedText = new Color(0.78f, 0.72f, 0.62f, 1f);
        private static readonly Color PanelBrown = new Color(0.10f, 0.075f, 0.045f, 0.97f);
        private static readonly Color FieldBrown = new Color(0.19f, 0.14f, 0.08f, 0.98f);

        private static readonly CandidateDefinition[] CandidateDefinitions =
        {
            new CandidateDefinition(
                "anna",
                "安娜",
                "沉稳而亲切的管理者形象，适合作为第一座公会的门面。",
                "Assets/Game/Art/Animations/GuildMasters/Anna/H_Anna@skin.FBX",
                "Assets/Game/Art/Role/Hero/Anna",
                "Anna",
                "H_Anna@show_in.FBX",
                "H_Anna@idle.FBX",
                "H_Anna@wait.FBX",
                "H_Anna@photo_1.FBX",
                true,
                0.11f),
            new CandidateDefinition(
                "anna-skin01",
                "冬日安娜",
                "更正式的冬日礼服形象，适合庄重而温暖的公会风格。",
                "Assets/Game/Art/Animations/GuildMasters/Anna_Skin01/H_Anna_Skin01@skin.FBX",
                "Assets/Game/Art/Role/Hero/Anna_Skin01",
                "Anna_Skin01",
                "H_Anna_Skin01@show_in.FBX",
                "H_Anna_Skin01@idle.FBX",
                "H_Anna_Skin01@wait.FBX",
                "H_Anna_Skin01@skill_ui.FBX",
                true,
                0.055f),
            new CandidateDefinition(
                "aladdin",
                "阿拉丁",
                "机敏、洒脱，带着远行者的自信与行动力。",
                "Assets/Game/Art/Animations/GuildMasters/Aladdin/H_Aladdin@skin.FBX",
                "Assets/Game/Art/Role/Hero/Aladdin",
                "Aladdin",
                "H_Aladdin@show_in.FBX",
                "H_Aladdin@idle.FBX",
                "H_Aladdin@wait.FBX",
                "H_Aladdin@photo_1.FBX",
                false,
                0.05f),
            new CandidateDefinition(
                "alice",
                "爱丽丝",
                "好奇而从容，擅长在复杂局面中发现新的可能。",
                "Assets/Game/Art/Animations/GuildMasters/Alice/H_Alice@skin.FBX",
                "Assets/Game/Art/Role/Hero/Alice",
                "Alice",
                "H_Alice@show_in.FBX",
                "H_Alice@idle.FBX",
                "H_Alice@wait.FBX",
                "H_Alice@photo_1.FBX",
                false),
            new CandidateDefinition(
                "ariel",
                "爱丽儿",
                "热情而坚定，愿意带领公会探索未知的土地。",
                "Assets/Game/Art/Animations/GuildMasters/Ariel/H_Ariel@skin.FBX",
                "Assets/Game/Art/Role/Hero/Ariel",
                "Ariel",
                "H_Ariel@show_in.FBX",
                "H_Ariel@idle.FBX",
                "H_Ariel@wait.FBX",
                "H_Ariel@photo_1.FBX",
                false,
                0f,
                0.125f,
                1.25f,
                0.68f)
        };

        [MenuItem("冒险者工会/界面/生成会长创建场景")]
        public static void Generate()
        {
            Scene previousActiveScene = SceneManager.GetActiveScene();
            Scene loadedTarget = SceneManager.GetSceneByPath(CharacterCreationScenePath);
            Scene generatedScene = default;

            try
            {
                AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
                EnsureFolder(CandidatePrefabRoot);
                EnsureFolder(CandidateDataRoot);

                Sprite background = AssetDatabase.LoadAssetAtPath<Sprite>(BackgroundPath);
                if (background == null)
                {
                    throw new InvalidOperationException($"Character creation background is missing: {BackgroundPath}");
                }

                GuildCharacterAnimationSet[] candidates = BuildCandidateAssets();
                generatedScene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Additive);
                EditorSceneManager.SetActiveScene(generatedScene);
                BuildScene(background, candidates);

                if (loadedTarget.IsValid() && loadedTarget.isLoaded)
                {
                    EditorSceneManager.CloseScene(loadedTarget, true);
                }

                EditorSceneManager.SaveScene(generatedScene, CharacterCreationScenePath);
                ConfigureBuildSettings();
                AssetDatabase.SaveAssets();
                Debug.Log($"Generated guild character creation scene: {CharacterCreationScenePath}");
            }
            finally
            {
                if (generatedScene.IsValid() && generatedScene.isLoaded)
                {
                    EditorSceneManager.CloseScene(generatedScene, true);
                }

                if (previousActiveScene.IsValid() && previousActiveScene.isLoaded)
                {
                    EditorSceneManager.SetActiveScene(previousActiveScene);
                }
            }
        }

        private static GuildCharacterAnimationSet[] BuildCandidateAssets()
        {
            var candidates = new GuildCharacterAnimationSet[CandidateDefinitions.Length];
            for (int index = 0; index < CandidateDefinitions.Length; index++)
            {
                CandidateDefinition definition = CandidateDefinitions[index];
                GameObject prefab = BuildCandidatePrefab(definition);
                string assetPath = $"{CandidateDataRoot}/{definition.Id}.asset";
                GuildCharacterAnimationSet asset = AssetDatabase.LoadAssetAtPath<GuildCharacterAnimationSet>(assetPath);
                if (asset == null)
                {
                    asset = ScriptableObject.CreateInstance<GuildCharacterAnimationSet>();
                    AssetDatabase.CreateAsset(asset, assetPath);
                }

                SerializedObject serialized = new SerializedObject(asset);
                serialized.FindProperty("candidateId").stringValue = definition.Id;
                serialized.FindProperty("displayName").stringValue = definition.DisplayName;
                serialized.FindProperty("description").stringValue = definition.Description;
                AnimationClip showInClip = LoadAnimationClip(definition, definition.ShowInFile, false);
                AnimationClip idleClip = LoadAnimationClip(definition, definition.IdleFile, true);
                AnimationClip waitClip = LoadAnimationClip(definition, definition.WaitFile, false);
                AnimationClip photoClip = LoadAnimationClip(definition, definition.PhotoFile, false);
                ValidateCandidateAnimation(prefab, showInClip, idleClip, waitClip, photoClip);

                serialized.FindProperty("previewPrefab").objectReferenceValue = prefab;
                serialized.FindProperty("showInClip").objectReferenceValue = showInClip;
                serialized.FindProperty("idleClip").objectReferenceValue = idleClip;
                serialized.FindProperty("waitClip").objectReferenceValue = waitClip;
                serialized.FindProperty("photoClip").objectReferenceValue = photoClip;
                serialized.FindProperty("localPosition").vector3Value = Vector3.zero;
                serialized.FindProperty("localEulerAngles").vector3Value = new Vector3(0f, 180f, 0f);
                serialized.FindProperty("localScale").floatValue = 1f;
                serialized.FindProperty("framingPadding").floatValue = definition.FramingPadding;
                serialized.FindProperty("framingOffset").vector2Value = definition.FramingOffset;
                serialized.FindProperty("cameraDistanceMultiplier").floatValue = definition.CameraDistanceMultiplier;
                serialized.FindProperty("includeAttachmentsInFraming").boolValue = definition.IncludeAttachmentsInFraming;
                serialized.FindProperty("fallbackCameraTarget").vector3Value = new Vector3(0f, 1.05f, 0f);
                serialized.FindProperty("fallbackCameraDistance").floatValue = 4.2f;
                serialized.ApplyModifiedPropertiesWithoutUndo();
                EditorUtility.SetDirty(asset);
                candidates[index] = asset;
            }

            return candidates;
        }

        private static GameObject BuildCandidatePrefab(CandidateDefinition definition)
        {
            GameObject source = AssetDatabase.LoadAssetAtPath<GameObject>(definition.ModelPath);
            if (source == null)
            {
                throw new InvalidOperationException($"Guild master model is missing: {definition.ModelPath}");
            }

            var wrapper = new GameObject($"GuildMaster_{definition.Id}");
            try
            {
                GameObject model = PrefabUtility.InstantiatePrefab(source) as GameObject;
                if (model == null)
                {
                    model = Object.Instantiate(source);
                }

                model.name = "Model";
                model.transform.SetParent(wrapper.transform, false);
                model.transform.localPosition = Vector3.zero;
                model.transform.localRotation = Quaternion.identity;
                model.transform.localScale = Vector3.one;

                if (!string.IsNullOrWhiteSpace(definition.MaterialRoot))
                {
                    AssignMaterials(model, definition.MaterialRoot);
                }

                Animator animator = model.GetComponentInChildren<Animator>(true);
                if (animator == null)
                {
                    animator = model.AddComponent<Animator>();
                }

                animator.applyRootMotion = false;
                animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
                animator.runtimeAnimatorController = null;

                string prefabPath = $"{CandidatePrefabRoot}/GuildMaster_{definition.Id}.prefab";
                GameObject prefab = PrefabUtility.SaveAsPrefabAsset(wrapper, prefabPath);
                if (prefab == null)
                {
                    throw new InvalidOperationException($"Unable to save guild master prefab: {prefabPath}");
                }

                return prefab;
            }
            finally
            {
                Object.DestroyImmediate(wrapper);
            }
        }

        private static void AssignMaterials(GameObject model, string materialRoot)
        {
            Material body = LoadMaterial(materialRoot, "body");
            Material hair = LoadMaterial(materialRoot, "hair");
            Material weapon = LoadMaterial(materialRoot, "weapon");
            Material transparent = LoadMaterial(materialRoot, "touming");

            foreach (Renderer renderer in model.GetComponentsInChildren<Renderer>(true))
            {
                Material[] materials = renderer.sharedMaterials;
                if (materials.Length == 0)
                {
                    materials = new Material[1];
                }

                for (int index = 0; index < materials.Length; index++)
                {
                    string slotName = materials[index] != null
                        ? materials[index].name
                        : string.Empty;
                    string key = $"{renderer.name} {slotName}".ToLowerInvariant();
                    materials[index] = key.Contains("hair")
                        ? hair ?? body
                        : key.Contains("weapon") || key.Contains("wq")
                            ? weapon ?? body
                            : key.Contains("touming") || key.Contains("alpha")
                                ? transparent ?? body
                                : body;
                }

                renderer.sharedMaterials = materials;
            }
        }

        private static Material LoadMaterial(string root, string token)
        {
            string[] guids = AssetDatabase.FindAssets("t:Material", new[] { root });
            foreach (string guid in guids)
            {
                string path = AssetDatabase.GUIDToAssetPath(guid);
                if (path.IndexOf(token, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return AssetDatabase.LoadAssetAtPath<Material>(path);
                }
            }

            return null;
        }

        private static void ValidateCandidateAnimation(GameObject prefab, params AnimationClip[] clips)
        {
            Animator animator = prefab.GetComponentInChildren<Animator>(true);
            if (animator == null || animator.avatar == null)
            {
                throw new InvalidOperationException($"Guild master prefab '{prefab.name}' requires a valid Generic Avatar.");
            }

            SkinnedMeshRenderer[] renderers = prefab.GetComponentsInChildren<SkinnedMeshRenderer>(true);
            if (renderers.Length == 0 || renderers.Any(renderer => renderer.rootBone == null || renderer.bones.Length == 0))
            {
                throw new InvalidOperationException($"Guild master prefab '{prefab.name}' requires skinned meshes with bound bones.");
            }

            foreach (AnimationClip clip in clips)
            {
                string[] bindingPaths = AnimationUtility.GetCurveBindings(clip)
                    .Select(binding => binding.path)
                    .Where(path => !string.IsNullOrEmpty(path))
                    .Distinct()
                    .ToArray();
                string[] missingPaths = bindingPaths
                    .Where(path => animator.transform.Find(path) == null)
                    .ToArray();
                string[] missingRequiredPaths = missingPaths
                    .Where(path => !IsOptionalAnimationPath(path))
                    .ToArray();
                if (missingRequiredPaths.Length > 0)
                {
                    throw new InvalidOperationException(
                        $"Animation '{clip.name}' only matches {bindingPaths.Length - missingPaths.Length}/{bindingPaths.Length} paths on '{prefab.name}'. First required missing path: {missingRequiredPaths[0]}");
                }

                if (missingPaths.Length > 0)
                {
                    Debug.LogWarning(
                        $"Animation '{clip.name}' skips {missingPaths.Length} optional prop path(s) on '{prefab.name}'. First skipped path: {missingPaths[0]}");
                }
            }
        }

        private static bool IsOptionalAnimationPath(string path)
        {
            int separator = path.LastIndexOf('/');
            string nodeName = separator >= 0 ? path.Substring(separator + 1) : path;
            return nodeName.IndexOf(" Prop", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static AnimationClip LoadAnimationClip(CandidateDefinition definition, string fileName, bool loop)
        {
            string path = $"Assets/Game/Art/Animations/GuildMasters/{definition.AnimationFolder}/{fileName}";
            string clipName = System.IO.Path.GetFileNameWithoutExtension(fileName);
            int separator = clipName.IndexOf('@');
            if (separator >= 0 && separator < clipName.Length - 1)
            {
                clipName = clipName.Substring(separator + 1);
            }

            EnsureAnimationClipImport(path, clipName, loop);
            AnimationClip clip = AssetDatabase.LoadAllAssetsAtPath(path)
                .OfType<AnimationClip>()
                .FirstOrDefault(candidate => string.Equals(candidate.name, clipName, StringComparison.Ordinal));
            if (clip == null)
            {
                throw new InvalidOperationException($"Animation clip is missing: {path}");
            }

            return clip;
        }

        private static void EnsureAnimationClipImport(string path, string clipName, bool loop)
        {
            ModelImporter importer = AssetImporter.GetAtPath(path) as ModelImporter;
            if (importer == null)
            {
                throw new InvalidOperationException($"Animation importer is missing: {path}");
            }

            ModelImporterClipAnimation[] configured = importer.clipAnimations;
            if (configured.Length == 1
                && string.Equals(configured[0].name, clipName, StringComparison.Ordinal)
                && configured[0].loopTime == loop)
            {
                return;
            }

            ModelImporterClipAnimation[] defaults = importer.defaultClipAnimations;
            if (defaults == null || defaults.Length == 0)
            {
                throw new InvalidOperationException($"Animation take is missing: {path}");
            }

            ModelImporterClipAnimation clip = defaults[0];
            clip.name = clipName;
            clip.loopTime = loop;
            clip.loopPose = loop;
            importer.clipAnimations = new[] { clip };
            importer.SaveAndReimport();
        }

        private static void BuildScene(Sprite backgroundSprite, GuildCharacterAnimationSet[] candidates)
        {
            Font font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            GameObject root = new GameObject("GuildCharacterCreationRoot");

            GameObject cameraObject = new GameObject("Creation Camera", typeof(Camera));
            cameraObject.tag = "MainCamera";
            Camera camera = cameraObject.GetComponent<Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = Color.black;
            camera.cullingMask = 0;

            GameObject previewWorld = new GameObject("GuildMasterPreviewWorld");
            GameObject previewRootObject = new GameObject("CharacterRoot");
            previewRootObject.transform.SetParent(previewWorld.transform, false);

            GameObject previewCameraObject = new GameObject("GuildMasterPreviewCamera", typeof(Camera));
            previewCameraObject.transform.SetParent(previewWorld.transform, false);
            Camera previewCamera = previewCameraObject.GetComponent<Camera>();
            previewCamera.clearFlags = CameraClearFlags.SolidColor;
            previewCamera.backgroundColor = new Color(0.055f, 0.042f, 0.026f, 0f);
            previewCamera.fieldOfView = 27f;
            previewCamera.nearClipPlane = 0.05f;
            previewCamera.farClipPlane = 30f;
            previewCamera.allowHDR = true;
            previewCamera.allowMSAA = true;

            GameObject keyLightObject = new GameObject("Preview Key Light", typeof(Light));
            keyLightObject.transform.SetParent(previewWorld.transform, false);
            keyLightObject.transform.rotation = Quaternion.Euler(35f, -35f, 0f);
            Light keyLight = keyLightObject.GetComponent<Light>();
            keyLight.type = LightType.Directional;
            keyLight.intensity = 1.25f;
            keyLight.color = new Color(1f, 0.91f, 0.78f, 1f);
            keyLight.cullingMask = 1 << 30;

            GameObject fillLightObject = new GameObject("Preview Fill Light", typeof(Light));
            fillLightObject.transform.SetParent(previewWorld.transform, false);
            fillLightObject.transform.position = new Vector3(-2f, 2.5f, -2f);
            Light fillLight = fillLightObject.GetComponent<Light>();
            fillLight.type = LightType.Point;
            fillLight.range = 8f;
            fillLight.intensity = 2.4f;
            fillLight.color = new Color(0.55f, 0.70f, 1f, 1f);
            fillLight.cullingMask = 1 << 30;

            new GameObject("EventSystem", typeof(EventSystem), typeof(StandaloneInputModule));

            GameObject canvasObject = new GameObject("Canvas_CharacterCreation", typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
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
            Image backgroundImage = AddImage(backgroundRect, Color.white, false);
            backgroundImage.sprite = backgroundSprite;
            backgroundImage.preserveAspect = true;
            AspectRatioFitter fitter = backgroundRect.gameObject.AddComponent<AspectRatioFitter>();
            fitter.aspectMode = AspectRatioFitter.AspectMode.EnvelopeParent;
            fitter.aspectRatio = backgroundSprite.rect.width / backgroundSprite.rect.height;

            AddImage(CreateRect("AmbientShade", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero), new Color(0.02f, 0.015f, 0.01f, 0.64f), false);

            Button backButton = CreateButton("BackButton", canvasRect, font, "←  返回", 18,
                new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(42f, -34f), new Vector2(150f, 44f), new Color(0.12f, 0.09f, 0.055f, 0.92f), WarmWhite);
            Text title = CreateTextAt("PageTitle", canvasRect, font, "创建会长", 48, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(42f, -104f), new Vector2(520f, 62f));
            title.fontStyle = FontStyle.Bold;
            CreateTextAt("PageSubtitle", canvasRect, font, "选择你的管理者形象，建立第一座冒险者公会", 20, TextAnchor.MiddleLeft, new Color(0.93f, 0.82f, 0.62f, 1f),
                new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(44f, -154f), new Vector2(700f, 36f));

            RectTransform content = CreateRect("Content", canvasRect, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0f, -52f), new Vector2(1680f, 760f));
            BuildPreviewPanel(content, out RawImage previewImage);
            BuildFormPanel(content, font, candidates, out FormBindings form);

            GuildCharacterPreview preview = previewImage.gameObject.AddComponent<GuildCharacterPreview>();
            SerializedObject previewSerialized = new SerializedObject(preview);
            previewSerialized.FindProperty("previewImage").objectReferenceValue = previewImage;
            previewSerialized.FindProperty("previewCamera").objectReferenceValue = previewCamera;
            previewSerialized.FindProperty("characterRoot").objectReferenceValue = previewRootObject.transform;
            SetObjectArray(previewSerialized.FindProperty("candidates"), candidates);
            previewSerialized.ApplyModifiedPropertiesWithoutUndo();

            RectTransform stateRect = CreateRect("StateLabel", canvasRect, new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0.5f, 0f), new Vector2(0f, 34f), new Vector2(720f, 42f));
            Text stateLabel = CreateText("Text", stateRect, font, "正在建立公会据点...", 19, TextAnchor.MiddleCenter, WarmWhite);
            stateLabel.gameObject.SetActive(false);

            RectTransform fadeRect = CreateRect("Fade", canvasRect, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
            AddImage(fadeRect, Color.black, true);
            CanvasGroup fade = fadeRect.gameObject.AddComponent<CanvasGroup>();
            fade.alpha = 0f;
            fade.blocksRaycasts = false;

            GuildCharacterCreationScreen screen = root.AddComponent<GuildCharacterCreationScreen>();
            SerializedObject serialized = new SerializedObject(screen);
            serialized.FindProperty("backButton").objectReferenceValue = backButton;
            SetObjectArray(serialized.FindProperty("stepLabels"), form.StepLabels);
            serialized.FindProperty("profilePanel").objectReferenceValue = form.ProfilePanel;
            serialized.FindProperty("guildPanel").objectReferenceValue = form.GuildPanel;
            serialized.FindProperty("mapPanel").objectReferenceValue = form.MapPanel;
            serialized.FindProperty("confirmationPanel").objectReferenceValue = form.ConfirmationPanel;
            serialized.FindProperty("characterPreview").objectReferenceValue = preview;
            serialized.FindProperty("masterNameInput").objectReferenceValue = form.MasterNameInput;
            SetObjectArray(serialized.FindProperty("candidateButtons"), form.CandidateButtons);
            serialized.FindProperty("candidateNameLabel").objectReferenceValue = form.CandidateNameLabel;
            serialized.FindProperty("candidateDescriptionLabel").objectReferenceValue = form.CandidateDescriptionLabel;
            serialized.FindProperty("guildNameInput").objectReferenceValue = form.GuildNameInput;
            SetObjectArray(serialized.FindProperty("mapButtons"), form.MapButtons);
            serialized.FindProperty("mapDescriptionLabel").objectReferenceValue = form.MapDescriptionLabel;
            serialized.FindProperty("confirmationSummaryLabel").objectReferenceValue = form.ConfirmationSummaryLabel;
            serialized.FindProperty("previousStepButton").objectReferenceValue = form.PreviousButton;
            serialized.FindProperty("nextStepButton").objectReferenceValue = form.NextButton;
            serialized.FindProperty("startGameButton").objectReferenceValue = form.StartButton;
            serialized.FindProperty("stateLabel").objectReferenceValue = stateLabel;
            serialized.FindProperty("fadeCanvasGroup").objectReferenceValue = fade;
            serialized.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void BuildPreviewPanel(RectTransform parent, out RawImage previewImage)
        {
            RectTransform panel = CreateRect("PreviewPanel", parent, new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(0f, 0.5f), new Vector2(0f, 0f), new Vector2(760f, 740f));
            AddImage(panel, new Color(0.055f, 0.042f, 0.026f, 0.94f), true);
            AddOutline(panel, new Color(0.53f, 0.38f, 0.17f, 1f));
            RectTransform viewport = CreateRect("CharacterViewport", panel, new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), new Vector2(0.5f, 0.5f), Vector2.zero, new Vector2(712f, 692f));
            previewImage = viewport.gameObject.AddComponent<RawImage>();
            previewImage.color = Color.white;
            previewImage.raycastTarget = true;
        }

        private static void BuildFormPanel(RectTransform parent, Font font, GuildCharacterAnimationSet[] candidates, out FormBindings form)
        {
            RectTransform panel = CreateRect("FormPanel", parent, new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(1f, 0.5f), new Vector2(0f, 0f), new Vector2(890f, 740f));
            AddImage(panel, PanelBrown, true);
            AddOutline(panel, new Color(0.53f, 0.38f, 0.17f, 1f));

            string[] stepNames = { "1  会长", "2  公会", "3  开局", "4  确认" };
            Text[] stepLabels = new Text[stepNames.Length];
            for (int index = 0; index < stepNames.Length; index++)
            {
                stepLabels[index] = CreateTextAt($"Step{index + 1}", panel, font, stepNames[index], 17, TextAnchor.MiddleCenter, MutedText,
                    new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(36f + index * 205f, -34f), new Vector2(190f, 34f));
                if (index < stepNames.Length - 1)
                {
                    RectTransform line = CreateRect($"StepLine{index + 1}", panel, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 0.5f), new Vector2(216f + index * 205f, -34f), new Vector2(28f, 1f));
                    AddImage(line, new Color(0.43f, 0.35f, 0.22f, 1f), false);
                }
            }

            RectTransform body = CreateRect("StepBody", panel, new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(0.5f, 0.5f), new Vector2(0f, 18f), new Vector2(-72f, -190f));
            GameObject profilePanel = BuildProfileStep(body, font, candidates, out InputField masterName, out Button[] candidateButtons, out Text candidateName, out Text candidateDescription);
            GameObject guildPanel = BuildGuildStep(body, font, out InputField guildName);
            GameObject mapPanel = BuildMapStep(body, font, out Button[] mapButtons, out Text mapDescription);
            GameObject confirmationPanel = BuildConfirmationStep(body, font, out Text confirmationSummary);

            Button previousButton = CreateButton("PreviousStepButton", panel, font, "上一步", 18,
                new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(0f, 0f), new Vector2(36f, 32f), new Vector2(190f, 54f), FieldBrown, WarmWhite);
            Button nextButton = CreateButton("NextStepButton", panel, font, "下一步", 20,
                new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-36f, 32f), new Vector2(250f, 54f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));
            Button startButton = CreateButton("StartGameButton", panel, font, "建立公会", 21,
                new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(1f, 0f), new Vector2(-36f, 32f), new Vector2(250f, 54f), Gold, new Color(0.12f, 0.07f, 0.025f, 1f));
            startButton.gameObject.SetActive(false);

            form = new FormBindings(
                stepLabels,
                profilePanel,
                guildPanel,
                mapPanel,
                confirmationPanel,
                masterName,
                candidateButtons,
                candidateName,
                candidateDescription,
                guildName,
                mapButtons,
                mapDescription,
                confirmationSummary,
                previousButton,
                nextButton,
                startButton);
        }

        private static GameObject BuildProfileStep(RectTransform parent, Font font, GuildCharacterAnimationSet[] candidates, out InputField masterName, out Button[] candidateButtons, out Text candidateName, out Text candidateDescription)
        {
            RectTransform root = CreateStretchPanel("ProfileStep", parent);
            CreateSectionTitle(root, font, "选择会长形象", "会长代表玩家管理公会，不参与职业与战斗属性选择。", out _);
            CreateTextAt("MasterNameLabel", root, font, "会长名称", 18, TextAnchor.MiddleLeft, MutedText,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -122f), new Vector2(0f, 30f));
            masterName = CreateInputField("MasterNameInput", root, font, "输入会长名称", new Vector2(0f, -160f));
            CreateTextAt("CandidateLabel", root, font, "候选形象", 18, TextAnchor.MiddleLeft, MutedText,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -236f), new Vector2(0f, 30f));

            candidateButtons = new Button[candidates.Length];
            for (int index = 0; index < candidates.Length; index++)
            {
                candidateButtons[index] = CreateButton($"Candidate{index + 1}", root, font, candidates[index].DisplayName, 16,
                    new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(index * 154f, -278f), new Vector2(142f, 48f), FieldBrown, WarmWhite);
            }

            RectTransform info = CreateRect("CandidateInfo", root, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 0f), new Vector2(0f, 30f), new Vector2(0f, 150f));
            AddImage(info, new Color(0.14f, 0.10f, 0.06f, 0.88f), false);
            candidateName = CreateTextAt("CandidateName", info, font, candidates[0].DisplayName, 26, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(24f, -38f), new Vector2(-48f, 38f));
            candidateName.fontStyle = FontStyle.Bold;
            candidateDescription = CreateTextAt("CandidateDescription", info, font, candidates[0].Description, 17, TextAnchor.UpperLeft, MutedText,
                new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(24f, 18f), new Vector2(-48f, -100f));
            return root.gameObject;
        }

        private static GameObject BuildGuildStep(RectTransform parent, Font font, out InputField guildName)
        {
            RectTransform root = CreateStretchPanel("GuildStep", parent);
            CreateSectionTitle(root, font, "登记公会", "这个名称会显示在存档、主界面和后续公会资料中。", out _);
            CreateTextAt("GuildNameLabel", root, font, "公会名称", 18, TextAnchor.MiddleLeft, MutedText,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -150f), new Vector2(0f, 30f));
            guildName = CreateInputField("GuildNameInput", root, font, "输入公会名称", new Vector2(0f, -194f));
            RectTransform note = CreateRect("GuildRegistry", root, new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 0f), new Vector2(0f, 72f), new Vector2(0f, 190f));
            AddImage(note, new Color(0.14f, 0.10f, 0.06f, 0.88f), false);
            CreateTextAt("RegistryTitle", note, font, "公会登记簿", 24, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(24f, -42f), new Vector2(-48f, 38f)).fontStyle = FontStyle.Bold;
            CreateTextAt("RegistryCopy", note, font, "建立后，公会将在选定区域获得第一块土地和基础建设许可。", 17, TextAnchor.UpperLeft, MutedText,
                new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(24f, 22f), new Vector2(-48f, -82f));
            return root.gameObject;
        }

        private static GameObject BuildMapStep(RectTransform parent, Font font, out Button[] mapButtons, out Text mapDescription)
        {
            RectTransform root = CreateStretchPanel("MapStep", parent);
            CreateSectionTitle(root, font, "选择开局区域", "第一版保存区域选择，资源差异将在后续经营系统中接入。", out _);
            string[] names = { "丰饶平原", "矿脉山麓", "林地河谷" };
            string[] traits = { "均衡发展", "矿产建设", "采集贸易" };
            mapButtons = new Button[names.Length];
            for (int index = 0; index < names.Length; index++)
            {
                RectTransform card = CreateRect($"MapCard{index + 1}", root, new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(0f, 1f), new Vector2(index * 256f, -152f), new Vector2(238f, 210f));
                Image cardImage = AddImage(card, FieldBrown, true);
                AddOutline(card, new Color(0.44f, 0.32f, 0.15f, 1f));
                Button button = card.gameObject.AddComponent<Button>();
                button.targetGraphic = cardImage;
                string icon = index == 0 ? "田" : index == 1 ? "矿" : "林";
                CreateTextAt("Icon", card, font, icon, 54, TextAnchor.MiddleCenter, new Color(0.93f, 0.83f, 0.62f, 0.92f),
                    new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -54f), new Vector2(0f, 62f)).fontStyle = FontStyle.Bold;
                CreateTextAt("Name", card, font, names[index], 22, TextAnchor.MiddleCenter, WarmWhite,
                    new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 66f), new Vector2(0f, 38f)).fontStyle = FontStyle.Bold;
                CreateTextAt("Trait", card, font, traits[index], 16, TextAnchor.MiddleCenter, new Color(0.94f, 0.76f, 0.42f, 1f),
                    new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 28f), new Vector2(0f, 30f));
                mapButtons[index] = button;
            }

            mapDescription = CreateTextAt("MapDescription", root, font, "请选择一个开局区域", 17, TextAnchor.UpperLeft, MutedText,
                new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(0f, 42f), new Vector2(0f, 92f));
            return root.gameObject;
        }

        private static GameObject BuildConfirmationStep(RectTransform parent, Font font, out Text summary)
        {
            RectTransform root = CreateStretchPanel("ConfirmationStep", parent);
            CreateSectionTitle(root, font, "确认公会档案", "确认后将在当前槽位创建新存档，并进入公会据点。", out _);
            RectTransform summaryPanel = CreateRect("SummaryPanel", root, new Vector2(0f, 0f), new Vector2(1f, 1f), new Vector2(0f, 0f), new Vector2(0f, 28f), new Vector2(0f, -150f));
            AddImage(summaryPanel, new Color(0.14f, 0.10f, 0.06f, 0.90f), false);
            AddOutline(summaryPanel, new Color(0.44f, 0.32f, 0.15f, 1f));
            summary = CreateTextAt("Summary", summaryPanel, font, string.Empty, 22, TextAnchor.MiddleLeft, WarmWhite,
                Vector2.zero, Vector2.one, new Vector2(42f, 0f), new Vector2(-84f, 0f));
            summary.lineSpacing = 1.35f;
            return root.gameObject;
        }

        private static RectTransform CreateStretchPanel(string name, Transform parent)
        {
            return CreateRect(name, parent, Vector2.zero, Vector2.one, new Vector2(0.5f, 0.5f), Vector2.zero, Vector2.zero);
        }

        private static void CreateSectionTitle(RectTransform parent, Font font, string title, string subtitle, out Text titleLabel)
        {
            titleLabel = CreateTextAt("Title", parent, font, title, 31, TextAnchor.MiddleLeft, WarmWhite,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -38f), new Vector2(0f, 46f));
            titleLabel.fontStyle = FontStyle.Bold;
            CreateTextAt("Subtitle", parent, font, subtitle, 17, TextAnchor.UpperLeft, MutedText,
                new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, -78f), new Vector2(0f, 48f));
        }

        private static InputField CreateInputField(string name, Transform parent, Font font, string placeholderText, Vector2 anchoredPosition)
        {
            RectTransform root = CreateRect(name, parent, new Vector2(0f, 1f), new Vector2(1f, 1f), new Vector2(0f, 1f), anchoredPosition, new Vector2(0f, 56f));
            Image image = AddImage(root, FieldBrown, true);
            AddOutline(root, new Color(0.40f, 0.30f, 0.16f, 1f));
            Text placeholder = CreateTextAt("Placeholder", root, font, placeholderText, 18, TextAnchor.MiddleLeft, new Color(0.65f, 0.60f, 0.52f, 1f),
                Vector2.zero, Vector2.one, new Vector2(18f, 0f), new Vector2(-36f, 0f));
            Text text = CreateTextAt("Text", root, font, string.Empty, 19, TextAnchor.MiddleLeft, WarmWhite,
                Vector2.zero, Vector2.one, new Vector2(18f, 0f), new Vector2(-36f, 0f));

            InputField input = root.gameObject.AddComponent<InputField>();
            input.targetGraphic = image;
            input.textComponent = text;
            input.placeholder = placeholder;
            input.characterLimit = 16;
            input.lineType = InputField.LineType.SingleLine;
            input.contentType = InputField.ContentType.Standard;
            return input;
        }

        private static void ConfigureBuildSettings()
        {
            EditorBuildSettingsScene[] remaining = EditorBuildSettings.scenes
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
                .Concat(remaining)
                .ToArray();
        }

        private static void EnsureFolder(string path)
        {
            string normalized = path.Replace('\\', '/');
            string[] segments = normalized.Split('/');
            string current = segments[0];
            for (int index = 1; index < segments.Length; index++)
            {
                string next = $"{current}/{segments[index]}";
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, segments[index]);
                }

                current = next;
            }
        }

        private static void SetObjectArray<T>(SerializedProperty property, IReadOnlyList<T> values) where T : Object
        {
            property.arraySize = values.Count;
            for (int index = 0; index < values.Count; index++)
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

        private static void AddOutline(RectTransform rect, Color color)
        {
            Outline outline = rect.gameObject.AddComponent<Outline>();
            outline.effectColor = color;
            outline.effectDistance = new Vector2(1f, -1f);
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
            text.raycastTarget = false;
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
            text.raycastTarget = false;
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
            colors.highlightedColor = new Color(1.12f, 1.12f, 1.12f, 1f);
            colors.pressedColor = new Color(0.82f, 0.82f, 0.82f, 1f);
            colors.disabledColor = new Color(0.40f, 0.40f, 0.40f, 0.65f);
            button.colors = colors;
            Text text = CreateText("Label", rect, font, label, fontSize, TextAnchor.MiddleCenter, textColor);
            text.fontStyle = FontStyle.Bold;
            return button;
        }

        private readonly struct CandidateDefinition
        {
            public CandidateDefinition(
                string id,
                string displayName,
                string description,
                string modelPath,
                string materialRoot,
                string animationFolder,
                string showInFile,
                string idleFile,
                string waitFile,
                string photoFile,
                bool includeAttachmentsInFraming = true,
                float framingOffsetX = 0f,
                float framingOffsetY = 0f,
                float framingPadding = 1.2f,
                float cameraDistanceMultiplier = 1f)
            {
                Id = id;
                DisplayName = displayName;
                Description = description;
                ModelPath = modelPath;
                MaterialRoot = materialRoot;
                AnimationFolder = animationFolder;
                ShowInFile = showInFile;
                IdleFile = idleFile;
                WaitFile = waitFile;
                PhotoFile = photoFile;
                IncludeAttachmentsInFraming = includeAttachmentsInFraming;
                FramingOffset = new Vector2(framingOffsetX, framingOffsetY);
                FramingPadding = framingPadding;
                CameraDistanceMultiplier = cameraDistanceMultiplier;
            }

            public string Id { get; }
            public string DisplayName { get; }
            public string Description { get; }
            public string ModelPath { get; }
            public string MaterialRoot { get; }
            public string AnimationFolder { get; }
            public string ShowInFile { get; }
            public string IdleFile { get; }
            public string WaitFile { get; }
            public string PhotoFile { get; }
            public bool IncludeAttachmentsInFraming { get; }
            public Vector2 FramingOffset { get; }
            public float FramingPadding { get; }
            public float CameraDistanceMultiplier { get; }
        }

        private readonly struct FormBindings
        {
            public FormBindings(Text[] stepLabels, GameObject profilePanel, GameObject guildPanel, GameObject mapPanel, GameObject confirmationPanel, InputField masterNameInput, Button[] candidateButtons, Text candidateNameLabel, Text candidateDescriptionLabel, InputField guildNameInput, Button[] mapButtons, Text mapDescriptionLabel, Text confirmationSummaryLabel, Button previousButton, Button nextButton, Button startButton)
            {
                StepLabels = stepLabels;
                ProfilePanel = profilePanel;
                GuildPanel = guildPanel;
                MapPanel = mapPanel;
                ConfirmationPanel = confirmationPanel;
                MasterNameInput = masterNameInput;
                CandidateButtons = candidateButtons;
                CandidateNameLabel = candidateNameLabel;
                CandidateDescriptionLabel = candidateDescriptionLabel;
                GuildNameInput = guildNameInput;
                MapButtons = mapButtons;
                MapDescriptionLabel = mapDescriptionLabel;
                ConfirmationSummaryLabel = confirmationSummaryLabel;
                PreviousButton = previousButton;
                NextButton = nextButton;
                StartButton = startButton;
            }

            public Text[] StepLabels { get; }
            public GameObject ProfilePanel { get; }
            public GameObject GuildPanel { get; }
            public GameObject MapPanel { get; }
            public GameObject ConfirmationPanel { get; }
            public InputField MasterNameInput { get; }
            public Button[] CandidateButtons { get; }
            public Text CandidateNameLabel { get; }
            public Text CandidateDescriptionLabel { get; }
            public InputField GuildNameInput { get; }
            public Button[] MapButtons { get; }
            public Text MapDescriptionLabel { get; }
            public Text ConfirmationSummaryLabel { get; }
            public Button PreviousButton { get; }
            public Button NextButton { get; }
            public Button StartButton { get; }
        }
    }
}

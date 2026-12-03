using System.IO;
using UnityEditor;
using UnityEditor.Rendering;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace AdventurerGuild.EditorTools
{
    /// <summary>
    /// 冒险者工会工程基础设置工具。
    /// 只处理工程级 URP、移动端和材质兼容设置，不负责重建玩法场景。
    /// </summary>
    public static class GuildProjectSetup
    {
        private const string UrpAssetFolder = "Assets/Game/URPAsset";
        private const string RendererPath = UrpAssetFolder + "/公会_通用渲染器.asset";
        private const string PipelinePath = UrpAssetFolder + "/公会_URP渲染管线.asset";
        private const string VolumeProfilePath = UrpAssetFolder + "/公会_全局后处理.asset";
        private const string MaterialFolder = "Assets/Game/Art/Materials";
        private const string MainScenePath = "Assets/Game/ArtEx/Scenes/Main.unity";

        [MenuItem("冒险者工会/工程设置/应用URP与移动端推荐设置（不改场景）")]
        public static void ApplyRecommendedProjectSettings()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "应用工程推荐设置",
                "这个操作只会调整工程级设置，不会重建或覆盖 Main 场景。\n\n" +
                "会设置：\n" +
                "1. 绑定冒险者工会专用 URP Asset\n" +
                "2. 创建/更新双端高画质后处理配置\n" +
                "3. 设置 Linear 色彩空间\n" +
                "4. 设置移动端横屏方向\n" +
                "5. 设置 Android GLES3\n" +
                "6. 设置序列化与 SpriteAtlas 模式\n\n" +
                "如果后面手动调整过 URP 参数，重新执行会覆盖这些工程级推荐值。",
                "应用设置",
                "取消");

            if (!confirmed)
            {
                return;
            }

            ApplyRecommendedProjectSettingsSilently();
            EditorUtility.DisplayDialog("冒险者工会", "URP 与移动端推荐设置已应用，没有改动场景。", "好的");
        }

        [MenuItem("冒险者工会/工程设置/仅修复白盒与横版材质（不重建场景）")]
        public static void RepairGeneratedMaterialsOnly()
        {
            ApplyRecommendedProjectSettingsSilently();
            ConvertGeneratedMaterialsToUrp();
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            EditorUtility.DisplayDialog("冒险者工会", "已修复生成场景材质，没有重建场景。", "好的");
        }

        [MenuItem("冒险者工会/工程设置/应用场景后处理与相机URP设置（不重建场景）")]
        public static void ApplySceneRenderingSettings()
        {
            bool confirmed = EditorUtility.DisplayDialog(
                "应用场景渲染设置",
                "这个操作会打开 Main 场景并做少量安全调整：\n\n" +
                "1. 添加或更新 Guild_GlobalVolume\n" +
                "2. 绑定公会_全局后处理\n" +
                "3. 开启 Main Camera 的 URP 后处理\n\n" +
                "不会重建场景，也不会删除现有建筑、UI 或交互对象。",
                "应用",
                "取消");

            if (!confirmed)
            {
                return;
            }

            ApplyRecommendedProjectSettingsSilently();
            ApplyMainSceneRenderingSettings();
            EditorUtility.DisplayDialog("冒险者工会", "Main 场景后处理与相机 URP 设置已应用。", "好的");
        }

        /// <summary>
        /// 给其它编辑器工具调用的无弹窗版本。
        /// 例如场景生成器会先调用它，确保生成出来的材质和灯光走 URP。
        /// </summary>
        public static void ApplyRecommendedProjectSettingsSilently()
        {
            EnsureFolders();

            UniversalRenderPipelineAsset pipelineAsset = EnsureUrpAsset();
            EnsureGlobalVolumeProfile();
            ApplyGraphicsSettings(pipelineAsset);
            ApplyPlayerSettings();
            ApplyEditorSettings();

            AssetDatabase.SaveAssets();
        }

        /// <summary>
        /// 兼容旧生成脚本的方法名，避免白盒/横版生成器调用断掉。
        /// </summary>
        public static void InitializeProjectSettingsWithoutDialog()
        {
            ApplyRecommendedProjectSettingsSilently();
        }

        private static void ApplyGraphicsSettings(UniversalRenderPipelineAsset pipelineAsset)
        {
            // 绑定工程默认渲染管线，避免材质退回 Built-in 后出现粉色。
            GraphicsSettings.renderPipelineAsset = pipelineAsset;

            for (int i = 0; i < QualitySettings.names.Length; i++)
            {
                QualitySettings.SetQualityLevel(i, false);
                QualitySettings.renderPipeline = pipelineAsset;
            }
        }

        private static void ApplyPlayerSettings()
        {
            // PC + 手机双端横版经营游戏的基础 PlayerSettings。
            PlayerSettings.companyName = "AdventurerGuild";
            PlayerSettings.productName = "冒险者工会";
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.LandscapeLeft;
            PlayerSettings.allowedAutorotateToLandscapeLeft = true;
            PlayerSettings.allowedAutorotateToLandscapeRight = true;
            PlayerSettings.allowedAutorotateToPortrait = false;
            PlayerSettings.allowedAutorotateToPortraitUpsideDown = false;

            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel23;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.OpenGLES3 });
        }

        private static void ApplyEditorSettings()
        {
            // ForceText 方便后续排查 Unity 资源变更，也方便 Git 管理。
            EditorSettings.serializationMode = SerializationMode.ForceText;
            EditorSettings.spritePackerMode = SpritePackerMode.SpriteAtlasV2;
        }

        private static UniversalRenderPipelineAsset EnsureUrpAsset()
        {
            UniversalRendererData rendererData = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(RendererPath);
            if (rendererData == null)
            {
                rendererData = ScriptableObject.CreateInstance<UniversalRendererData>();
                AssetDatabase.CreateAsset(rendererData, RendererPath);
            }

            UniversalRenderPipelineAsset pipelineAsset = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(PipelinePath);
            if (pipelineAsset == null)
            {
                pipelineAsset = UniversalRenderPipelineAsset.Create(rendererData);
                AssetDatabase.CreateAsset(pipelineAsset, PipelinePath);
            }

            ConfigureRenderer(rendererData);
            ConfigurePipeline(pipelineAsset);

            EditorUtility.SetDirty(rendererData);
            EditorUtility.SetDirty(pipelineAsset);
            return pipelineAsset;
        }

        private static void ConfigureRenderer(UniversalRendererData rendererData)
        {
            SerializedObject rendererObject = new SerializedObject(rendererData);

            // Disney 工程 Renderer 带很多自定义 RenderFeature。
            // 这里先使用干净 Forward Renderer，保留较高画质所需的中间贴图和深度复制能力。
            SetSerializedProperty(rendererObject, "m_RenderingMode", 0);
            SetSerializedProperty(rendererObject, "m_DepthPrimingMode", 0);
            SetSerializedProperty(rendererObject, "m_CopyDepthMode", 1);
            SetSerializedProperty(rendererObject, "m_IntermediateTextureMode", 1);
            SetSerializedProperty(rendererObject, "m_UseNativeRenderPass", false);
            SetSerializedProperty(rendererObject, "m_ShadowTransparentReceive", true);
            rendererObject.ApplyModifiedPropertiesWithoutUndo();
        }

        private static void ConfigurePipeline(UniversalRenderPipelineAsset pipelineAsset)
        {
            SerializedObject pipelineObject = new SerializedObject(pipelineAsset);

            // 参考 Disney 的 URP-Balanced：优先保证画质，再为手机端做性能降档。
            // 当前为 PC/手机双端高画质基准：MSAA 8、主光阴影 4096、额外光阴影开启、阴影距离 150。
            SetSerializedProperty(pipelineObject, "m_MSAA", 8);
            SetSerializedProperty(pipelineObject, "m_RenderScale", 1f);
            SetSerializedProperty(pipelineObject, "m_RequireDepthTexture", true);
            SetSerializedProperty(pipelineObject, "m_RequireOpaqueTexture", true);
            SetSerializedProperty(pipelineObject, "m_SupportsCameraDepthTexture", true);
            SetSerializedProperty(pipelineObject, "m_SupportsCameraOpaqueTexture", true);
            SetSerializedProperty(pipelineObject, "m_SupportsHDR", true);
            SetSerializedProperty(pipelineObject, "m_UseSRPBatcher", true);
            SetSerializedProperty(pipelineObject, "m_SupportsDynamicBatching", false);
            SetSerializedProperty(pipelineObject, "m_MainLightRenderingMode", 1);
            SetSerializedProperty(pipelineObject, "m_MainLightShadowsSupported", true);
            SetSerializedProperty(pipelineObject, "m_MainLightShadowmapResolution", 4096);
            SetSerializedProperty(pipelineObject, "m_AdditionalLightsRenderingMode", 1);
            SetSerializedProperty(pipelineObject, "m_AdditionalLightsPerObjectLimit", 4);
            SetSerializedProperty(pipelineObject, "m_AdditionalLightShadowsSupported", true);
            SetSerializedProperty(pipelineObject, "m_AdditionalLightsShadowmapResolution", 2048);
            SetSerializedProperty(pipelineObject, "m_ShadowDistance", 150f);
            SetSerializedProperty(pipelineObject, "m_ShadowCascadeCount", 1);
            SetSerializedProperty(pipelineObject, "m_ShadowDepthBias", 1f);
            SetSerializedProperty(pipelineObject, "m_ShadowNormalBias", 0.6f);
            SetSerializedProperty(pipelineObject, "m_SoftShadowsSupported", false);
            SetSerializedProperty(pipelineObject, "m_UseAdaptivePerformance", true);
            SetSerializedProperty(pipelineObject, "m_ColorGradingMode", 0);
            SetSerializedProperty(pipelineObject, "m_ColorGradingLutSize", 32);
            SetSerializedProperty(pipelineObject, "m_VolumeFrameworkUpdateMode", 0);
            pipelineObject.ApplyModifiedPropertiesWithoutUndo();
        }

        private static VolumeProfile EnsureGlobalVolumeProfile()
        {
            VolumeProfile profile = AssetDatabase.LoadAssetAtPath<VolumeProfile>(VolumeProfilePath);
            if (profile == null)
            {
                profile = ScriptableObject.CreateInstance<VolumeProfile>();
                AssetDatabase.CreateAsset(profile, VolumeProfilePath);
            }

            // 清理旧版本脚本可能留下的空组件引用，避免 Profile 打开后显示 Missing。
            profile.components.RemoveAll(component => component == null);

            // 高画质 Bloom：给火光、窗户和魔法资源留表现空间，后续手机端可单独降档。
            Bloom bloom = EnsureVolumeComponent<Bloom>(profile);
            bloom.threshold.Override(1.05f);
            bloom.intensity.Override(0.45f);
            bloom.scatter.Override(0.55f);

            // 颜色微调：让白盒和后续像素/2.5D资源更温暖、更有层次。
            ColorAdjustments colorAdjustments = EnsureVolumeComponent<ColorAdjustments>(profile);
            colorAdjustments.postExposure.Override(0f);
            colorAdjustments.contrast.Override(10f);
            colorAdjustments.saturation.Override(8f);

            // 暗角：强化横版经营界面的中心视线，但不压暗UI。
            Vignette vignette = EnsureVolumeComponent<Vignette>(profile);
            vignette.intensity.Override(0.16f);
            vignette.smoothness.Override(0.5f);

            EditorUtility.SetDirty(profile);
            return profile;
        }

        private static T EnsureVolumeComponent<T>(VolumeProfile profile) where T : VolumeComponent
        {
            if (!profile.TryGet(out T component))
            {
                // VolumeProfile.Add 只会创建对象；通过 VolumeProfileFactory 才会把组件保存为 asset 子资源。
                component = VolumeProfileFactory.CreateVolumeComponent<T>(profile, true);
            }

            component.active = true;
            return component;
        }

        public static void ApplyMainSceneRenderingSettings()
        {
            if (!File.Exists(MainScenePath))
            {
                Debug.LogWarning($"未找到主场景：{MainScenePath}");
                return;
            }

            Scene scene = EditorSceneManager.OpenScene(MainScenePath, OpenSceneMode.Single);
            VolumeProfile profile = EnsureGlobalVolumeProfile();

            // 全局 Volume 负责让 Bloom、颜色调整、暗角等后处理作用到场景。
            GameObject volumeObject = GameObject.Find("Guild_GlobalVolume");
            if (volumeObject == null)
            {
                volumeObject = new GameObject("Guild_GlobalVolume");
            }

            Volume volume = volumeObject.GetComponent<Volume>();
            if (volume == null)
            {
                volume = volumeObject.AddComponent<Volume>();
            }

            volume.isGlobal = true;
            volume.priority = 0f;
            volume.weight = 1f;
            volume.sharedProfile = profile;

            Camera mainCamera = Camera.main;
            if (mainCamera != null)
            {
                UniversalAdditionalCameraData cameraData = mainCamera.GetUniversalAdditionalCameraData();

                // 开启相机后处理，否则场景里有 Volume 也不会生效。
                cameraData.renderPostProcessing = true;
                cameraData.antialiasing = AntialiasingMode.None;
                cameraData.antialiasingQuality = AntialiasingQuality.Medium;
                EditorUtility.SetDirty(mainCamera);
                EditorUtility.SetDirty(cameraData);
            }

            EditorUtility.SetDirty(volumeObject);
            EditorSceneManager.MarkSceneDirty(scene);
            EditorSceneManager.SaveScene(scene);
        }

        public static void ConvertGeneratedMaterialsToUrp()
        {
            if (!AssetDatabase.IsValidFolder(MaterialFolder))
            {
                return;
            }

            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null)
            {
                Debug.LogWarning("未找到 URP Lit Shader，跳过材质修复。");
                return;
            }

            ConvertMaterials(shader, "MAT_Whitebox_*.mat");
            ConvertMaterials(shader, "MAT_Landscape_*.mat");
        }

        private static void ConvertMaterials(Shader shader, string searchPattern)
        {
            foreach (string materialPath in Directory.GetFiles(MaterialFolder, searchPattern))
            {
                string assetPath = materialPath.Replace("\\", "/");
                int assetsIndex = assetPath.IndexOf("Assets/");
                if (assetsIndex >= 0)
                {
                    assetPath = assetPath.Substring(assetsIndex);
                }

                Material material = AssetDatabase.LoadAssetAtPath<Material>(assetPath);
                if (material == null)
                {
                    continue;
                }

                Color color = material.HasProperty("_BaseColor")
                    ? material.GetColor("_BaseColor")
                    : material.color;

                material.shader = shader;
                material.SetColor("_BaseColor", color);
                material.SetColor("_Color", color);
                EditorUtility.SetDirty(material);
            }
        }

        private static void EnsureFolders()
        {
            if (!AssetDatabase.IsValidFolder("Assets/Game"))
            {
                AssetDatabase.CreateFolder("Assets", "Game");
            }

            if (!AssetDatabase.IsValidFolder(UrpAssetFolder))
            {
                AssetDatabase.CreateFolder("Assets/Game", "URPAsset");
            }
        }

        private static void SetSerializedProperty(SerializedObject serializedObject, string propertyName, int value)
        {
            SerializedProperty property = serializedObject.FindProperty(propertyName);
            if (property != null)
            {
                property.intValue = value;
            }
        }

        private static void SetSerializedProperty(SerializedObject serializedObject, string propertyName, float value)
        {
            SerializedProperty property = serializedObject.FindProperty(propertyName);
            if (property != null)
            {
                property.floatValue = value;
            }
        }

        private static void SetSerializedProperty(SerializedObject serializedObject, string propertyName, bool value)
        {
            SerializedProperty property = serializedObject.FindProperty(propertyName);
            if (property != null)
            {
                property.boolValue = value;
            }
        }
    }
}

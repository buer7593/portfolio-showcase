using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace AdventurerGuild.EditorTools
{
    public static class GuildPlayFromBootMenu
    {
        private const string MenuPath = "冒险者工会/运行/从启动界面开始游戏";
        private const string BootScenePath = "Assets/Game/ArtEx/Maps/Boot.unity";

        [MenuItem(MenuPath, false, 10)]
        private static void PlayFromBoot()
        {
            if (AssetDatabase.LoadAssetAtPath<SceneAsset>(BootScenePath) == null)
            {
                EditorUtility.DisplayDialog("启动场景不存在", $"未找到启动场景：\n{BootScenePath}", "确定");
                return;
            }

            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo())
            {
                return;
            }

            EditorSceneManager.OpenScene(BootScenePath, OpenSceneMode.Single);
            EditorApplication.delayCall += EnterPlayMode;
        }

        [MenuItem(MenuPath, true)]
        private static bool ValidatePlayFromBoot()
        {
            return !EditorApplication.isCompiling && !EditorApplication.isPlayingOrWillChangePlaymode;
        }

        private static void EnterPlayMode()
        {
            if (!EditorApplication.isCompiling && !EditorApplication.isPlayingOrWillChangePlaymode)
            {
                EditorApplication.isPlaying = true;
            }
        }
    }
}

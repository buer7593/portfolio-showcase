using System;
using AdventurerGuild.Data.Configs;
using AdventurerGuild.Gameplay.Adventurers;
using AdventurerGuild.Gameplay.Resources;
using AdventurerGuild.UI;
using AdventurerGuild.UI.Tasks;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Tasks
{
    public sealed class GuildTaskRuntimeController : MonoBehaviour
    {
        [SerializeField] private TextAsset taskCatalog;
        [SerializeField] private GuildMainHud hud;
        [SerializeField] private Transform annaSceneRoot;
        [SerializeField] private int startingGold = 500;

        private GuildResourceWallet wallet;
        private GuildAdventurerRuntime anna;
        private GuildTaskDefinition taskDefinition;
        private GuildTaskService taskService;
        private bool isAnnaSelected;
        private string feedback = "请选择 Anna，再点击派遣。";

        public bool IsInitialized => taskService != null;

        public bool IsTaskRunning => taskService != null && taskService.IsRunning;

        public int Gold => wallet != null ? wallet.Gold : 0;

        public int CompletionCount => taskService != null ? taskService.CompletionCount : 0;

        public float RemainingSeconds => taskService != null ? taskService.RemainingSeconds : 0f;

        public string AnnaStatus => anna != null ? anna.Status.ToString() : string.Empty;

        private void Awake()
        {
            Initialize();
        }

        private void OnEnable()
        {
            Initialize();
        }

        private void Start()
        {
            Initialize();
        }

        private void Update()
        {
            if (taskService == null || !taskService.IsRunning)
            {
                return;
            }

            taskService.Tick(Time.deltaTime);
            RefreshHud();
        }

        public void OpenTaskPanel()
        {
            if (!Initialize())
            {
                return;
            }

            hud.ShowTaskPanel(CreatePanelModel());
        }

        private bool Initialize()
        {
            if (taskService != null)
            {
                return true;
            }

            if (hud == null)
            {
                hud = FindHudIncludingInactive();
            }

            if (taskCatalog == null || hud == null)
            {
                Debug.LogError("Guild task runtime requires a task catalog and GuildMainHud.", this);
                enabled = false;
                return false;
            }

            try
            {
                taskDefinition = GuildTaskCatalogLoader.LoadFirst(taskCatalog);
                wallet = new GuildResourceWallet(startingGold);
                anna = new GuildAdventurerRuntime("anna", "Anna");
                taskService = new GuildTaskService(wallet);
                taskService.TaskCompleted += HandleTaskCompleted;
                hud.ConfigureTaskActions(SelectAnna, DispatchAnna);
                RefreshHud();
                return true;
            }
            catch (Exception exception)
            {
                Debug.LogException(exception, this);
                enabled = false;
                return false;
            }
        }

        private void SelectAnna()
        {
            if (taskService.IsRunning)
            {
                return;
            }

            isAnnaSelected = true;
            feedback = "已选择 Anna，可以派遣。";
            RefreshHud();
        }

        private void DispatchAnna()
        {
            if (!isAnnaSelected)
            {
                feedback = "请先选择 Anna。";
                RefreshHud();
                return;
            }

            if (!taskService.TryStart(taskDefinition, anna))
            {
                feedback = "Anna 当前无法执行这个任务。";
                RefreshHud();
                return;
            }

            feedback = "Anna 已出发，关闭面板后倒计时仍会继续。";
            SetAnnaVisible(false);
            RefreshHud();
        }

        private void HandleTaskCompleted(
            GuildTaskDefinition completedTask,
            GuildAdventurerRuntime completedAdventurer)
        {
            isAnnaSelected = false;
            feedback = $"Anna 已返回，金币 +{completedTask.GoldReward}。";
            SetAnnaVisible(true);
            RefreshHud();
        }

        private void RefreshHud()
        {
            if (hud == null || taskService == null)
            {
                return;
            }

            hud.SetResourceSummary(wallet.Gold);
            hud.SetTaskSummary(CreateTaskSummary());
            hud.RefreshTaskPanel(CreatePanelModel());
        }

        private GuildTaskPanelModel CreatePanelModel()
        {
            bool isRunning = taskService.IsRunning;
            string status = isRunning
                ? $"执行任务中，剩余 {Mathf.CeilToInt(taskService.RemainingSeconds)} 秒"
                : "在据点待命";
            float progress = isRunning
                ? taskService.Progress01
                : taskService.CompletionCount > 0 ? 1f : 0f;

            return new GuildTaskPanelModel(
                taskDefinition.DisplayName,
                taskDefinition.Description,
                anna.DisplayName,
                status,
                taskDefinition.GoldReward,
                taskService.RemainingSeconds,
                progress,
                isAnnaSelected || isRunning,
                !isRunning && !isAnnaSelected,
                !isRunning && isAnnaSelected,
                feedback);
        }

        private string CreateTaskSummary()
        {
            if (taskService.IsRunning)
            {
                return $"任务进行中\n\n{taskDefinition.DisplayName}\nAnna · 剩余 {Mathf.CeilToInt(taskService.RemainingSeconds)} 秒\n\n完成奖励：金币 {taskDefinition.GoldReward}";
            }

            return $"任务公告板\n\n{taskDefinition.DisplayName}\nAnna · 可派遣\n\n完成奖励：金币 {taskDefinition.GoldReward}";
        }

        private void SetAnnaVisible(bool visible)
        {
            if (annaSceneRoot != null)
            {
                annaSceneRoot.gameObject.SetActive(visible);
            }
        }

        private static GuildMainHud FindHudIncludingInactive()
        {
            GuildMainHud[] allHuds = UnityEngine.Resources.FindObjectsOfTypeAll<GuildMainHud>();
            for (int i = 0; i < allHuds.Length; i++)
            {
                if (allHuds[i].gameObject.scene.IsValid())
                {
                    return allHuds[i];
                }
            }

            return null;
        }
    }
}

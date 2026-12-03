using System;
using System.Collections;
using AdventurerGuild.SaveSystem;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace AdventurerGuild.UI.Title
{
    public sealed class GuildTitleScreen : MonoBehaviour
    {
        private const string VolumePreferenceKey = "Guild.MasterVolume";

        [Header("Navigation")]
        [SerializeField] private string mainSceneName = "Main";
        [SerializeField] private string newGameSceneName = "CharacterCreation";
        [SerializeField] private Button continueButton;
        [SerializeField] private Button newGameButton;
        [SerializeField] private Button loadGameButton;
        [SerializeField] private Button settingsButton;
        [SerializeField] private Button quitButton;

        [Header("Audio")]
        [SerializeField] private Button audioButton;
        [SerializeField] private Text audioButtonLabel;
        [SerializeField] private Slider masterVolumeSlider;

        [Header("Save Slots")]
        [SerializeField] private GameObject saveSlotPanel;
        [SerializeField] private Text saveSlotPanelTitle;
        [SerializeField] private Button closeSaveSlotPanelButton;
        [SerializeField] private Button[] slotActionButtons;
        [SerializeField] private Text[] slotTitleLabels;
        [SerializeField] private Text[] slotDetailLabels;
        [SerializeField] private Button[] slotDeleteButtons;

        [Header("Confirmation")]
        [SerializeField] private GameObject confirmationPanel;
        [SerializeField] private Text confirmationTitle;
        [SerializeField] private Text confirmationMessage;
        [SerializeField] private Button confirmButton;
        [SerializeField] private Button cancelButton;

        [Header("Panels")]
        [SerializeField] private GameObject settingsPanel;
        [SerializeField] private Button closeSettingsButton;
        [SerializeField] private CanvasGroup fadeCanvasGroup;
        [SerializeField] private Text stateLabel;
        [SerializeField, Min(0f)] private float fadeDuration = 0.35f;

        private GuildSaveSlotService saveService;
        private GuildSaveSlotSummary[] slotSummaries;
        private UnityAction[] slotActionListeners;
        private UnityAction[] slotDeleteListeners;
        private SaveSlotPanelMode saveSlotPanelMode;
        private PendingConfirmation pendingConfirmation;
        private int pendingSlotIndex;
        private bool isStarting;
        private float lastAudibleVolume = 0.8f;

        private enum SaveSlotPanelMode
        {
            NewGame,
            LoadGame
        }

        private enum PendingConfirmation
        {
            None,
            Delete,
            Overwrite
        }

        private void Awake()
        {
            ValidateSlotBindings();
            saveService = GuildSaveSlotService.CreateDefault();

            float savedVolume = Mathf.Clamp01(PlayerPrefs.GetFloat(VolumePreferenceKey, 0.8f));
            AudioListener.volume = savedVolume;
            lastAudibleVolume = savedVolume > 0.001f ? savedVolume : 0.8f;

            continueButton.onClick.AddListener(ContinueLatestSave);
            newGameButton.onClick.AddListener(OpenNewGameSlots);
            loadGameButton.onClick.AddListener(OpenLoadGameSlots);
            settingsButton.onClick.AddListener(OpenSettings);
            quitButton.onClick.AddListener(QuitGame);
            audioButton.onClick.AddListener(ToggleAudio);
            closeSaveSlotPanelButton.onClick.AddListener(CloseSaveSlotPanel);
            confirmButton.onClick.AddListener(ConfirmPendingAction);
            cancelButton.onClick.AddListener(CloseConfirmation);
            closeSettingsButton.onClick.AddListener(CloseSettings);
            masterVolumeSlider.onValueChanged.AddListener(SetMasterVolume);
            masterVolumeSlider.SetValueWithoutNotify(savedVolume);

            slotActionListeners = new UnityAction[GuildSaveSlotService.SlotCount];
            slotDeleteListeners = new UnityAction[GuildSaveSlotService.SlotCount];
            for (int index = 0; index < GuildSaveSlotService.SlotCount; index++)
            {
                int slotIndex = index + 1;
                slotActionListeners[index] = () => HandleSlotAction(slotIndex);
                slotDeleteListeners[index] = () => RequestDelete(slotIndex);
                slotActionButtons[index].onClick.AddListener(slotActionListeners[index]);
                slotDeleteButtons[index].onClick.AddListener(slotDeleteListeners[index]);
            }

            settingsPanel.SetActive(false);
            saveSlotPanel.SetActive(false);
            confirmationPanel.SetActive(false);
            fadeCanvasGroup.alpha = 0f;
            fadeCanvasGroup.blocksRaycasts = false;
            stateLabel.gameObject.SetActive(false);
            RefreshSlots();
            RefreshAudioLabel();
        }

        private void Update()
        {
            if (isStarting)
            {
                return;
            }

            if (Input.GetKeyDown(KeyCode.Escape))
            {
                CloseTopPanel();
                return;
            }

            if ((Input.GetKeyDown(KeyCode.Return) || Input.GetKeyDown(KeyCode.KeypadEnter))
                && !settingsPanel.activeSelf
                && !saveSlotPanel.activeSelf
                && !confirmationPanel.activeSelf)
            {
                if (continueButton.interactable)
                {
                    ContinueLatestSave();
                }
                else
                {
                    OpenNewGameSlots();
                }
            }
        }

        private void OnDestroy()
        {
            continueButton.onClick.RemoveListener(ContinueLatestSave);
            newGameButton.onClick.RemoveListener(OpenNewGameSlots);
            loadGameButton.onClick.RemoveListener(OpenLoadGameSlots);
            settingsButton.onClick.RemoveListener(OpenSettings);
            quitButton.onClick.RemoveListener(QuitGame);
            audioButton.onClick.RemoveListener(ToggleAudio);
            closeSaveSlotPanelButton.onClick.RemoveListener(CloseSaveSlotPanel);
            confirmButton.onClick.RemoveListener(ConfirmPendingAction);
            cancelButton.onClick.RemoveListener(CloseConfirmation);
            closeSettingsButton.onClick.RemoveListener(CloseSettings);
            masterVolumeSlider.onValueChanged.RemoveListener(SetMasterVolume);

            if (slotActionListeners == null || slotDeleteListeners == null)
            {
                return;
            }

            for (int index = 0; index < GuildSaveSlotService.SlotCount; index++)
            {
                slotActionButtons[index].onClick.RemoveListener(slotActionListeners[index]);
                slotDeleteButtons[index].onClick.RemoveListener(slotDeleteListeners[index]);
            }
        }

        private void ContinueLatestSave()
        {
            RefreshSlots();
            int slotIndex = GuildTitleSaveFlow.FindLatestPlayableSlot(slotSummaries);
            if (slotIndex > 0)
            {
                LoadSaveSlot(slotIndex);
            }
        }

        private void OpenNewGameSlots()
        {
            OpenSaveSlotPanel(SaveSlotPanelMode.NewGame);
        }

        private void OpenLoadGameSlots()
        {
            OpenSaveSlotPanel(SaveSlotPanelMode.LoadGame);
        }

        private void OpenSaveSlotPanel(SaveSlotPanelMode mode)
        {
            settingsPanel.SetActive(false);
            confirmationPanel.SetActive(false);
            stateLabel.gameObject.SetActive(false);
            saveSlotPanelMode = mode;
            saveSlotPanelTitle.text = mode == SaveSlotPanelMode.NewGame ? "选择新游戏存档" : "读取存档";
            RefreshSlots();
            saveSlotPanel.SetActive(true);
        }

        private void CloseSaveSlotPanel()
        {
            if (confirmationPanel.activeSelf)
            {
                return;
            }

            saveSlotPanel.SetActive(false);
        }

        private void HandleSlotAction(int slotIndex)
        {
            GuildSaveSlotSummary summary = slotSummaries[slotIndex - 1];
            if (saveSlotPanelMode == SaveSlotPanelMode.LoadGame)
            {
                if (summary.HasSave)
                {
                    LoadSaveSlot(slotIndex);
                }

                return;
            }

            if (summary.Status == GuildSaveLoadStatus.Missing)
            {
                PrepareNewGame(slotIndex);
                return;
            }

            pendingConfirmation = PendingConfirmation.Overwrite;
            pendingSlotIndex = slotIndex;
            confirmationTitle.text = "覆盖存档";
            confirmationMessage.text = $"存档 {slotIndex} 的现有记录将被删除。是否继续？";
            confirmButton.GetComponentInChildren<Text>().text = "覆盖";
            confirmationPanel.SetActive(true);
        }

        private void RequestDelete(int slotIndex)
        {
            pendingConfirmation = PendingConfirmation.Delete;
            pendingSlotIndex = slotIndex;
            confirmationTitle.text = "删除存档";
            confirmationMessage.text = $"确定删除存档 {slotIndex}？此操作无法撤销。";
            confirmButton.GetComponentInChildren<Text>().text = "删除";
            confirmationPanel.SetActive(true);
        }

        private void ConfirmPendingAction()
        {
            int slotIndex = pendingSlotIndex;
            PendingConfirmation action = pendingConfirmation;
            CloseConfirmation();

            if (action == PendingConfirmation.Delete)
            {
                saveService.Delete(slotIndex);
                RefreshSlots();
            }
            else if (action == PendingConfirmation.Overwrite)
            {
                PrepareNewGame(slotIndex);
            }
        }

        private void CloseConfirmation()
        {
            confirmationPanel.SetActive(false);
            pendingConfirmation = PendingConfirmation.None;
            pendingSlotIndex = 0;
        }

        private void PrepareNewGame(int slotIndex)
        {
            GuildSaveSession.PrepareNewGame(slotIndex);
            saveSlotPanel.SetActive(false);
            confirmationPanel.SetActive(false);

            if (Application.CanStreamedLevelBeLoaded(newGameSceneName))
            {
                StartCoroutine(LoadScene(newGameSceneName, "正在筹备新公会..."));
                return;
            }

            stateLabel.text = "角色创建场景未加入构建";
            stateLabel.gameObject.SetActive(true);
        }

        private void LoadSaveSlot(int slotIndex)
        {
            GuildSaveLoadResult loadResult = saveService.Load(slotIndex);
            if (loadResult.Data == null
                || (loadResult.Status != GuildSaveLoadStatus.Loaded
                    && loadResult.Status != GuildSaveLoadStatus.RecoveredFromBackup))
            {
                RefreshSlots();
                stateLabel.text = "存档暂时无法读取";
                stateLabel.gameObject.SetActive(true);
                return;
            }

            GuildSaveSession.PrepareContinue(slotIndex, loadResult.Data);
            saveSlotPanel.SetActive(false);
            confirmationPanel.SetActive(false);
            StartCoroutine(LoadScene(mainSceneName, "正在进入公会..."));
        }

        private IEnumerator LoadScene(string sceneName, string loadingMessage)
        {
            isStarting = true;
            settingsPanel.SetActive(false);
            saveSlotPanel.SetActive(false);
            confirmationPanel.SetActive(false);
            SetButtonsInteractable(false);
            stateLabel.text = loadingMessage;
            stateLabel.gameObject.SetActive(true);
            fadeCanvasGroup.blocksRaycasts = true;

            float elapsed = 0f;
            while (elapsed < fadeDuration)
            {
                elapsed += Time.unscaledDeltaTime;
                fadeCanvasGroup.alpha = fadeDuration <= 0f ? 1f : Mathf.Clamp01(elapsed / fadeDuration);
                yield return null;
            }

            fadeCanvasGroup.alpha = 1f;
            AsyncOperation loadOperation = SceneManager.LoadSceneAsync(sceneName, LoadSceneMode.Single);
            if (loadOperation == null)
            {
                Debug.LogError($"Unable to load scene '{sceneName}'. Check Build Settings.");
                isStarting = false;
                fadeCanvasGroup.alpha = 0f;
                fadeCanvasGroup.blocksRaycasts = false;
                stateLabel.gameObject.SetActive(false);
                RefreshSlots();
                SetButtonsInteractable(true);
                yield break;
            }

            while (!loadOperation.isDone)
            {
                yield return null;
            }
        }

        private void RefreshSlots()
        {
            slotSummaries = saveService.ListSlots();
            int latestSlotIndex = GuildTitleSaveFlow.FindLatestPlayableSlot(slotSummaries);
            bool showContinueButton = GuildTitleSaveFlow.ShouldShowContinueButton(slotSummaries);
            continueButton.gameObject.SetActive(showContinueButton);
            continueButton.interactable = !isStarting && showContinueButton;
            loadGameButton.interactable = !isStarting && latestSlotIndex > 0;
            ApplyMainMenuLayout(showContinueButton);

            for (int index = 0; index < slotSummaries.Length; index++)
            {
                RefreshSlot(index, slotSummaries[index]);
            }
        }

        private void RefreshSlot(int index, GuildSaveSlotSummary summary)
        {
            Text actionLabel = slotActionButtons[index].GetComponentInChildren<Text>();
            bool canDelete = summary.Status != GuildSaveLoadStatus.Missing;
            slotDeleteButtons[index].gameObject.SetActive(canDelete);

            if (summary.HasSave)
            {
                slotTitleLabels[index].text = $"存档 {summary.SlotIndex}  ·  {summary.GuildName}";
                string recoveredText = summary.Status == GuildSaveLoadStatus.RecoveredFromBackup
                    ? "  ·  已恢复备份"
                    : string.Empty;
                slotDetailLabels[index].text = $"会长：{summary.MasterName}    地图：{summary.MapId}\n最后游玩：{FormatUpdatedTime(summary.UpdatedUtcTicks)}{recoveredText}";
            }
            else
            {
                slotTitleLabels[index].text = $"存档 {summary.SlotIndex}";
                slotDetailLabels[index].text = GetUnavailableSlotText(summary.Status);
            }

            if (saveSlotPanelMode == SaveSlotPanelMode.NewGame)
            {
                actionLabel.text = summary.Status == GuildSaveLoadStatus.Missing ? "选择" : "覆盖";
                slotActionButtons[index].interactable = true;
            }
            else
            {
                actionLabel.text = "读取";
                slotActionButtons[index].interactable = summary.HasSave;
            }
        }

        private void OpenSettings()
        {
            saveSlotPanel.SetActive(false);
            confirmationPanel.SetActive(false);
            stateLabel.gameObject.SetActive(false);
            settingsPanel.SetActive(true);
        }

        private void CloseSettings()
        {
            settingsPanel.SetActive(false);
        }

        private void CloseTopPanel()
        {
            if (confirmationPanel.activeSelf)
            {
                CloseConfirmation();
            }
            else if (saveSlotPanel.activeSelf)
            {
                CloseSaveSlotPanel();
            }
            else if (settingsPanel.activeSelf)
            {
                CloseSettings();
            }
        }

        private void ToggleAudio()
        {
            SetMasterVolume(AudioListener.volume > 0.001f ? 0f : lastAudibleVolume);
            masterVolumeSlider.SetValueWithoutNotify(AudioListener.volume);
        }

        private void SetMasterVolume(float volume)
        {
            float clampedVolume = Mathf.Clamp01(volume);
            AudioListener.volume = clampedVolume;
            if (clampedVolume > 0.001f)
            {
                lastAudibleVolume = clampedVolume;
            }

            PlayerPrefs.SetFloat(VolumePreferenceKey, clampedVolume);
            PlayerPrefs.Save();
            RefreshAudioLabel();
        }

        private void RefreshAudioLabel()
        {
            audioButtonLabel.text = AudioListener.volume > 0.001f ? "♪" : "×";
        }

        private void SetButtonsInteractable(bool interactable)
        {
            int latestSlotIndex = slotSummaries == null
                ? 0
                : GuildTitleSaveFlow.FindLatestPlayableSlot(slotSummaries);
            continueButton.interactable = interactable && latestSlotIndex > 0;
            newGameButton.interactable = interactable;
            loadGameButton.interactable = interactable && latestSlotIndex > 0;
            settingsButton.interactable = interactable;
            quitButton.interactable = interactable;
            audioButton.interactable = interactable;
        }

        private void ApplyMainMenuLayout(bool showContinueButton)
        {
            SetVerticalAnchor(newGameButton, showContinueButton ? 0.305f : 0.38f);
            SetVerticalAnchor(loadGameButton, showContinueButton ? 0.235f : 0.305f);
            float utilityRowAnchor = showContinueButton ? 0.16f : 0.225f;
            SetVerticalAnchor(settingsButton, utilityRowAnchor);
            SetVerticalAnchor(quitButton, utilityRowAnchor);
        }

        private static void SetVerticalAnchor(Button button, float anchorY)
        {
            RectTransform rect = button.transform as RectTransform;
            if (rect == null)
            {
                return;
            }

            rect.anchorMin = new Vector2(rect.anchorMin.x, anchorY);
            rect.anchorMax = new Vector2(rect.anchorMax.x, anchorY);
        }

        private void ValidateSlotBindings()
        {
            if (slotActionButtons == null
                || slotTitleLabels == null
                || slotDetailLabels == null
                || slotDeleteButtons == null
                || slotActionButtons.Length != GuildSaveSlotService.SlotCount
                || slotTitleLabels.Length != GuildSaveSlotService.SlotCount
                || slotDetailLabels.Length != GuildSaveSlotService.SlotCount
                || slotDeleteButtons.Length != GuildSaveSlotService.SlotCount)
            {
                throw new InvalidOperationException("Guild title save slot bindings must contain exactly three entries.");
            }
        }

        private static string FormatUpdatedTime(long utcTicks)
        {
            return new DateTime(utcTicks, DateTimeKind.Utc)
                .ToLocalTime()
                .ToString("yyyy-MM-dd HH:mm");
        }

        private static string GetUnavailableSlotText(GuildSaveLoadStatus status)
        {
            switch (status)
            {
                case GuildSaveLoadStatus.Corrupt:
                    return "存档损坏，可删除后重新开始";
                case GuildSaveLoadStatus.UnsupportedVersion:
                    return "存档版本过新，当前版本无法读取";
                default:
                    return "空存档";
            }
        }

        private static void QuitGame()
        {
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit();
#endif
        }
    }
}

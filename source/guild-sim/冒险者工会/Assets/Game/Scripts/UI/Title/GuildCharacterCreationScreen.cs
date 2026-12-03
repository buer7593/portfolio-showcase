using System;
using System.Collections;
using AdventurerGuild.Animation;
using AdventurerGuild.SaveSystem;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace AdventurerGuild.UI.Title
{
    public sealed class GuildCharacterCreationScreen : MonoBehaviour
    {
        private static readonly string[] MapIds = { "fertile-plains", "mining-foothills", "forest-valley" };
        private static readonly string[] MapNames = { "丰饶平原", "矿脉山麓", "林地河谷" };
        private static readonly string[] MapDescriptions =
        {
            "土地开阔、物产均衡，适合稳步建立第一座公会据点。",
            "石料与矿产丰富，建设潜力高，但早期食物来源较少。",
            "木材与草药充足，河谷交通便利，可用建设空间更紧凑。"
        };

        [Header("Navigation")]
        [SerializeField] private string bootSceneName = "Boot";
        [SerializeField] private string mainSceneName = "Main";
        [SerializeField] private Button backButton;
        [SerializeField] private Text[] stepLabels;

        [Header("Steps")]
        [SerializeField] private GameObject profilePanel;
        [SerializeField] private GameObject guildPanel;
        [SerializeField] private GameObject mapPanel;
        [SerializeField] private GameObject confirmationPanel;

        [Header("Guild Master")]
        [SerializeField] private GuildCharacterPreview characterPreview;
        [SerializeField] private InputField masterNameInput;
        [SerializeField] private Button[] candidateButtons;
        [SerializeField] private Text candidateNameLabel;
        [SerializeField] private Text candidateDescriptionLabel;

        [Header("Guild")]
        [SerializeField] private InputField guildNameInput;

        [Header("Map")]
        [SerializeField] private Button[] mapButtons;
        [SerializeField] private Text mapDescriptionLabel;

        [Header("Confirmation")]
        [SerializeField] private Text confirmationSummaryLabel;

        [Header("Footer")]
        [SerializeField] private Button previousStepButton;
        [SerializeField] private Button nextStepButton;
        [SerializeField] private Button startGameButton;

        [Header("Transition")]
        [SerializeField] private Text stateLabel;
        [SerializeField] private CanvasGroup fadeCanvasGroup;
        [SerializeField, Min(0f)] private float fadeDuration = 0.35f;

        private UnityAction[] candidateListeners;
        private readonly UnityAction[] mapListeners = new UnityAction[MapIds.Length];
        private readonly GameObject[] panels = new GameObject[4];
        private GuildSaveSlotService saveService;
        private int currentStep;
        private int selectedCandidateIndex;
        private int selectedMapIndex = -1;
        private bool isTransitioning;

        private void Awake()
        {
            ValidateBindings();
            saveService = GuildSaveSlotService.CreateDefault();
            panels[0] = profilePanel;
            panels[1] = guildPanel;
            panels[2] = mapPanel;
            panels[3] = confirmationPanel;

            backButton.onClick.AddListener(GoBack);
            previousStepButton.onClick.AddListener(GoToPreviousStep);
            nextStepButton.onClick.AddListener(GoToNextStep);
            startGameButton.onClick.AddListener(CreateSaveAndEnterGame);
            masterNameInput.onValueChanged.AddListener(RefreshFormState);
            guildNameInput.onValueChanged.AddListener(RefreshFormState);

            candidateListeners = new UnityAction[candidateButtons.Length];
            for (int index = 0; index < candidateButtons.Length; index++)
            {
                int capturedIndex = index;
                candidateListeners[index] = () => SelectCandidate(capturedIndex);
                candidateButtons[index].onClick.AddListener(candidateListeners[index]);
            }

            for (int index = 0; index < MapIds.Length; index++)
            {
                int capturedIndex = index;
                mapListeners[index] = () => SelectMap(capturedIndex);
                mapButtons[index].onClick.AddListener(mapListeners[index]);
            }

            fadeCanvasGroup.alpha = 0f;
            fadeCanvasGroup.blocksRaycasts = false;
            stateLabel.gameObject.SetActive(false);
            if (characterPreview.SelectedIndex != 0)
            {
                SelectCandidate(0);
            }
            else
            {
                RefreshSelectedCandidate(0);
            }
            SetStep(0);

            if (GuildSaveSession.LaunchMode != GuildGameLaunchMode.NewGame
                || GuildSaveSession.ActiveSlotIndex < 1
                || GuildSaveSession.ActiveSlotIndex > GuildSaveSlotService.SlotCount)
            {
                stateLabel.text = "请从新游戏选择存档后开始";
                stateLabel.gameObject.SetActive(true);
                SetAllButtonsInteractable(false);
                StartCoroutine(ReturnToBootAfterDelay());
            }
        }

        private void Update()
        {
            if (!isTransitioning && Input.GetKeyDown(KeyCode.Escape))
            {
                GoBack();
            }
        }

        private void OnDestroy()
        {
            backButton.onClick.RemoveListener(GoBack);
            previousStepButton.onClick.RemoveListener(GoToPreviousStep);
            nextStepButton.onClick.RemoveListener(GoToNextStep);
            startGameButton.onClick.RemoveListener(CreateSaveAndEnterGame);
            masterNameInput.onValueChanged.RemoveListener(RefreshFormState);
            guildNameInput.onValueChanged.RemoveListener(RefreshFormState);

            if (candidateListeners != null)
            {
                for (int index = 0; index < candidateListeners.Length; index++)
                {
                    candidateButtons[index].onClick.RemoveListener(candidateListeners[index]);
                }
            }

            for (int index = 0; index < mapListeners.Length; index++)
            {
                if (mapListeners[index] != null && mapButtons[index] != null)
                {
                    mapButtons[index].onClick.RemoveListener(mapListeners[index]);
                }
            }
        }

        private void SelectCandidate(int index)
        {
            selectedCandidateIndex = index;
            characterPreview.SelectCandidate(index);
            RefreshSelectedCandidate(index);
        }

        private void RefreshSelectedCandidate(int index)
        {
            selectedCandidateIndex = index;
            GuildCharacterAnimationSet candidate = characterPreview.GetCandidate(index);
            candidateNameLabel.text = candidate.DisplayName;
            candidateDescriptionLabel.text = candidate.Description;

            for (int buttonIndex = 0; buttonIndex < candidateButtons.Length; buttonIndex++)
            {
                SetButtonSelection(candidateButtons[buttonIndex], buttonIndex == index);
            }

            RefreshFormState(string.Empty);
        }

        private void SelectMap(int index)
        {
            selectedMapIndex = index;
            mapDescriptionLabel.text = MapDescriptions[index];
            for (int buttonIndex = 0; buttonIndex < mapButtons.Length; buttonIndex++)
            {
                SetButtonSelection(mapButtons[buttonIndex], buttonIndex == index);
            }

            RefreshFormState(string.Empty);
        }

        private void GoToPreviousStep()
        {
            if (!isTransitioning && currentStep > 0)
            {
                SetStep(currentStep - 1);
            }
        }

        private void GoToNextStep()
        {
            if (isTransitioning || !CanAdvanceCurrentStep() || currentStep >= panels.Length - 1)
            {
                return;
            }

            if (currentStep == 1 && selectedMapIndex < 0)
            {
                SelectMap(0);
            }

            SetStep(currentStep + 1);
        }

        private void SetStep(int step)
        {
            currentStep = Mathf.Clamp(step, 0, panels.Length - 1);
            for (int index = 0; index < panels.Length; index++)
            {
                panels[index].SetActive(index == currentStep);
                stepLabels[index].color = index == currentStep
                    ? new Color(0.95f, 0.73f, 0.32f, 1f)
                    : index < currentStep
                        ? new Color(0.78f, 0.72f, 0.62f, 1f)
                        : new Color(0.45f, 0.41f, 0.35f, 1f);
            }

            previousStepButton.gameObject.SetActive(currentStep > 0);
            nextStepButton.gameObject.SetActive(currentStep < panels.Length - 1);
            startGameButton.gameObject.SetActive(currentStep == panels.Length - 1);
            if (currentStep == panels.Length - 1)
            {
                RefreshConfirmation();
            }

            stateLabel.gameObject.SetActive(false);
            RefreshFormState(string.Empty);
        }

        private void RefreshFormState(string _)
        {
            nextStepButton.interactable = !isTransitioning && CanAdvanceCurrentStep();
            startGameButton.interactable = !isTransitioning && currentStep == panels.Length - 1;
            if (currentStep == panels.Length - 1)
            {
                RefreshConfirmation();
            }
        }

        private bool CanAdvanceCurrentStep()
        {
            switch (currentStep)
            {
                case 0:
                    return !string.IsNullOrWhiteSpace(masterNameInput.text)
                        && selectedCandidateIndex >= 0;
                case 1:
                    return !string.IsNullOrWhiteSpace(guildNameInput.text);
                case 2:
                    return selectedMapIndex >= 0;
                default:
                    return true;
            }
        }

        private void RefreshConfirmation()
        {
            if (selectedMapIndex < 0)
            {
                return;
            }

            GuildCharacterAnimationSet candidate = characterPreview.GetCandidate(selectedCandidateIndex);
            confirmationSummaryLabel.text =
                $"会长：{masterNameInput.text.Trim()}\n"
                + $"形象：{candidate.DisplayName}\n"
                + $"公会：{guildNameInput.text.Trim()}\n"
                + $"开局区域：{MapNames[selectedMapIndex]}";
        }

        private void CreateSaveAndEnterGame()
        {
            if (isTransitioning || currentStep != panels.Length - 1 || selectedMapIndex < 0)
            {
                return;
            }

            try
            {
                int slotIndex = GuildSaveSession.ActiveSlotIndex;
                string candidateId = characterPreview.GetCandidate(selectedCandidateIndex).CandidateId;
                GuildSaveData saveData = GuildSaveData.CreateNew(
                    guildNameInput.text.Trim(),
                    masterNameInput.text.Trim(),
                    MapIds[selectedMapIndex],
                    candidateId);
                saveService.Save(slotIndex, saveData);

                GuildSaveLoadResult loadResult = saveService.Load(slotIndex);
                if (loadResult.Data == null)
                {
                    throw new InvalidOperationException("The new save could not be verified.");
                }

                GuildSaveSession.CompleteNewGame(slotIndex, loadResult.Data);
                StartCoroutine(LoadScene(mainSceneName, "正在建立公会据点..."));
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                stateLabel.text = "存档写入失败，请重试";
                stateLabel.gameObject.SetActive(true);
            }
        }

        private void GoBack()
        {
            if (isTransitioning)
            {
                return;
            }

            if (currentStep > 0)
            {
                SetStep(currentStep - 1);
                return;
            }

            GuildSaveSession.Reset();
            StartCoroutine(LoadScene(bootSceneName, "正在返回主界面..."));
        }

        private IEnumerator ReturnToBootAfterDelay()
        {
            yield return new WaitForSecondsRealtime(0.8f);
            GuildSaveSession.Reset();
            yield return LoadScene(bootSceneName, "正在返回主界面...");
        }

        private IEnumerator LoadScene(string sceneName, string message)
        {
            isTransitioning = true;
            SetAllButtonsInteractable(false);
            stateLabel.text = message;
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
            AsyncOperation operation = SceneManager.LoadSceneAsync(sceneName, LoadSceneMode.Single);
            if (operation == null)
            {
                Debug.LogError($"Unable to load scene '{sceneName}'. Check Build Settings.");
                isTransitioning = false;
                fadeCanvasGroup.alpha = 0f;
                fadeCanvasGroup.blocksRaycasts = false;
                SetAllButtonsInteractable(true);
                yield break;
            }

            while (!operation.isDone)
            {
                yield return null;
            }
        }

        private void SetAllButtonsInteractable(bool interactable)
        {
            backButton.interactable = interactable;
            previousStepButton.interactable = interactable;
            foreach (Button button in candidateButtons)
            {
                button.interactable = interactable;
            }

            foreach (Button button in mapButtons)
            {
                button.interactable = interactable;
            }

            masterNameInput.interactable = interactable;
            guildNameInput.interactable = interactable;
            if (interactable)
            {
                RefreshFormState(string.Empty);
            }
            else
            {
                nextStepButton.interactable = false;
                startGameButton.interactable = false;
            }
        }

        private static void SetButtonSelection(Button button, bool selected)
        {
            if (button.targetGraphic is Image image)
            {
                image.color = selected
                    ? new Color(0.78f, 0.58f, 0.24f, 1f)
                    : new Color(0.20f, 0.15f, 0.09f, 0.96f);
            }
        }

        private void ValidateBindings()
        {
            if (characterPreview == null
                || candidateButtons == null
                || candidateButtons.Length != characterPreview.CandidateCount)
            {
                throw new InvalidOperationException("Character creation candidate bindings are incomplete.");
            }

            if (mapButtons == null || mapButtons.Length != MapIds.Length)
            {
                throw new InvalidOperationException("Character creation requires three map buttons.");
            }

            if (stepLabels == null || stepLabels.Length != panels.Length)
            {
                throw new InvalidOperationException("Character creation requires four step labels.");
            }
        }
    }
}

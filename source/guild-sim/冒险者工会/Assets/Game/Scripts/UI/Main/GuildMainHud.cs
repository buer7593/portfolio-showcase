using AdventurerGuild.UI.Tasks;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace AdventurerGuild.UI
{
    public sealed class GuildMainHud : MonoBehaviour
    {
        [SerializeField] private GameObject panelRoot;
        [SerializeField] private Text panelTitle;
        [SerializeField] private Text panelBody;
        [SerializeField] private Button closeButton;
        [SerializeField] private Text topResourceText;
        [SerializeField] private Text leftTaskText;

        private Button selectAdventurerButton;
        private Text selectAdventurerLabel;
        private Button dispatchButton;
        private Text dispatchLabel;
        private GameObject progressRoot;
        private RectTransform progressFill;
        private bool isShowingTaskPanel;

        public bool IsTaskPanelVisible => isShowingTaskPanel
            && panelRoot != null
            && panelRoot.activeSelf;

        private void Awake()
        {
            ResolveSharedHudText();
            AdjustPersistentHudLayout();
            EnsureTaskControls();

            if (closeButton != null)
            {
                closeButton.onClick.AddListener(HidePanel);
                RepositionCloseButton();
            }

            HidePanel();
        }

        public void ShowPanel(string title, string body, string panelId)
        {
            isShowingTaskPanel = false;
            SetTaskControlsVisible(false);

            if (panelRoot != null)
            {
                panelRoot.SetActive(true);
            }

            if (panelTitle != null)
            {
                panelTitle.text = title;
            }

            if (panelBody != null)
            {
                panelBody.text = $"{body}\n\n模块ID：{panelId}\n\n这里后续会接入正式的经营功能面板。";
            }
        }

        public void ConfigureTaskActions(UnityAction selectAction, UnityAction dispatchAction)
        {
            EnsureTaskControls();
            selectAdventurerButton.onClick.RemoveAllListeners();
            dispatchButton.onClick.RemoveAllListeners();
            selectAdventurerButton.onClick.AddListener(selectAction);
            dispatchButton.onClick.AddListener(dispatchAction);
        }

        public void ShowTaskPanel(GuildTaskPanelModel model)
        {
            isShowingTaskPanel = true;
            if (panelRoot != null)
            {
                panelRoot.SetActive(true);
            }

            SetTaskControlsVisible(true);
            ApplyTaskPanel(model);
        }

        public void RefreshTaskPanel(GuildTaskPanelModel model)
        {
            if (!IsTaskPanelVisible)
            {
                return;
            }

            ApplyTaskPanel(model);
        }

        public void SetResourceSummary(int gold)
        {
            ResolveSharedHudText();
            if (topResourceText != null)
            {
                topResourceText.text = $"冒险者工会    工会Lv 1    冒险者 1/10    金币 {gold}    木材 0    石料 0";
            }
        }

        public void SetTaskSummary(string summary)
        {
            ResolveSharedHudText();
            if (leftTaskText != null)
            {
                leftTaskText.text = summary;
            }
        }

        public void HidePanel()
        {
            isShowingTaskPanel = false;
            if (panelRoot != null)
            {
                panelRoot.SetActive(false);
            }
        }

        private void ApplyTaskPanel(GuildTaskPanelModel model)
        {
            if (model == null)
            {
                return;
            }

            if (panelTitle != null)
            {
                panelTitle.text = model.Title;
            }

            if (panelBody != null)
            {
                panelBody.text = $"{model.Description}\n\n金币 {model.GoldReward}  |  {model.AdventurerName} · {model.AdventurerStatus}\n\n{model.Feedback}";
            }

            selectAdventurerButton.interactable = model.CanSelectAdventurer;
            selectAdventurerLabel.text = model.IsAdventurerSelected ? "已选择 Anna" : "选择 Anna";
            dispatchButton.interactable = model.CanDispatch;
            dispatchLabel.text = model.RemainingSeconds > 0f
                ? "任务进行中"
                : model.CanDispatch ? "派遣任务" : "等待派遣";
            SetProgress(model.Progress01);
        }

        private void ResolveSharedHudText()
        {
            if (topResourceText == null)
            {
                Transform resourceTransform = transform.Find("TopResourceText");
                topResourceText = resourceTransform != null ? resourceTransform.GetComponent<Text>() : null;
            }

            if (leftTaskText == null)
            {
                Transform taskTransform = transform.Find("LeftTaskText");
                leftTaskText = taskTransform != null ? taskTransform.GetComponent<Text>() : null;
            }
        }

        private void AdjustPersistentHudLayout()
        {
            if (topResourceText != null)
            {
                RectTransform resourceRect = topResourceText.rectTransform;
                resourceRect.anchorMin = new Vector2(0f, 1f);
                resourceRect.anchorMax = new Vector2(1f, 1f);
                resourceRect.anchoredPosition = new Vector2(155f, -32f);
                resourceRect.sizeDelta = new Vector2(-390f, 58f);
                topResourceText.alignment = TextAnchor.MiddleLeft;
            }

            if (leftTaskText != null)
            {
                RectTransform taskRect = leftTaskText.rectTransform;
                taskRect.anchorMin = new Vector2(0f, 0.5f);
                taskRect.anchorMax = new Vector2(0f, 0.5f);
                taskRect.pivot = new Vector2(0f, 0.5f);
                taskRect.anchoredPosition = new Vector2(24f, 0f);
                taskRect.sizeDelta = new Vector2(242f, 680f);
            }
        }

        private void EnsureTaskControls()
        {
            if (panelRoot == null || selectAdventurerButton != null)
            {
                return;
            }

            AdjustPanelBody();
            progressRoot = CreateProgressBar(panelRoot.transform, out progressFill);
            selectAdventurerButton = CreateButton(
                panelRoot.transform,
                "SelectAnnaButton",
                new Vector2(0f, 105f),
                new Vector2(280f, 48f),
                new Color(0.34f, 0.24f, 0.12f, 1f),
                out selectAdventurerLabel);
            dispatchButton = CreateButton(
                panelRoot.transform,
                "DispatchTaskButton",
                new Vector2(0f, 45f),
                new Vector2(280f, 52f),
                new Color(0.18f, 0.42f, 0.24f, 1f),
                out dispatchLabel);
            SetTaskControlsVisible(false);
        }

        private void AdjustPanelBody()
        {
            if (panelBody == null)
            {
                return;
            }

            RectTransform bodyRect = panelBody.rectTransform;
            bodyRect.anchorMin = Vector2.zero;
            bodyRect.anchorMax = Vector2.one;
            bodyRect.anchoredPosition = new Vector2(0f, 68f);
            bodyRect.sizeDelta = new Vector2(-90f, -290f);
            panelBody.fontSize = 20;
            panelBody.lineSpacing = 0.95f;
        }

        private void RepositionCloseButton()
        {
            RectTransform closeRect = closeButton.transform as RectTransform;
            if (closeRect == null)
            {
                return;
            }

            closeRect.anchorMin = Vector2.one;
            closeRect.anchorMax = Vector2.one;
            closeRect.pivot = Vector2.one;
            closeRect.anchoredPosition = new Vector2(-16f, -16f);
            closeRect.sizeDelta = new Vector2(48f, 48f);

            Text closeLabel = closeButton.GetComponentInChildren<Text>();
            if (closeLabel != null)
            {
                closeLabel.text = "X";
            }
        }

        private static Button CreateButton(
            Transform parent,
            string name,
            Vector2 anchoredPosition,
            Vector2 size,
            Color color,
            out Text label)
        {
            GameObject buttonObject = new GameObject(
                name,
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Image),
                typeof(Button));
            buttonObject.transform.SetParent(parent, false);

            RectTransform rect = buttonObject.GetComponent<RectTransform>();
            rect.anchorMin = new Vector2(0.5f, 0f);
            rect.anchorMax = new Vector2(0.5f, 0f);
            rect.anchoredPosition = anchoredPosition;
            rect.sizeDelta = size;

            Image image = buttonObject.GetComponent<Image>();
            image.color = color;

            Button button = buttonObject.GetComponent<Button>();
            button.targetGraphic = image;

            GameObject labelObject = new GameObject(
                "Label",
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Text));
            labelObject.transform.SetParent(buttonObject.transform, false);
            RectTransform labelRect = labelObject.GetComponent<RectTransform>();
            labelRect.anchorMin = Vector2.zero;
            labelRect.anchorMax = Vector2.one;
            labelRect.offsetMin = Vector2.zero;
            labelRect.offsetMax = Vector2.zero;

            label = labelObject.GetComponent<Text>();
            label.font = UnityEngine.Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            label.fontSize = 23;
            label.alignment = TextAnchor.MiddleCenter;
            label.color = new Color(1f, 0.91f, 0.67f, 1f);
            label.raycastTarget = false;
            return button;
        }

        private static GameObject CreateProgressBar(Transform parent, out RectTransform fillRect)
        {
            GameObject background = new GameObject(
                "TaskProgress",
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Image));
            background.transform.SetParent(parent, false);
            RectTransform backgroundRect = background.GetComponent<RectTransform>();
            backgroundRect.anchorMin = new Vector2(0.5f, 0f);
            backgroundRect.anchorMax = new Vector2(0.5f, 0f);
            backgroundRect.anchoredPosition = new Vector2(0f, 150f);
            backgroundRect.sizeDelta = new Vector2(430f, 18f);
            background.GetComponent<Image>().color = new Color(0.03f, 0.035f, 0.03f, 0.9f);

            GameObject fill = new GameObject(
                "Fill",
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Image));
            fill.transform.SetParent(background.transform, false);
            fillRect = fill.GetComponent<RectTransform>();
            fillRect.anchorMin = Vector2.zero;
            fillRect.anchorMax = new Vector2(0f, 1f);
            fillRect.offsetMin = Vector2.zero;
            fillRect.offsetMax = Vector2.zero;
            fill.GetComponent<Image>().color = new Color(0.93f, 0.66f, 0.16f, 1f);
            return background;
        }

        private void SetTaskControlsVisible(bool visible)
        {
            if (progressRoot != null)
            {
                progressRoot.SetActive(visible);
            }

            if (selectAdventurerButton != null)
            {
                selectAdventurerButton.gameObject.SetActive(visible);
            }

            if (dispatchButton != null)
            {
                dispatchButton.gameObject.SetActive(visible);
            }
        }

        private void SetProgress(float progress)
        {
            if (progressFill == null)
            {
                return;
            }

            Vector2 anchorMax = progressFill.anchorMax;
            anchorMax.x = Mathf.Clamp01(progress);
            progressFill.anchorMax = anchorMax;
        }
    }
}

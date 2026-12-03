using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace AdventurerGuild.UI.Buildings
{
    public sealed class GuildSettlementHud : MonoBehaviour
    {
        private Text topResourceText;
        private Text objectiveText;
        private Text bottomNavText;
        private GameObject workPanel;
        private Text workTitle;
        private Text workBody;
        private Button workActionButton;
        private Text workActionLabel;
        private RectTransform workProgressFill;
        private Button buildButton;
        private Text buildLabel;
        private bool isInitialized;

        public bool IsWorkPanelVisible => workPanel != null && workPanel.activeSelf;

        public void Initialize(UnityAction workAction, UnityAction buildAction)
        {
            if (!isInitialized)
            {
                ResolveExistingHud();
                CreateRuntimeHud();
                isInitialized = true;
            }

            workActionButton.onClick.RemoveAllListeners();
            workActionButton.onClick.AddListener(workAction);
            buildButton.onClick.RemoveAllListeners();
            buildButton.onClick.AddListener(buildAction);
        }

        public void SetResourceSummary(int gold, int herb, int iron)
        {
            if (topResourceText != null)
            {
                topResourceText.text =
                    $"冒险者工会    金币 {gold}    草药 {herb}    铁矿 {iron}    木材 0    石料 0";
            }
        }

        public void SetObjective(string objective)
        {
            if (objectiveText != null)
            {
                objectiveText.text = objective;
            }
        }

        public void ShowWorkPanel(
            string title,
            string body,
            string actionLabel,
            bool actionEnabled,
            float progress)
        {
            workPanel.SetActive(true);
            workTitle.text = title;
            workBody.text = body;
            workActionLabel.text = actionLabel;
            workActionButton.interactable = actionEnabled;
            SetProgress(progress);
        }

        public void HideWorkPanel()
        {
            if (workPanel != null)
            {
                workPanel.SetActive(false);
            }
        }

        public void SetBuildButton(string label, bool interactable, bool isPlacing)
        {
            buildLabel.text = label;
            buildButton.interactable = interactable;
            Image image = buildButton.targetGraphic as Image;
            if (image != null)
            {
                image.color = isPlacing
                    ? new Color(0.55f, 0.17f, 0.12f, 0.98f)
                    : new Color(0.18f, 0.43f, 0.25f, 0.98f);
            }
        }

        private void ResolveExistingHud()
        {
            topResourceText = FindChildText("TopResourceText");
            objectiveText = FindChildText("LeftTaskText");
            bottomNavText = FindChildText("BottomNavText");

            if (bottomNavText != null)
            {
                bottomNavText.text = string.Empty;
            }

            if (objectiveText != null)
            {
                RectTransform rect = objectiveText.rectTransform;
                rect.sizeDelta = new Vector2(270f, 470f);
                objectiveText.fontSize = 20;
                objectiveText.alignment = TextAnchor.UpperLeft;
            }
        }

        private void CreateRuntimeHud()
        {
            GameObject root = new GameObject("SettlementRuntimeHud", typeof(RectTransform));
            root.transform.SetParent(transform, false);
            RectTransform rootRect = (RectTransform)root.transform;
            rootRect.anchorMin = Vector2.zero;
            rootRect.anchorMax = Vector2.one;
            rootRect.offsetMin = Vector2.zero;
            rootRect.offsetMax = Vector2.zero;

            workPanel = CreatePanel(root.transform);
            CreateBuildButton(root.transform);
            workPanel.SetActive(false);
        }

        private GameObject CreatePanel(Transform parent)
        {
            GameObject panel = CreateImageObject(
                "SettlementWorkPanel",
                parent,
                new Color(0.075f, 0.065f, 0.05f, 0.96f));
            RectTransform rect = panel.GetComponent<RectTransform>();
            rect.anchorMin = new Vector2(1f, 0.5f);
            rect.anchorMax = new Vector2(1f, 0.5f);
            rect.pivot = new Vector2(1f, 0.5f);
            rect.anchoredPosition = new Vector2(-24f, 0f);
            rect.sizeDelta = new Vector2(390f, 286f);

            workTitle = CreateText(
                "Title",
                panel.transform,
                new Vector2(22f, -18f),
                new Vector2(-78f, 45f),
                24,
                TextAnchor.MiddleLeft,
                new Color(1f, 0.78f, 0.32f, 1f));
            workBody = CreateText(
                "Body",
                panel.transform,
                new Vector2(22f, -66f),
                new Vector2(-44f, 128f),
                19,
                TextAnchor.UpperLeft,
                new Color(0.94f, 0.93f, 0.86f, 1f));

            GameObject progressBackground = CreateImageObject(
                "Progress",
                panel.transform,
                new Color(0.025f, 0.03f, 0.025f, 1f));
            RectTransform progressRect = progressBackground.GetComponent<RectTransform>();
            progressRect.anchorMin = new Vector2(0f, 0f);
            progressRect.anchorMax = new Vector2(1f, 0f);
            progressRect.anchoredPosition = new Vector2(0f, 80f);
            progressRect.sizeDelta = new Vector2(-44f, 16f);

            GameObject fill = CreateImageObject(
                "Fill",
                progressBackground.transform,
                new Color(0.92f, 0.65f, 0.15f, 1f));
            workProgressFill = fill.GetComponent<RectTransform>();
            workProgressFill.anchorMin = Vector2.zero;
            workProgressFill.anchorMax = new Vector2(0f, 1f);
            workProgressFill.offsetMin = Vector2.zero;
            workProgressFill.offsetMax = Vector2.zero;

            workActionButton = CreateButton(
                "WorkAction",
                panel.transform,
                new Vector2(0.5f, 0f),
                new Vector2(0f, 22f),
                new Vector2(250f, 48f),
                new Color(0.19f, 0.39f, 0.23f, 1f),
                out workActionLabel);

            Button closeButton = CreateButton(
                "Close",
                panel.transform,
                Vector2.one,
                new Vector2(-16f, -16f),
                new Vector2(42f, 42f),
                new Color(0.22f, 0.18f, 0.13f, 1f),
                out Text closeLabel,
                new Vector2(1f, 1f));
            closeLabel.text = "X";
            closeButton.onClick.AddListener(HideWorkPanel);
            return panel;
        }

        private void CreateBuildButton(Transform parent)
        {
            buildButton = CreateButton(
                "BuildGuildHall",
                parent,
                new Vector2(0.5f, 0f),
                new Vector2(0f, 24f),
                new Vector2(300f, 58f),
                new Color(0.18f, 0.43f, 0.25f, 0.98f),
                out buildLabel);
        }

        private Text FindChildText(string childName)
        {
            Transform child = transform.Find(childName);
            return child != null ? child.GetComponent<Text>() : null;
        }

        private static GameObject CreateImageObject(string name, Transform parent, Color color)
        {
            GameObject result = new GameObject(
                name,
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Image));
            result.transform.SetParent(parent, false);
            result.GetComponent<Image>().color = color;
            return result;
        }

        private static Text CreateText(
            string name,
            Transform parent,
            Vector2 anchoredPosition,
            Vector2 sizeDelta,
            int fontSize,
            TextAnchor alignment,
            Color color)
        {
            GameObject textObject = new GameObject(
                name,
                typeof(RectTransform),
                typeof(CanvasRenderer),
                typeof(Text));
            textObject.transform.SetParent(parent, false);
            RectTransform rect = textObject.GetComponent<RectTransform>();
            rect.anchorMin = new Vector2(0f, 1f);
            rect.anchorMax = new Vector2(1f, 1f);
            rect.pivot = new Vector2(0.5f, 1f);
            rect.anchoredPosition = anchoredPosition;
            rect.sizeDelta = sizeDelta;

            Text text = textObject.GetComponent<Text>();
            text.font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            text.fontSize = fontSize;
            text.alignment = alignment;
            text.color = color;
            text.raycastTarget = false;
            return text;
        }

        private static Button CreateButton(
            string name,
            Transform parent,
            Vector2 anchor,
            Vector2 anchoredPosition,
            Vector2 size,
            Color color,
            out Text label,
            Vector2? pivot = null)
        {
            GameObject buttonObject = CreateImageObject(name, parent, color);
            buttonObject.AddComponent<Button>();
            RectTransform rect = buttonObject.GetComponent<RectTransform>();
            rect.anchorMin = anchor;
            rect.anchorMax = anchor;
            rect.pivot = pivot ?? new Vector2(0.5f, 0f);
            rect.anchoredPosition = anchoredPosition;
            rect.sizeDelta = size;

            Button button = buttonObject.GetComponent<Button>();
            button.targetGraphic = buttonObject.GetComponent<Image>();

            label = CreateText(
                "Label",
                buttonObject.transform,
                Vector2.zero,
                Vector2.zero,
                21,
                TextAnchor.MiddleCenter,
                new Color(1f, 0.94f, 0.78f, 1f));
            RectTransform labelRect = label.rectTransform;
            labelRect.anchorMin = Vector2.zero;
            labelRect.anchorMax = Vector2.one;
            labelRect.pivot = new Vector2(0.5f, 0.5f);
            labelRect.anchoredPosition = Vector2.zero;
            labelRect.sizeDelta = Vector2.zero;
            return button;
        }

        private void SetProgress(float progress)
        {
            Vector2 anchorMax = workProgressFill.anchorMax;
            anchorMax.x = Mathf.Clamp01(progress);
            workProgressFill.anchorMax = anchorMax;
        }
    }
}

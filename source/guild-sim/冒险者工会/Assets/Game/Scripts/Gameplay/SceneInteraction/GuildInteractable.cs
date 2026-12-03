using AdventurerGuild.CameraSystem;
using AdventurerGuild.UI;
using UnityEngine;

namespace AdventurerGuild.SceneInteraction
{
    [RequireComponent(typeof(Collider))]
    public sealed class GuildInteractable : MonoBehaviour
    {
        [SerializeField] private string interactableId;
        [SerializeField] private string displayName;
        [SerializeField] private string description;
        [SerializeField] private Color highlightColor = new Color(1f, 0.82f, 0.28f);

        private Renderer[] renderers;
        private MaterialPropertyBlock propertyBlock;
        private Color[] originalColors;
        private int[] colorPropertyIds;
        private bool isHighlighted;

        public string InteractableId => interactableId;

        public string DisplayName => displayName;
        public string Description => description;

        public void Configure(
            string id,
            string name,
            string details,
            Color hoverColor)
        {
            interactableId = id;
            displayName = name;
            description = details;
            highlightColor = hoverColor;
        }

        private void Awake()
        {
            renderers = GetComponentsInChildren<Renderer>();
            propertyBlock = new MaterialPropertyBlock();
            originalColors = new Color[renderers.Length];
            colorPropertyIds = new int[renderers.Length];

            for (int i = 0; i < renderers.Length; i++)
            {
                Material material = renderers[i].sharedMaterial;
                string colorProperty = material != null && material.HasProperty("_BaseColor")
                    ? "_BaseColor"
                    : "_Color";
                colorPropertyIds[i] = Shader.PropertyToID(colorProperty);
                originalColors[i] = material != null && material.HasProperty(colorProperty)
                    ? material.GetColor(colorProperty)
                    : Color.white;
            }
        }

        private void OnMouseEnter()
        {
            SetHighlighted(true);
        }

        private void OnMouseExit()
        {
            SetHighlighted(false);
        }

        public void Activate()
        {
            GuildCameraController cameraController = Camera.main != null
                ? Camera.main.GetComponentInParent<GuildCameraController>()
                : null;
            if (cameraController == null)
            {
                cameraController = FindObjectOfType<GuildCameraController>();
            }

            if (cameraController != null && (cameraController.IsDraggingView || cameraController.DidDragViewThisPress))
            {
                return;
            }

            if (!TryHandleInteraction())
            {
                GuildMainHud hud = FindObjectOfType<GuildMainHud>();
                if (hud != null)
                {
                    hud.ShowPanel(displayName, description, interactableId);
                }
            }

            GuildSelectionController selectionController = ResolveSelectionController();
            if (selectionController != null)
            {
                selectionController.Select(transform);
            }

            if (cameraController != null)
            {
                cameraController.FocusOn(transform, false);
            }
        }

        private bool TryHandleInteraction()
        {
            MonoBehaviour[] behaviours = GetComponents<MonoBehaviour>();
            for (int i = 0; i < behaviours.Length; i++)
            {
                if (behaviours[i] is IGuildInteractionHandler handler
                    && handler.TryHandleInteraction(this))
                {
                    return true;
                }
            }

            return false;
        }

        private GuildSelectionController ResolveSelectionController()
        {
            GuildSelectionController selectionController = FindObjectOfType<GuildSelectionController>();
            if (selectionController != null)
            {
                return selectionController;
            }

            GameObject logicNode = GameObject.Find("GuildLogicNode");
            GameObject controllerObject = new GameObject("GuildSelectionController");
            if (logicNode != null)
            {
                controllerObject.transform.SetParent(logicNode.transform, false);
            }

            return controllerObject.AddComponent<GuildSelectionController>();
        }

        public void SetHighlighted(bool highlighted)
        {
            if (isHighlighted == highlighted)
            {
                return;
            }

            isHighlighted = highlighted;
            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer currentRenderer = renderers[i];
                currentRenderer.GetPropertyBlock(propertyBlock);
                propertyBlock.SetColor(
                    colorPropertyIds[i],
                    highlighted ? highlightColor : originalColors[i]);
                currentRenderer.SetPropertyBlock(propertyBlock);
            }
        }
    }
}

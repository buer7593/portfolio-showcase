using AdventurerGuild.CameraSystem;
using UnityEngine;
using UnityEngine.EventSystems;

namespace AdventurerGuild.SceneInteraction
{
    public sealed class GuildInteractionRaycaster : MonoBehaviour
    {
        [SerializeField] private Camera raycastCamera;
        [SerializeField] private LayerMask interactableMask = ~0;
        [SerializeField] private bool addRuntimeCharacterColliders = true;
        [SerializeField] private bool logRaycastDebug;

        private GuildInteractable currentHover;
        private GuildInteractable pressedInteractable;
        private Transform pressedFocusTarget;
        private GuildCameraController cameraController;
        private GuildSelectionController selectionController;

        private void Awake()
        {
            if (raycastCamera == null)
            {
                raycastCamera = Camera.main;
            }

            ResolveCameraController();
            ResolveSelectionController();
            EnsureRuntimeCharacterColliders();
        }

        private void Update()
        {
            if (raycastCamera == null)
            {
                return;
            }

            if (EventSystem.current != null && EventSystem.current.IsPointerOverGameObject())
            {
                SetHover(null);
                return;
            }

            Ray ray = raycastCamera.ScreenPointToRay(Input.mousePosition);
            ResolveSelection(ray, out GuildInteractable hitInteractable, out Transform hitFocusTarget);

            SetHover(hitInteractable);

            if (Input.GetMouseButtonDown(0))
            {
                pressedInteractable = hitInteractable;
                pressedFocusTarget = hitFocusTarget;
            }

            if (Input.GetMouseButtonUp(0))
            {
                bool didDragView = cameraController != null && cameraController.DidDragViewThisPress;
                if (pressedInteractable != null
                    && pressedInteractable == hitInteractable
                    && !didDragView)
                {
                    SelectTarget(hitInteractable.transform);
                    hitInteractable.Activate();
                }
                else if (pressedFocusTarget != null
                    && pressedFocusTarget == hitFocusTarget
                    && !didDragView)
                {
                    SelectTarget(hitFocusTarget);
                    FocusOnTarget(hitFocusTarget);
                }
                else if (pressedInteractable == null
                    && pressedFocusTarget == null
                    && hitInteractable == null
                    && hitFocusTarget == null
                    && !didDragView)
                {
                    ClearSelection();
                }

                pressedInteractable = null;
                pressedFocusTarget = null;
            }
        }

        private void ResolveCameraController()
        {
            if (cameraController != null)
            {
                return;
            }

            if (raycastCamera != null)
            {
                cameraController = raycastCamera.GetComponentInParent<GuildCameraController>();
            }

            if (cameraController == null)
            {
                cameraController = FindObjectOfType<GuildCameraController>();
            }
        }

        private void ResolveSelectionController()
        {
            if (selectionController != null)
            {
                return;
            }

            selectionController = FindObjectOfType<GuildSelectionController>();
            if (selectionController != null)
            {
                return;
            }

            GameObject logicNode = GameObject.Find("GuildLogicNode");
            GameObject controllerObject = new GameObject("GuildSelectionController");
            if (logicNode != null)
            {
                controllerObject.transform.SetParent(logicNode.transform, false);
            }

            selectionController = controllerObject.AddComponent<GuildSelectionController>();
        }

        private void SetHover(GuildInteractable nextHover)
        {
            if (currentHover == nextHover)
            {
                return;
            }

            if (currentHover != null)
            {
                currentHover.SetHighlighted(false);
            }

            currentHover = nextHover;

            if (currentHover != null)
            {
                currentHover.SetHighlighted(true);
            }
        }

        private Transform ResolveFocusTarget(Transform hitTransform)
        {
            if (hitTransform == null)
            {
                return null;
            }

            GuildInteractable interactable = hitTransform.GetComponentInParent<GuildInteractable>();
            if (interactable != null)
            {
                return interactable.transform;
            }

            Transform characterRoot = ResolveAnyCharacterRoot(hitTransform);
            if (characterRoot != null)
            {
                return characterRoot;
            }

            Renderer renderer = hitTransform.GetComponentInParent<Renderer>();
            if (renderer != null)
            {
                return renderer.transform;
            }

            return hitTransform;
        }

        private void ResolveSelection(Ray ray, out GuildInteractable hitInteractable, out Transform hitFocusTarget)
        {
            hitInteractable = null;
            hitFocusTarget = null;

            RaycastHit[] hits = Physics.RaycastAll(ray, 200f, interactableMask, QueryTriggerInteraction.Collide);
            if (hits.Length == 0)
            {
                LogRaycastDebug("No hit");
                return;
            }

            System.Array.Sort(hits, (left, right) => left.distance.CompareTo(right.distance));

            for (int i = 0; i < hits.Length; i++)
            {
                Collider hitCollider = hits[i].collider;
                if (hitCollider == null)
                {
                    continue;
                }

                GuildInteractable interactable = hitCollider.GetComponentInParent<GuildInteractable>();
                if (interactable != null)
                {
                    hitInteractable = interactable;
                    hitFocusTarget = interactable.transform;
                    LogRaycastDebug($"Selected interactable: {hitFocusTarget.name}", hits);
                    return;
                }
            }

            for (int i = 0; i < hits.Length; i++)
            {
                Collider hitCollider = hits[i].collider;
                if (hitCollider == null || IsIgnoredCollider(hitCollider))
                {
                    continue;
                }

                Transform focusTarget = ResolveFocusTarget(hitCollider.transform);
                if (focusTarget == null || IsIgnoredFocusTarget(focusTarget))
                {
                    continue;
                }

                hitFocusTarget = focusTarget;
                LogRaycastDebug($"Selected focus target: {hitFocusTarget.name}", hits);
                return;
            }

            LogRaycastDebug("Only ignored hits", hits);
        }

        private void EnsureRuntimeCharacterColliders()
        {
            if (!addRuntimeCharacterColliders)
            {
                return;
            }

            EnsureStructuredCharacterColliders();
            EnsureSceneCharacterColliders();
        }

        private void EnsureStructuredCharacterColliders()
        {
            GameObject characterNode = GameObject.Find("GuildCharacterNode");
            if (characterNode == null)
            {
                return;
            }

            Renderer[] renderers = characterNode.GetComponentsInChildren<Renderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer renderer = renderers[i];
                if (renderer == null || IsGroundLike(renderer.transform))
                {
                    continue;
                }

                Transform characterRoot = ResolveCharacterRoot(renderer.transform, characterNode.transform);
                if (characterRoot == null || characterRoot.GetComponentInChildren<Collider>() != null)
                {
                    continue;
                }

                AddCharacterFocusCollider(characterRoot);
            }
        }

        private void EnsureSceneCharacterColliders()
        {
            Renderer[] renderers = FindObjectsOfType<Renderer>(true);
            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer renderer = renderers[i];
                if (!IsCharacterRendererCandidate(renderer))
                {
                    LogRaycastDebug($"Skipped renderer candidate: {(renderer != null ? renderer.name : "<null>")}");
                    continue;
                }

                Transform characterRoot = ResolveAnyCharacterRoot(renderer.transform);
                if (characterRoot == null)
                {
                    LogRaycastDebug($"Skipped renderer without character root: {renderer.name}");
                    continue;
                }

                if (characterRoot.GetComponentInChildren<Collider>() != null)
                {
                    LogRaycastDebug($"Skipped character with existing collider: {characterRoot.name}");
                    continue;
                }

                AddCharacterFocusCollider(characterRoot);
            }
        }

        private Transform ResolveCharacterRoot(Transform child, Transform characterNode)
        {
            Transform activeRoot = FindAncestor(child, "ActiveAdventurerRoot");
            if (activeRoot != null && child != activeRoot)
            {
                return GetDirectChildBelow(child, activeRoot);
            }

            Transform spawnRoot = FindAncestor(child, "AdventurerSpawnRoot");
            if (spawnRoot != null && child != spawnRoot)
            {
                return GetDirectChildBelow(child, spawnRoot);
            }

            return GetDirectChildBelow(child, characterNode);
        }

        private Transform ResolveAnyCharacterRoot(Transform child)
        {
            if (child == null || IsGroundLike(child) || IsCameraLike(child) || IsSelectionOutlineLike(child))
            {
                return null;
            }

            Transform activeRoot = FindAncestor(child, "ActiveAdventurerRoot");
            if (activeRoot != null && child != activeRoot)
            {
                return GetDirectChildBelow(child, activeRoot);
            }

            Transform spawnRoot = FindAncestor(child, "AdventurerSpawnRoot");
            if (spawnRoot != null && child != spawnRoot)
            {
                return GetDirectChildBelow(child, spawnRoot);
            }

            Transform characterNode = FindAncestor(child, "GuildCharacterNode");
            if (characterNode != null && child != characterNode)
            {
                return GetDirectChildBelow(child, characterNode);
            }

            Animator animator = child.GetComponentInParent<Animator>();
            if (animator != null && !IsGroundLike(animator.transform) && !IsCameraLike(animator.transform))
            {
                return animator.transform;
            }

            Renderer parentRenderer = child.GetComponentInParent<Renderer>();
            if (parentRenderer != null)
            {
                Transform sceneContainer = FindSceneContainer(child);
                if (sceneContainer != null && child != sceneContainer)
                {
                    Transform directChild = GetDirectChildBelow(child, sceneContainer);
                    if (IsSceneCharacterRootCandidate(directChild))
                    {
                        return directChild;
                    }
                }

                return GetTopmostSceneObject(child);
            }

            return null;
        }

        private bool IsSceneCharacterRootCandidate(Transform root)
        {
            if (root == null || IsGroundLike(root) || IsCameraLike(root) || IsSelectionOutlineLike(root))
            {
                return false;
            }

            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0)
            {
                return false;
            }

            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer renderer = renderers[i];
                if (renderer != null && !IsGroundLike(renderer.transform) && !IsCameraLike(renderer.transform) && !IsSelectionOutlineLike(renderer.transform))
                {
                    return true;
                }
            }

            return false;
        }

        private Transform FindSceneContainer(Transform child)
        {
            for (Transform current = child; current != null; current = current.parent)
            {
                if (current.name == "GuildSceneRoot" || current.name == "Root")
                {
                    return current;
                }
            }

            return null;
        }

        private Transform FindAncestor(Transform child, string ancestorName)
        {
            for (Transform current = child; current != null; current = current.parent)
            {
                if (current.name == ancestorName)
                {
                    return current;
                }
            }

            return null;
        }

        private Transform GetDirectChildBelow(Transform child, Transform ancestor)
        {
            Transform current = child;
            while (current != null && current.parent != ancestor)
            {
                current = current.parent;
            }

            return current;
        }

        private Transform GetTopmostSceneObject(Transform child)
        {
            Transform current = child;
            while (current != null && current.parent != null)
            {
                current = current.parent;
            }

            return current;
        }

        private void AddCharacterFocusCollider(Transform characterRoot)
        {
            Bounds bounds;
            if (!TryGetRendererBounds(characterRoot, out bounds))
            {
                return;
            }

            CapsuleCollider collider = characterRoot.gameObject.AddComponent<CapsuleCollider>();
            collider.isTrigger = true;
            collider.center = characterRoot.InverseTransformPoint(bounds.center);
            Vector3 scale = characterRoot.lossyScale;
            float horizontalScale = Mathf.Max(0.001f, Mathf.Max(Mathf.Abs(scale.x), Mathf.Abs(scale.z)));
            float verticalScale = Mathf.Max(0.001f, Mathf.Abs(scale.y));
            collider.radius = Mathf.Max(0.25f, Mathf.Min(bounds.extents.x, bounds.extents.z) / horizontalScale);
            collider.height = Mathf.Max(1.2f, bounds.size.y / verticalScale);

            LogRaycastDebug($"Added runtime focus collider: {characterRoot.name}");
        }

        private bool TryGetRendererBounds(Transform root, out Bounds combinedBounds)
        {
            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true);
            combinedBounds = default;
            bool hasBounds = false;

            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer renderer = renderers[i];
                if (renderer == null || IsGroundLike(renderer.transform))
                {
                    continue;
                }

                if (!hasBounds)
                {
                    combinedBounds = renderer.bounds;
                    hasBounds = true;
                }
                else
                {
                    combinedBounds.Encapsulate(renderer.bounds);
                }
            }

            return hasBounds;
        }

        private bool IsIgnoredCollider(Collider hitCollider)
        {
            return IsCameraLike(hitCollider.transform)
                || IsGroundLike(hitCollider.transform)
                || IsSelectionOutlineLike(hitCollider.transform);
        }

        private bool IsIgnoredFocusTarget(Transform target)
        {
            return IsGroundLike(target)
                || IsCameraLike(target)
                || IsSelectionOutlineLike(target);
        }

        private bool IsCharacterRendererCandidate(Renderer renderer)
        {
            return renderer != null
                && renderer.enabled
                && renderer.gameObject.activeInHierarchy
                && !IsGroundLike(renderer.transform)
                && !IsCameraLike(renderer.transform)
                && !IsSelectionOutlineLike(renderer.transform);
        }

        private bool IsGroundLike(Transform target)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                string objectName = current.name;
                if (objectName == "dixing"
                    || objectName == "Ground"
                    || objectName.StartsWith("MVP_Ground", System.StringComparison.Ordinal)
                    || objectName == "LandRoot")
                {
                    return true;
                }
            }

            return false;
        }

        private bool IsCameraLike(Transform target)
        {
            return target != null && target.GetComponentInParent<Camera>() != null;
        }

        private bool IsSelectionOutlineLike(Transform target)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                if (current.name.EndsWith("_SelectionOutline", System.StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }

        private void LogRaycastDebug(string message, RaycastHit[] hits = null)
        {
            if (!logRaycastDebug)
            {
                return;
            }

            if (hits == null || hits.Length == 0)
            {
                Debug.Log($"GuildInteractionRaycaster: {message}", this);
                return;
            }

            System.Text.StringBuilder builder = new System.Text.StringBuilder();
            builder.Append("GuildInteractionRaycaster: ");
            builder.Append(message);
            builder.Append(" | hits: ");
            for (int i = 0; i < hits.Length; i++)
            {
                if (i > 0)
                {
                    builder.Append(", ");
                }

                Collider hitCollider = hits[i].collider;
                builder.Append(hitCollider != null ? hitCollider.name : "<null>");
                builder.Append("@");
                builder.Append(hits[i].distance.ToString("F2"));
                if (hitCollider != null && IsIgnoredCollider(hitCollider))
                {
                    builder.Append("(ignored)");
                }
            }

            Debug.Log(builder.ToString(), this);
        }

        private void FocusOnTarget(Transform target)
        {
            ResolveCameraController();
            if (cameraController != null)
            {
                cameraController.FocusOn(target, false);
            }
        }

        private void SelectTarget(Transform target)
        {
            ResolveSelectionController();
            if (selectionController != null)
            {
                selectionController.Select(target);
            }
        }

        private void ClearSelection()
        {
            ResolveSelectionController();
            if (selectionController != null)
            {
                selectionController.ClearSelection();
            }

            ResolveCameraController();
            if (cameraController != null)
            {
                cameraController.ClearFocus();
            }
        }
    }
}

using System;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using Random = UnityEngine.Random;

namespace AdventurerGuild.Animation
{
    public sealed class GuildCharacterPreview : MonoBehaviour, IBeginDragHandler, IDragHandler, IPointerClickHandler
    {
        [Header("Rendering")]
        [SerializeField] private RawImage previewImage;
        [SerializeField] private Camera previewCamera;
        [SerializeField] private Transform characterRoot;
        [SerializeField, Range(128, 2048)] private int textureSize = 1024;
        [SerializeField, Range(0, 31)] private int previewLayer = 30;
        [SerializeField, Min(0.1f)] private float attachmentDistanceMultiplier = 0.75f;

        [Header("Candidates")]
        [SerializeField] private GuildCharacterAnimationSet[] candidates;

        [Header("Interaction")]
        [SerializeField, Min(0f)] private float rotationSensitivity = 0.35f;
        [SerializeField, Min(0f)] private float clickDragThreshold = 8f;
        [SerializeField] private Vector2 idleVariationDelay = new Vector2(7f, 12f);

        private RenderTexture renderTexture;
        private GameObject currentModel;
        private Transform currentModelTransform;
        private Transform currentSkeletonRoot;
        private Vector3 skeletonRootReference;
        private GuildPlayableAnimationController animationController;
        private GuildCharacterAnimationSet currentSet;
        private int selectionVersion;
        private float idleVariationTimer;
        private float dragDistance;
        private Vector3 framingTarget;
        private float framingDistance;
        private bool initialized;

        public int CandidateCount => candidates?.Length ?? 0;
        public int SelectedIndex { get; private set; } = -1;
        public GuildCharacterAnimationSet SelectedCandidate => currentSet;

        private void Awake()
        {
            EnsureInitialized();
            if (CandidateCount > 0 && SelectedIndex < 0)
            {
                SelectCandidate(0);
            }
        }

        private void Update()
        {
            if (animationController == null || !animationController.IsPlayingLoop || currentSet == null)
            {
                return;
            }

            idleVariationTimer -= Time.unscaledDeltaTime;
            if (idleVariationTimer <= 0f && currentSet.WaitClip != null)
            {
                int version = selectionVersion;
                animationController.Play(
                    currentSet.WaitClip,
                    false,
                    () => ReturnToIdle(version));
            }
        }

        public GuildCharacterAnimationSet GetCandidate(int index)
        {
            if (candidates == null || index < 0 || index >= candidates.Length)
            {
                throw new ArgumentOutOfRangeException(nameof(index));
            }

            return candidates[index];
        }

        public void SelectCandidate(int index)
        {
            EnsureInitialized();
            GuildCharacterAnimationSet candidate = GetCandidate(index);
            if (candidate == null || candidate.PreviewPrefab == null)
            {
                throw new InvalidOperationException($"Character candidate {index} is not configured.");
            }

            selectionVersion++;
            SelectedIndex = index;
            currentSet = candidate;
            if (currentModel != null)
            {
                Destroy(currentModel);
            }

            currentModel = Instantiate(candidate.PreviewPrefab, characterRoot, false);
            currentModel.name = $"Preview_{candidate.CandidateId}";
            currentModelTransform = currentModel.transform;
            currentModelTransform.localPosition = candidate.LocalPosition;
            currentModelTransform.localEulerAngles = candidate.LocalEulerAngles;
            currentModelTransform.localScale = Vector3.one * candidate.LocalScale;
            SetLayerRecursively(currentModelTransform, previewLayer);

            Animator animator = currentModel.GetComponentInChildren<Animator>(true);
            if (animator == null)
            {
                throw new InvalidOperationException($"Preview prefab '{candidate.name}' requires an Animator.");
            }

            currentSkeletonRoot = FindDescendantByName(animator.transform, "Bip001");
            if (currentSkeletonRoot != null)
            {
                skeletonRootReference = characterRoot.InverseTransformPoint(currentSkeletonRoot.position);
            }

            animationController = currentModel.AddComponent<GuildPlayableAnimationController>();
            animationController.Initialize(animator);
            FrameCandidate(candidate);
            PlayEntrance();
        }

        private void LateUpdate()
        {
            StabilizeSkeletonRoot();
        }

        public void PlayPhoto()
        {
            if (animationController == null || currentSet?.PhotoClip == null)
            {
                return;
            }

            int version = selectionVersion;
            animationController.Play(
                currentSet.PhotoClip,
                false,
                () => ReturnToIdle(version));
        }

        public void OnBeginDrag(PointerEventData eventData)
        {
            dragDistance = 0f;
        }

        public void OnDrag(PointerEventData eventData)
        {
            dragDistance += eventData.delta.magnitude;
            if (currentModelTransform != null)
            {
                currentModelTransform.Rotate(0f, -eventData.delta.x * rotationSensitivity, 0f, Space.Self);
            }
        }

        public void OnPointerClick(PointerEventData eventData)
        {
            if (dragDistance <= clickDragThreshold)
            {
                PlayPhoto();
            }

            dragDistance = 0f;
        }

        private void PlayEntrance()
        {
            int version = selectionVersion;
            if (currentSet.ShowInClip != null)
            {
                animationController.Play(
                    currentSet.ShowInClip,
                    false,
                    () => ReturnToIdle(version),
                    0f);
            }
            else
            {
                ReturnToIdle(version);
            }
        }

        private void ReturnToIdle(int version)
        {
            if (version != selectionVersion || animationController == null || currentSet?.IdleClip == null)
            {
                return;
            }

            animationController.Play(currentSet.IdleClip, true);
            idleVariationTimer = Random.Range(
                Mathf.Min(idleVariationDelay.x, idleVariationDelay.y),
                Mathf.Max(idleVariationDelay.x, idleVariationDelay.y));
        }

        private void FrameCandidate(GuildCharacterAnimationSet candidate)
        {
            if (!TryGetCharacterFrame(out Bounds characterFrame))
            {
                FrameCandidateFallback(candidate);
                return;
            }

            Vector2 offset = candidate.FramingOffset;
            framingTarget = characterFrame.center + new Vector3(
                characterFrame.size.x * offset.x,
                characterFrame.size.y * offset.y,
                0f);
            framingDistance = CalculateCameraDistance(characterFrame, characterFrame.center, candidate)
                * candidate.CameraDistanceMultiplier;
            ApplyFraming();
        }

        private bool TryGetCharacterFrame(out Bounds characterFrame)
        {
            if (TryGetSkeletonFrame(out characterFrame))
            {
                return true;
            }

            return TryGetCurrentModelBounds(out characterFrame, out _);
        }

        private bool TryGetSkeletonFrame(out Bounds characterFrame)
        {
            characterFrame = default;
            if (currentSkeletonRoot == null)
            {
                return false;
            }

            Transform head = FindDescendantByName(currentSkeletonRoot, "Bip001 Head");
            Transform leftFoot = FindDescendantByName(currentSkeletonRoot, "Bip001 L Toe0")
                ?? FindDescendantByName(currentSkeletonRoot, "Bip001 L Foot");
            Transform rightFoot = FindDescendantByName(currentSkeletonRoot, "Bip001 R Toe0")
                ?? FindDescendantByName(currentSkeletonRoot, "Bip001 R Foot");
            if (head == null || (leftFoot == null && rightFoot == null))
            {
                return false;
            }

            Vector3 leftPosition = leftFoot != null ? leftFoot.position : rightFoot.position;
            Vector3 rightPosition = rightFoot != null ? rightFoot.position : leftPosition;
            Vector3 footCenter = (leftPosition + rightPosition) * 0.5f;
            float bottom = Mathf.Min(leftPosition.y, rightPosition.y);
            float boneHeight = Mathf.Max(0.1f, head.position.y - bottom);
            float top = head.position.y + Mathf.Max(0.12f, boneHeight * 0.18f);
            float height = top - bottom;

            float bodyWidth = boneHeight * 0.45f;
            if (TryGetPrimaryRendererBounds(out Bounds primaryBounds))
            {
                bodyWidth = Mathf.Max(bodyWidth, primaryBounds.size.x);
            }

            characterFrame = new Bounds(
                new Vector3(
                    (head.position.x + footCenter.x) * 0.5f,
                    (top + bottom) * 0.5f,
                    (head.position.z + footCenter.z) * 0.5f),
                new Vector3(bodyWidth, height, 0.1f));
            return true;
        }

        private bool TryGetPrimaryRendererBounds(out Bounds bounds)
        {
            bounds = default;
            if (currentModel == null)
            {
                return false;
            }

            bool hasBounds = false;
            foreach (Renderer renderer in currentModel.GetComponentsInChildren<Renderer>(false))
            {
                if (!renderer.enabled || IsAttachmentRenderer(renderer))
                {
                    continue;
                }

                if (!hasBounds)
                {
                    bounds = renderer.bounds;
                    hasBounds = true;
                }
                else
                {
                    bounds.Encapsulate(renderer.bounds);
                }
            }

            return hasBounds;
        }

        private bool TryGetCurrentModelBounds(out Bounds contentBounds, out Bounds anchorBounds)
        {
            contentBounds = default;
            anchorBounds = default;
            if (currentModel == null)
            {
                return false;
            }

            Renderer[] renderers = currentModel.GetComponentsInChildren<Renderer>(false);
            bool hasAnchor = false;
            foreach (Renderer renderer in renderers)
            {
                if (!renderer.enabled || IsAttachmentRenderer(renderer))
                {
                    continue;
                }

                if (!hasAnchor)
                {
                    anchorBounds = renderer.bounds;
                    hasAnchor = true;
                }
                else
                {
                    anchorBounds.Encapsulate(renderer.bounds);
                }
            }

            if (!hasAnchor)
            {
                foreach (Renderer renderer in renderers)
                {
                    if (!renderer.enabled)
                    {
                        continue;
                    }

                    if (!hasAnchor)
                    {
                        anchorBounds = renderer.bounds;
                        hasAnchor = true;
                    }
                    else
                    {
                        anchorBounds.Encapsulate(renderer.bounds);
                    }
                }
            }

            if (!hasAnchor || anchorBounds.size.sqrMagnitude <= Mathf.Epsilon)
            {
                return false;
            }

            contentBounds = anchorBounds;
            if (currentSet != null && !currentSet.IncludeAttachmentsInFraming)
            {
                return true;
            }

            float attachmentDistance = Mathf.Max(1f, anchorBounds.size.magnitude)
                * attachmentDistanceMultiplier;
            float attachmentDistanceSquared = attachmentDistance * attachmentDistance;
            foreach (Renderer renderer in renderers)
            {
                if (!renderer.enabled
                    || !IsAttachmentRenderer(renderer)
                    || anchorBounds.SqrDistance(renderer.bounds.center) > attachmentDistanceSquared)
                {
                    continue;
                }

                contentBounds.Encapsulate(renderer.bounds);
            }

            return true;
        }

        private void ApplyFraming()
        {
            previewCamera.transform.position = framingTarget + new Vector3(0f, 0f, -framingDistance);
            previewCamera.transform.LookAt(framingTarget, Vector3.up);
        }

        private static bool IsAttachmentRenderer(Renderer renderer)
        {
            string rendererName = renderer.name.ToLowerInvariant();
            return rendererName.Contains("weapon")
                || rendererName.Contains("_wq")
                || rendererName.Contains(" prop")
                || rendererName.Contains("pet_")
                || rendererName.Contains("companion")
                || rendererName.Contains("dinah");
        }

        private void StabilizeSkeletonRoot()
        {
            if (currentModelTransform == null || currentSkeletonRoot == null)
            {
                return;
            }

            Vector3 currentRoot = characterRoot.InverseTransformPoint(currentSkeletonRoot.position);
            currentModelTransform.localPosition += skeletonRootReference - currentRoot;
        }

        private static Transform FindDescendantByName(Transform root, string targetName)
        {
            if (root.name == targetName)
            {
                return root;
            }

            for (int index = 0; index < root.childCount; index++)
            {
                Transform match = FindDescendantByName(root.GetChild(index), targetName);
                if (match != null)
                {
                    return match;
                }
            }

            return null;
        }

        private float CalculateCameraDistance(
            Bounds bounds,
            Vector3 target,
            GuildCharacterAnimationSet candidate)
        {
            float aspect = renderTexture != null && renderTexture.height > 0
                ? (float)renderTexture.width / renderTexture.height
                : Mathf.Max(0.01f, previewCamera.aspect);
            float verticalTangent = Mathf.Tan(previewCamera.fieldOfView * 0.5f * Mathf.Deg2Rad);
            float horizontalTangent = verticalTangent * aspect;
            float requiredHalfWidth = Mathf.Max(
                Mathf.Abs(bounds.min.x - target.x),
                Mathf.Abs(bounds.max.x - target.x));
            float requiredHalfHeight = Mathf.Max(
                Mathf.Abs(bounds.min.y - target.y),
                Mathf.Abs(bounds.max.y - target.y));
            float widthDistance = requiredHalfWidth / Mathf.Max(horizontalTangent, 0.001f);
            float heightDistance = requiredHalfHeight / Mathf.Max(verticalTangent, 0.001f);
            float fittedDistance = Mathf.Max(widthDistance, heightDistance) * candidate.FramingPadding;
            return Mathf.Max(0.5f, fittedDistance);
        }

        private void FrameCandidateFallback(GuildCharacterAnimationSet candidate)
        {
            framingTarget = candidate.FallbackCameraTarget;
            framingDistance = candidate.FallbackCameraDistance * candidate.CameraDistanceMultiplier;
            ApplyFraming();
        }

        private void CreateRenderTexture()
        {
            renderTexture = new RenderTexture(textureSize, textureSize, 24, RenderTextureFormat.ARGB32)
            {
                name = "GuildMasterPreview",
                antiAliasing = 4,
                filterMode = FilterMode.Bilinear,
                useMipMap = false
            };
            renderTexture.Create();
            previewCamera.targetTexture = renderTexture;
            previewCamera.cullingMask = 1 << previewLayer;
            previewImage.texture = renderTexture;
        }

        private void EnsureInitialized()
        {
            if (initialized)
            {
                return;
            }

            ValidateBindings();
            CreateRenderTexture();
            initialized = true;
        }

        private static void SetLayerRecursively(Transform root, int layer)
        {
            root.gameObject.layer = layer;
            for (int index = 0; index < root.childCount; index++)
            {
                SetLayerRecursively(root.GetChild(index), layer);
            }
        }

        private void OnDestroy()
        {
            if (previewCamera != null && previewCamera.targetTexture == renderTexture)
            {
                previewCamera.targetTexture = null;
            }

            if (previewImage != null && previewImage.texture == renderTexture)
            {
                previewImage.texture = null;
            }

            if (renderTexture != null)
            {
                renderTexture.Release();
                Destroy(renderTexture);
            }
        }

        private void ValidateBindings()
        {
            if (previewImage == null || previewCamera == null || characterRoot == null)
            {
                throw new InvalidOperationException("Character preview rendering references are incomplete.");
            }

            if (candidates == null || candidates.Length == 0)
            {
                throw new InvalidOperationException("Character preview requires at least one candidate.");
            }
        }
    }
}

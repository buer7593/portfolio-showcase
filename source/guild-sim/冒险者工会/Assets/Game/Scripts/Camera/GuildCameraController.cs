using UnityEngine;
using UnityEngine.EventSystems;
using AdventurerGuild.SceneInteraction;

namespace AdventurerGuild.CameraSystem
{
    public sealed class GuildCameraController : MonoBehaviour
    {
        [Header("Rig")]
        [SerializeField] private Transform yawPivot;
        [SerializeField] private Transform pitchPivot;
        [SerializeField] private Camera controlledCamera;

        [Header("Pan")]
        [SerializeField] private float panSpeed = 0.018f;
        [SerializeField] private Vector2 minBounds = new Vector2(-34f, -34f);
        [SerializeField] private Vector2 maxBounds = new Vector2(34f, 34f);

        [Header("Framing")]
        [SerializeField] private float framingPanSpeed = 1f;
        [SerializeField] private float framingSmoothTime = 0.08f;
        [SerializeField] private float maxFramingOffset = 6f;

        [Header("Rotate")]
        [SerializeField] private float rotationSpeed = 0.126f;
        [SerializeField] private float rotationSmoothTime = 0.10f;
        [SerializeField] private float keyboardRotationSpeed = 90f;
        [SerializeField] private float dragThresholdPixels = 6f;
        [SerializeField] private float minViewTilt = 5f;
        [SerializeField] private float maxViewTilt = 70f;
        [SerializeField] private float defaultYaw = 0f;
        [SerializeField] private float defaultViewTilt = 52f;

        [Header("Zoom")]
        [SerializeField] private float zoomSpeed = 4f;
        [SerializeField] private float zoomSmoothTime = 0.14f;
        [SerializeField] private float zoomScalePerWheelNotch = 0.86f;
        [SerializeField] private float minDistance = 3f;
        [SerializeField] private float maxDistance = 72f;
        [SerializeField] private float defaultDistance = 52f;

        [Header("Focus")]
        [SerializeField] private float focusLerpSpeed = 8f;
        [SerializeField] private float closeFocusDistance = 3f;
        [SerializeField] private float focusedMinDistance = 3f;
        [SerializeField] private float focusedCharacterMinDistance = 1.2f;
        [SerializeField] private float characterFaceFocusHeight = 0.84f;
        [SerializeField] private float closeFocusViewTilt = 18f;
        [SerializeField] private float closeFocusLerpSpeed = 10f;

        [Header("Debug")]
        [SerializeField] private bool logViewTiltDebug;

        private Vector3? focusTarget;
        private Transform focusAnchor;
        private bool isAutoFocusZooming;
        private float autoFocusTargetDistance;
        private float autoFocusTargetViewTilt;
        private float activeFocusMinDistance;
        private Vector2 framingOffset;
        private Vector2 targetFramingOffset;
        private Vector2 framingVelocity;
        private Vector2 pointerDownPosition;
        private Vector2 lastPointerPosition;
        private bool isPanning;
        private bool isRotating;
        private bool isPotentialViewDrag;
        private bool didDragViewThisPress;
        private float currentYaw;
        private float targetYaw;
        private float yawVelocity;
        private float viewTilt;
        private float targetViewTilt;
        private float viewTiltVelocity;
        private float currentDistance;
        private float targetDistance;
        private float zoomVelocity;

        public bool IsDraggingView => isPanning || isRotating;
        public bool DidDragViewThisPress => didDragViewThisPress;

        private void Awake()
        {
            ResolveRigReferences();
            EnsureInteractionRaycaster();
            InitializeStateFromRig();
            ApplyCameraState();
        }

        private void Reset()
        {
            ResolveRigReferences();
            currentYaw = defaultYaw;
            targetYaw = currentYaw;
            yawVelocity = 0f;
            viewTilt = defaultViewTilt;
            targetViewTilt = viewTilt;
            viewTiltVelocity = 0f;
            currentDistance = defaultDistance;
            targetDistance = currentDistance;
            framingOffset = Vector2.zero;
            targetFramingOffset = Vector2.zero;
            framingVelocity = Vector2.zero;
            ApplyCameraState();
        }

        private void Update()
        {
            if (EventSystem.current != null && EventSystem.current.IsPointerOverGameObject())
            {
                isPanning = false;
                isRotating = false;
                isPotentialViewDrag = false;
                return;
            }

            HandleMouseInput();
            HandleTouchInput();
            HandleKeyboardInput();
            UpdateFocus();
        }

        private void LateUpdate()
        {
            UpdateRotation();
            UpdateZoomDistance();
            UpdateFramingOffset();
            ApplyCameraState();
        }

        public void FocusOn(Vector3 worldPosition)
        {
            FocusOn(worldPosition, false);
        }

        public void FocusOn(Vector3 worldPosition, bool zoomClose)
        {
            focusAnchor = null;
            activeFocusMinDistance = focusedMinDistance;
            targetFramingOffset = Vector2.zero;
            SetFocusTarget(worldPosition, zoomClose);
        }

        public void FocusOn(Transform target, bool zoomClose)
        {
            if (target == null)
            {
                return;
            }

            focusAnchor = target;
            Vector3 focusPoint = ResolveFocusPoint(target, out bool usesCharacterPoint);
            activeFocusMinDistance = usesCharacterPoint ? focusedCharacterMinDistance : focusedMinDistance;
            targetFramingOffset = Vector2.zero;
            SetFocusTarget(focusPoint, zoomClose);
        }

        private void ResolveRigReferences()
        {
            if (yawPivot == null)
            {
                yawPivot = transform.Find("YawPivot");
            }

            if (pitchPivot == null && yawPivot != null)
            {
                pitchPivot = yawPivot.Find("PitchPivot");
            }

            if (controlledCamera == null)
            {
                controlledCamera = GetComponentInChildren<Camera>();
            }

            if (controlledCamera == null && Camera.main != null)
            {
                controlledCamera = Camera.main;
            }
        }

        private void EnsureInteractionRaycaster()
        {
            if (FindObjectOfType<GuildInteractionRaycaster>() != null)
            {
                return;
            }

            gameObject.AddComponent<GuildInteractionRaycaster>();
        }

        private void InitializeStateFromRig()
        {
            currentYaw = yawPivot != null ? yawPivot.localEulerAngles.y : defaultYaw;
            targetYaw = currentYaw;
            yawVelocity = 0f;
            viewTilt = defaultViewTilt;

            if (controlledCamera != null)
            {
                currentDistance = Mathf.Max(minDistance, Mathf.Abs(controlledCamera.transform.localPosition.z));
            }
            else
            {
                currentDistance = defaultDistance;
            }

            viewTilt = Mathf.Clamp(viewTilt, minViewTilt, maxViewTilt);
            targetViewTilt = viewTilt;
            viewTiltVelocity = 0f;
            currentDistance = Mathf.Clamp(currentDistance, minDistance, maxDistance);
            targetDistance = currentDistance;
            zoomVelocity = 0f;
            activeFocusMinDistance = focusedMinDistance;
            framingOffset = Vector2.zero;
            targetFramingOffset = Vector2.zero;
            framingVelocity = Vector2.zero;
        }

        private void HandleMouseInput()
        {
            if (Input.touchCount > 0)
            {
                return;
            }

            if (Input.GetMouseButtonDown(0) || Input.GetMouseButtonDown(1) || Input.GetMouseButtonDown(2))
            {
                pointerDownPosition = Input.mousePosition;
                lastPointerPosition = pointerDownPosition;
                didDragViewThisPress = false;
                isPotentialViewDrag = Input.GetMouseButtonDown(0) || Input.GetMouseButtonDown(1);
                isPanning = Input.GetMouseButtonDown(2);
                isRotating = false;
                if (focusAnchor == null)
                {
                    focusTarget = null;
                }
                else if (isPotentialViewDrag)
                {
                    SyncFocusAnchorPivot(true);
                }
            }

            if (Input.GetMouseButtonUp(0) || Input.GetMouseButtonUp(1) || Input.GetMouseButtonUp(2))
            {
                isPotentialViewDrag = false;
                isPanning = false;
                isRotating = false;
            }

            bool panHeld = Input.GetMouseButton(2);
            bool rotateHeld = Input.GetMouseButton(0) || Input.GetMouseButton(1);
            Vector2 currentPosition = Input.mousePosition;

            if (panHeld)
            {
                Vector2 delta = currentPosition - lastPointerPosition;
                isPanning = true;
                isRotating = false;

                if (delta.sqrMagnitude > 0.01f)
                {
                    didDragViewThisPress = true;
                    Pan(delta);
                }

                lastPointerPosition = currentPosition;
            }
            else if (rotateHeld)
            {
                if (isPotentialViewDrag && !isRotating)
                {
                    Vector2 totalDelta = currentPosition - pointerDownPosition;
                    if (totalDelta.magnitude >= dragThresholdPixels)
                    {
                        isRotating = true;
                        didDragViewThisPress = true;
                        lastPointerPosition = currentPosition;
                    }
                }

                if (isRotating)
                {
                    Vector2 delta = currentPosition - lastPointerPosition;
                    if (delta.sqrMagnitude > 0.01f)
                    {
                        didDragViewThisPress = true;
                        Rotate(delta);
                    }

                    lastPointerPosition = currentPosition;
                }
            }
            else
            {
                isPanning = false;
                isRotating = false;
                isPotentialViewDrag = false;
            }

            float wheel = Input.mouseScrollDelta.y;
            if (Mathf.Abs(wheel) > 0.01f)
            {
                ZoomByWheel(wheel);
            }
        }

        private void HandleTouchInput()
        {
            if (Input.touchCount == 1)
            {
                Touch touch = Input.GetTouch(0);
                if (touch.phase == TouchPhase.Moved)
                {
                    Pan(touch.deltaPosition);
                }
            }
            else if (Input.touchCount == 2)
            {
                Touch first = Input.GetTouch(0);
                Touch second = Input.GetTouch(1);

                Vector2 previousFirst = first.position - first.deltaPosition;
                Vector2 previousSecond = second.position - second.deltaPosition;
                float previousDistance = Vector2.Distance(previousFirst, previousSecond);
                float currentDistance = Vector2.Distance(first.position, second.position);

                ZoomByDistanceDelta((previousDistance - currentDistance) * zoomSpeed * 0.02f);
            }
        }

        private void HandleKeyboardInput()
        {
            float rotateInput = 0f;
            if (Input.GetKey(KeyCode.Q))
            {
                rotateInput -= 1f;
            }

            if (Input.GetKey(KeyCode.E))
            {
                rotateInput += 1f;
            }

            if (Mathf.Abs(rotateInput) > 0.01f)
            {
                SyncFocusAnchorPivot(true);
                targetYaw += rotateInput * keyboardRotationSpeed * Time.deltaTime;
            }
        }

        private void Pan(Vector2 screenDelta)
        {
            if (focusAnchor != null)
            {
                PanSelectedFraming(screenDelta);
                return;
            }

            Transform reference = yawPivot != null ? yawPivot : transform;
            Vector3 right = Vector3.ProjectOnPlane(reference.right, Vector3.up).normalized;
            Vector3 forward = Vector3.ProjectOnPlane(reference.forward, Vector3.up).normalized;
            Vector3 move = (-right * screenDelta.x - forward * screenDelta.y) * panSpeed * (currentDistance / defaultDistance);
            transform.position = ClampRigPosition(transform.position + move);
        }

        private void PanSelectedFraming(Vector2 screenDelta)
        {
            float worldPerPixel = GetCameraWorldUnitsPerPixel();
            Vector2 offsetDelta = -screenDelta * worldPerPixel * Mathf.Max(0.01f, framingPanSpeed);
            targetFramingOffset = ClampFramingOffset(targetFramingOffset + offsetDelta);
        }

        private void Rotate(Vector2 screenDelta)
        {
            SyncFocusAnchorPivot(true);
            targetYaw += screenDelta.x * rotationSpeed;
            targetViewTilt = Mathf.Clamp(
                targetViewTilt - screenDelta.y * rotationSpeed,
                minViewTilt,
                maxViewTilt);
            LogViewTiltDebug(screenDelta.y);
        }

        private void ZoomByWheel(float wheelSteps)
        {
            isAutoFocusZooming = false;
            float scale = Mathf.Pow(zoomScalePerWheelNotch, wheelSteps);
            targetDistance = Mathf.Clamp(targetDistance * scale, GetActiveMinDistance(), maxDistance);
        }

        private void ZoomByDistanceDelta(float delta)
        {
            isAutoFocusZooming = false;
            targetDistance = Mathf.Clamp(targetDistance + delta, GetActiveMinDistance(), maxDistance);
        }

        private void UpdateZoomDistance()
        {
            targetDistance = Mathf.Clamp(targetDistance, GetActiveMinDistance(), maxDistance);
            if (Mathf.Abs(currentDistance - targetDistance) <= 0.001f)
            {
                currentDistance = targetDistance;
                zoomVelocity = 0f;
                return;
            }

            currentDistance = Mathf.SmoothDamp(
                currentDistance,
                targetDistance,
                ref zoomVelocity,
                Mathf.Max(0.01f, zoomSmoothTime));
        }

        private void UpdateRotation()
        {
            float smoothTime = Mathf.Max(0.01f, rotationSmoothTime);
            float yawDelta = Mathf.DeltaAngle(currentYaw, targetYaw);
            if (Mathf.Abs(yawDelta) <= 0.001f)
            {
                currentYaw = targetYaw;
                yawVelocity = 0f;
            }
            else
            {
                currentYaw = Mathf.SmoothDampAngle(
                    currentYaw,
                    targetYaw,
                    ref yawVelocity,
                    smoothTime);
            }

            targetViewTilt = Mathf.Clamp(targetViewTilt, minViewTilt, maxViewTilt);
            if (Mathf.Abs(viewTilt - targetViewTilt) <= 0.001f)
            {
                viewTilt = targetViewTilt;
                viewTiltVelocity = 0f;
                return;
            }

            viewTilt = Mathf.SmoothDamp(
                viewTilt,
                targetViewTilt,
                ref viewTiltVelocity,
                smoothTime);
            viewTilt = Mathf.Clamp(viewTilt, minViewTilt, maxViewTilt);

            bool reachedLowerLimit = viewTilt <= minViewTilt && viewTiltVelocity < 0f;
            bool reachedUpperLimit = viewTilt >= maxViewTilt && viewTiltVelocity > 0f;
            if (reachedLowerLimit || reachedUpperLimit)
            {
                viewTiltVelocity = 0f;
            }
        }

        private void UpdateFramingOffset()
        {
            targetFramingOffset = ClampFramingOffset(targetFramingOffset);
            if ((framingOffset - targetFramingOffset).sqrMagnitude <= 0.000001f)
            {
                framingOffset = targetFramingOffset;
                framingVelocity = Vector2.zero;
                return;
            }

            framingOffset = Vector2.SmoothDamp(
                framingOffset,
                targetFramingOffset,
                ref framingVelocity,
                Mathf.Max(0.01f, framingSmoothTime));
        }

        private void UpdateFocus()
        {
            if (focusAnchor != null)
            {
                SyncFocusAnchorPivot(false);
            }

            if (!focusTarget.HasValue)
            {
                return;
            }

            float lerpSpeed = isAutoFocusZooming ? closeFocusLerpSpeed : focusLerpSpeed;
            transform.position = Vector3.Lerp(transform.position, focusTarget.Value, Time.deltaTime * lerpSpeed);

            bool reachedPosition = Vector3.Distance(transform.position, focusTarget.Value) < 0.05f;
            bool reachedAutoZoom = !isAutoFocusZooming
                || (Mathf.Abs(currentDistance - autoFocusTargetDistance) < 0.05f
                    && Mathf.Abs(viewTilt - autoFocusTargetViewTilt) < 0.05f);

            if (reachedPosition && reachedAutoZoom)
            {
                transform.position = focusTarget.Value;
                isAutoFocusZooming = false;
                focusTarget = null;
            }
        }

        private void ApplyCameraState()
        {
            viewTilt = Mathf.Clamp(viewTilt, minViewTilt, maxViewTilt);
            targetViewTilt = Mathf.Clamp(targetViewTilt, minViewTilt, maxViewTilt);
            currentDistance = Mathf.Clamp(currentDistance, GetActiveMinDistance(), maxDistance);
            targetDistance = Mathf.Clamp(targetDistance, GetActiveMinDistance(), maxDistance);

            if (controlledCamera != null)
            {
                controlledCamera.orthographic = false;
                controlledCamera.fieldOfView = 38f;
                controlledCamera.nearClipPlane = 0.3f;
                controlledCamera.farClipPlane = 300f;
                controlledCamera.transform.localPosition = new Vector3(framingOffset.x, framingOffset.y, -currentDistance);
                controlledCamera.transform.localRotation = Quaternion.identity;
            }

            if (yawPivot != null)
            {
                yawPivot.localRotation = Quaternion.Euler(0f, currentYaw, 0f);
            }

            if (pitchPivot != null)
            {
                pitchPivot.localRotation = Quaternion.Euler(viewTilt, 0f, 0f);
            }
        }

        private Vector3 ClampRigPosition(Vector3 position)
        {
            position.x = Mathf.Clamp(position.x, minBounds.x, maxBounds.x);
            position.z = Mathf.Clamp(position.z, minBounds.y, maxBounds.y);
            return position;
        }

        private Vector2 ClampFramingOffset(Vector2 offset)
        {
            float distanceBasedMax = Mathf.Max(0.05f, currentDistance * 0.45f);
            float maxX = Mathf.Min(Mathf.Max(0f, maxFramingOffset), distanceBasedMax);
            float maxY = maxX * 0.65f;
            offset.x = Mathf.Clamp(offset.x, -maxX, maxX);
            offset.y = Mathf.Clamp(offset.y, -maxY, maxY);
            return offset;
        }

        private float GetCameraWorldUnitsPerPixel()
        {
            float screenHeight = Mathf.Max(1f, Screen.height);
            float fov = controlledCamera != null ? controlledCamera.fieldOfView : 38f;
            float viewHeight = 2f * currentDistance * Mathf.Tan(fov * 0.5f * Mathf.Deg2Rad);
            return viewHeight / screenHeight;
        }

        private void SetFocusTarget(Vector3 worldPosition, bool zoomClose)
        {
            focusTarget = ClampRigPosition(new Vector3(worldPosition.x, worldPosition.y, worldPosition.z));
            isAutoFocusZooming = zoomClose;

            if (zoomClose)
            {
                autoFocusTargetDistance = Mathf.Clamp(closeFocusDistance, GetActiveMinDistance(), maxDistance);
                autoFocusTargetViewTilt = Mathf.Clamp(closeFocusViewTilt, minViewTilt, maxViewTilt);
                targetDistance = autoFocusTargetDistance;
                targetViewTilt = autoFocusTargetViewTilt;
                viewTiltVelocity = 0f;
            }
        }

        private void SyncFocusAnchorPivot(bool snapToAnchor)
        {
            if (focusAnchor == null)
            {
                return;
            }

            Vector3 focusPoint = ResolveFocusPoint(focusAnchor, out bool usesCharacterPoint);
            activeFocusMinDistance = usesCharacterPoint ? focusedCharacterMinDistance : focusedMinDistance;
            Vector3 clampedFocusPoint = ClampRigPosition(focusPoint);

            if (!snapToAnchor && focusTarget.HasValue)
            {
                focusTarget = clampedFocusPoint;
                return;
            }

            transform.position = clampedFocusPoint;
            focusTarget = null;
            isAutoFocusZooming = false;
        }

        private Vector3 ResolveFocusPoint(Transform target, out bool usesCharacterPoint)
        {
            usesCharacterPoint = false;
            if (target == null)
            {
                return transform.position;
            }

            if (!TryGetRendererBounds(target, out Bounds bounds))
            {
                return target.position;
            }

            Vector3 point = bounds.center;
            if (IsCharacterLikeFocusTarget(target, bounds))
            {
                usesCharacterPoint = true;
                point.y = bounds.min.y + bounds.size.y * Mathf.Clamp01(characterFaceFocusHeight);
            }

            return point;
        }

        private bool TryGetRendererBounds(Transform target, out Bounds bounds)
        {
            bounds = default;
            Renderer[] renderers = target.GetComponentsInChildren<Renderer>(true);
            bool hasBounds = false;
            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer current = renderers[i];
                if (current == null
                    || !current.enabled
                    || !current.gameObject.activeInHierarchy
                    || current.name.EndsWith("_SelectionOutline", System.StringComparison.Ordinal))
                {
                    continue;
                }

                if (!hasBounds)
                {
                    bounds = current.bounds;
                    hasBounds = true;
                }
                else
                {
                    bounds.Encapsulate(current.bounds);
                }
            }

            return hasBounds;
        }

        private bool IsCharacterLikeFocusTarget(Transform target, Bounds bounds)
        {
            if (target.GetComponentInParent<GuildInteractable>() != null)
            {
                return false;
            }

            if (target.GetComponentInChildren<SkinnedMeshRenderer>(true) != null)
            {
                return true;
            }

            CapsuleCollider capsule = target.GetComponent<CapsuleCollider>();
            bool hasCharacterCapsule = capsule != null && capsule.isTrigger;
            bool humanSized = bounds.size.y >= 1f && bounds.size.y <= 3.2f;
            bool slimFootprint = bounds.size.x <= 2.2f && bounds.size.z <= 2.2f;
            bool tallerThanWide = bounds.size.y > bounds.size.x * 1.15f && bounds.size.y > bounds.size.z * 1.15f;
            return humanSized && slimFootprint && (hasCharacterCapsule || tallerThanWide);
        }

        public void ClearFocus()
        {
            ClearFocusTarget();
        }

        private void ClearFocusTarget()
        {
            focusTarget = null;
            ClearFocusAnchor();
        }

        private void ClearFocusAnchor()
        {
            focusAnchor = null;
            activeFocusMinDistance = focusedMinDistance;
            isAutoFocusZooming = false;
        }

        private float GetActiveMinDistance()
        {
            return focusAnchor != null || isAutoFocusZooming ? Mathf.Min(activeFocusMinDistance, minDistance) : minDistance;
        }

#if UNITY_EDITOR
        private void LogViewTiltDebug(float mouseDeltaY)
        {
            if (!logViewTiltDebug || pitchPivot == null)
            {
                return;
            }

            Debug.Log(
                $"GuildCameraController viewTilt={viewTilt:F2}, targetViewTilt={targetViewTilt:F2}, mouseDeltaY={mouseDeltaY:F2}, pitchPivotX={pitchPivot.localEulerAngles.x:F2}",
                this);
        }
#else
        private void LogViewTiltDebug(float mouseDeltaY)
        {
        }
#endif
    }
}

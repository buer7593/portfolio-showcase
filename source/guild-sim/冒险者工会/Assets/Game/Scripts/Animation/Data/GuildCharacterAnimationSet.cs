using UnityEngine;
using UnityEngine.Serialization;

namespace AdventurerGuild.Animation
{
    [CreateAssetMenu(
        fileName = "GuildCharacterAnimationSet",
        menuName = "冒险者工会/动画/会长候选动作配置")]
    public sealed class GuildCharacterAnimationSet : ScriptableObject
    {
        [Header("Candidate")]
        [SerializeField] private string candidateId;
        [SerializeField] private string displayName;
        [SerializeField, TextArea(2, 4)] private string description;
        [SerializeField] private GameObject previewPrefab;

        [Header("Preview Actions")]
        [SerializeField] private AnimationClip showInClip;
        [SerializeField] private AnimationClip idleClip;
        [SerializeField] private AnimationClip waitClip;
        [SerializeField] private AnimationClip photoClip;

        [Header("Framing")]
        [SerializeField] private Vector3 localPosition;
        [SerializeField] private Vector3 localEulerAngles = new Vector3(0f, 180f, 0f);
        [SerializeField] private float localScale = 1f;
        [SerializeField, Range(1f, 1.5f)] private float framingPadding = 1.2f;
        [SerializeField] private Vector2 framingOffset;
        [SerializeField, Range(0.5f, 2f)] private float cameraDistanceMultiplier = 1f;
        [SerializeField] private bool includeAttachmentsInFraming = true;
        [FormerlySerializedAs("cameraTarget")]
        [SerializeField] private Vector3 fallbackCameraTarget = new Vector3(0f, 1.05f, 0f);
        [FormerlySerializedAs("cameraDistance")]
        [SerializeField] private float fallbackCameraDistance = 4.2f;

        public string CandidateId => candidateId;
        public string DisplayName => displayName;
        public string Description => description;
        public GameObject PreviewPrefab => previewPrefab;
        public AnimationClip ShowInClip => showInClip;
        public AnimationClip IdleClip => idleClip;
        public AnimationClip WaitClip => waitClip;
        public AnimationClip PhotoClip => photoClip;
        public Vector3 LocalPosition => localPosition;
        public Vector3 LocalEulerAngles => localEulerAngles;
        public float LocalScale => Mathf.Max(0.01f, localScale);
        public float FramingPadding => Mathf.Clamp(framingPadding, 1f, 1.5f);
        public Vector2 FramingOffset => framingOffset;
        public float CameraDistanceMultiplier => Mathf.Clamp(cameraDistanceMultiplier, 0.5f, 2f);
        public bool IncludeAttachmentsInFraming => includeAttachmentsInFraming;
        public Vector3 FallbackCameraTarget => fallbackCameraTarget;
        public float FallbackCameraDistance => Mathf.Max(0.5f, fallbackCameraDistance);
    }
}

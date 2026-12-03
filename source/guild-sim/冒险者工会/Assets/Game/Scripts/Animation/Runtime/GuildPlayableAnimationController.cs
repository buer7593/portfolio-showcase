using System;
using UnityEngine;
using UnityEngine.Animations;
using UnityEngine.Playables;

namespace AdventurerGuild.Animation
{
    public sealed class GuildPlayableAnimationController : MonoBehaviour
    {
        [SerializeField, Min(0f)] private float defaultFadeDuration = 0.18f;

        private readonly AnimationClipPlayable[] clipPlayables = new AnimationClipPlayable[2];
        private PlayableGraph graph;
        private AnimationMixerPlayable mixer;
        private int activeInput = -1;
        private int fadingFromInput = -1;
        private float fadeDuration;
        private float fadeElapsed;
        private float currentElapsed;
        private bool currentLoops;
        private bool completionRaised;
        private Action completionCallback;

        public bool IsReady => graph.IsValid();
        public bool IsPlayingLoop { get; private set; }

        public void Initialize(Animator animator)
        {
            if (animator == null)
            {
                throw new ArgumentNullException(nameof(animator));
            }

            DisposeGraph();
            animator.applyRootMotion = false;
            animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            animator.runtimeAnimatorController = null;

            graph = PlayableGraph.Create($"{name}.GuildCharacterPreview");
            graph.SetTimeUpdateMode(DirectorUpdateMode.GameTime);
            mixer = AnimationMixerPlayable.Create(graph, 2);

            AnimationPlayableOutput output = AnimationPlayableOutput.Create(graph, "Character", animator);
            output.SetSourcePlayable(mixer);
            graph.Play();
        }

        public void Play(
            AnimationClip clip,
            bool loop,
            Action onComplete = null,
            float fadeSeconds = -1f)
        {
            if (clip == null || !graph.IsValid())
            {
                return;
            }

            int nextInput = activeInput == 0 ? 1 : 0;
            DestroyClipAtInput(nextInput);

            AnimationClipPlayable nextPlayable = AnimationClipPlayable.Create(graph, clip);
            nextPlayable.SetApplyFootIK(false);
            nextPlayable.SetApplyPlayableIK(false);
            nextPlayable.SetTime(0d);
            nextPlayable.SetSpeed(1d);
            clipPlayables[nextInput] = nextPlayable;
            graph.Connect(nextPlayable, 0, mixer, nextInput);

            float requestedFade = fadeSeconds < 0f ? defaultFadeDuration : fadeSeconds;
            fadingFromInput = activeInput;
            activeInput = nextInput;
            fadeDuration = fadingFromInput < 0 ? 0f : Mathf.Max(0f, requestedFade);
            fadeElapsed = 0f;
            currentElapsed = 0f;
            currentLoops = loop;
            IsPlayingLoop = loop;
            completionRaised = false;
            completionCallback = onComplete;

            mixer.SetInputWeight(activeInput, fadeDuration <= 0f ? 1f : 0f);
            if (fadingFromInput >= 0)
            {
                mixer.SetInputWeight(fadingFromInput, 1f);
            }

            if (fadeDuration <= 0f)
            {
                FinishFade();
            }
        }

        private void Update()
        {
            if (!graph.IsValid() || activeInput < 0)
            {
                return;
            }

            float deltaTime = Time.unscaledDeltaTime;
            UpdateFade(deltaTime);
            currentElapsed += deltaTime;

            AnimationClipPlayable activePlayable = clipPlayables[activeInput];
            if (!activePlayable.IsValid())
            {
                return;
            }

            double duration = activePlayable.GetAnimationClip().length;
            if (duration <= 0d)
            {
                return;
            }

            if (currentLoops)
            {
                if (activePlayable.GetTime() >= duration)
                {
                    activePlayable.SetTime(activePlayable.GetTime() % duration);
                }

                return;
            }

            if (!completionRaised && currentElapsed >= duration)
            {
                completionRaised = true;
                IsPlayingLoop = false;
                Action callback = completionCallback;
                completionCallback = null;
                callback?.Invoke();
            }
        }

        private void UpdateFade(float deltaTime)
        {
            if (fadingFromInput < 0)
            {
                return;
            }

            fadeElapsed += deltaTime;
            float progress = fadeDuration <= 0f ? 1f : Mathf.Clamp01(fadeElapsed / fadeDuration);
            mixer.SetInputWeight(activeInput, progress);
            mixer.SetInputWeight(fadingFromInput, 1f - progress);
            if (progress >= 1f)
            {
                FinishFade();
            }
        }

        private void FinishFade()
        {
            if (activeInput >= 0)
            {
                mixer.SetInputWeight(activeInput, 1f);
            }

            if (fadingFromInput >= 0)
            {
                mixer.SetInputWeight(fadingFromInput, 0f);
                DestroyClipAtInput(fadingFromInput);
                fadingFromInput = -1;
            }
        }

        private void DestroyClipAtInput(int input)
        {
            if (input < 0 || !graph.IsValid())
            {
                return;
            }

            AnimationClipPlayable playable = clipPlayables[input];
            if (!playable.IsValid())
            {
                return;
            }

            graph.Disconnect(mixer, input);
            graph.DestroyPlayable(playable);
            clipPlayables[input] = default;
        }

        private void OnDestroy()
        {
            DisposeGraph();
        }

        private void DisposeGraph()
        {
            completionCallback = null;
            activeInput = -1;
            fadingFromInput = -1;
            IsPlayingLoop = false;
            if (graph.IsValid())
            {
                graph.Destroy();
            }

            graph = default;
            mixer = default;
            clipPlayables[0] = default;
            clipPlayables[1] = default;
        }
    }
}

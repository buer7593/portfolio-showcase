using AdventurerGuild.SceneInteraction;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Tasks
{
    public sealed class GuildTaskEntrance : MonoBehaviour, IGuildInteractionHandler
    {
        [SerializeField] private GuildTaskRuntimeController runtimeController;

        public bool TryHandleInteraction(GuildInteractable interactable)
        {
            if (runtimeController == null)
            {
                runtimeController = FindObjectOfType<GuildTaskRuntimeController>();
            }

            if (runtimeController == null)
            {
                Debug.LogWarning("Task entrance could not find GuildTaskRuntimeController.", this);
                return false;
            }

            runtimeController.OpenTaskPanel();
            return true;
        }
    }
}

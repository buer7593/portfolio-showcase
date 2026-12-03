using AdventurerGuild.SceneInteraction;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Settlement
{
    [RequireComponent(typeof(GuildInteractable))]
    public sealed class GuildHallEntrance : MonoBehaviour, IGuildInteractionHandler
    {
        private GuildSettlementRuntimeController runtimeController;

        public void Configure(GuildSettlementRuntimeController controller)
        {
            runtimeController = controller;
        }

        public bool TryHandleInteraction(GuildInteractable interactable)
        {
            if (runtimeController == null)
            {
                runtimeController = FindObjectOfType<GuildSettlementRuntimeController>();
            }

            return runtimeController != null && runtimeController.OpenGuildHall();
        }
    }
}

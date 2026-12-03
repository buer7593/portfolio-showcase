using AdventurerGuild.SceneInteraction;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Settlement
{
    [RequireComponent(typeof(GuildInteractable))]
    public sealed class GuildWorkSite : MonoBehaviour, IGuildInteractionHandler
    {
        private GuildSettlementRuntimeController runtimeController;
        private string siteId;

        public void Configure(GuildSettlementRuntimeController controller, string workSiteId)
        {
            runtimeController = controller;
            siteId = workSiteId;
        }

        public bool TryHandleInteraction(GuildInteractable interactable)
        {
            if (runtimeController == null)
            {
                runtimeController = FindObjectOfType<GuildSettlementRuntimeController>();
            }

            return runtimeController != null && runtimeController.OpenWorkSite(siteId);
        }
    }
}

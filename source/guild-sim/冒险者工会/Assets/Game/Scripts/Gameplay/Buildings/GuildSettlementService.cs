using System;
using AdventurerGuild.Gameplay.Resources;
using UnityEngine;

namespace AdventurerGuild.Gameplay.Settlement
{
    public sealed class GuildSettlementService
    {
        private readonly GuildResourceWallet wallet;
        private float elapsedSeconds;

        public GuildSettlementService(GuildResourceWallet wallet, int guildHallGoldCost)
        {
            this.wallet = wallet ?? throw new ArgumentNullException(nameof(wallet));
            if (guildHallGoldCost <= 0)
            {
                throw new ArgumentOutOfRangeException(nameof(guildHallGoldCost));
            }

            GuildHallGoldCost = guildHallGoldCost;
        }

        public event Action<GuildWorkSiteDefinition> WorkCompleted;

        public GuildWorkSiteDefinition ActiveSite { get; private set; }

        public int GuildHallGoldCost { get; }

        public bool IsWorking => ActiveSite != null;

        public bool IsGuildHallBuilt { get; private set; }

        public float RemainingSeconds => ActiveSite == null
            ? 0f
            : Mathf.Max(0f, ActiveSite.CycleSeconds - elapsedSeconds);

        public float Progress01 => ActiveSite == null
            ? 0f
            : Mathf.Clamp01(elapsedSeconds / ActiveSite.CycleSeconds);

        public bool TryStartWork(GuildWorkSiteDefinition site)
        {
            if (site == null || IsWorking)
            {
                return false;
            }

            ActiveSite = site;
            elapsedSeconds = 0f;
            return true;
        }

        public void Tick(float deltaTime)
        {
            if (deltaTime < 0f)
            {
                throw new ArgumentOutOfRangeException(nameof(deltaTime));
            }

            if (ActiveSite == null || deltaTime == 0f)
            {
                return;
            }

            elapsedSeconds += deltaTime;
            if (elapsedSeconds < ActiveSite.CycleSeconds)
            {
                return;
            }

            GuildWorkSiteDefinition completedSite = ActiveSite;
            ActiveSite = null;
            elapsedSeconds = 0f;
            wallet.Add(completedSite.OutputResource, completedSite.OutputAmount);
            WorkCompleted?.Invoke(completedSite);
        }

        public bool TrySellAll(GuildResourceType resourceType, int saleGoldPerUnit)
        {
            if (saleGoldPerUnit <= 0)
            {
                throw new ArgumentOutOfRangeException(nameof(saleGoldPerUnit));
            }

            int amount = wallet.Get(resourceType);
            if (amount <= 0 || !wallet.TrySpend(resourceType, amount))
            {
                return false;
            }

            wallet.Add(GuildResourceType.Gold, amount * saleGoldPerUnit);
            return true;
        }

        public bool TryBuildGuildHall()
        {
            if (IsGuildHallBuilt || !wallet.TrySpend(GuildResourceType.Gold, GuildHallGoldCost))
            {
                return false;
            }

            IsGuildHallBuilt = true;
            return true;
        }
    }
}

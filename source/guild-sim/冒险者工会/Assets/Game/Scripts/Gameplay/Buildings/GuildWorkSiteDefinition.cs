using System;
using AdventurerGuild.Gameplay.Resources;

namespace AdventurerGuild.Gameplay.Settlement
{
    public sealed class GuildWorkSiteDefinition
    {
        public GuildWorkSiteDefinition(
            string id,
            string displayName,
            GuildResourceType outputResource,
            int outputAmount,
            float cycleSeconds,
            int saleGoldPerUnit)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                throw new ArgumentException("Work site id is required.", nameof(id));
            }

            if (string.IsNullOrWhiteSpace(displayName))
            {
                throw new ArgumentException("Work site name is required.", nameof(displayName));
            }

            if (outputAmount <= 0)
            {
                throw new ArgumentOutOfRangeException(nameof(outputAmount));
            }

            if (cycleSeconds <= 0f)
            {
                throw new ArgumentOutOfRangeException(nameof(cycleSeconds));
            }

            if (saleGoldPerUnit <= 0)
            {
                throw new ArgumentOutOfRangeException(nameof(saleGoldPerUnit));
            }

            Id = id;
            DisplayName = displayName;
            OutputResource = outputResource;
            OutputAmount = outputAmount;
            CycleSeconds = cycleSeconds;
            SaleGoldPerUnit = saleGoldPerUnit;
        }

        public string Id { get; }

        public string DisplayName { get; }

        public GuildResourceType OutputResource { get; }

        public int OutputAmount { get; }

        public float CycleSeconds { get; }

        public int SaleGoldPerUnit { get; }
    }
}

using System;
using System.Collections.Generic;

namespace AdventurerGuild.Gameplay.Resources
{
    public enum GuildResourceType
    {
        Gold,
        Wood,
        Stone,
        Iron,
        Herb
    }

    public sealed class GuildResourceWallet
    {
        private readonly Dictionary<GuildResourceType, int> amounts =
            new Dictionary<GuildResourceType, int>();

        public GuildResourceWallet(int startingGold = 0)
        {
            if (startingGold < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(startingGold));
            }

            amounts[GuildResourceType.Gold] = startingGold;
        }

        public event Action<GuildResourceType, int> Changed;

        public int Gold => Get(GuildResourceType.Gold);

        public int Get(GuildResourceType resourceType)
        {
            return amounts.TryGetValue(resourceType, out int amount) ? amount : 0;
        }

        public void Add(GuildResourceType resourceType, int amount)
        {
            if (amount < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(amount));
            }

            if (amount == 0)
            {
                return;
            }

            int nextAmount = Get(resourceType) + amount;
            amounts[resourceType] = nextAmount;
            Changed?.Invoke(resourceType, nextAmount);
        }

        public bool TrySpend(GuildResourceType resourceType, int amount)
        {
            if (amount < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(amount));
            }

            int currentAmount = Get(resourceType);
            if (currentAmount < amount)
            {
                return false;
            }

            int nextAmount = currentAmount - amount;
            amounts[resourceType] = nextAmount;
            Changed?.Invoke(resourceType, nextAmount);
            return true;
        }
    }
}

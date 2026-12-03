using System;

namespace AdventurerGuild.Gameplay.Tasks
{
    public sealed class GuildTaskDefinition
    {
        public GuildTaskDefinition(
            string id,
            string displayName,
            string description,
            float durationSeconds,
            int goldReward,
            float successRate)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                throw new ArgumentException("Task id is required.", nameof(id));
            }

            if (string.IsNullOrWhiteSpace(displayName))
            {
                throw new ArgumentException("Task display name is required.", nameof(displayName));
            }

            if (durationSeconds <= 0f)
            {
                throw new ArgumentOutOfRangeException(nameof(durationSeconds));
            }

            if (goldReward < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(goldReward));
            }

            if (successRate < 0f || successRate > 1f)
            {
                throw new ArgumentOutOfRangeException(nameof(successRate));
            }

            Id = id;
            DisplayName = displayName;
            Description = description ?? string.Empty;
            DurationSeconds = durationSeconds;
            GoldReward = goldReward;
            SuccessRate = successRate;
        }

        public string Id { get; }

        public string DisplayName { get; }

        public string Description { get; }

        public float DurationSeconds { get; }

        public int GoldReward { get; }

        public float SuccessRate { get; }
    }
}

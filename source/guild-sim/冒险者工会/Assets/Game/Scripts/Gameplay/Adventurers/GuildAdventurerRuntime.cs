using System;

namespace AdventurerGuild.Gameplay.Adventurers
{
    public enum GuildAdventurerStatus
    {
        Available,
        OnTask
    }

    public sealed class GuildAdventurerRuntime
    {
        public GuildAdventurerRuntime(string id, string displayName)
        {
            if (string.IsNullOrWhiteSpace(id))
            {
                throw new ArgumentException("Adventurer id is required.", nameof(id));
            }

            if (string.IsNullOrWhiteSpace(displayName))
            {
                throw new ArgumentException("Adventurer display name is required.", nameof(displayName));
            }

            Id = id;
            DisplayName = displayName;
            Status = GuildAdventurerStatus.Available;
        }

        public string Id { get; }

        public string DisplayName { get; }

        public GuildAdventurerStatus Status { get; private set; }

        public string ActiveTaskId { get; private set; }

        internal bool TryAssignTask(string taskId)
        {
            if (Status != GuildAdventurerStatus.Available || string.IsNullOrWhiteSpace(taskId))
            {
                return false;
            }

            ActiveTaskId = taskId;
            Status = GuildAdventurerStatus.OnTask;
            return true;
        }

        internal void ReturnFromTask()
        {
            ActiveTaskId = null;
            Status = GuildAdventurerStatus.Available;
        }
    }
}

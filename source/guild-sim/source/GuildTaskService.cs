using System;
using AdventurerGuild.Gameplay.Adventurers;
using AdventurerGuild.Gameplay.Resources;

namespace AdventurerGuild.Gameplay.Tasks
{
    public sealed class GuildTaskService
    {
        private readonly GuildResourceWallet wallet;
        private float remainingSeconds;

        public GuildTaskService(GuildResourceWallet wallet)
        {
            this.wallet = wallet ?? throw new ArgumentNullException(nameof(wallet));
        }

        public event Action StateChanged;

        public event Action<GuildTaskDefinition, GuildAdventurerRuntime> TaskCompleted;

        public GuildTaskDefinition ActiveTask { get; private set; }

        public GuildAdventurerRuntime ActiveAdventurer { get; private set; }

        public bool IsRunning => ActiveTask != null;

        public float RemainingSeconds => remainingSeconds;

        public float Progress01 => ActiveTask == null
            ? 0f
            : 1f - remainingSeconds / ActiveTask.DurationSeconds;

        public int CompletionCount { get; private set; }

        public string LastCompletedTaskId { get; private set; }

        public int LastGoldReward { get; private set; }

        public bool TryStart(GuildTaskDefinition task, GuildAdventurerRuntime adventurer)
        {
            if (task == null || adventurer == null || IsRunning)
            {
                return false;
            }

            if (!adventurer.TryAssignTask(task.Id))
            {
                return false;
            }

            ActiveTask = task;
            ActiveAdventurer = adventurer;
            remainingSeconds = task.DurationSeconds;
            LastCompletedTaskId = null;
            LastGoldReward = 0;
            StateChanged?.Invoke();
            return true;
        }

        public void Tick(float deltaSeconds)
        {
            if (!IsRunning || deltaSeconds <= 0f)
            {
                return;
            }

            remainingSeconds = Math.Max(0f, remainingSeconds - deltaSeconds);
            if (remainingSeconds > 0f)
            {
                StateChanged?.Invoke();
                return;
            }

            CompleteActiveTask();
        }

        private void CompleteActiveTask()
        {
            GuildTaskDefinition completedTask = ActiveTask;
            GuildAdventurerRuntime completedAdventurer = ActiveAdventurer;

            wallet.Add(GuildResourceType.Gold, completedTask.GoldReward);
            completedAdventurer.ReturnFromTask();
            CompletionCount++;
            LastCompletedTaskId = completedTask.Id;
            LastGoldReward = completedTask.GoldReward;
            ActiveTask = null;
            ActiveAdventurer = null;
            remainingSeconds = 0f;

            StateChanged?.Invoke();
            TaskCompleted?.Invoke(completedTask, completedAdventurer);
        }
    }
}

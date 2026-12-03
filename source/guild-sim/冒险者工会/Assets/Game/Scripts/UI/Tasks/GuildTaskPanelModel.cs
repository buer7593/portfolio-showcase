namespace AdventurerGuild.UI.Tasks
{
    public sealed class GuildTaskPanelModel
    {
        public GuildTaskPanelModel(
            string title,
            string description,
            string adventurerName,
            string adventurerStatus,
            int goldReward,
            float remainingSeconds,
            float progress01,
            bool isAdventurerSelected,
            bool canSelectAdventurer,
            bool canDispatch,
            string feedback)
        {
            Title = title;
            Description = description;
            AdventurerName = adventurerName;
            AdventurerStatus = adventurerStatus;
            GoldReward = goldReward;
            RemainingSeconds = remainingSeconds;
            Progress01 = progress01;
            IsAdventurerSelected = isAdventurerSelected;
            CanSelectAdventurer = canSelectAdventurer;
            CanDispatch = canDispatch;
            Feedback = feedback;
        }

        public string Title { get; }

        public string Description { get; }

        public string AdventurerName { get; }

        public string AdventurerStatus { get; }

        public int GoldReward { get; }

        public float RemainingSeconds { get; }

        public float Progress01 { get; }

        public bool IsAdventurerSelected { get; }

        public bool CanSelectAdventurer { get; }

        public bool CanDispatch { get; }

        public string Feedback { get; }
    }
}

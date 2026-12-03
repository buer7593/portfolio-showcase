using System;

namespace AdventurerGuild.SaveSystem
{
    public enum GuildGameLaunchMode
    {
        None,
        NewGame,
        Continue
    }

    public static class GuildSaveSession
    {
        public static GuildGameLaunchMode LaunchMode { get; private set; }

        public static int ActiveSlotIndex { get; private set; }

        public static GuildSaveData LoadedSave { get; private set; }

        public static void PrepareNewGame(int slotIndex)
        {
            ValidateSlotIndex(slotIndex);
            LaunchMode = GuildGameLaunchMode.NewGame;
            ActiveSlotIndex = slotIndex;
            LoadedSave = null;
        }

        public static void PrepareContinue(int slotIndex, GuildSaveData saveData)
        {
            ValidatePreparedSave(slotIndex, saveData);

            LaunchMode = GuildGameLaunchMode.Continue;
            ActiveSlotIndex = slotIndex;
            LoadedSave = saveData;
        }

        public static void CompleteNewGame(int slotIndex, GuildSaveData saveData)
        {
            ValidatePreparedSave(slotIndex, saveData);
            LaunchMode = GuildGameLaunchMode.NewGame;
            ActiveSlotIndex = slotIndex;
            LoadedSave = saveData;
        }

        public static void Reset()
        {
            LaunchMode = GuildGameLaunchMode.None;
            ActiveSlotIndex = 0;
            LoadedSave = null;
        }

        private static void ValidateSlotIndex(int slotIndex)
        {
            if (slotIndex < 1 || slotIndex > GuildSaveSlotService.SlotCount)
            {
                throw new ArgumentOutOfRangeException(nameof(slotIndex));
            }
        }

        private static void ValidatePreparedSave(int slotIndex, GuildSaveData saveData)
        {
            ValidateSlotIndex(slotIndex);
            if (saveData == null)
            {
                throw new ArgumentNullException(nameof(saveData));
            }

            if (saveData.SlotIndex != slotIndex)
            {
                throw new ArgumentException("Save data does not belong to the selected slot.", nameof(saveData));
            }
        }
    }
}

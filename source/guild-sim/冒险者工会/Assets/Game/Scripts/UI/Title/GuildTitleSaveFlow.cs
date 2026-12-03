using System;
using AdventurerGuild.SaveSystem;

namespace AdventurerGuild.UI.Title
{
    public static class GuildTitleSaveFlow
    {
        public static bool ShouldShowContinueButton(GuildSaveSlotSummary[] slots)
        {
            return FindLatestPlayableSlot(slots) > 0;
        }

        public static int FindLatestPlayableSlot(GuildSaveSlotSummary[] slots)
        {
            if (slots == null)
            {
                throw new ArgumentNullException(nameof(slots));
            }

            int latestSlotIndex = 0;
            long latestUpdatedUtcTicks = long.MinValue;
            foreach (GuildSaveSlotSummary slot in slots)
            {
                if (slot == null || !slot.HasSave)
                {
                    continue;
                }

                if (slot.UpdatedUtcTicks > latestUpdatedUtcTicks)
                {
                    latestUpdatedUtcTicks = slot.UpdatedUtcTicks;
                    latestSlotIndex = slot.SlotIndex;
                }
            }

            return latestSlotIndex;
        }
    }
}

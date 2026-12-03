namespace AdventurerGuild.SaveSystem
{
    public sealed class GuildSaveSlotSummary
    {
        public GuildSaveSlotSummary(int slotIndex, GuildSaveLoadResult loadResult)
        {
            SlotIndex = slotIndex;
            Status = loadResult.Status;

            GuildSaveData data = loadResult.Data;
            HasSave = data != null
                && (Status == GuildSaveLoadStatus.Loaded
                    || Status == GuildSaveLoadStatus.RecoveredFromBackup);
            GuildName = data?.GuildName;
            MasterName = data?.MasterName;
            MapId = data?.MapId;
            UpdatedUtcTicks = data?.UpdatedUtcTicks ?? 0;
        }

        public int SlotIndex { get; }

        public bool HasSave { get; }

        public GuildSaveLoadStatus Status { get; }

        public string GuildName { get; }

        public string MasterName { get; }

        public string MapId { get; }

        public long UpdatedUtcTicks { get; }
    }
}

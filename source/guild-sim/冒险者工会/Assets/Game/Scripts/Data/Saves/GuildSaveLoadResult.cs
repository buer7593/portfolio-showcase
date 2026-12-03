namespace AdventurerGuild.SaveSystem
{
    public enum GuildSaveLoadStatus
    {
        Missing,
        Loaded,
        RecoveredFromBackup,
        Corrupt,
        UnsupportedVersion
    }

    public sealed class GuildSaveLoadResult
    {
        public GuildSaveLoadResult(GuildSaveLoadStatus status, GuildSaveData data = null)
        {
            Status = status;
            Data = data;
        }

        public GuildSaveLoadStatus Status { get; }

        public GuildSaveData Data { get; }
    }
}

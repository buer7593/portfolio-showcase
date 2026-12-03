using System;
using UnityEngine;

namespace AdventurerGuild.SaveSystem
{
    [Serializable]
    public sealed class GuildSaveData
    {
        public const int CurrentSchemaVersion = 1;

        [SerializeField] private int schemaVersion;
        [SerializeField] private string saveId;
        [SerializeField] private int slotIndex;
        [SerializeField] private long createdUtcTicks;
        [SerializeField] private long updatedUtcTicks;
        [SerializeField] private string guildName;
        [SerializeField] private string masterName;
        [SerializeField] private string mapId;
        [SerializeField] private string masterPresetId;
        [SerializeField] private string masterCandidateId;

        public int SchemaVersion => schemaVersion;
        public string SaveId => saveId;
        public int SlotIndex => slotIndex;
        public long CreatedUtcTicks => createdUtcTicks;
        public long UpdatedUtcTicks => updatedUtcTicks;
        public string GuildName => guildName;
        public string MasterName => masterName;
        public string MapId => mapId;
        public string MasterPresetId => string.IsNullOrWhiteSpace(masterPresetId)
            ? MasterCandidateId
            : masterPresetId;
        public string MasterCandidateId
        {
            get
            {
                if (!string.IsNullOrWhiteSpace(masterCandidateId))
                {
                    return masterCandidateId;
                }

                return masterPresetId == "aladdin"
                    || masterPresetId == "alice"
                    || masterPresetId == "ariel"
                    || masterPresetId == "anna-skin01"
                    ? masterPresetId
                    : "anna";
            }
        }

        public static GuildSaveData CreateNew(string guildName, string masterName, string mapId)
        {
            return CreateNew(guildName, masterName, mapId, "anna");
        }

        public static GuildSaveData CreateNew(
            string guildName,
            string masterName,
            string mapId,
            string masterCandidateId)
        {
            if (string.IsNullOrWhiteSpace(guildName))
            {
                throw new ArgumentException("Guild name is required.", nameof(guildName));
            }

            if (string.IsNullOrWhiteSpace(masterName))
            {
                throw new ArgumentException("Guild master name is required.", nameof(masterName));
            }

            if (string.IsNullOrWhiteSpace(mapId))
            {
                throw new ArgumentException("Map id is required.", nameof(mapId));
            }

            if (string.IsNullOrWhiteSpace(masterCandidateId))
            {
                throw new ArgumentException("Guild master candidate id is required.", nameof(masterCandidateId));
            }

            long now = DateTime.UtcNow.Ticks;
            return new GuildSaveData
            {
                schemaVersion = CurrentSchemaVersion,
                saveId = Guid.NewGuid().ToString("N"),
                createdUtcTicks = now,
                updatedUtcTicks = now,
                guildName = guildName,
                masterName = masterName,
                mapId = mapId,
                masterPresetId = masterCandidateId,
                masterCandidateId = masterCandidateId
            };
        }

        internal void PrepareForSave(int targetSlotIndex, long nowUtcTicks)
        {
            schemaVersion = CurrentSchemaVersion;
            slotIndex = targetSlotIndex;
            updatedUtcTicks = Math.Max(createdUtcTicks, nowUtcTicks);
        }

        internal bool IsValidForSlot(int expectedSlotIndex)
        {
            return schemaVersion == CurrentSchemaVersion
                && slotIndex == expectedSlotIndex
                && !string.IsNullOrWhiteSpace(saveId)
                && createdUtcTicks > 0
                && updatedUtcTicks >= createdUtcTicks
                && !string.IsNullOrWhiteSpace(guildName)
                && !string.IsNullOrWhiteSpace(masterName)
                && !string.IsNullOrWhiteSpace(mapId);
        }
    }
}

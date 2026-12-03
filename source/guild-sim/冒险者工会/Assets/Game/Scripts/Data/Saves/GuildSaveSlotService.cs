using System;
using System.IO;
using System.Text;
using UnityEngine;

namespace AdventurerGuild.SaveSystem
{
    public sealed class GuildSaveSlotService
    {
        public const int SlotCount = 3;
        public const string DefaultFolderName = "Saves";

        private readonly string saveRoot;

        public GuildSaveSlotService(string saveRoot)
        {
            if (string.IsNullOrWhiteSpace(saveRoot))
            {
                throw new ArgumentException("Save root is required.", nameof(saveRoot));
            }

            this.saveRoot = saveRoot;
        }

        public string SaveRoot => saveRoot;

        public static GuildSaveSlotService CreateDefault()
        {
            return new GuildSaveSlotService(
                Path.Combine(Application.persistentDataPath, DefaultFolderName));
        }

        public GuildSaveSlotSummary[] ListSlots()
        {
            var slots = new GuildSaveSlotSummary[SlotCount];
            for (int index = 0; index < slots.Length; index++)
            {
                int slotIndex = index + 1;
                slots[index] = new GuildSaveSlotSummary(slotIndex, Load(slotIndex));
            }

            return slots;
        }

        public void Save(int slotIndex, GuildSaveData data)
        {
            ValidateSlotIndex(slotIndex);
            if (data == null)
            {
                throw new ArgumentNullException(nameof(data));
            }

            Directory.CreateDirectory(saveRoot);
            data.PrepareForSave(slotIndex, DateTime.UtcNow.Ticks);

            string primaryPath = GetPrimaryPath(slotIndex);
            string temporaryPath = GetTemporaryPath(slotIndex);
            string json = JsonUtility.ToJson(data, true);

            try
            {
                File.WriteAllText(temporaryPath, json, new UTF8Encoding(false));
                if (File.Exists(primaryPath))
                {
                    ReplacePrimaryWithTemporary(
                        temporaryPath,
                        primaryPath,
                        GetBackupPath(slotIndex));
                }
                else
                {
                    File.Move(temporaryPath, primaryPath);
                }
            }
            finally
            {
                if (File.Exists(temporaryPath))
                {
                    File.Delete(temporaryPath);
                }
            }
        }

        public GuildSaveLoadResult Load(int slotIndex)
        {
            ValidateSlotIndex(slotIndex);
            string primaryPath = GetPrimaryPath(slotIndex);
            GuildSaveLoadResult primaryResult = ReadSaveFile(primaryPath, slotIndex);
            if (primaryResult.Status == GuildSaveLoadStatus.Loaded)
            {
                return primaryResult;
            }

            if (primaryResult.Status == GuildSaveLoadStatus.UnsupportedVersion)
            {
                return primaryResult;
            }

            string backupPath = GetBackupPath(slotIndex);
            GuildSaveLoadResult backupResult = ReadSaveFile(backupPath, slotIndex);
            if (backupResult.Status == GuildSaveLoadStatus.Loaded)
            {
                RestorePrimaryFromBackup(backupPath, primaryPath, GetTemporaryPath(slotIndex));
                return new GuildSaveLoadResult(
                    GuildSaveLoadStatus.RecoveredFromBackup,
                    backupResult.Data);
            }

            if (primaryResult.Status == GuildSaveLoadStatus.UnsupportedVersion
                || backupResult.Status == GuildSaveLoadStatus.UnsupportedVersion)
            {
                return new GuildSaveLoadResult(GuildSaveLoadStatus.UnsupportedVersion);
            }

            return primaryResult.Status == GuildSaveLoadStatus.Missing
                   && backupResult.Status == GuildSaveLoadStatus.Missing
                ? new GuildSaveLoadResult(GuildSaveLoadStatus.Missing)
                : new GuildSaveLoadResult(GuildSaveLoadStatus.Corrupt);
        }

        public void Delete(int slotIndex)
        {
            ValidateSlotIndex(slotIndex);
            DeleteIfExists(GetPrimaryPath(slotIndex));
            DeleteIfExists(GetBackupPath(slotIndex));
            DeleteIfExists(GetTemporaryPath(slotIndex));
        }

        private string GetPrimaryPath(int slotIndex)
        {
            return Path.Combine(saveRoot, $"slot-{slotIndex}.json");
        }

        private string GetTemporaryPath(int slotIndex)
        {
            return GetPrimaryPath(slotIndex) + ".tmp";
        }

        private string GetBackupPath(int slotIndex)
        {
            return GetPrimaryPath(slotIndex) + ".bak";
        }

        private static GuildSaveLoadResult ReadSaveFile(string path, int slotIndex)
        {
            if (!File.Exists(path))
            {
                return new GuildSaveLoadResult(GuildSaveLoadStatus.Missing);
            }

            try
            {
                string json = File.ReadAllText(path, Encoding.UTF8);
                GuildSaveData data = JsonUtility.FromJson<GuildSaveData>(json);
                if (data == null)
                {
                    return new GuildSaveLoadResult(GuildSaveLoadStatus.Corrupt);
                }

                if (data.SchemaVersion != GuildSaveData.CurrentSchemaVersion)
                {
                    return new GuildSaveLoadResult(GuildSaveLoadStatus.UnsupportedVersion);
                }

                return data.IsValidForSlot(slotIndex)
                    ? new GuildSaveLoadResult(GuildSaveLoadStatus.Loaded, data)
                    : new GuildSaveLoadResult(GuildSaveLoadStatus.Corrupt);
            }
            catch (Exception exception) when (exception is IOException
                                              || exception is UnauthorizedAccessException
                                              || exception is ArgumentException)
            {
                return new GuildSaveLoadResult(GuildSaveLoadStatus.Corrupt);
            }
        }

        private static void ReplacePrimaryWithTemporary(
            string temporaryPath,
            string primaryPath,
            string backupPath)
        {
            if (File.Exists(backupPath))
            {
                File.Delete(backupPath);
            }

            File.Move(primaryPath, backupPath);
            File.Move(temporaryPath, primaryPath);
        }

        private static void RestorePrimaryFromBackup(
            string backupPath,
            string primaryPath,
            string temporaryPath)
        {
            try
            {
                File.Copy(backupPath, temporaryPath, true);
                if (File.Exists(primaryPath))
                {
                    File.Delete(primaryPath);
                }

                File.Move(temporaryPath, primaryPath);
            }
            finally
            {
                if (File.Exists(temporaryPath))
                {
                    File.Delete(temporaryPath);
                }
            }
        }

        private static void DeleteIfExists(string path)
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }

        private static void ValidateSlotIndex(int slotIndex)
        {
            if (slotIndex < 1 || slotIndex > SlotCount)
            {
                throw new ArgumentOutOfRangeException(nameof(slotIndex));
            }
        }
    }
}

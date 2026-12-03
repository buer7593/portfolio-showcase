using System;
using System.IO;
using System.Linq;
using AdventurerGuild.SaveSystem;
using NUnit.Framework;
using UnityEngine;

namespace AdventurerGuild.EditorTests
{
    public sealed class GuildSaveSlotServiceTests
    {
        private string saveRoot;

        [SetUp]
        public void SetUp()
        {
            saveRoot = Path.Combine(
                Path.GetTempPath(),
                "AdventurerGuild.Tests",
                Guid.NewGuid().ToString("N"));
        }

        [TearDown]
        public void TearDown()
        {
            if (Directory.Exists(saveRoot))
            {
                Directory.Delete(saveRoot, true);
            }
        }

        [Test]
        public void ListSlots_ReturnsThreeEmptySlots()
        {
            var service = new GuildSaveSlotService(saveRoot);

            GuildSaveSlotSummary[] slots = service.ListSlots();

            Assert.That(slots, Has.Length.EqualTo(3));
            Assert.That(slots.Select(slot => slot.SlotIndex), Is.EqualTo(new[] { 1, 2, 3 }));
            Assert.That(slots.All(slot => !slot.HasSave), Is.True);
        }

        [Test]
        public void SaveAndLoad_RoundTripsUnicodeProfile()
        {
            var service = new GuildSaveSlotService(saveRoot);
            GuildSaveData saveData = GuildSaveData.CreateNew(
                "晨星公会",
                "艾拉",
                "fertile-plains");

            service.Save(2, saveData);
            GuildSaveLoadResult result = service.Load(2);

            Assert.That(result.Status, Is.EqualTo(GuildSaveLoadStatus.Loaded));
            Assert.That(result.Data, Is.Not.Null);
            Assert.That(result.Data.SchemaVersion, Is.EqualTo(GuildSaveData.CurrentSchemaVersion));
            Assert.That(result.Data.SlotIndex, Is.EqualTo(2));
            Assert.That(result.Data.GuildName, Is.EqualTo("晨星公会"));
            Assert.That(result.Data.MasterName, Is.EqualTo("艾拉"));
            Assert.That(result.Data.MapId, Is.EqualTo("fertile-plains"));
            Assert.That(result.Data.SaveId, Is.Not.Empty);
            Assert.That(result.Data.CreatedUtcTicks, Is.GreaterThan(0));
            Assert.That(result.Data.UpdatedUtcTicks, Is.GreaterThanOrEqualTo(result.Data.CreatedUtcTicks));
        }

        [Test]
        public void SaveAndLoad_RoundTripsMasterAppearancePreset()
        {
            var service = new GuildSaveSlotService(saveRoot);
            GuildSaveData saveData = GuildSaveData.CreateNew(
                "晨星公会",
                "艾拉",
                "fertile-plains",
                "scholar");

            service.Save(1, saveData);
            GuildSaveLoadResult result = service.Load(1);

            Assert.That(result.Data.MasterPresetId, Is.EqualTo("scholar"));
        }

        [Test]
        public void SaveAndLoad_RoundTripsGuildMasterCandidate()
        {
            var service = new GuildSaveSlotService(saveRoot);
            GuildSaveData saveData = GuildSaveData.CreateNew(
                "晨星公会",
                "艾拉",
                "fertile-plains",
                "alice");

            service.Save(1, saveData);
            GuildSaveLoadResult result = service.Load(1);

            Assert.That(result.Data.MasterCandidateId, Is.EqualTo("alice"));
        }

        [Test]
        public void Load_RecoversPreviousSaveWhenPrimaryIsCorrupt()
        {
            var service = new GuildSaveSlotService(saveRoot);
            GuildSaveData previousSave = GuildSaveData.CreateNew(
                "旧日公会",
                "初代会长",
                "fertile-plains");
            GuildSaveData currentSave = GuildSaveData.CreateNew(
                "新生公会",
                "新任会长",
                "mining-foothills");

            service.Save(1, previousSave);
            service.Save(1, currentSave);
            File.WriteAllText(Path.Combine(saveRoot, "slot-1.json"), "{broken json");

            GuildSaveLoadResult recovered = service.Load(1);
            GuildSaveLoadResult repaired = service.Load(1);

            Assert.That(recovered.Status, Is.EqualTo(GuildSaveLoadStatus.RecoveredFromBackup));
            Assert.That(recovered.Data.GuildName, Is.EqualTo("旧日公会"));
            Assert.That(repaired.Status, Is.EqualTo(GuildSaveLoadStatus.Loaded));
            Assert.That(repaired.Data.GuildName, Is.EqualTo("旧日公会"));
        }

        [Test]
        public void Delete_RemovesPrimaryBackupAndTemporaryFiles()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(3, GuildSaveData.CreateNew("第一公会", "会长一", "forest-valley"));
            service.Save(3, GuildSaveData.CreateNew("第二公会", "会长二", "forest-valley"));
            File.WriteAllText(Path.Combine(saveRoot, "slot-3.json.tmp"), "stale");

            service.Delete(3);

            Assert.That(File.Exists(Path.Combine(saveRoot, "slot-3.json")), Is.False);
            Assert.That(File.Exists(Path.Combine(saveRoot, "slot-3.json.bak")), Is.False);
            Assert.That(File.Exists(Path.Combine(saveRoot, "slot-3.json.tmp")), Is.False);
            Assert.That(service.Load(3).Status, Is.EqualTo(GuildSaveLoadStatus.Missing));
            Assert.That(service.ListSlots()[2].HasSave, Is.False);
        }

        [Test]
        public void ListSlots_ExposesSavedProfileMetadata()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(2, GuildSaveData.CreateNew("远望公会", "莉亚", "forest-valley"));

            GuildSaveSlotSummary summary = service.ListSlots()[1];

            Assert.That(summary.HasSave, Is.True);
            Assert.That(summary.Status, Is.EqualTo(GuildSaveLoadStatus.Loaded));
            Assert.That(summary.GuildName, Is.EqualTo("远望公会"));
            Assert.That(summary.MasterName, Is.EqualTo("莉亚"));
            Assert.That(summary.MapId, Is.EqualTo("forest-valley"));
            Assert.That(summary.UpdatedUtcTicks, Is.GreaterThan(0));
        }

        [Test]
        public void CreateDefault_UsesUnityPersistentDataPath()
        {
            GuildSaveSlotService service = GuildSaveSlotService.CreateDefault();

            Assert.That(
                service.SaveRoot,
                Is.EqualTo(Path.Combine(Application.persistentDataPath, "Saves")));
        }

        [Test]
        public void Load_ReturnsCorruptWhenPrimaryAndBackupAreInvalid()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(1, GuildSaveData.CreateNew("旧档", "旧会长", "fertile-plains"));
            service.Save(1, GuildSaveData.CreateNew("新档", "新会长", "mining-foothills"));
            File.WriteAllText(Path.Combine(saveRoot, "slot-1.json"), "broken-primary");
            File.WriteAllText(Path.Combine(saveRoot, "slot-1.json.bak"), "broken-backup");

            GuildSaveLoadResult result = service.Load(1);

            Assert.That(result.Status, Is.EqualTo(GuildSaveLoadStatus.Corrupt));
            Assert.That(result.Data, Is.Null);
        }

        [Test]
        public void Load_ReturnsUnsupportedVersionForFutureSchema()
        {
            Directory.CreateDirectory(saveRoot);
            File.WriteAllText(
                Path.Combine(saveRoot, "slot-2.json"),
                "{\"schemaVersion\":99,\"saveId\":\"future\",\"slotIndex\":2,"
                + "\"createdUtcTicks\":1,\"updatedUtcTicks\":1,\"guildName\":\"未来公会\","
                + "\"masterName\":\"未来会长\",\"mapId\":\"future-map\"}");
            var service = new GuildSaveSlotService(saveRoot);

            GuildSaveLoadResult result = service.Load(2);

            Assert.That(result.Status, Is.EqualTo(GuildSaveLoadStatus.UnsupportedVersion));
            Assert.That(result.Data, Is.Null);
        }

        [Test]
        public void Load_DoesNotDowngradeFuturePrimaryToOlderBackup()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(2, GuildSaveData.CreateNew("旧版公会", "旧版会长", "fertile-plains"));
            service.Save(2, GuildSaveData.CreateNew("当前公会", "当前会长", "forest-valley"));
            const string futureJson =
                "{\"schemaVersion\":99,\"saveId\":\"future\",\"slotIndex\":2,"
                + "\"createdUtcTicks\":1,\"updatedUtcTicks\":1,\"guildName\":\"未来公会\","
                + "\"masterName\":\"未来会长\",\"mapId\":\"future-map\"}";
            string primaryPath = Path.Combine(saveRoot, "slot-2.json");
            File.WriteAllText(primaryPath, futureJson);

            GuildSaveLoadResult result = service.Load(2);

            Assert.That(result.Status, Is.EqualTo(GuildSaveLoadStatus.UnsupportedVersion));
            Assert.That(File.ReadAllText(primaryPath), Is.EqualTo(futureJson));
        }

        [TestCase(0)]
        [TestCase(4)]
        public void SlotOperations_RejectOutOfRangeIndices(int slotIndex)
        {
            var service = new GuildSaveSlotService(saveRoot);
            GuildSaveData saveData = GuildSaveData.CreateNew("测试公会", "测试会长", "test-map");

            Assert.Throws<ArgumentOutOfRangeException>(() => service.Save(slotIndex, saveData));
            Assert.Throws<ArgumentOutOfRangeException>(() => service.Load(slotIndex));
            Assert.Throws<ArgumentOutOfRangeException>(() => service.Delete(slotIndex));
        }
    }
}

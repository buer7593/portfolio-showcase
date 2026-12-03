using System;
using System.IO;
using System.Threading;
using AdventurerGuild.SaveSystem;
using AdventurerGuild.UI.Title;
using NUnit.Framework;

namespace AdventurerGuild.EditorTests
{
    public sealed class GuildTitleSaveFlowTests
    {
        private string saveRoot;

        [SetUp]
        public void SetUp()
        {
            saveRoot = Path.Combine(
                Path.GetTempPath(),
                "AdventurerGuild.TitleFlow.Tests",
                Guid.NewGuid().ToString("N"));
            GuildSaveSession.Reset();
        }

        [TearDown]
        public void TearDown()
        {
            GuildSaveSession.Reset();
            if (Directory.Exists(saveRoot))
            {
                Directory.Delete(saveRoot, true);
            }
        }

        [Test]
        public void FindLatestPlayableSlot_ReturnsZeroWhenAllSlotsAreEmpty()
        {
            var service = new GuildSaveSlotService(saveRoot);

            int slotIndex = GuildTitleSaveFlow.FindLatestPlayableSlot(service.ListSlots());

            Assert.That(slotIndex, Is.Zero);
        }

        [Test]
        public void FindLatestPlayableSlot_SelectsMostRecentlyUpdatedSave()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(1, GuildSaveData.CreateNew("晨星公会", "艾拉", "fertile-plains"));
            Thread.Sleep(2);
            service.Save(3, GuildSaveData.CreateNew("远望公会", "莉亚", "forest-valley"));

            int slotIndex = GuildTitleSaveFlow.FindLatestPlayableSlot(service.ListSlots());

            Assert.That(slotIndex, Is.EqualTo(3));
        }

        [Test]
        public void ShouldShowContinueButton_IsFalseWithoutPlayableSave()
        {
            var service = new GuildSaveSlotService(saveRoot);

            bool shouldShow = GuildTitleSaveFlow.ShouldShowContinueButton(service.ListSlots());

            Assert.That(shouldShow, Is.False);
        }

        [Test]
        public void ShouldShowContinueButton_IsTrueWithPlayableSave()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(2, GuildSaveData.CreateNew("晨星公会", "艾拉", "fertile-plains"));

            bool shouldShow = GuildTitleSaveFlow.ShouldShowContinueButton(service.ListSlots());

            Assert.That(shouldShow, Is.True);
        }

        [Test]
        public void PrepareNewGame_StoresPendingSlotWithoutLoadedSave()
        {
            GuildSaveSession.PrepareNewGame(2);

            Assert.That(GuildSaveSession.LaunchMode, Is.EqualTo(GuildGameLaunchMode.NewGame));
            Assert.That(GuildSaveSession.ActiveSlotIndex, Is.EqualTo(2));
            Assert.That(GuildSaveSession.LoadedSave, Is.Null);
        }

        [Test]
        public void PrepareContinue_StoresLoadedSaveAndSlot()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(1, GuildSaveData.CreateNew("星火公会", "安娜", "fertile-plains"));
            GuildSaveData loadedSave = service.Load(1).Data;

            GuildSaveSession.PrepareContinue(1, loadedSave);

            Assert.That(GuildSaveSession.LaunchMode, Is.EqualTo(GuildGameLaunchMode.Continue));
            Assert.That(GuildSaveSession.ActiveSlotIndex, Is.EqualTo(1));
            Assert.That(GuildSaveSession.LoadedSave, Is.SameAs(loadedSave));
        }

        [Test]
        public void CompleteNewGame_KeepsNewGameModeAndStoresLoadedSave()
        {
            var service = new GuildSaveSlotService(saveRoot);
            service.Save(3, GuildSaveData.CreateNew("星火公会", "安娜", "forest-valley"));
            GuildSaveData loadedSave = service.Load(3).Data;

            GuildSaveSession.CompleteNewGame(3, loadedSave);

            Assert.That(GuildSaveSession.LaunchMode, Is.EqualTo(GuildGameLaunchMode.NewGame));
            Assert.That(GuildSaveSession.ActiveSlotIndex, Is.EqualTo(3));
            Assert.That(GuildSaveSession.LoadedSave, Is.SameAs(loadedSave));
        }

        [TestCase(0)]
        [TestCase(4)]
        public void PrepareNewGame_RejectsInvalidSlot(int slotIndex)
        {
            Assert.Throws<ArgumentOutOfRangeException>(
                () => GuildSaveSession.PrepareNewGame(slotIndex));
        }
    }
}

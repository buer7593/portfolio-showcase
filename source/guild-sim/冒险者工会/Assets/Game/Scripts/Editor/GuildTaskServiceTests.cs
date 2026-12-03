using AdventurerGuild.Gameplay.Adventurers;
using AdventurerGuild.Gameplay.Resources;
using AdventurerGuild.Gameplay.Tasks;
using AdventurerGuild.Data.Configs;
using NUnit.Framework;

namespace AdventurerGuild.EditorTests
{
    public sealed class GuildTaskServiceTests
    {
        private GuildResourceWallet wallet;
        private GuildAdventurerRuntime anna;
        private GuildTaskDefinition task;
        private GuildTaskService service;

        [SetUp]
        public void SetUp()
        {
            wallet = new GuildResourceWallet(500);
            anna = new GuildAdventurerRuntime("anna", "Anna");
            task = new GuildTaskDefinition(
                "forest-herbs",
                "采集森林草药",
                "前往据点附近的林地采集草药。",
                10f,
                120,
                1f);
            service = new GuildTaskService(wallet);
        }

        [Test]
        public void TryStart_MarksAnnaBusyAndStoresCountdown()
        {
            Assert.That(service.TryStart(task, anna), Is.True);

            Assert.That(service.IsRunning, Is.True);
            Assert.That(service.ActiveTask, Is.SameAs(task));
            Assert.That(service.ActiveAdventurer, Is.SameAs(anna));
            Assert.That(service.RemainingSeconds, Is.EqualTo(10f).Within(0.001f));
            Assert.That(anna.Status, Is.EqualTo(GuildAdventurerStatus.OnTask));
        }

        [Test]
        public void TryStart_RejectsAnnaWhileSheIsAlreadyBusy()
        {
            var secondService = new GuildTaskService(wallet);

            Assert.That(service.TryStart(task, anna), Is.True);
            Assert.That(secondService.TryStart(task, anna), Is.False);
            Assert.That(secondService.IsRunning, Is.False);
        }

        [Test]
        public void Tick_BeforeDurationDoesNotGrantReward()
        {
            service.TryStart(task, anna);

            service.Tick(9.5f);

            Assert.That(service.IsRunning, Is.True);
            Assert.That(service.RemainingSeconds, Is.EqualTo(0.5f).Within(0.001f));
            Assert.That(wallet.Gold, Is.EqualTo(500));
            Assert.That(anna.Status, Is.EqualTo(GuildAdventurerStatus.OnTask));
        }

        [Test]
        public void Tick_OnCompletionRewardsOnceAndReturnsAnna()
        {
            service.TryStart(task, anna);

            service.Tick(10f);
            service.Tick(30f);

            Assert.That(service.IsRunning, Is.False);
            Assert.That(service.CompletionCount, Is.EqualTo(1));
            Assert.That(service.LastCompletedTaskId, Is.EqualTo("forest-herbs"));
            Assert.That(service.LastGoldReward, Is.EqualTo(120));
            Assert.That(wallet.Gold, Is.EqualTo(620));
            Assert.That(anna.Status, Is.EqualTo(GuildAdventurerStatus.Available));
        }

        [Test]
        public void CountdownStateRemainsQueryableWithoutAnOpenView()
        {
            service.TryStart(task, anna);

            service.Tick(4f);

            Assert.That(service.IsRunning, Is.True);
            Assert.That(service.Progress01, Is.EqualTo(0.4f).Within(0.001f));
            Assert.That(service.RemainingSeconds, Is.EqualTo(6f).Within(0.001f));
        }

        [Test]
        public void TaskCatalogLoader_ReadsFirstTaskFromJson()
        {
            const string json = "{\"tasks\":[{\"id\":\"forest-herbs\",\"displayName\":\"采集森林草药\",\"description\":\"测试\",\"durationSeconds\":8.0,\"goldReward\":100,\"successRate\":1.0}]}";

            GuildTaskDefinition loadedTask = GuildTaskCatalogLoader.LoadFirst(json);

            Assert.That(loadedTask.Id, Is.EqualTo("forest-herbs"));
            Assert.That(loadedTask.DurationSeconds, Is.EqualTo(8f));
            Assert.That(loadedTask.GoldReward, Is.EqualTo(100));
        }
    }
}

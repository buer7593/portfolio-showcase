using AdventurerGuild.Gameplay.Resources;
using AdventurerGuild.Gameplay.Settlement;
using NUnit.Framework;
using UnityEngine;

namespace AdventurerGuild.EditorTests
{
    public sealed class GuildSettlementServiceTests
    {
        [Test]
        public void WorkCycleProducesConfiguredResourceOnlyAfterDuration()
        {
            GuildResourceWallet wallet = new GuildResourceWallet();
            GuildSettlementService service = new GuildSettlementService(wallet, 100);
            GuildWorkSiteDefinition farm = CreateSite(
                "farm",
                "临时农田",
                GuildResourceType.Herb,
                2,
                5f,
                15);

            Assert.That(service.TryStartWork(farm), Is.True);

            service.Tick(4.9f);
            Assert.That(wallet.Get(GuildResourceType.Herb), Is.Zero);

            service.Tick(0.1f);
            Assert.That(wallet.Get(GuildResourceType.Herb), Is.EqualTo(2));
            Assert.That(service.IsWorking, Is.False);
        }

        [Test]
        public void BusyWorkerCannotStartSecondSite()
        {
            GuildSettlementService service = new GuildSettlementService(new GuildResourceWallet(), 100);
            GuildWorkSiteDefinition farm = CreateSite(
                "farm",
                "临时农田",
                GuildResourceType.Herb,
                2,
                5f,
                15);
            GuildWorkSiteDefinition mine = CreateSite(
                "mine",
                "露天矿点",
                GuildResourceType.Iron,
                1,
                5f,
                40);

            Assert.That(service.TryStartWork(farm), Is.True);
            Assert.That(service.TryStartWork(mine), Is.False);
        }

        [Test]
        public void SellingInventoryAddsGoldAndClearsResource()
        {
            GuildResourceWallet wallet = new GuildResourceWallet();
            wallet.Add(GuildResourceType.Herb, 3);
            GuildSettlementService service = new GuildSettlementService(wallet, 100);

            bool sold = service.TrySellAll(GuildResourceType.Herb, 15);

            Assert.That(sold, Is.True);
            Assert.That(wallet.Get(GuildResourceType.Herb), Is.Zero);
            Assert.That(wallet.Gold, Is.EqualTo(45));
        }

        [Test]
        public void BuildingGuildHallRequiresGoldAndCanOnlyCompleteOnce()
        {
            GuildResourceWallet wallet = new GuildResourceWallet(99);
            GuildSettlementService service = new GuildSettlementService(wallet, 100);

            Assert.That(service.TryBuildGuildHall(), Is.False);

            wallet.Add(GuildResourceType.Gold, 1);
            Assert.That(service.TryBuildGuildHall(), Is.True);
            Assert.That(wallet.Gold, Is.Zero);
            Assert.That(service.IsGuildHallBuilt, Is.True);
            Assert.That(service.TryBuildGuildHall(), Is.False);
        }

        [Test]
        public void PlacementSnapsToFourMeterGrid()
        {
            Vector3 snapped = GuildBuildGrid.Snap(new Vector3(5.9f, 0f, -6.1f), 4f);

            Assert.That(snapped, Is.EqualTo(new Vector3(4f, 0f, -8f)));
        }

        private static GuildWorkSiteDefinition CreateSite(
            string id,
            string displayName,
            GuildResourceType outputType,
            int outputAmount,
            float cycleSeconds,
            int saleGoldPerUnit)
        {
            return new GuildWorkSiteDefinition(
                id,
                displayName,
                outputType,
                outputAmount,
                cycleSeconds,
                saleGoldPerUnit);
        }
    }
}

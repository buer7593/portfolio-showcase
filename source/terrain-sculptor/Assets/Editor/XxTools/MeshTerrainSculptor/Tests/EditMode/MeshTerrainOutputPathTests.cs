using System;
using NUnit.Framework;

namespace XxTools.MeshTerrainSculptor.Tests
{
    public sealed class MeshTerrainOutputPathTests
    {
        [Test]
        public void TryCreate_UsesSceneFolderTimestampAndCollisionVersion()
        {
            DateTime time = new DateTime(2026, 8, 13, 10, 20, 30);
            string first = "Assets/Res/Art/Maps/BattleMap/Beach/TerrainGenerated/20260813_102030_v001";

            Assert.That(MeshTerrainOutputPath.TryCreate("Assets/Scenes/Beach.unity", time, p => p == first, out string path, out string error), Is.True, error);
            Assert.That(path, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Beach/TerrainGenerated/20260813_102030_v002"));
        }

        [TestCase("")]
        [TestCase("Untitled")]
        [TestCase("Assets/Scenes/../Bad.unity")]
        [TestCase("Assets/Scenes/Bad:Name.unity")]
        public void TryCreate_RejectsUnsavedIllegalOrEscapingScene(string scenePath)
        {
            Assert.That(MeshTerrainOutputPath.TryCreate(scenePath, DateTime.UtcNow, _ => false, out string path, out string error), Is.False);
            Assert.That(path, Is.Empty);
            Assert.That(error, Is.Not.Empty);
        }
    }
}

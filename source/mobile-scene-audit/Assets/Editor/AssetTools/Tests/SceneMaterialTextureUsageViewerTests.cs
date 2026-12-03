using NUnit.Framework;

public sealed class SceneMaterialTextureUsageViewerTests
{
    [Test]
    public void BuildExpectedBattleMapFolder_UsesSceneName()
    {
        var folder = SceneMaterialTextureUsageViewer.BuildExpectedBattleMapFolderForTest("Scene_ZD_HML1_xbxlcyc");

        Assert.AreEqual("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/", folder);
    }

    [Test]
    public void IsPathInsideExpectedFolder_AcceptsNestedAssetPath()
    {
        var expectedFolder = "Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/";
        var assetPath = "Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Mats/ZD_HML1_xbxlcyc_dimian_1001.mat";

        Assert.IsTrue(SceneMaterialTextureUsageViewer.IsPathInsideExpectedFolderForTest(assetPath, expectedFolder));
    }

    [Test]
    public void IsPathInsideExpectedFolder_RejectsOtherMapFolder()
    {
        var expectedFolder = "Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/";
        var assetPath = "Assets/Res/Art/Maps/BattleMap/OtherScene/Mats/ZD_HML1_xbxlcyc_dimian_1001.mat";

        Assert.IsFalse(SceneMaterialTextureUsageViewer.IsPathInsideExpectedFolderForTest(assetPath, expectedFolder));
    }
}

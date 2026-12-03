#if UNITY_EDITOR
using NUnit.Framework;
using System.Collections.Generic;
using System.Reflection;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.Rendering;

namespace SampleProject.EditorTools.GrassBrush.Tests
{
    public class GrassBrushCoreTests
    {
        private static readonly Vector3 IslandColorTestOrigin = new Vector3(10000f, 1000f, 10000f);

        [TearDown]
        public void TearDown()
        {
            GroundColorSampler.ClearReadableTextureCacheForTests();
            GrassShadowMaskDebugSampler.ClearReadableTextureCacheForTests();
        }

        [Test]
        public void CalculateHeightWeights_MapsLowestVertexToRootAndHighestVertexToTip()
        {
            var vertices = new[]
            {
                new Vector3(0f, 2f, 0f),
                new Vector3(0f, 4f, 0f),
                new Vector3(0f, 6f, 0f)
            };

            var weights = GrassBrushMeshUtility.CalculateHeightWeights(vertices);

            Assert.That(weights[0], Is.EqualTo(0f).Within(0.0001f));
            Assert.That(weights[1], Is.EqualTo(0.5f).Within(0.0001f));
            Assert.That(weights[2], Is.EqualTo(1f).Within(0.0001f));
        }

        [Test]
        public void BuildVertexColors_StoresGroundColorInRgbAndHeightWeightInAlpha()
        {
            var groundColor = new Color(0.2f, 0.4f, 0.6f, 1f);
            var heightWeights = new[] { 0f, 0.5f, 1f };

            var colors = GrassBrushMeshUtility.BuildVertexColors(groundColor, heightWeights);

            Assert.That(colors.Length, Is.EqualTo(3));
            Assert.That(colors[0].r, Is.EqualTo(0.2f).Within(0.0001f));
            Assert.That(colors[0].g, Is.EqualTo(0.4f).Within(0.0001f));
            Assert.That(colors[0].b, Is.EqualTo(0.6f).Within(0.0001f));
            Assert.That(colors[0].a, Is.EqualTo(0f).Within(0.0001f));
            Assert.That(colors[1].a, Is.EqualTo(0.5f).Within(0.0001f));
            Assert.That(colors[2].a, Is.EqualTo(1f).Within(0.0001f));
        }

        [Test]
        public void AnalyzeColorData_SplitsDisconnectedGrassIslands()
        {
            var source = CreateTwoIslandGrassMesh();

            try
            {
                var colorData = GrassBrushMeshUtility.AnalyzeColorData(source);

                Assert.That(colorData.IslandCount, Is.EqualTo(2));
                Assert.That(colorData.IslandIndexByVertex[0], Is.EqualTo(colorData.IslandIndexByVertex[1]));
                Assert.That(colorData.IslandIndexByVertex[1], Is.EqualTo(colorData.IslandIndexByVertex[2]));
                Assert.That(colorData.IslandIndexByVertex[3], Is.EqualTo(colorData.IslandIndexByVertex[4]));
                Assert.That(colorData.IslandIndexByVertex[4], Is.EqualTo(colorData.IslandIndexByVertex[5]));
                Assert.That(colorData.IslandIndexByVertex[0], Is.Not.EqualTo(colorData.IslandIndexByVertex[3]));
                Assert.That(colorData.RootLocalPositions[0].x, Is.LessThan(0f));
                Assert.That(colorData.RootLocalPositions[1].x, Is.GreaterThan(0f));
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void AnalyzeColorData_NormalizesHeightWeightsWithinEachDisconnectedGrassIsland()
        {
            var source = new Mesh
            {
                vertices = new[]
                {
                    new Vector3(-1f, 0f, 0f),
                    new Vector3(-1f, 1f, 0f),
                    new Vector3(-1f, 2f, 0f),
                    new Vector3(1f, 10f, 0f),
                    new Vector3(1f, 12f, 0f),
                    new Vector3(1f, 14f, 0f)
                },
                triangles = new[] { 0, 1, 2, 3, 4, 5 }
            };

            try
            {
                var colorData = GrassBrushMeshUtility.AnalyzeColorData(source);

                Assert.That(colorData.HeightWeights[0], Is.EqualTo(0f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[1], Is.EqualTo(0.5f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[2], Is.EqualTo(1f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[3], Is.EqualTo(0f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[4], Is.EqualTo(0.5f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[5], Is.EqualTo(1f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void AnalyzeColorData_TreatsTrianglesWithDuplicatedSeamVerticesAsOneGrassIsland()
        {
            var source = new Mesh
            {
                vertices = new[]
                {
                    new Vector3(0f, 0f, 0f),
                    new Vector3(0f, 1f, 0f),
                    new Vector3(1f, 1f, 0f),
                    new Vector3(0f, 0f, 0f),
                    new Vector3(1f, 1f, 0f),
                    new Vector3(1f, 0f, 0f)
                },
                triangles = new[] { 0, 1, 2, 3, 4, 5 }
            };

            try
            {
                var colorData = GrassBrushMeshUtility.AnalyzeColorData(source);

                Assert.That(colorData.IslandCount, Is.EqualTo(1));
                Assert.That(colorData.HeightWeights[0], Is.EqualTo(0f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[1], Is.EqualTo(1f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[2], Is.EqualTo(1f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[3], Is.EqualTo(0f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[4], Is.EqualTo(1f).Within(0.0001f));
                Assert.That(colorData.HeightWeights[5], Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void BuildPreviewMesh_StoresGroundColorInRgbAndHeightWeightInAlpha()
        {
            var source = new Mesh
            {
                vertices = new[]
                {
                    new Vector3(0f, 2f, 0f),
                    new Vector3(0f, 4f, 0f),
                    new Vector3(0f, 6f, 0f)
                },
                triangles = new[] { 0, 1, 2 },
                uv = new[]
                {
                    Vector2.zero,
                    Vector2.up,
                    Vector2.right
                }
            };
            Mesh preview = null;
            var groundColor = new Color(0.25f, 0.5f, 0.75f, 1f);

            try
            {
                preview = GrassBrushWindow.BuildPreviewMesh(source, groundColor);
                var colors = preview.colors;

                Assert.That(colors.Length, Is.EqualTo(3));
                Assert.That(colors[0].r, Is.EqualTo(groundColor.r).Within(0.0001f));
                Assert.That(colors[0].g, Is.EqualTo(groundColor.g).Within(0.0001f));
                Assert.That(colors[0].b, Is.EqualTo(groundColor.b).Within(0.0001f));
                Assert.That(colors[0].a, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(colors[1].r, Is.EqualTo(groundColor.r).Within(0.0001f));
                Assert.That(colors[1].g, Is.EqualTo(groundColor.g).Within(0.0001f));
                Assert.That(colors[1].b, Is.EqualTo(groundColor.b).Within(0.0001f));
                Assert.That(colors[1].a, Is.EqualTo(0.5f).Within(0.0001f));
                Assert.That(colors[2].a, Is.EqualTo(1f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(source);
                if (preview != null)
                {
                    Object.DestroyImmediate(preview);
                }
            }
        }

        [Test]
        public void BuildPreviewMesh_SamplesDisconnectedGrassIslandsIndependently()
        {
            var source = CreateTwoIslandGrassMesh();
            var leftGround = CreateColoredGround("GrassBrushPreviewLeftGround", IslandColorTestOrigin + new Vector3(-1f, -0.01f, 0f), Color.red);
            var rightGround = CreateColoredGround("GrassBrushPreviewRightGround", IslandColorTestOrigin + new Vector3(1f, -0.01f, 0f), Color.green);
            Mesh preview = null;

            try
            {
                preview = GrassBrushWindow.BuildPreviewMesh(source, Color.blue, Matrix4x4.Translate(IslandColorTestOrigin));
                var colors = preview.colors;

                Assert.That(colors[0].r, Is.GreaterThan(0.9f));
                Assert.That(colors[0].g, Is.LessThan(0.1f));
                Assert.That(colors[3].g, Is.GreaterThan(0.9f));
                Assert.That(colors[3].r, Is.LessThan(0.1f));
                Assert.That(colors[1].a, Is.GreaterThan(0.9f));
                Assert.That(colors[4].a, Is.GreaterThan(0.9f));
            }
            finally
            {
                Object.DestroyImmediate(source);
                DestroyColoredGround(leftGround);
                DestroyColoredGround(rightGround);
                if (preview != null)
                {
                    Object.DestroyImmediate(preview);
                }
            }
        }

        [Test]
        public void ResolveCurrentSceneFolders_UseActiveSceneMapAndModelsFolders()
        {
            const string sceneName = "Scene_ZD_HML1_xbxlcyc";

            var mapRoot = GrassBrushWindow.ResolveSceneMapRoot(sceneName);
            var outputFolder = GrassBrushWindow.ResolveSceneOutputFolder(sceneName);

            Assert.That(mapRoot, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc"));
            Assert.That(outputFolder, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Models"));
            Assert.That(mapRoot, Does.Not.Contain("Assets/Res/ArtEx/ModuleScenes"));
            Assert.That(outputFolder, Does.Not.Contain("Assets/Res/ArtEx/ModuleScenes"));
            Assert.That(mapRoot, Does.Not.Contain("Scene_ZD_HML1_xbxIcjc"));
            Assert.That(outputFolder, Does.Not.Contain("Scene_ZD_HML1_xbxIcjc"));
            Assert.That(mapRoot, Does.Not.Contain("Scene_ZD_HML1_mlczgc"));
            Assert.That(outputFolder, Does.Not.Contain("Scene_ZD_HML1_mlczgc"));
        }

        [Test]
        public void ResolveCurrentSceneFolders_ReturnEmptyForUnsavedScene()
        {
            var mapRoot = GrassBrushWindow.ResolveSceneMapRoot(string.Empty);
            var outputFolder = GrassBrushWindow.ResolveSceneOutputFolder(string.Empty);

            Assert.That(mapRoot, Is.Empty);
            Assert.That(outputFolder, Is.Empty);
        }

        [Test]
        public void SyncProfileToSceneFolders_UpdatesScanRootAndOutputFolderFromSceneName()
        {
            var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
            const string sceneName = "Scene_ZD_HML1_xbxlcyc";

            try
            {
                profile.scanRoot = "Assets/Res/ArtEx/ModuleScenes/1900_eDungeon/1907_edungeonMuLan1/3Dmap/Scene_ZD_HML1_xbxlcyc";
                profile.outputFolder = "Assets/Res/ArtEx/ModuleScenes/1900_eDungeon/1907_edungeonMuLan1/3Dmap/Scene_ZD_HML1_xbxlcyc/Models";

                var synced = GrassBrushWindow.SyncProfileToSceneFolders(profile, sceneName);

                Assert.That(synced, Is.True);
                Assert.That(profile.scanRoot, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc"));
                Assert.That(profile.outputFolder, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Models"));
            }
            finally
            {
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void Rematch_UsesOnlyOutputParentAndIgnoresSceneMeshesInOutputFolder()
        {
            const string outputFolder = "Assets/GrassBrushRematchScopeTestOutput";
            var outputParent = new GameObject("GrassBrushRematchScopeParent").transform;
            var unrelated = new GameObject("Scene_ZD_HML1_mlczgc_floor01");
            Mesh grassMeshA = null;
            Mesh grassMeshB = null;
            Mesh sceneMesh = null;
            var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushRematchScopeTestOutput");
                }

                grassMeshA = CreateSingleTriangleMesh("GrassBlock_0");
                grassMeshB = CreateSingleTriangleMesh("GrassBlock_1");
                sceneMesh = CreateSingleTriangleMesh("Scene_ZD_HML1_mlczgc_floor01");
                AssetDatabase.CreateAsset(sceneMesh, $"{outputFolder}/Scene_ZD_HML1_mlczgc_floor01.asset");

                AddMeshRenderer(new GameObject("GrassBlock_0") { transform = { parent = outputParent } }, grassMeshA, ShadowCastingMode.Off, true);
                AddMeshRenderer(new GameObject("GrassBlock_1") { transform = { parent = outputParent } }, grassMeshB, ShadowCastingMode.Off, true);
                AddMeshRenderer(unrelated, sceneMesh, ShadowCastingMode.On, true);
                profile.outputFolder = outputFolder;

                var result = GrassBrushColorRematcher.Rematch(profile, null, outputParent);

                Assert.That(result.meshCount, Is.EqualTo(2));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
                Object.DestroyImmediate(unrelated);
                Object.DestroyImmediate(profile);
                if (grassMeshA != null)
                {
                    Object.DestroyImmediate(grassMeshA);
                }

                if (grassMeshB != null)
                {
                    Object.DestroyImmediate(grassMeshB);
                }
            }
        }

        [Test]
        public void Rematch_DoesNotModifyOrdinarySceneMeshFromOutputFolder()
        {
            const string outputFolder = "Assets/GrassBrushRematchUvProtectionTestOutput";
            var outputParent = new GameObject("GrassBrushRematchUvProtectionParent").transform;
            var unrelated = new GameObject("Scene_ZD_HML1_mlczgc_maizi01");
            var ground = CreateColoredGround("GrassBrushRematchUvProtectionGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);
            Mesh grassMesh = null;
            Mesh sceneMesh = null;
            var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
            var originalUv1 = new[]
            {
                new Vector2(0.11f, 0.21f),
                new Vector2(0.31f, 0.41f),
                new Vector2(0.51f, 0.61f)
            };
            var originalColors = new[]
            {
                new Color(0.12f, 0.22f, 0.32f, 0.42f),
                new Color(0.52f, 0.62f, 0.72f, 0.82f),
                new Color(0.92f, 0.72f, 0.52f, 0.32f)
            };

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushRematchUvProtectionTestOutput");
                }

                grassMesh = CreateSingleTriangleMesh("GrassBlock_0");
                sceneMesh = CreateSingleTriangleMesh("Scene_ZD_HML1_mlczgc_maizi01");
                sceneMesh.SetUVs(1, originalUv1);
                sceneMesh.colors = originalColors;
                AssetDatabase.CreateAsset(sceneMesh, $"{outputFolder}/Scene_ZD_HML1_mlczgc_maizi01.asset");

                AddMeshRenderer(new GameObject("GrassBlock_0") { transform = { parent = outputParent } }, grassMesh, ShadowCastingMode.Off, true);
                unrelated.transform.position = IslandColorTestOrigin;
                AddMeshRenderer(unrelated, sceneMesh, ShadowCastingMode.On, true);
                profile.outputFolder = outputFolder;
                Physics.SyncTransforms();

                GrassBrushColorRematcher.Rematch(profile, null, outputParent);

                var uv1 = new List<Vector2>();
                sceneMesh.GetUVs(1, uv1);
                Assert.That(uv1, Is.EqualTo(originalUv1));
                Assert.That(sceneMesh.colors, Is.EqualTo(originalColors));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
                Object.DestroyImmediate(unrelated);
                DestroyColoredGround(ground);
                Object.DestroyImmediate(profile);
                if (grassMesh != null)
                {
                    Object.DestroyImmediate(grassMesh);
                }
            }
        }

        [Test]
        public void RematchMeshColors_UpdatesRgbFromCurrentGroundAndPreservesAlpha()
        {
            var mesh = CreateSingleTriangleMesh("GrassBrushRematchColorMesh");
            var ground = CreateColoredGround("GrassBrushRematchGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);
            var oldColors = new[]
            {
                new Color(0.1f, 0.2f, 0.3f, 0.15f),
                new Color(0.1f, 0.2f, 0.3f, 0.55f),
                new Color(0.1f, 0.2f, 0.3f, 0.95f)
            };

            try
            {
                mesh.colors = oldColors;
                Physics.SyncTransforms();

                var changed = GrassBrushColorRematcher.RematchMeshColors(
                    mesh,
                    Matrix4x4.Translate(IslandColorTestOrigin),
                    out var updatedVertices);
                var colors = mesh.colors;

                Assert.That(changed, Is.True);
                Assert.That(updatedVertices, Is.EqualTo(3));
                for (var i = 0; i < colors.Length; i++)
                {
                    Assert.That(colors[i].r, Is.GreaterThan(0.9f), $"Color {i} r");
                    Assert.That(colors[i].g, Is.GreaterThan(0.9f), $"Color {i} g");
                    Assert.That(colors[i].b, Is.LessThan(0.1f), $"Color {i} b");
                    Assert.That(colors[i].a, Is.EqualTo(oldColors[i].a).Within(0.0001f), $"Color {i} a");
                }
            }
            finally
            {
                Object.DestroyImmediate(mesh);
                DestroyColoredGround(ground);
            }
        }

        [Test]
        public void RematchMeshColors_UpdatesBakedShadowUv1XFromCurrentGround()
        {
            var mesh = CreateSingleTriangleMesh("GrassBrushRematchBakedShadowMesh");
            var ground = CreateColoredGround("GrassBrushRematchBakedShadowGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);
            var oldColors = new[]
            {
                new Color(0.1f, 0.2f, 0.3f, 0.15f),
                new Color(0.1f, 0.2f, 0.3f, 0.55f),
                new Color(0.1f, 0.2f, 0.3f, 0.95f)
            };

            try
            {
                mesh.colors = oldColors;
                mesh.SetUVs(1, new[]
                {
                    new Vector2(0.82f, 0f),
                    new Vector2(0.82f, 0f),
                    new Vector2(0.82f, 0f)
                });
                Physics.SyncTransforms();

                var changed = GrassBrushColorRematcher.RematchMeshColors(
                    mesh,
                    Matrix4x4.Translate(IslandColorTestOrigin),
                    _ => 0.35f,
                    out var updatedVertices,
                    out var updatedBakedShadowVertices);
                var uv1 = new List<Vector2>();
                mesh.GetUVs(1, uv1);

                Assert.That(changed, Is.True);
                Assert.That(updatedVertices, Is.EqualTo(3));
                Assert.That(updatedBakedShadowVertices, Is.EqualTo(3));
                foreach (var uv in uv1)
                {
                    Assert.That(uv.x, Is.EqualTo(0.35f).Within(0.0001f));
                    Assert.That(uv.y, Is.EqualTo(0f).Within(0.0001f));
                }
            }
            finally
            {
                Object.DestroyImmediate(mesh);
                DestroyColoredGround(ground);
            }
        }

        [Test]
        public void RematchMeshColors_PreservesExistingBakedShadowWhenShadowSampleFails()
        {
            var mesh = CreateSingleTriangleMesh("GrassBrushRematchBakedShadowFailureMesh");
            var ground = CreateColoredGround("GrassBrushRematchBakedShadowFailureGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);
            var oldColors = new[]
            {
                new Color(0.1f, 0.2f, 0.3f, 0.15f),
                new Color(0.1f, 0.2f, 0.3f, 0.55f),
                new Color(0.1f, 0.2f, 0.3f, 0.95f)
            };

            try
            {
                mesh.colors = oldColors;
                mesh.SetUVs(1, new[]
                {
                    new Vector2(0.82f, 0f),
                    new Vector2(0.82f, 0f),
                    new Vector2(0.82f, 0f)
                });
                Physics.SyncTransforms();

                var changed = GrassBrushColorRematcher.RematchMeshColors(
                    mesh,
                    Matrix4x4.Translate(IslandColorTestOrigin),
                    _ => null,
                    out var updatedVertices,
                    out var updatedBakedShadowVertices);
                var uv1 = new List<Vector2>();
                mesh.GetUVs(1, uv1);

                Assert.That(changed, Is.True);
                Assert.That(updatedVertices, Is.EqualTo(3));
                Assert.That(updatedBakedShadowVertices, Is.EqualTo(0));
                foreach (var uv in uv1)
                {
                    Assert.That(uv.x, Is.EqualTo(0.82f).Within(0.0001f));
                    Assert.That(uv.y, Is.EqualTo(0f).Within(0.0001f));
                }
            }
            finally
            {
                Object.DestroyImmediate(mesh);
                DestroyColoredGround(ground);
            }
        }

        [Test]
        public void RematchPoints_UpdatesGroundColorAndBakedShadowFromSameGroundHit()
        {
            var state = ScriptableObject.CreateInstance<GrassBrushState>();
            var ground = CreateColoredGround("GrassBrushRematchPointGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);

            try
            {
                state.points.Add(new GrassScatterPoint
                {
                    position = IslandColorTestOrigin,
                    groundColor = Color.blue,
                    bakedShadow = 0.9f,
                    hasBakedShadow = true
                });
                Physics.SyncTransforms();

                var colorUpdated = GrassBrushColorRematcher.RematchPoints(
                    state,
                    _ => 0.25f,
                    out var bakedShadowUpdated);
                var point = state.points[0];

                Assert.That(colorUpdated, Is.EqualTo(1));
                Assert.That(bakedShadowUpdated, Is.EqualTo(1));
                Assert.That(point.groundColor.r, Is.GreaterThan(0.9f));
                Assert.That(point.groundColor.g, Is.GreaterThan(0.9f));
                Assert.That(point.groundColor.b, Is.LessThan(0.1f));
                Assert.That(point.bakedShadow, Is.EqualTo(0.25f).Within(0.0001f));
                Assert.That(point.hasBakedShadow, Is.True);
            }
            finally
            {
                Object.DestroyImmediate(state);
                DestroyColoredGround(ground);
            }
        }

        [Test]
        public void RematchPoints_PreservesExistingBakedShadowWhenShadowSampleFails()
        {
            var state = ScriptableObject.CreateInstance<GrassBrushState>();
            var ground = CreateColoredGround("GrassBrushRematchPointShadowFailureGround", IslandColorTestOrigin + new Vector3(0f, -0.01f, 0f), Color.yellow);

            try
            {
                state.points.Add(new GrassScatterPoint
                {
                    position = IslandColorTestOrigin,
                    groundColor = Color.blue,
                    bakedShadow = 0.9f,
                    hasBakedShadow = true
                });
                Physics.SyncTransforms();

                var colorUpdated = GrassBrushColorRematcher.RematchPoints(
                    state,
                    _ => null,
                    out var bakedShadowUpdated);
                var point = state.points[0];

                Assert.That(colorUpdated, Is.EqualTo(1));
                Assert.That(bakedShadowUpdated, Is.EqualTo(0));
                Assert.That(point.bakedShadow, Is.EqualTo(0.9f).Within(0.0001f));
                Assert.That(point.hasBakedShadow, Is.True);
            }
            finally
            {
                Object.DestroyImmediate(state);
                DestroyColoredGround(ground);
            }
        }

        [Test]
        public void RematchMeshColors_LeavesExistingColorsWhenNoGroundIsHit()
        {
            var mesh = CreateSingleTriangleMesh("GrassBrushRematchNoGroundMesh");
            var oldColors = new[]
            {
                new Color(0.8f, 0.1f, 0.2f, 0.2f),
                new Color(0.7f, 0.2f, 0.3f, 0.6f),
                new Color(0.6f, 0.3f, 0.4f, 1f)
            };

            try
            {
                mesh.colors = oldColors;

                var changed = GrassBrushColorRematcher.RematchMeshColors(
                    mesh,
                    Matrix4x4.Translate(new Vector3(20000f, 1000f, 20000f)),
                    out var updatedVertices);

                Assert.That(changed, Is.False);
                Assert.That(updatedVertices, Is.EqualTo(0));
                AssertColorsMatch(oldColors, mesh.colors);
            }
            finally
            {
                Object.DestroyImmediate(mesh);
            }
        }

        [Test]
        public void GrassBrushLit_UsesSingleTipColorWithoutManualGroundTint()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Not.Contain("_GroundTint"));
            Assert.That(shaderText, Does.Not.Contain("_PreviewGroundColor"));
            Assert.That(shaderText, Does.Not.Contain("_UsePreviewGroundColor"));
            Assert.That(shaderText, Does.Contain("_TipColor"));
            Assert.That(shaderText, Does.Not.Contain("_TipTint"));
            Assert.That(shaderText, Does.Not.Contain("_TipAddColor"));
            Assert.That(shaderText, Does.Not.Contain("_TipAddIntensity"));
            Assert.That(shaderText, Does.Contain("half3 groundColor = input.color.rgb;"));
        }

        [Test]
        public void GrassBrushLit_ColorStrengthUsesZeroToOneRootTipRange()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Contain("_ColorStrength (\"根尖渐变范围\", Range(0, 1)) = 1"));
            Assert.That(shaderText, Does.Not.Contain("_ColorStrength (\"根尖渐变范围\", Range(0.05, 2))"));
            Assert.That(shaderText, Does.Not.Contain("input.color.a / max(_ColorStrength"));
            Assert.That(shaderText, Does.Contain("half colorRange = saturate(_ColorStrength);"));
            Assert.That(shaderText, Does.Contain("input.color.a - colorRange"));
            Assert.That(shaderText, Does.Contain("colorRange >= half(1.0) ? half(0.0) : tipWeight"));
        }

        [Test]
        public void GrassBrushLit_ColorSoftnessControlsRootTipCurve()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Contain("_ColorSoftness"));
            Assert.That(shaderText, Does.Contain("Range(0, 1)) = 0.5"));
            Assert.That(shaderText, Does.Contain("half _ColorSoftness;"));
            Assert.That(shaderText, Does.Contain("half hardWeight = tipWeight * tipWeight;"));
            Assert.That(shaderText, Does.Not.Contain("half softWeight = half(1.0) - (half(1.0) - tipWeight) * (half(1.0) - tipWeight);"));
            Assert.That(shaderText, Does.Contain("half softness = saturate(_ColorSoftness);"));
            Assert.That(shaderText, Does.Contain("half invTipWeight = half(1.0) - tipWeight;"));
            Assert.That(shaderText, Does.Contain("half invTipWeight2 = invTipWeight * invTipWeight;"));
            Assert.That(shaderText, Does.Contain("half invTipWeight4 = invTipWeight2 * invTipWeight2;"));
            Assert.That(shaderText, Does.Contain("half verySoftWeight = half(1.0) - invTipWeight4 * invTipWeight4;"));
            Assert.That(shaderText, Does.Contain("half hardToLinear = lerp(hardWeight, tipWeight, saturate(softness * half(2.0)));"));
            Assert.That(shaderText, Does.Contain("half linearToSoft = lerp(tipWeight, verySoftWeight, saturate((softness - half(0.5)) * half(2.0)));"));
            Assert.That(shaderText, Does.Contain("tipWeight = softness < half(0.5) ? hardToLinear : linearToSoft;"));
        }

        [Test]
        public void GrassBrushLit_DisablesProjectedShadowByDefaultWithMaterialSwitch()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Contain("_ShadowColor"));
            Assert.That(shaderText, Does.Contain("_ShadowStrength"));
            Assert.That(shaderText, Does.Contain("[Toggle] _ReceiveShadows (\"接收投影阴影\", Float) = 0"));
            Assert.That(shaderText, Does.Contain("[Toggle] _ReceiveBakedShadowMask (\"接收烘焙ShadowMask\", Float) = 1"));
            Assert.That(shaderText, Does.Contain("half _ReceiveShadows;"));
            Assert.That(shaderText, Does.Contain("half _ReceiveBakedShadowMask;"));
            Assert.That(shaderText, Does.Contain("shadowCoord"));
            Assert.That(shaderText, Does.Contain("MainLightRealtimeShadow(input.shadowCoord)"));
            Assert.That(shaderText, Does.Contain("half receiveRealtimeShadow = _ReceiveShadows > half(0.0) ? half(1.0) : half(0.0);"));
            Assert.That(shaderText, Does.Contain("half receiveBakedShadow = _ReceiveBakedShadowMask > half(0.0) ? half(1.0) : half(0.0);"));
            Assert.That(shaderText, Does.Contain("half bakedShadowAmount = saturate(1.0h - input.bakedShadow);"));
            Assert.That(shaderText, Does.Contain("* _ShadowStrength"));
            Assert.That(shaderText, Does.Not.Contain("color *= mainLight.color;"));
            Assert.That(shaderText, Does.Not.Contain("half3 litColor = max(color, color * mainLight.color);"));
            Assert.That(shaderText, Does.Not.Contain("max(color, color * mainLight.color)"));
            Assert.That(shaderText, Does.Not.Contain("max(groundColor, groundColor * mainLight.color)"));
            Assert.That(shaderText, Does.Not.Contain("Name \"ShadowCaster\""));
            Assert.That(shaderText, Does.Contain("half3 litColor = color;"));
            Assert.That(shaderText, Does.Contain("color = lerp(litColor, litColor * _ShadowColor.rgb, shadowAmount);"));
            Assert.That(shaderText, Does.Not.Contain("ndl * mainLight.shadowAttenuation"));
        }

        [Test]
        public void GrassBrushLit_UsesTransparentQueueToAvoidMap2DPlanarShadowAndExposesDepthWriteControl()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Not.Contain("_RootClipHeight"));
            Assert.That(shaderText, Does.Contain("\"Queue\" = \"Transparent\""));
            Assert.That(shaderText, Does.Contain("Tags { \"LightMode\" = \"UniversalForward\" }"));
            Assert.That(shaderText, Does.Contain("[Toggle] _ZWrite (\"深度写入\", Float) = 1"));
            Assert.That(shaderText, Does.Contain("ZWrite [_ZWrite]"));
            Assert.That(shaderText, Does.Contain("clip(baseMap.a - _AlphaClip);"));
            Assert.That(shaderText, Does.Not.Contain("clip(input.color.a"));
        }

        [Test]
        public void GrassBrushLit_RemovesWorldSpaceWindHighlightSweep()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Not.Contain("_WindHighlight"));
            Assert.That(shaderText, Does.Not.Contain("CalculateWindHighlight"));
            Assert.That(shaderText, Does.Not.Contain("frac(phase)"));
            Assert.That(shaderText, Does.Not.Contain("surgePhase"));
            Assert.That(shaderText, Does.Not.Contain("surgeEnvelope"));
            Assert.That(shaderText, Does.Not.Contain("surgeDuration"));
            Assert.That(shaderText, Does.Not.Contain("surgeFade"));
            Assert.That(shaderText, Does.Not.Contain("float2 tangent ="));
            Assert.That(shaderText, Does.Not.Contain("float across ="));
            Assert.That(shaderText, Does.Not.Contain("waveOffset"));
            Assert.That(shaderText, Does.Not.Contain("speedVariation"));
            Assert.That(shaderText, Does.Not.Contain("_RootClipHeight"));
            Assert.That(shaderText, Does.Not.Contain("Name \"ShadowCaster\""));
            Assert.That(shaderText, Does.Contain("\"Queue\" = \"Transparent\""));
            Assert.That(shaderText, Does.Contain("ZWrite [_ZWrite]"));
            Assert.That(shaderText, Does.Contain("_WindIntensity"));
            Assert.That(shaderText, Does.Contain("_WindFrequency"));
            Assert.That(shaderText, Does.Contain("_WindScale"));
        }

        [Test]
        public void GrassBrushLit_UsesGeneratedUv1ForBakedShadowWithoutSamplingTextures()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Contain("MainLightRealtimeShadow(input.shadowCoord)"));
            Assert.That(shaderText, Does.Contain("float2 uv1 : TEXCOORD1;"));
            Assert.That(shaderText, Does.Contain("half bakedShadow : TEXCOORD5;"));
            Assert.That(shaderText, Does.Contain("output.bakedShadow = input.uv1.x <= half(0.0001) ? half(1.0) : saturate(input.uv1.x);"));
            Assert.That(shaderText, Does.Contain("half bakedShadowAmount = saturate(1.0h - input.bakedShadow);"));
            Assert.That(shaderText, Does.Not.Contain("#pragma multi_compile _ LIGHTMAP_SHADOW_MIXING"));
            Assert.That(shaderText, Does.Not.Contain("#pragma multi_compile _ SHADOWS_SHADOWMASK"));
            Assert.That(shaderText, Does.Not.Contain("#pragma multi_compile _ LIGHTMAP_ON"));
            Assert.That(shaderText, Does.Not.Contain("staticLightmapUV"));
            Assert.That(shaderText, Does.Not.Contain("DECLARE_LIGHTMAP_OR_SH"));
            Assert.That(shaderText, Does.Not.Contain("SAMPLE_GI"));
            Assert.That(shaderText, Does.Not.Contain("SAMPLE_SHADOWMASK"));
            Assert.That(shaderText, Does.Not.Contain("CalculateShadowMask"));
            Assert.That(shaderText, Does.Not.Contain("BakedShadow("));
            Assert.That(shaderText, Does.Not.Contain("_MainLightOcclusionProbes"));
            Assert.That(shaderText, Does.Not.Contain("mixedShadowAmount - realtimeShadowAmount"));
            Assert.That(shaderText, Does.Not.Contain("Name \"ShadowCaster\""));
            Assert.That(shaderText, Does.Contain("\"Queue\" = \"Transparent\""));
        }

        [Test]
        public void GrassBrushLit_ControlsGroundMatchAndSingleTipColor()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);

            Assert.That(shaderText, Does.Contain("_GroundMatchStrength"));
            Assert.That(shaderText, Does.Contain("[HDR] _TipColor"));
            Assert.That(shaderText, Does.Contain("half _GroundMatchStrength;"));
            Assert.That(shaderText, Does.Contain("half4 _TipColor;"));
            Assert.That(shaderText, Does.Contain("half3 color = lerp(groundColor, groundColor * _TipColor.rgb, tipWeight);"));
            Assert.That(shaderText, Does.Contain("half3 visualGroundColor = groundColor;"));
            Assert.That(shaderText, Does.Contain("half groundMatchWeight = saturate((half(1.0) - tipWeight) * _GroundMatchStrength);"));
            Assert.That(shaderText, Does.Contain("litColor = lerp(litColor, visualGroundColor, groundMatchWeight);"));
        }

        [Test]
        public void GrassBrushLit_UsesUtf8ChineseLabelsWithoutMojibake()
        {
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";

            var shaderText = File.ReadAllText(shaderPath);
            var shaderBytes = File.ReadAllBytes(shaderPath);

            Assert.That(IsUtf8WithOptionalBom(shaderBytes), Is.True);
            Assert.That(shaderText, Does.Not.Contain("鑽"));
            Assert.That(shaderText, Does.Not.Contain("鏍"));
            Assert.That(shaderText, Does.Not.Contain("閫"));
            Assert.That(shaderText, Does.Not.Contain("闃"));
            Assert.That(shaderText, Does.Contain("_BaseMap (\"草贴图\", 2D) = \"white\" {}"));
            Assert.That(shaderText, Does.Contain("_TipColor (\"草尖颜色\", Color) = (1,1,1,1)"));
            Assert.That(shaderText, Does.Contain("_GroundMatchStrength (\"根部贴地强度\", Range(0, 1)) = 1"));
        }

        [Test]
        public void GrassBrushWindow_UsesHiddenRendererPoolForSceneViewPreview()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);

            Assert.That(windowText, Does.Contain("PreviewRendererSlot"));
            Assert.That(windowText, Does.Contain("HideFlags.HideAndDontSave"));
            Assert.That(windowText, Does.Contain("MeshRenderer"));
            Assert.That(windowText, Does.Contain("GrassBlockBuilder.BuildPreviewMesh"));
            Assert.That(windowText, Does.Contain("GrassBrushShadowUtility.DisableShadowCasting(renderer);"));
            Assert.That(windowText, Does.Contain("DestroyPreviewRenderers();"));
            Assert.That(windowText, Does.Not.Contain("preview.SetPass(0)"));
            Assert.That(windowText, Does.Not.Contain("Graphics.DrawMeshNow"));
            Assert.That(windowText, Does.Not.Contain("Graphics.DrawMesh("));
        }

        [Test]
        public void GrassBrushWindow_ExposesGrassBrushShadowCasterRepairAction()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);

            Assert.That(windowText, Does.Contain("修复草块投影开关"));
            Assert.That(windowText, Does.Contain("重新匹配草色和烘焙投影"));
            Assert.That(windowText, Does.Contain("RepairGrassBrushShadowCasters"));
            Assert.That(windowText, Does.Contain("GrassBrushShadowUtility.RepairGeneratedRenderers"));
        }

        [Test]
        public void GrassBrushWindow_GenerateBlocksDoesNotRepairBroadSceneRenderers()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);
            var start = windowText.IndexOf("private void GenerateBlocks()", System.StringComparison.Ordinal);
            var end = windowText.IndexOf("private void RepairGrassBrushShadowCasters()", start, System.StringComparison.Ordinal);

            Assert.That(start, Is.GreaterThanOrEqualTo(0));
            Assert.That(end, Is.GreaterThan(start));

            var generateBlocksBody = windowText.Substring(start, end - start);
            Assert.That(generateBlocksBody, Does.Not.Contain("RepairGeneratedRenderers(profile, parent)"));
            Assert.That(generateBlocksBody, Does.Not.Contain("var repaired"));
        }

        [Test]
        public void GrassBrushShadowUtility_DoesNotRepairBySourceMeshMaterialOrName()
        {
            const string builderPath = "Assets/Editor/GrassBrush/GrassBlockBuilder.cs";

            var builderText = File.ReadAllText(builderPath);

            Assert.That(builderText, Does.Not.Contain("CollectProfileSourceMeshPaths"));
            Assert.That(builderText, Does.Not.Contain("CollectProfileSourceMaterials"));
            Assert.That(builderText, Does.Not.Contain("LooksLikeGrassSourceRenderer"));
            Assert.That(builderText, Does.Not.Contain("Resources.FindObjectsOfTypeAll<MeshRenderer>()"));
        }

        [Test]
        public void GrassBrushProfile_DoesNotExposeGlobalScaleRange()
        {
            var field = typeof(GrassBrushProfile).GetField(
                "globalScaleRange",
                BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);

            Assert.That(field, Is.Null);
        }

        [Test]
        public void GrassBrushWindow_UsesOnlyPerItemScaleRangeUi()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);

            Assert.That(windowText, Does.Not.Contain("整体缩放范围"));
            Assert.That(windowText, Does.Not.Contain("自身缩放范围"));
            Assert.That(windowText, Does.Contain("缩放范围"));
            Assert.That(windowText, Does.Not.Contain("profile.globalScaleRange"));
        }

        [Test]
        public void NormalizeScaleRange_SortsReversedPerItemRange()
        {
            var normalized = GrassBrushWindow.NormalizeScaleRange(new Vector2(1.2f, 0.5f));

            Assert.That(normalized.x, Is.EqualTo(0.5f).Within(0.0001f));
            Assert.That(normalized.y, Is.EqualTo(1.2f).Within(0.0001f));
        }

        [Test]
        public void GrassBrushWindow_PaintScaleUsesOnlyItemScaleRange()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);

            Assert.That(windowText, Does.Contain("NormalizeScaleRange(item.scaleRange)"));
            Assert.That(windowText, Does.Contain("Random.Range(normalizedScaleRange.x, normalizedScaleRange.y)"));
            Assert.That(windowText, Does.Not.Contain("profile.globalScaleRange"));
        }

        [Test]
        public void GrassBrushWindow_UsesProductionShadowMaskSamplerOnlyWhilePainting()
        {
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var windowText = File.ReadAllText(windowPath);
            var paintIndex = windowText.IndexOf("private void Paint(RaycastHit hit)", System.StringComparison.Ordinal);
            var eraseIndex = paintIndex >= 0
                ? windowText.IndexOf("private void Erase", paintIndex, System.StringComparison.Ordinal)
                : -1;
            var paintBody = paintIndex >= 0 && eraseIndex > paintIndex
                ? windowText.Substring(paintIndex, eraseIndex - paintIndex)
                : string.Empty;

            Assert.That(windowText, Does.Contain("验证鼠标命中点 ShadowMask"));
            Assert.That(windowText, Does.Contain("pendingShadowMaskDebugSample"));
            Assert.That(windowText, Does.Contain("SampleShadowMaskDebug(hit);"));
            Assert.That(windowText, Does.Contain("GrassShadowMaskDebugSampler.Sample(hit)"));
            Assert.That(paintBody, Does.Contain("GrassShadowMaskDebugSampler.SampleBakedShadow(scatterHit)"));
            Assert.That(paintBody, Does.Not.Contain("GrassShadowMaskDebugSampler.Sample(hit)"));
        }

        [Test]
        public void GrassShadowMaskDebugSampler_CalculatesAtlasUvFromUv2AndBarycentric()
        {
            var mesh = new Mesh
            {
                vertices = new[]
                {
                    Vector3.zero,
                    Vector3.right,
                    Vector3.up
                },
                triangles = new[] { 0, 1, 2 },
                uv2 = new[]
                {
                    new Vector2(0.2f, 0.1f),
                    new Vector2(0.8f, 0.1f),
                    new Vector2(0.2f, 0.9f)
                }
            };

            try
            {
                var ok = GrassShadowMaskDebugSampler.TryCalculateLightmapUvForTests(
                    mesh,
                    0,
                    new Vector3(0.25f, 0.25f, 0.5f),
                    new Vector4(0.5f, 0.25f, 0.1f, 0.2f),
                    out var uv2,
                    out var atlasUv);

                Assert.That(ok, Is.True);
                Assert.That(uv2.x, Is.EqualTo(0.35f).Within(0.0001f));
                Assert.That(uv2.y, Is.EqualTo(0.5f).Within(0.0001f));
                Assert.That(atlasUv.x, Is.EqualTo(0.275f).Within(0.0001f));
                Assert.That(atlasUv.y, Is.EqualTo(0.325f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mesh);
            }
        }

        [Test]
        public void GrassShadowMaskDebugSampler_UsesLightChannelAndMinFallback()
        {
            var color = new Color(0.8f, 0.45f, 0.25f, 0.65f);

            Assert.That(GrassShadowMaskDebugSampler.SampleChannelForTests(color, 0), Is.EqualTo(0.8f).Within(0.0001f));
            Assert.That(GrassShadowMaskDebugSampler.SampleChannelForTests(color, 1), Is.EqualTo(0.45f).Within(0.0001f));
            Assert.That(GrassShadowMaskDebugSampler.SampleChannelForTests(color, 2), Is.EqualTo(0.25f).Within(0.0001f));
            Assert.That(GrassShadowMaskDebugSampler.SampleChannelForTests(color, 3), Is.EqualTo(0.65f).Within(0.0001f));
            Assert.That(GrassShadowMaskDebugSampler.SampleChannelForTests(color, -1), Is.EqualTo(0.25f).Within(0.0001f));
        }

        [Test]
        public void GrassBrushShadowMaskDebug_WritesGeneratedUv1WithoutRuntimeTextureSampling()
        {
            const string builderPath = "Assets/Editor/GrassBrush/GrassBlockBuilder.cs";
            const string profilePath = "Assets/Editor/GrassBrush/GrassBrushProfile.cs";
            const string shaderPath = "Assets/Res/Shaders/Xxshader/Environment/GrassBrushLit.shader";
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var builderText = File.ReadAllText(builderPath);
            var profileText = File.ReadAllText(profilePath);
            var shaderText = File.ReadAllText(shaderPath);
            var windowText = File.ReadAllText(windowPath);
            var paintIndex = windowText.IndexOf("private void Paint(RaycastHit hit)", System.StringComparison.Ordinal);
            var eraseIndex = paintIndex >= 0
                ? windowText.IndexOf("private void Erase", paintIndex, System.StringComparison.Ordinal)
                : -1;
            var paintBody = paintIndex >= 0 && eraseIndex > paintIndex
                ? windowText.Substring(paintIndex, eraseIndex - paintIndex)
                : string.Empty;

            Assert.That(builderText, Does.Contain("SetUVs(1"));
            Assert.That(builderText, Does.Not.Contain("GrassShadowMaskDebugSampler"));
            Assert.That(profileText, Does.Contain("DefaultOutputFolder = DefaultMapPath + \"/Models\""));
            Assert.That(profileText, Does.Not.Contain("DefaultOutputFolder = DefaultMapPath + \"/GrassBrushGenerated\""));
            Assert.That(paintBody, Does.Contain("GrassShadowMaskDebugSampler.SampleBakedShadow(scatterHit)"));
            Assert.That(shaderText, Does.Not.Contain("SAMPLE_SHADOWMASK"));
            Assert.That(shaderText, Does.Not.Contain("CalculateShadowMask"));
            Assert.That(shaderText, Does.Not.Contain("BakedShadow("));
            Assert.That(shaderText, Does.Not.Contain("Name \"ShadowCaster\""));
            Assert.That(shaderText, Does.Contain("\"Queue\" = \"Transparent\""));
        }

        [Test]
        public void GrassBrushColorRematcher_SavesOnlyDirtyGrassMeshes()
        {
            const string rematcherPath = "Assets/Editor/GrassBrush/GrassBrushColorRematcher.cs";

            var rematcherText = File.ReadAllText(rematcherPath);

            Assert.That(rematcherText, Does.Contain("AssetDatabase.SaveAssetIfDirty(meshEntry.mesh)"));
            Assert.That(rematcherText, Does.Not.Contain("AssetDatabase.SaveAssets()"));
            Assert.That(rematcherText, Does.Not.Contain("EditorSceneManager.MarkSceneDirty"));
            Assert.That(rematcherText, Does.Not.Contain("SceneManager.GetActiveScene"));
        }

        [Test]
        public void PruneGeneratedGrassMesh_RemovesHitIslandAndKeepsOtherVertexStreams()
        {
            var mesh = CreateTwoQuadIslandGeneratedMesh();

            try
            {
                var keptColors = new[] { mesh.colors[4], mesh.colors[5], mesh.colors[6], mesh.colors[7] };
                var keptUv0 = new List<Vector2>();
                var keptUv1 = new List<Vector2>();
                mesh.GetUVs(0, keptUv0);
                mesh.GetUVs(1, keptUv1);
                keptUv0 = keptUv0.GetRange(4, 4);
                keptUv1 = keptUv1.GetRange(4, 4);

                var pruned = GrassBrushGeneratedMeshPruner.TryPruneTriangleIsland(mesh, 0, out var result);

                Assert.That(pruned, Is.True);
                Assert.That(result.removedTriangleCount, Is.EqualTo(2));
                Assert.That(result.removedVertexCount, Is.EqualTo(4));
                Assert.That(mesh.vertexCount, Is.EqualTo(4));
                Assert.That(mesh.triangles, Is.EqualTo(new[] { 0, 1, 2, 0, 2, 3 }));
                AssertColorsMatch(keptColors, mesh.colors);

                var actualUv0 = new List<Vector2>();
                var actualUv1 = new List<Vector2>();
                mesh.GetUVs(0, actualUv0);
                mesh.GetUVs(1, actualUv1);
                Assert.That(actualUv0, Is.EqualTo(keptUv0));
                Assert.That(actualUv1, Is.EqualTo(keptUv1));
            }
            finally
            {
                Object.DestroyImmediate(mesh);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_RejectsNonGrassBlockAsset()
        {
            const string outputFolder = "Assets/GrassBrushPruneScopeTestOutput";
            Mesh sceneMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPruneScopeTestOutput");
                }

                sceneMesh = CreateSingleTriangleMesh("Scene_ZD_HML1_mlczgc_floor01");
                AssetDatabase.CreateAsset(sceneMesh, $"{outputFolder}/Scene_ZD_HML1_mlczgc_floor01.asset");

                Assert.That(GrassBrushGeneratedMeshPruner.IsGeneratedGrassBlockMesh(sceneMesh, outputFolder), Is.False);
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_AllowsGrassBlockUnderOutputParentOutsideCurrentOutputFolder()
        {
            const string outputFolder = "Assets/GrassBrushCurrentPruneOutput";
            const string legacyFolder = "Assets/GrassBrushLegacyPruneOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var block = new GameObject("GrassBlock_01");
            Mesh legacyGrassMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushCurrentPruneOutput");
                }

                if (!AssetDatabase.IsValidFolder(legacyFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushLegacyPruneOutput");
                }

                legacyGrassMesh = CreateTwoQuadIslandGeneratedMesh();
                legacyGrassMesh.name = "GrassBlock_01";
                AssetDatabase.CreateAsset(legacyGrassMesh, $"{legacyFolder}/GrassBlock_01.asset");

                block.transform.SetParent(outputParent, false);
                AddMeshRenderer(block, legacyGrassMesh, ShadowCastingMode.Off, true);

                var ray = new Ray(new Vector3(0.5f, 0.5f, -2f), Vector3.forward);
                var pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(ray, outputFolder, outputParent, out var result);

                Assert.That(pruned, Is.True, result.message);
                Assert.That(result.removedTriangleCount, Is.EqualTo(2));
                Assert.That(legacyGrassMesh.vertexCount, Is.EqualTo(4));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                AssetDatabase.DeleteAsset(legacyFolder);
                Object.DestroyImmediate(outputParent.gameObject);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_UndoAndRedoRestoresHitIsland()
        {
            const string outputFolder = "Assets/GrassBrushPruneUndoTestOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var block = new GameObject("GrassBlock_01");
            Mesh grassMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPruneUndoTestOutput");
                }

                grassMesh = CreateTwoQuadIslandGeneratedMesh();
                grassMesh.name = "GrassBlock_01";
                AssetDatabase.CreateAsset(grassMesh, $"{outputFolder}/GrassBlock_01.asset");

                block.transform.SetParent(outputParent, false);
                AddMeshRenderer(block, grassMesh, ShadowCastingMode.Off, true);

                var ray = new Ray(new Vector3(0.5f, 0.5f, -2f), Vector3.forward);
                var pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(ray, outputFolder, outputParent, out var result);

                Assert.That(pruned, Is.True, result.message);
                Assert.That(result.message, Does.Contain("Ctrl+Z"));
                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));

                Undo.PerformUndo();
                Assert.That(grassMesh.vertexCount, Is.EqualTo(8));
                Assert.That(grassMesh.triangles.Length, Is.EqualTo(12));

                Undo.PerformRedo();
                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));
                Assert.That(grassMesh.triangles.Length, Is.EqualTo(6));
            }
            finally
            {
                Undo.ClearAll();
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_RestoreLastPrunedGrassRestoresMeshSnapshot()
        {
            const string outputFolder = "Assets/GrassBrushPruneSnapshotTestOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var block = new GameObject("GrassBlock_01");
            Mesh grassMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPruneSnapshotTestOutput");
                }

                grassMesh = CreateTwoQuadIslandGeneratedMesh();
                grassMesh.name = "GrassBlock_01";
                AssetDatabase.CreateAsset(grassMesh, $"{outputFolder}/GrassBlock_01.asset");

                var expectedVertices = grassMesh.vertices;
                var expectedTriangles = grassMesh.triangles;
                var expectedNormals = grassMesh.normals;
                var expectedTangents = grassMesh.tangents;
                var expectedColors = grassMesh.colors;
                var expectedBounds = grassMesh.bounds;
                var expectedUv0 = new List<Vector2>();
                var expectedUv1 = new List<Vector2>();
                grassMesh.GetUVs(0, expectedUv0);
                grassMesh.GetUVs(1, expectedUv1);

                block.transform.SetParent(outputParent, false);
                AddMeshRenderer(block, grassMesh, ShadowCastingMode.Off, true);

                var ray = new Ray(new Vector3(0.5f, 0.5f, -2f), Vector3.forward);
                var pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(ray, outputFolder, outputParent, out var pruneResult);

                Assert.That(pruned, Is.True, pruneResult.message);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));
                Assert.That(GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot, Is.True);

                var restored = GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out var restoreResult);

                Assert.That(restored, Is.True, restoreResult.message);
                Assert.That(restoreResult.message, Is.EqualTo("已恢复上次剔除草片。"));
                Assert.That(grassMesh.vertices, Is.EqualTo(expectedVertices));
                Assert.That(grassMesh.triangles, Is.EqualTo(expectedTriangles));
                Assert.That(grassMesh.normals, Is.EqualTo(expectedNormals));
                Assert.That(grassMesh.tangents, Is.EqualTo(expectedTangents));
                AssertColorsMatch(expectedColors, grassMesh.colors);
                Assert.That(grassMesh.bounds.center, Is.EqualTo(expectedBounds.center));
                Assert.That(grassMesh.bounds.size, Is.EqualTo(expectedBounds.size));

                var actualUv0 = new List<Vector2>();
                var actualUv1 = new List<Vector2>();
                grassMesh.GetUVs(0, actualUv0);
                grassMesh.GetUVs(1, actualUv1);
                Assert.That(actualUv0, Is.EqualTo(expectedUv0));
                Assert.That(actualUv1, Is.EqualTo(expectedUv1));
                Assert.That(GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot, Is.False);

                pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(ray, outputFolder, outputParent, out pruneResult);
                Assert.That(pruned, Is.True, pruneResult.message);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));
                Assert.That(GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot, Is.True);
            }
            finally
            {
                Undo.ClearAll();
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_RestoreLastPrunedGrassRestoresMultipleSnapshotsInLifoOrder()
        {
            const string outputFolder = "Assets/GrassBrushPruneMultiSnapshotTestOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var block = new GameObject("GrassBlock_01");
            Mesh grassMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPruneMultiSnapshotTestOutput");
                }

                grassMesh = CreateQuadIslandGeneratedMesh(4);
                grassMesh.name = "GrassBlock_01";
                AssetDatabase.CreateAsset(grassMesh, $"{outputFolder}/GrassBlock_01.asset");

                block.transform.SetParent(outputParent, false);
                AddMeshRenderer(block, grassMesh, ShadowCastingMode.Off, true);

                Assert.That(TryPruneAtX(grassMesh, outputFolder, outputParent, 0.5f), Is.True);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(12));
                Assert.That(TryPruneAtX(grassMesh, outputFolder, outputParent, 3.5f), Is.True);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(8));
                Assert.That(TryPruneAtX(grassMesh, outputFolder, outputParent, 6.5f), Is.True);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));

                Assert.That(GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out var restoreResult), Is.True, restoreResult.message);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(8));
                Assert.That(FirstVertexX(grassMesh), Is.EqualTo(6f));

                Assert.That(GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out restoreResult), Is.True, restoreResult.message);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(12));
                Assert.That(FirstVertexX(grassMesh), Is.EqualTo(3f));

                Assert.That(GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out restoreResult), Is.True, restoreResult.message);
                Assert.That(grassMesh.vertexCount, Is.EqualTo(16));
                Assert.That(FirstVertexX(grassMesh), Is.EqualTo(0f));
                Assert.That(GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot, Is.False);
            }
            finally
            {
                Undo.ClearAll();
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
            }
        }

        [Test]
        public void PruneGeneratedGrassMesh_RestoreHistoryKeepsOnlyLatestTenSnapshots()
        {
            const string outputFolder = "Assets/GrassBrushPruneSnapshotCapacityTestOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var block = new GameObject("GrassBlock_01");
            Mesh grassMesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPruneSnapshotCapacityTestOutput");
                }

                grassMesh = CreateQuadIslandGeneratedMesh(12);
                grassMesh.name = "GrassBlock_01";
                AssetDatabase.CreateAsset(grassMesh, $"{outputFolder}/GrassBlock_01.asset");

                block.transform.SetParent(outputParent, false);
                AddMeshRenderer(block, grassMesh, ShadowCastingMode.Off, true);

                for (var i = 0; i < 11; i++)
                {
                    Assert.That(TryPruneAtX(grassMesh, outputFolder, outputParent, i * 3f + 0.5f), Is.True);
                }

                Assert.That(grassMesh.vertexCount, Is.EqualTo(4));

                for (var i = 0; i < 10; i++)
                {
                    Assert.That(GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out var restoreResult), Is.True, restoreResult.message);
                }

                Assert.That(grassMesh.vertexCount, Is.EqualTo(44));
                Assert.That(FirstVertexX(grassMesh), Is.EqualTo(3f));
                Assert.That(GrassBrushGeneratedMeshPruner.HasRestorablePruneSnapshot, Is.False);
                Assert.That(GrassBrushGeneratedMeshPruner.RestoreLastPrunedGrass(out var finalResult), Is.False);
                Assert.That(finalResult.message, Does.Contain("没有可恢复"));
            }
            finally
            {
                Undo.ClearAll();
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
            }
        }

        [Test]
        public void GrassBrushGeneratedMeshPruner_SavesOnlyTargetGrassMeshAsset()
        {
            const string prunerPath = "Assets/Editor/GrassBrush/GrassBrushGeneratedMeshPruner.cs";
            const string windowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            var prunerText = File.ReadAllText(prunerPath);
            var windowText = File.ReadAllText(windowPath);

            Assert.That(prunerText, Does.Contain("AssetDatabase.SaveAssetIfDirty(mesh)"));
            Assert.That(prunerText, Does.Contain("Undo.SetCurrentGroupName(\"剔除草刷草片\")"));
            Assert.That(prunerText, Does.Contain("Undo.CollapseUndoOperations"));
            Assert.That(prunerText, Does.Contain("Undo.undoRedoPerformed"));
            Assert.That(prunerText, Does.Contain("SavePrunedMeshesAfterUndoRedo"));
            Assert.That(prunerText, Does.Contain("RestoreLastPrunedGrass"));
            Assert.That(prunerText, Does.Contain("AssetDatabase.SaveAssetIfDirty(snapshot.mesh)"));
            Assert.That(prunerText, Does.Contain("MaxPruneSnapshotHistory"));
            Assert.That(prunerText, Does.Not.Contain("AssetDatabase.SaveAssets()"));
            Assert.That(prunerText, Does.Not.Contain("EditorSceneManager.MarkSceneDirty"));
            Assert.That(prunerText, Does.Not.Contain("SceneManager.GetActiveScene"));
            Assert.That(windowText, Does.Contain("removeGeneratedGrassMode"));
            Assert.That(windowText, Does.Contain("TryPruneHitGrass"));
            Assert.That(windowText, Does.Contain("撤回上次剔除草片"));
            Assert.That(windowText, Does.Contain("RestoreLastPrunedGrass"));
        }

        [Test]
        public void BuildPreviewMesh_WritesBakedShadowToUv1X()
        {
            var source = CreateSingleTriangleMesh("GrassBrushBakedShadowUvSource");
            Mesh preview = null;
            var point = new GrassScatterPoint
            {
                itemIndex = 0,
                position = Vector3.zero,
                rotation = Quaternion.identity,
                scale = Vector3.one,
                normal = Vector3.up,
                groundColor = Color.green,
                bakedShadow = 0.42f,
                hasBakedShadow = true
            };

            try
            {
                preview = GrassBlockBuilder.BuildPreviewMesh(source, 0, Matrix4x4.identity, point);
                var uv1 = new List<Vector2>();
                preview.GetUVs(1, uv1);

                Assert.That(uv1.Count, Is.EqualTo(preview.vertexCount));
                foreach (var uv in uv1)
                {
                    Assert.That(uv.x, Is.EqualTo(0.42f).Within(0.0001f));
                    Assert.That(uv.y, Is.EqualTo(0f).Within(0.0001f));
                }
            }
            finally
            {
                Object.DestroyImmediate(source);
                if (preview != null)
                {
                    Object.DestroyImmediate(preview);
                }
            }
        }

        [Test]
        public void BuildPreviewMesh_DefaultsMissingBakedShadowToOne()
        {
            var source = CreateSingleTriangleMesh("GrassBrushDefaultBakedShadowUvSource");
            Mesh preview = null;
            var point = new GrassScatterPoint
            {
                itemIndex = 0,
                position = Vector3.zero,
                rotation = Quaternion.identity,
                scale = Vector3.one,
                normal = Vector3.up,
                groundColor = Color.green
            };

            try
            {
                preview = GrassBlockBuilder.BuildPreviewMesh(source, 0, Matrix4x4.identity, point);
                var uv1 = new List<Vector2>();
                preview.GetUVs(1, uv1);

                Assert.That(uv1.Count, Is.EqualTo(preview.vertexCount));
                foreach (var uv in uv1)
                {
                    Assert.That(uv.x, Is.EqualTo(1f).Within(0.0001f));
                }
            }
            finally
            {
                Object.DestroyImmediate(source);
                if (preview != null)
                {
                    Object.DestroyImmediate(preview);
                }
            }
        }

        [Test]
        public void Grass08Material_DoesNotRequireLegacyTipAdditiveControls()
        {
            const string materialPath = "Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Mats/grass08.mat";
            if (!File.Exists(materialPath))
            {
                Assert.Ignore($"Legacy material fixture is not present in this project: {materialPath}");
            }

            var materialText = File.ReadAllText(materialPath);

            Assert.That(materialText, Does.Contain("- _GroundMatchStrength: 1"));
            Assert.That(materialText, Does.Not.Contain("- _TipAddIntensity: 0.18"));
            Assert.That(materialText, Does.Not.Contain("- _TipAddColor: {r: 1, g: 0.95, b: 0.65, a: 1}"));
        }

        [Test]
        public void AddTemporaryColliders_AddsOnlyMissingMeshColliders()
        {
            var root = new GameObject("root");
            var missingCollider = new GameObject("missing");
            var existingCollider = new GameObject("existing");
            try
            {
                missingCollider.transform.SetParent(root.transform);
                existingCollider.transform.SetParent(root.transform);
                missingCollider.AddComponent<MeshFilter>().sharedMesh = new Mesh();
                existingCollider.AddComponent<MeshFilter>().sharedMesh = new Mesh();
                existingCollider.AddComponent<BoxCollider>();

                var added = GrassBrushTemporaryColliderUtility.AddTemporaryColliders(new[] { root });

                Assert.That(added, Is.EqualTo(1));
                Assert.That(missingCollider.GetComponent<MeshCollider>(), Is.Not.Null);
                Assert.That(missingCollider.GetComponent<GrassBrushTemporaryColliderMarker>(), Is.Not.Null);
                Assert.That(existingCollider.GetComponent<MeshCollider>(), Is.Null);
            }
            finally
            {
                Object.DestroyImmediate(root);
            }
        }

        [Test]
        public void ClearTemporaryColliders_RemovesOnlyMarkedColliders()
        {
            var marked = new GameObject("marked");
            var unmarked = new GameObject("unmarked");
            var markedMesh = new Mesh();
            try
            {
                marked.AddComponent<MeshFilter>().sharedMesh = markedMesh;
                marked.AddComponent<MeshCollider>();
                marked.AddComponent<GrassBrushTemporaryColliderMarker>();
                unmarked.AddComponent<MeshCollider>();

                var removed = GrassBrushTemporaryColliderUtility.ClearTemporaryColliders(new[] { marked });

                Assert.That(removed, Is.EqualTo(1));
                Assert.That(marked == null, Is.False);
                Assert.That(marked.GetComponent<MeshCollider>(), Is.Null);
                Assert.That(marked.GetComponent<GrassBrushTemporaryColliderMarker>(), Is.Null);
                Assert.That(unmarked.GetComponent<MeshCollider>(), Is.Not.Null);
            }
            finally
            {
                Object.DestroyImmediate(marked);
                Object.DestroyImmediate(unmarked);
                Object.DestroyImmediate(markedMesh);
            }
        }

        [Test]
        public void ClearTemporaryColliders_RemovesEmptyTemporaryShells()
        {
            var root = new GameObject("root");
            var markedShell = new GameObject("marked");
            var missingShell = new GameObject("missing");
            var realGround = new GameObject("realGround");
            var realGroundMesh = new Mesh();

            try
            {
                markedShell.transform.SetParent(root.transform);
                missingShell.transform.SetParent(root.transform);
                realGround.transform.SetParent(root.transform);
                markedShell.AddComponent<MeshCollider>();
                markedShell.AddComponent<GrassBrushTemporaryColliderMarker>();
                missingShell.AddComponent<MeshFilter>();
                realGround.AddComponent<MeshFilter>().sharedMesh = realGroundMesh;
                realGround.AddComponent<MeshCollider>();
                realGround.AddComponent<GrassBrushTemporaryColliderMarker>();

                var removed = GrassBrushTemporaryColliderUtility.ClearTemporaryColliders(new[] { root });

                Assert.That(removed, Is.EqualTo(3));
                Assert.That(markedShell == null, Is.True);
                Assert.That(missingShell == null, Is.True);
                Assert.That(realGround == null, Is.False);
                Assert.That(realGround.GetComponent<MeshCollider>(), Is.Null);
                Assert.That(realGround.GetComponent<GrassBrushTemporaryColliderMarker>(), Is.Null);
                Assert.That(realGround.GetComponent<MeshFilter>(), Is.Not.Null);
            }
            finally
            {
                Object.DestroyImmediate(root);
                if (markedShell != null)
                {
                    Object.DestroyImmediate(markedShell);
                }

                if (missingShell != null)
                {
                    Object.DestroyImmediate(missingShell);
                }

                if (realGround != null)
                {
                    Object.DestroyImmediate(realGround);
                }

                Object.DestroyImmediate(realGroundMesh);
            }
        }

        [Test]
        public void BuildBlocks_UsesGrassItemMaterial()
        {
            const string outputFolder = "Assets/GrassBrushTestOutput";
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushTestMaterial"
            };
            var parent = new GameObject("GrassBrushTestParent").transform;
            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushTestOutput");
                }

                var mesh = new Mesh
                {
                    vertices = new[]
                    {
                        Vector3.zero,
                        Vector3.up,
                        Vector3.right
                    },
                    triangles = new[] { 0, 1, 2 },
                    uv = new[]
                    {
                        Vector2.zero,
                        Vector2.up,
                        Vector2.right
                    }
                };
                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = mesh,
                    materialTemplate = material
                });

                var points = new[]
                {
                    new GrassScatterPoint
                    {
                        itemIndex = 0,
                        position = Vector3.zero,
                        rotation = Quaternion.identity,
                        scale = Vector3.one,
                        normal = Vector3.up,
                        groundColor = Color.green
                    }
                };

                var blocks = GrassBlockBuilder.BuildBlocks(profile, points, parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                Assert.That(blocks[0].GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(material));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void BuildBlocks_NamesFirstGeneratedMeshWithTwoDigitSequence()
        {
            const string outputFolder = "Assets/GrassBrushFirstSequenceTestOutput";
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushFirstSequenceMaterial"
            };
            var parent = new GameObject("GrassBrushFirstSequenceParent").transform;
            var sourceMesh = CreateSingleTriangleMesh("GrassBrushFirstSequenceSource");
            var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushFirstSequenceTestOutput");
                }

                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = sourceMesh,
                    materialTemplate = material
                });

                var blocks = GrassBlockBuilder.BuildBlocks(profile, CreateSingleGrassPoint(), parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                Assert.That(blocks[0].name, Is.EqualTo("GrassBlock_01"));
                Assert.That(AssetDatabase.GetAssetPath(blocks[0].GetComponent<MeshFilter>().sharedMesh), Is.EqualTo($"{outputFolder}/GrassBlock_01.asset"));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(sourceMesh);
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void BuildBlocks_ContinuesTwoDigitSequenceAfterExistingGrassBlocks()
        {
            const string outputFolder = "Assets/GrassBrushContinueSequenceTestOutput";
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushContinueSequenceMaterial"
            };
            var parent = new GameObject("GrassBrushContinueSequenceParent").transform;
            var sourceMesh = CreateSingleTriangleMesh("GrassBrushContinueSequenceSource");
            var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushContinueSequenceTestOutput");
                }

                for (var i = 1; i <= 7; i++)
                {
                    var existing = CreateSingleTriangleMesh($"GrassBlock_{i:D2}");
                    AssetDatabase.CreateAsset(existing, $"{outputFolder}/GrassBlock_{i:D2}.asset");
                }

                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = sourceMesh,
                    materialTemplate = material
                });

                var blocks = GrassBlockBuilder.BuildBlocks(profile, CreateSingleGrassPoint(), parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                Assert.That(blocks[0].name, Is.EqualTo("GrassBlock_08"));
                Assert.That(AssetDatabase.GetAssetPath(blocks[0].GetComponent<MeshFilter>().sharedMesh), Is.EqualTo($"{outputFolder}/GrassBlock_08.asset"));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(sourceMesh);
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void BuildBlocks_UsesPrefabSourceMaterialWhenItemMaterialMissing()
        {
            const string outputFolder = "Assets/GrassBrushSourceMaterialTestOutput";
            var sourceMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushSourceMaterial"
            };
            var sourceRoot = new GameObject("GrassBrushSourcePrefab");
            var parent = new GameObject("GrassBrushSourceMaterialParent").transform;
            Mesh mesh = null;
            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushSourceMaterialTestOutput");
                }

                mesh = new Mesh
                {
                    vertices = new[]
                    {
                        Vector3.zero,
                        Vector3.up,
                        Vector3.right
                    },
                    triangles = new[] { 0, 1, 2 },
                    uv = new[]
                    {
                        Vector2.zero,
                        Vector2.up,
                        Vector2.right
                    }
                };
                sourceRoot.AddComponent<MeshFilter>().sharedMesh = mesh;
                sourceRoot.AddComponent<MeshRenderer>().sharedMaterial = sourceMaterial;

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    prefab = sourceRoot
                });

                var points = new[]
                {
                    new GrassScatterPoint
                    {
                        itemIndex = 0,
                        position = Vector3.zero,
                        rotation = Quaternion.identity,
                        scale = Vector3.one,
                        normal = Vector3.up,
                        groundColor = Color.green
                    }
                };

                var blocks = GrassBlockBuilder.BuildBlocks(profile, points, parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                Assert.That(blocks[0].GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(sourceMaterial));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(sourceRoot);
                Object.DestroyImmediate(sourceMaterial);
                if (mesh != null)
                {
                    Object.DestroyImmediate(mesh);
                }
            }
        }

        [Test]
        public void BuildBlocks_UsesSubmeshMaterialsAndTriangles()
        {
            const string outputFolder = "Assets/GrassBrushSubmeshMaterialTestOutput";
            var firstMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushFirstSubmeshMaterial"
            };
            var secondMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushSecondSubmeshMaterial"
            };
            var sourceRoot = new GameObject("GrassBrushSubmeshSourcePrefab");
            var parent = new GameObject("GrassBrushSubmeshMaterialParent").transform;
            Mesh mesh = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushSubmeshMaterialTestOutput");
                }

                mesh = new Mesh
                {
                    vertices = new[]
                    {
                        new Vector3(0f, 0f, 0f),
                        new Vector3(0f, 1f, 0f),
                        new Vector3(1f, 0f, 0f),
                        new Vector3(2f, 0f, 0f),
                        new Vector3(2f, 1f, 0f),
                        new Vector3(3f, 0f, 0f)
                    },
                    uv = new[]
                    {
                        Vector2.zero,
                        Vector2.up,
                        Vector2.right,
                        Vector2.zero,
                        Vector2.up,
                        Vector2.right
                    }
                };
                mesh.subMeshCount = 2;
                mesh.SetTriangles(new[] { 0, 1, 2 }, 0);
                mesh.SetTriangles(new[] { 3, 4, 5 }, 1);
                mesh.RecalculateBounds();

                sourceRoot.AddComponent<MeshFilter>().sharedMesh = mesh;
                sourceRoot.AddComponent<MeshRenderer>().sharedMaterials = new[] { firstMaterial, secondMaterial };

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    prefab = sourceRoot
                });

                var points = new[]
                {
                    new GrassScatterPoint
                    {
                        itemIndex = 0,
                        position = IslandColorTestOrigin,
                        rotation = Quaternion.identity,
                        scale = Vector3.one,
                        normal = Vector3.up,
                        groundColor = Color.green
                    }
                };

                var blocks = GrassBlockBuilder.BuildBlocks(profile, points, parent);

                Assert.That(blocks.Count, Is.EqualTo(2));
                Assert.That(blocks[0].GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(firstMaterial));
                Assert.That(blocks[1].GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(secondMaterial));
                Assert.That(blocks[0].GetComponent<MeshFilter>().sharedMesh.triangles, Has.Length.EqualTo(3));
                Assert.That(blocks[1].GetComponent<MeshFilter>().sharedMesh.triangles, Has.Length.EqualTo(3));
                Assert.That(blocks[0].GetComponent<MeshFilter>().sharedMesh.colors[0].g, Is.GreaterThan(0.9f));
                Assert.That(blocks[1].GetComponent<MeshFilter>().sharedMesh.colors[0].g, Is.GreaterThan(0.9f));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(sourceRoot);
                Object.DestroyImmediate(firstMaterial);
                Object.DestroyImmediate(secondMaterial);
                if (mesh != null)
                {
                    Object.DestroyImmediate(mesh);
                }
            }
        }

        [Test]
        public void BuildBlocks_SamplesDisconnectedGrassIslandsIndependently()
        {
            const string outputFolder = "Assets/GrassBrushIslandColorTestOutput";
            var source = CreateTwoIslandGrassMesh();
            var leftGround = CreateColoredGround("GrassBrushBuildLeftGround", IslandColorTestOrigin + new Vector3(-1f, -0.01f, 0f), Color.red);
            var rightGround = CreateColoredGround("GrassBrushBuildRightGround", IslandColorTestOrigin + new Vector3(1f, -0.01f, 0f), Color.green);
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushIslandMaterial"
            };
            var parent = new GameObject("GrassBrushIslandColorParent").transform;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushIslandColorTestOutput");
                }

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = source,
                    materialTemplate = material
                });

                var points = new[]
                {
                    new GrassScatterPoint
                    {
                        itemIndex = 0,
                        position = IslandColorTestOrigin,
                        rotation = Quaternion.identity,
                        scale = Vector3.one,
                        normal = Vector3.up,
                        groundColor = Color.blue
                    }
                };

                var blocks = GrassBlockBuilder.BuildBlocks(profile, points, parent);
                var colors = blocks[0].GetComponent<MeshFilter>().sharedMesh.colors;

                Assert.That(colors[0].r, Is.GreaterThan(0.9f));
                Assert.That(colors[0].g, Is.LessThan(0.1f));
                Assert.That(colors[3].g, Is.GreaterThan(0.9f));
                Assert.That(colors[3].r, Is.LessThan(0.1f));
                Assert.That(colors[1].a, Is.GreaterThan(0.9f));
                Assert.That(colors[4].a, Is.GreaterThan(0.9f));
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                DestroyColoredGround(leftGround);
                DestroyColoredGround(rightGround);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void BuildBlocks_DisablesShadowCastingAndUsesBlendProbesButPreservesReceiveShadowsOnGeneratedRenderers()
        {
            const string outputFolder = "Assets/GrassBrushShadowModeTestOutput";
            var source = CreateTwoIslandGrassMesh();
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushShadowModeMaterial"
            };
            var parent = new GameObject("GrassBrushShadowModeParent").transform;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushShadowModeTestOutput");
                }

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = source,
                    materialTemplate = material
                });

                var point = new GrassScatterPoint
                {
                    itemIndex = 0,
                    position = IslandColorTestOrigin,
                    rotation = Quaternion.identity,
                    scale = Vector3.one,
                    normal = Vector3.up,
                    groundColor = Color.green
                };

                var blocks = GrassBlockBuilder.BuildBlocks(profile, new[] { point }, parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                var renderer = blocks[0].GetComponent<MeshRenderer>();
                Assert.That(renderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.Off));
                Assert.That(renderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.BlendProbes));
                Assert.That(renderer.receiveShadows, Is.True);
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void RepairGeneratedRenderers_OnlyRepairsOutputParentChildrenUsingOutputFolderMeshes()
        {
            const string outputFolder = "Assets/GrassBrushShadowRepairTestOutput";
            var outputParent = new GameObject("GrassBrushGenerated").transform;
            var parentChild = new GameObject("GrassBlock_ParentChild");
            var parentUnrelated = new GameObject("SceneRock_UnderOutputParent");
            var orphan = new GameObject("GrassBlock_Orphan");
            var sourceInstance = new GameObject("GrassBrush_SourceInstance");
            var materialSourceInstance = new GameObject("milin_grass05");
            var unrelated = new GameObject("SceneRock_Unrelated");
            Mesh generatedMesh = null;
            Mesh sourceMesh = null;
            Mesh materialSourceMesh = null;
            Mesh unrelatedMesh = null;
            Material sourceMaterial = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushShadowRepairTestOutput");
                }

                generatedMesh = CreateSingleTriangleMesh("GrassBrushGeneratedMesh");
                sourceMesh = CreateSingleTriangleMesh("GrassBrushSourceMesh");
                materialSourceMesh = CreateSingleTriangleMesh("milin_grass05");
                unrelatedMesh = CreateSingleTriangleMesh("SceneRockMesh");
                sourceMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
                {
                    name = "grass08"
                };
                var generatedMeshPath = $"{outputFolder}/Generated.asset";
                var sourceMeshPath = $"{outputFolder}/Source.asset";
                AssetDatabase.CreateAsset(generatedMesh, generatedMeshPath);
                AssetDatabase.CreateAsset(sourceMesh, sourceMeshPath);
                AssetDatabase.SaveAssets();

                parentChild.transform.SetParent(outputParent, false);
                parentUnrelated.transform.SetParent(outputParent, false);
                var parentRenderer = AddMeshRenderer(parentChild, generatedMesh, ShadowCastingMode.On, true);
                var parentUnrelatedRenderer = AddMeshRenderer(parentUnrelated, unrelatedMesh, ShadowCastingMode.On, true);
                var orphanRenderer = AddMeshRenderer(orphan, generatedMesh, ShadowCastingMode.On, true);
                var sourceRenderer = AddMeshRenderer(sourceInstance, sourceMesh, ShadowCastingMode.On, true);
                var materialSourceRenderer = AddMeshRenderer(materialSourceInstance, materialSourceMesh, ShadowCastingMode.On, true);
                var unrelatedRenderer = AddMeshRenderer(unrelated, unrelatedMesh, ShadowCastingMode.On, true);
                materialSourceRenderer.sharedMaterial = sourceMaterial;
                unrelatedRenderer.sharedMaterial = sourceMaterial;
                parentUnrelatedRenderer.lightProbeUsage = LightProbeUsage.Off;
                orphanRenderer.lightProbeUsage = LightProbeUsage.Off;
                sourceRenderer.lightProbeUsage = LightProbeUsage.Off;
                materialSourceRenderer.lightProbeUsage = LightProbeUsage.Off;
                unrelatedRenderer.lightProbeUsage = LightProbeUsage.Off;
                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = sourceMesh,
                    materialTemplate = sourceMaterial
                });

                var repaired = GrassBrushShadowUtility.RepairGeneratedRenderers(profile, outputParent);

                Assert.That(repaired, Is.EqualTo(1));
                Assert.That(parentRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.Off));
                Assert.That(parentRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.BlendProbes));
                Assert.That(parentRenderer.receiveShadows, Is.True);
                Assert.That(parentUnrelatedRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.On));
                Assert.That(parentUnrelatedRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.Off));
                Assert.That(parentUnrelatedRenderer.receiveShadows, Is.True);
                Assert.That(orphanRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.On));
                Assert.That(orphanRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.Off));
                Assert.That(orphanRenderer.receiveShadows, Is.True);
                Assert.That(sourceRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.On));
                Assert.That(sourceRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.Off));
                Assert.That(sourceRenderer.receiveShadows, Is.True);
                Assert.That(materialSourceRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.On));
                Assert.That(materialSourceRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.Off));
                Assert.That(materialSourceRenderer.receiveShadows, Is.True);
                Assert.That(unrelatedRenderer.shadowCastingMode, Is.EqualTo(ShadowCastingMode.On));
                Assert.That(unrelatedRenderer.lightProbeUsage, Is.EqualTo(LightProbeUsage.Off));
                Assert.That(unrelatedRenderer.receiveShadows, Is.True);
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(outputParent.gameObject);
                Object.DestroyImmediate(orphan);
                Object.DestroyImmediate(sourceInstance);
                Object.DestroyImmediate(materialSourceInstance);
                Object.DestroyImmediate(unrelated);
                Object.DestroyImmediate(sourceMaterial);
                if (materialSourceMesh != null)
                {
                    Object.DestroyImmediate(materialSourceMesh);
                }
                if (unrelatedMesh != null)
                {
                    Object.DestroyImmediate(unrelatedMesh);
                }
            }
        }

        [Test]
        public void BuildBlocks_MatchesPreviewMaterialUvAndVertexColorsForSamePoint()
        {
            const string outputFolder = "Assets/GrassBrushPreviewGeneratedParityTestOutput";
            var source = CreateTwoIslandGrassMesh();
            var leftGround = CreateColoredGround("GrassBrushParityLeftGround", IslandColorTestOrigin + new Vector3(-1f, -0.01f, 0f), Color.red);
            var rightGround = CreateColoredGround("GrassBrushParityRightGround", IslandColorTestOrigin + new Vector3(1f, -0.01f, 0f), Color.green);
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushParityMaterial"
            };
            var parent = new GameObject("GrassBrushParityParent").transform;
            Mesh preview = null;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPreviewGeneratedParityTestOutput");
                }

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = source,
                    materialTemplate = material
                });

                var point = new GrassScatterPoint
                {
                    itemIndex = 0,
                    position = IslandColorTestOrigin,
                    rotation = Quaternion.identity,
                    scale = Vector3.one,
                    normal = Vector3.up,
                    groundColor = Color.blue
                };

                var previewBuilder = typeof(GrassBlockBuilder).GetMethod(
                    "BuildPreviewMesh",
                    BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static);
                Assert.That(previewBuilder, Is.Not.Null);
                preview = (Mesh)previewBuilder.Invoke(null, new object[] { source, 0, Matrix4x4.identity, point });
                var blocks = GrassBlockBuilder.BuildBlocks(profile, new[] { point }, parent);

                Assert.That(blocks.Count, Is.EqualTo(1));
                Assert.That(blocks[0].GetComponent<MeshRenderer>().sharedMaterial, Is.SameAs(material));

                var generated = blocks[0].GetComponent<MeshFilter>().sharedMesh;
                Assert.That(generated.vertices, Is.EqualTo(preview.vertices));
                Assert.That(generated.uv, Is.EqualTo(preview.uv));
                Assert.That(generated.triangles, Is.EqualTo(preview.triangles));
                AssertColorsMatch(preview.colors, generated.colors);
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                DestroyColoredGround(leftGround);
                DestroyColoredGround(rightGround);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(source);
                if (preview != null)
                {
                    Object.DestroyImmediate(preview);
                }
            }
        }

        [Test]
        public void BuildBlocks_KeepsGeneratedWorldPositionsMatchingPreviewWhenParentIsTransformed()
        {
            const string outputFolder = "Assets/GrassBrushPreviewParentTransformParityTestOutput";
            var source = CreateTwoIslandGrassMesh();
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushParentTransformParityMaterial"
            };
            var parent = new GameObject("GrassBrushParentTransformParityParent").transform;

            try
            {
                if (!AssetDatabase.IsValidFolder(outputFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushPreviewParentTransformParityTestOutput");
                }

                parent.position = new Vector3(10f, 2f, -3f);
                parent.rotation = Quaternion.Euler(0f, 35f, 0f);
                parent.localScale = new Vector3(2f, 1.5f, 0.75f);

                var profile = ScriptableObject.CreateInstance<GrassBrushProfile>();
                profile.outputFolder = outputFolder;
                profile.items.Add(new GrassBrushItem
                {
                    mesh = source,
                    materialTemplate = material
                });

                var point = new GrassScatterPoint
                {
                    itemIndex = 0,
                    position = IslandColorTestOrigin,
                    rotation = Quaternion.Euler(0f, 20f, 0f),
                    scale = Vector3.one,
                    normal = Vector3.up,
                    groundColor = Color.blue
                };

                var expectedMatrix = Matrix4x4.TRS(point.position, point.rotation, point.scale);
                var blocks = GrassBlockBuilder.BuildBlocks(profile, new[] { point }, parent);

                Assert.That(blocks.Count, Is.EqualTo(1));

                var generatedMesh = blocks[0].GetComponent<MeshFilter>().sharedMesh;
                var generatedTransform = blocks[0].transform;
                for (var i = 0; i < source.vertexCount; i++)
                {
                    var expected = expectedMatrix.MultiplyPoint3x4(source.vertices[i]);
                    var actual = generatedTransform.TransformPoint(generatedMesh.vertices[i]);
                    AssertVector3Approximately(actual, expected, $"Vertex {i}");
                }
            }
            finally
            {
                AssetDatabase.DeleteAsset(outputFolder);
                Object.DestroyImmediate(parent.gameObject);
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(source);
            }
        }

        [Test]
        public void ResolvePreviewMaterial_UsesItemMaterialBeforeSourceAndFallback()
        {
            var itemMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushPreviewItem"
            };
            var sourceMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushPreviewSource"
            };
            var fallbackMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushPreviewFallback"
            };

            try
            {
                var itemOverrideResolved = GrassBrushWindow.ResolvePreviewMaterial(itemMaterial, sourceMaterial, fallbackMaterial);
                var itemResolved = GrassBrushWindow.ResolvePreviewMaterial(itemMaterial, null, fallbackMaterial);
                var sourceResolved = GrassBrushWindow.ResolvePreviewMaterial(null, sourceMaterial, fallbackMaterial);
                var fallbackResolved = GrassBrushWindow.ResolvePreviewMaterial(null, null, fallbackMaterial);

                Assert.That(itemOverrideResolved, Is.SameAs(itemMaterial));
                Assert.That(itemResolved, Is.SameAs(itemMaterial));
                Assert.That(sourceResolved, Is.SameAs(sourceMaterial));
                Assert.That(fallbackResolved, Is.SameAs(fallbackMaterial));
            }
            finally
            {
                Object.DestroyImmediate(itemMaterial);
                Object.DestroyImmediate(sourceMaterial);
                Object.DestroyImmediate(fallbackMaterial);
            }
        }

        [Test]
        public void ResolveMaterial_UsesSamePriorityForPreviewAndGeneratedBlocks()
        {
            var itemMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            var firstSourceMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            var secondSourceMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));
            var fallbackMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"));

            try
            {
                Assert.That(
                    GrassBrushSourceUtility.ResolveMaterial(itemMaterial, new[] { firstSourceMaterial }, 0, fallbackMaterial),
                    Is.SameAs(itemMaterial));
                Assert.That(
                    GrassBrushSourceUtility.ResolveMaterial(null, new[] { firstSourceMaterial, secondSourceMaterial }, 1, fallbackMaterial),
                    Is.SameAs(secondSourceMaterial));
                Assert.That(
                    GrassBrushSourceUtility.ResolveMaterial(null, new Material[] { null }, 0, fallbackMaterial),
                    Is.SameAs(fallbackMaterial));
            }
            finally
            {
                Object.DestroyImmediate(itemMaterial);
                Object.DestroyImmediate(firstSourceMaterial);
                Object.DestroyImmediate(secondSourceMaterial);
                Object.DestroyImmediate(fallbackMaterial);
            }
        }

        [Test]
        public void TrySampleTexture_UnreadableTextureSamplesWithoutChangingImporter()
        {
            const string testFolder = "Assets/GrassBrushSamplerTest";
            const string texturePath = testFolder + "/GroundColor.png";
            var material = new Material(Shader.Find("SampleProject/Env/GrassBrushLit"))
            {
                name = "GrassBrushSamplerMaterial"
            };

            try
            {
                if (!AssetDatabase.IsValidFolder(testFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushSamplerTest");
                }

                var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                texture.SetPixel(0, 0, Color.yellow);
                texture.filterMode = FilterMode.Point;
                texture.Apply();
                System.IO.File.WriteAllBytes(texturePath, texture.EncodeToPNG());
                Object.DestroyImmediate(texture);
                AssetDatabase.ImportAsset(texturePath);

                var importer = (TextureImporter)AssetImporter.GetAtPath(texturePath);
                importer.sRGBTexture = false;
                importer.filterMode = FilterMode.Point;
                importer.isReadable = false;
                importer.SaveAndReimport();

                var importedTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(texturePath);
                material.SetTexture("_BaseMap", importedTexture);
                material.SetTextureScale("_BaseMap", new Vector2(0.5f, 0.5f));
                material.SetTextureOffset("_BaseMap", new Vector2(0.5f, 0.5f));

                var method = typeof(GroundColorSampler).GetMethod(
                    "TrySampleTexture",
                    BindingFlags.NonPublic | BindingFlags.Static);
                var args = new object[]
                {
                    importedTexture,
                    material,
                    new Vector2(0.5f, 0.5f),
                    Color.white,
                    string.Empty
                };

                var beforeWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");
                var sampled = (bool)method.Invoke(null, args);
                var afterWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");
                importer = (TextureImporter)AssetImporter.GetAtPath(texturePath);
                var sampledColor = (Color)args[3];

                Assert.That(sampled, Is.True);
                Assert.That(sampledColor.r, Is.GreaterThan(0.9f));
                Assert.That(sampledColor.g, Is.GreaterThan(0.9f));
                Assert.That(sampledColor.b, Is.LessThan(0.2f));
                Assert.That(GroundColorSampler.ReadableTextureCacheCountForTests, Is.EqualTo(1));
                Assert.That(afterWriteTime, Is.EqualTo(beforeWriteTime));
                Assert.That(importer.isReadable, Is.False);

                var secondArgs = new object[]
                {
                    importedTexture,
                    material,
                    new Vector2(0.5f, 0.5f),
                    Color.white,
                    string.Empty
                };
                var beforeSecondWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");
                var sampledAgain = (bool)method.Invoke(null, secondArgs);
                var afterSecondWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");

                Assert.That(sampledAgain, Is.True);
                Assert.That(GroundColorSampler.ReadableTextureCacheCountForTests, Is.EqualTo(1));
                Assert.That(afterSecondWriteTime, Is.EqualTo(beforeSecondWriteTime));
            }
            finally
            {
                AssetDatabase.DeleteAsset(testFolder);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void TrySampleTexture_MultipliesSampledTextureByMaterialColor()
        {
            var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushTintedGroundMaterial"
            };

            try
            {
                texture.SetPixel(0, 0, new Color(0.8f, 0.6f, 0.4f, 1f));
                texture.Apply();
                material.SetTexture("_BaseMap", texture);
                material.SetColor("_BaseColor", new Color(0.5f, 0.25f, 0.75f, 1f));

                var method = typeof(GroundColorSampler).GetMethod(
                    "TrySampleTexture",
                    BindingFlags.NonPublic | BindingFlags.Static);
                var args = new object[]
                {
                    texture,
                    material,
                    new Vector2(0.5f, 0.5f),
                    Color.white,
                    string.Empty
                };

                var sampled = (bool)method.Invoke(null, args);
                var sampledColor = (Color)args[3];

                Assert.That(sampled, Is.True);
                Assert.That(sampledColor.r, Is.EqualTo(0.4f).Within(0.01f));
                Assert.That(sampledColor.g, Is.EqualTo(0.15f).Within(0.01f));
                Assert.That(sampledColor.b, Is.EqualTo(0.3f).Within(0.01f));
            }
            finally
            {
                Object.DestroyImmediate(texture);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void Sample_UsesMaterialFromHitSubmesh()
        {
            var ground = new GameObject("GrassBrushSubmeshGround");
            var firstMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushFirstGroundMaterial"
            };
            var secondMaterial = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = "GrassBrushSecondGroundMaterial"
            };
            var firstTexture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            var secondTexture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            Mesh mesh = null;

            try
            {
                firstTexture.SetPixel(0, 0, Color.red);
                secondTexture.SetPixel(0, 0, Color.green);
                firstTexture.Apply();
                secondTexture.Apply();
                firstMaterial.SetTexture("_BaseMap", firstTexture);
                secondMaterial.SetTexture("_BaseMap", secondTexture);

                mesh = new Mesh
                {
                    vertices = new[]
                    {
                        new Vector3(-1f, 0f, -1f),
                        new Vector3(-1f, 0f, 1f),
                        new Vector3(0f, 0f, -1f),
                        new Vector3(1f, 0f, -1f),
                        new Vector3(1f, 0f, 1f),
                        new Vector3(0f, 0f, 1f)
                    },
                    uv = new[]
                    {
                        Vector2.zero,
                        Vector2.up,
                        Vector2.right,
                        Vector2.zero,
                        Vector2.right,
                        Vector2.up
                    }
                };
                mesh.subMeshCount = 2;
                mesh.SetTriangles(new[] { 0, 1, 2 }, 0);
                mesh.SetTriangles(new[] { 3, 5, 4 }, 1);
                mesh.RecalculateBounds();

                ground.AddComponent<MeshFilter>().sharedMesh = mesh;
                ground.AddComponent<MeshRenderer>().sharedMaterials = new[] { firstMaterial, secondMaterial };
                ground.AddComponent<MeshCollider>().sharedMesh = mesh;

                var ray = new Ray(new Vector3(0.75f, 1f, 0f), Vector3.down);
                Assert.That(ground.GetComponent<MeshCollider>().Raycast(ray, out var hit, 5f), Is.True);

                var sample = GroundColorSampler.Sample(hit);

                Assert.That(sample.status, Is.EqualTo(GroundColorSampleStatus.Texture));
                Assert.That(sample.color.g, Is.GreaterThan(0.9f));
                Assert.That(sample.color.r, Is.LessThan(0.1f));
            }
            finally
            {
                Object.DestroyImmediate(ground);
                Object.DestroyImmediate(firstMaterial);
                Object.DestroyImmediate(secondMaterial);
                Object.DestroyImmediate(firstTexture);
                Object.DestroyImmediate(secondTexture);
                if (mesh != null)
                {
                    Object.DestroyImmediate(mesh);
                }
            }
        }

        private static Mesh CreateTwoIslandGrassMesh()
        {
            return new Mesh
            {
                name = "GrassBrushTwoIslandGrass",
                vertices = new[]
                {
                    new Vector3(-1f, 0f, 0f),
                    new Vector3(-1f, 1f, 0f),
                    new Vector3(-0.8f, 0f, 0f),
                    new Vector3(1f, 0f, 0f),
                    new Vector3(1f, 1f, 0f),
                    new Vector3(0.8f, 0f, 0f)
                },
                triangles = new[] { 0, 1, 2, 3, 4, 5 },
                uv = new[]
                {
                    Vector2.zero,
                    Vector2.up,
                    Vector2.right,
                    Vector2.zero,
                    Vector2.up,
                    Vector2.right
                }
            };
        }

        private static Mesh CreateSingleTriangleMesh(string name)
        {
            return new Mesh
            {
                name = name,
                vertices = new[]
                {
                    Vector3.zero,
                    Vector3.up,
                    Vector3.right
                },
                triangles = new[] { 0, 1, 2 },
                uv = new[]
                {
                    Vector2.zero,
                    Vector2.up,
                    Vector2.right
                }
            };
        }

        private static GrassScatterPoint[] CreateSingleGrassPoint()
        {
            return new[]
            {
                new GrassScatterPoint
                {
                    itemIndex = 0,
                    position = Vector3.zero,
                    rotation = Quaternion.identity,
                    scale = Vector3.one,
                    normal = Vector3.up,
                    groundColor = Color.green
                }
            };
        }

        private static Mesh CreateTwoQuadIslandGeneratedMesh()
        {
            return CreateQuadIslandGeneratedMesh(2);
        }

        private static Mesh CreateQuadIslandGeneratedMesh(int islandCount)
        {
            var vertices = new List<Vector3>();
            var normals = new List<Vector3>();
            var tangents = new List<Vector4>();
            var colors = new List<Color>();
            var triangles = new List<int>();
            var uv0 = new List<Vector2>();
            var uv1 = new List<Vector2>();
            var palette = new[] { Color.red, Color.green, Color.blue, Color.yellow, Color.cyan, Color.magenta };

            for (var i = 0; i < islandCount; i++)
            {
                var baseIndex = vertices.Count;
                var offset = i * 3f;
                vertices.Add(new Vector3(offset, 0f, 0f));
                vertices.Add(new Vector3(offset, 1f, 0f));
                vertices.Add(new Vector3(offset + 1f, 1f, 0f));
                vertices.Add(new Vector3(offset + 1f, 0f, 0f));

                var normal = i % 2 == 0 ? Vector3.forward : Vector3.back;
                var tangent = i % 2 == 0 ? new Vector4(1f, 0f, 0f, 1f) : new Vector4(0f, 1f, 0f, 1f);
                var color = palette[i % palette.Length];
                for (var vertex = 0; vertex < 4; vertex++)
                {
                    normals.Add(normal);
                    tangents.Add(tangent);
                    colors.Add(color);
                }

                triangles.Add(baseIndex);
                triangles.Add(baseIndex + 1);
                triangles.Add(baseIndex + 2);
                triangles.Add(baseIndex);
                triangles.Add(baseIndex + 2);
                triangles.Add(baseIndex + 3);

                uv0.Add(new Vector2(i, 0f));
                uv0.Add(new Vector2(i, 1f));
                uv0.Add(new Vector2(i + 1f, 1f));
                uv0.Add(new Vector2(i + 1f, 0f));

                var bakedShadow = 0.1f + i * 0.05f;
                uv1.Add(new Vector2(bakedShadow, 0f));
                uv1.Add(new Vector2(bakedShadow, 0f));
                uv1.Add(new Vector2(bakedShadow, 0f));
                uv1.Add(new Vector2(bakedShadow, 0f));
            }

            var mesh = new Mesh
            {
                name = "GrassBlock_0",
                vertices = vertices.ToArray(),
                normals = normals.ToArray(),
                tangents = tangents.ToArray(),
                colors = colors.ToArray(),
                triangles = triangles.ToArray(),
                uv = uv0.ToArray()
            };
            mesh.SetUVs(1, uv1);
            mesh.RecalculateBounds();
            return mesh;
        }

        private static bool TryPruneAtX(Mesh mesh, string outputFolder, Transform outputParent, float x)
        {
            var pruned = GrassBrushGeneratedMeshPruner.TryPruneHitGrass(
                new Ray(new Vector3(x, 0.5f, -2f), Vector3.forward),
                outputFolder,
                outputParent,
                out var result);
            Assert.That(pruned, Is.True, result.message);
            Assert.That(result.removedTriangleCount, Is.EqualTo(2));
            Assert.That(result.removedVertexCount, Is.EqualTo(4));
            return mesh.vertexCount >= 0;
        }

        private static float FirstVertexX(Mesh mesh)
        {
            return mesh.vertices[0].x;
        }

        private static MeshRenderer AddMeshRenderer(GameObject gameObject, Mesh mesh, ShadowCastingMode shadowCastingMode, bool receiveShadows)
        {
            var filter = gameObject.AddComponent<MeshFilter>();
            var renderer = gameObject.AddComponent<MeshRenderer>();
            filter.sharedMesh = mesh;
            renderer.shadowCastingMode = shadowCastingMode;
            renderer.receiveShadows = receiveShadows;
            return renderer;
        }

        private static GameObject CreateColoredGround(string name, Vector3 position, Color color)
        {
            var ground = GameObject.CreatePrimitive(PrimitiveType.Quad);
            ground.name = name;
            ground.transform.position = position;
            ground.transform.rotation = Quaternion.Euler(90f, 0f, 0f);
            ground.transform.localScale = new Vector3(1f, 1f, 1f);

            var material = new Material(Shader.Find("Universal Render Pipeline/Unlit"))
            {
                name = $"{name}Material"
            };
            var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false)
            {
                name = $"{name}Texture"
            };
            texture.SetPixel(0, 0, color);
            texture.Apply();
            material.SetTexture("_BaseMap", texture);
            ground.GetComponent<MeshRenderer>().sharedMaterial = material;
            return ground;
        }

        private static void DestroyColoredGround(GameObject ground)
        {
            if (ground == null)
            {
                return;
            }

            var renderer = ground.GetComponent<MeshRenderer>();
            var material = renderer != null ? renderer.sharedMaterial : null;
            var texture = material != null ? material.GetTexture("_BaseMap") : null;
            Object.DestroyImmediate(ground);
            if (texture != null)
            {
                Object.DestroyImmediate(texture);
            }

            if (material != null)
            {
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void TrySampleTexture_SrgbTextureReturnsLinearVertexColorInLinearProject()
        {
            const string testFolder = "Assets/GrassBrushSrgbSamplerTest";
            const string texturePath = testFolder + "/SrgbGroundColor.png";
            var material = new Material(Shader.Find("SampleProject/Env/GrassBrushLit"))
            {
                name = "GrassBrushSrgbSamplerMaterial"
            };

            try
            {
                Assert.That(QualitySettings.activeColorSpace, Is.EqualTo(ColorSpace.Linear));
                if (!AssetDatabase.IsValidFolder(testFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushSrgbSamplerTest");
                }

                var sourceColor = new Color(0.5f, 0.25f, 0.75f, 1f);
                var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                texture.SetPixel(0, 0, sourceColor);
                texture.filterMode = FilterMode.Point;
                texture.Apply();
                System.IO.File.WriteAllBytes(texturePath, texture.EncodeToPNG());
                Object.DestroyImmediate(texture);
                AssetDatabase.ImportAsset(texturePath);

                var importer = (TextureImporter)AssetImporter.GetAtPath(texturePath);
                importer.sRGBTexture = true;
                importer.filterMode = FilterMode.Point;
                importer.isReadable = true;
                importer.SaveAndReimport();

                var importedTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(texturePath);
                material.SetTexture("_BaseMap", importedTexture);

                var sampledColor = InvokeTrySampleTexture(importedTexture, material, new Vector2(0.5f, 0.5f), out var sampled);
                var expectedColor = sourceColor.linear;

                Assert.That(sampled, Is.True);
                Assert.That(sampledColor.r, Is.EqualTo(expectedColor.r).Within(0.03f));
                Assert.That(sampledColor.g, Is.EqualTo(expectedColor.g).Within(0.03f));
                Assert.That(sampledColor.b, Is.EqualTo(expectedColor.b).Within(0.03f));
            }
            finally
            {
                AssetDatabase.DeleteAsset(testFolder);
                Object.DestroyImmediate(material);
            }
        }

        [Test]
        public void TrySampleTexture_UnreadableSrgbTextureReturnsLinearVertexColorWithoutChangingImporter()
        {
            const string testFolder = "Assets/GrassBrushUnreadableSrgbSamplerTest";
            const string texturePath = testFolder + "/UnreadableSrgbGroundColor.png";
            var material = new Material(Shader.Find("SampleProject/Env/GrassBrushLit"))
            {
                name = "GrassBrushUnreadableSrgbSamplerMaterial"
            };

            try
            {
                Assert.That(QualitySettings.activeColorSpace, Is.EqualTo(ColorSpace.Linear));
                if (!AssetDatabase.IsValidFolder(testFolder))
                {
                    AssetDatabase.CreateFolder("Assets", "GrassBrushUnreadableSrgbSamplerTest");
                }

                var sourceColor = new Color(0.5f, 0.25f, 0.75f, 1f);
                var texture = new Texture2D(1, 1, TextureFormat.RGBA32, false);
                texture.SetPixel(0, 0, sourceColor);
                texture.filterMode = FilterMode.Point;
                texture.Apply();
                System.IO.File.WriteAllBytes(texturePath, texture.EncodeToPNG());
                Object.DestroyImmediate(texture);
                AssetDatabase.ImportAsset(texturePath);

                var importer = (TextureImporter)AssetImporter.GetAtPath(texturePath);
                importer.sRGBTexture = true;
                importer.filterMode = FilterMode.Point;
                importer.isReadable = false;
                importer.SaveAndReimport();

                var importedTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(texturePath);
                material.SetTexture("_BaseMap", importedTexture);
                var beforeWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");

                var sampledColor = InvokeTrySampleTexture(importedTexture, material, new Vector2(0.5f, 0.5f), out var sampled);
                var expectedColor = sourceColor.linear;
                var afterWriteTime = System.IO.File.GetLastWriteTimeUtc(texturePath + ".meta");
                importer = (TextureImporter)AssetImporter.GetAtPath(texturePath);

                Assert.That(sampled, Is.True);
                Assert.That(sampledColor.r, Is.EqualTo(expectedColor.r).Within(0.03f));
                Assert.That(sampledColor.g, Is.EqualTo(expectedColor.g).Within(0.03f));
                Assert.That(sampledColor.b, Is.EqualTo(expectedColor.b).Within(0.03f));
                Assert.That(GroundColorSampler.ReadableTextureCacheCountForTests, Is.EqualTo(1));
                Assert.That(afterWriteTime, Is.EqualTo(beforeWriteTime));
                Assert.That(importer.isReadable, Is.False);
            }
            finally
            {
                AssetDatabase.DeleteAsset(testFolder);
                Object.DestroyImmediate(material);
            }
        }

        private static void AssertColorsMatch(Color[] expected, Color[] actual)
        {
            Assert.That(actual.Length, Is.EqualTo(expected.Length));
            for (var i = 0; i < expected.Length; i++)
            {
                Assert.That(actual[i].r, Is.EqualTo(expected[i].r).Within(0.0001f), $"Color {i} r");
                Assert.That(actual[i].g, Is.EqualTo(expected[i].g).Within(0.0001f), $"Color {i} g");
                Assert.That(actual[i].b, Is.EqualTo(expected[i].b).Within(0.0001f), $"Color {i} b");
                Assert.That(actual[i].a, Is.EqualTo(expected[i].a).Within(0.0001f), $"Color {i} a");
            }
        }

        private static void AssertVector3Approximately(Vector3 actual, Vector3 expected, string label)
        {
            Assert.That(actual.x, Is.EqualTo(expected.x).Within(0.001f), $"{label} x");
            Assert.That(actual.y, Is.EqualTo(expected.y).Within(0.001f), $"{label} y");
            Assert.That(actual.z, Is.EqualTo(expected.z).Within(0.001f), $"{label} z");
        }

        private static Color InvokeTrySampleTexture(Texture texture, Material material, Vector2 uv, out bool sampled)
        {
            var method = typeof(GroundColorSampler).GetMethod(
                "TrySampleTexture",
                BindingFlags.NonPublic | BindingFlags.Static);
            var args = new object[]
            {
                texture,
                material,
                uv,
                Color.white,
                string.Empty
            };

            sampled = (bool)method.Invoke(null, args);
            return (Color)args[3];
        }

        private static bool IsUtf8WithOptionalBom(byte[] bytes)
        {
            try
            {
                var encoding = new System.Text.UTF8Encoding(false, true);
                var offset = bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF ? 3 : 0;
                var text = encoding.GetString(bytes, offset, bytes.Length - offset);
                var encoded = encoding.GetBytes(text);
                if (encoded.Length != bytes.Length - offset)
                {
                    return false;
                }

                for (var i = 0; i < encoded.Length; i++)
                {
                    if (encoded[i] != bytes[i + offset])
                    {
                        return false;
                    }
                }

                return true;
            }
            catch (System.ArgumentException)
            {
                return false;
            }
        }
    }
}
#endif

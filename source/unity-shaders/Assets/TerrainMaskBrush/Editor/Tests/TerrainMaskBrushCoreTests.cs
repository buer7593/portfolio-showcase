#if UNITY_EDITOR
using NUnit.Framework;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace SampleProject.EditorTools.TerrainMaskBrush.Tests
{
    public class TerrainMaskBrushCoreTests
    {
        [Test]
        public void PaintChannel_WritesOnlySelectedMaskChannel()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.GrassEdge, 0.25f, 1f, 0f, false);

            var center = mask.GetPixel(8, 8);
            Assert.That(center.r, Is.EqualTo(0f).Within(0.0001f));
            Assert.That(center.g, Is.GreaterThan(0.99f));
            Assert.That(center.b, Is.EqualTo(0f).Within(0.0001f));
            Assert.That(center.a, Is.EqualTo(0f).Within(0.0001f));
        }

        [Test]
        public void EraseChannel_ClearsOnlySelectedMaskChannel()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(8, 8, Color.white);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.EdgeBreakup, 0.5f, 1f, 0f, true);

            var center = mask.GetPixel(4, 4);
            Assert.That(center.r, Is.EqualTo(1f).Within(0.0001f));
            Assert.That(center.g, Is.EqualTo(1f).Within(0.0001f));
            Assert.That(center.b, Is.EqualTo(1f).Within(0.0001f));
            Assert.That(center.a, Is.EqualTo(0f).Within(0.0001f));
        }

        [Test]
        public void PaintChannel_UsesSoftFalloffAtBrushEdge()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(32, 32);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 1f, false);

            var center = mask.GetPixel(16, 16).r;
            var edge = mask.GetPixel(23, 16).r;
            Assert.That(center, Is.GreaterThan(0.99f));
            Assert.That(edge, Is.GreaterThan(0f));
            Assert.That(edge, Is.LessThan(center));
        }

        [Test]
        public void PaintChannel_RejectsUvOutsideSingleTileInsteadOfClampingToEdge()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(2f, 0.5f), TerrainMaskBrushChannel.Road, 0.2f, 1f, 0f, false);

            for (var y = 0; y < mask.height; y++)
            {
                for (var x = 0; x < mask.width; x++)
                {
                    Assert.That(mask.GetPixel(x, y).r, Is.EqualTo(0f).Within(0.0001f), $"Pixel {x},{y} should stay unpainted.");
                }
            }
        }

        [Test]
        public void PaintGroundChannel_ClearsGrassBaseAtSameBrushFootprint()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16, Color.red);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.GrassEdge, 0.25f, 1f, 0f, false);

            var center = mask.GetPixel(8, 8);
            Assert.That(center.g, Is.GreaterThan(0.99f));
            Assert.That(center.r, Is.LessThan(0.01f));
        }

        [Test]
        public void PaintGrassChannel_ClearsGroundAtSameBrushFootprint()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16, Color.green);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 0f, false);

            var center = mask.GetPixel(8, 8);
            Assert.That(center.r, Is.GreaterThan(0.99f));
            Assert.That(center.g, Is.LessThan(0.01f));
        }

        [Test]
        public void PaintOverlayChannels_DoNotChangeBaseChannels()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16, new Color(1f, 0f, 0f, 0f));

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.DirtDark, 0.25f, 1f, 0f, false);
            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.EdgeBreakup, 0.25f, 1f, 0f, false);

            var center = mask.GetPixel(8, 8);
            Assert.That(center.r, Is.EqualTo(1f).Within(0.0001f));
            Assert.That(center.g, Is.EqualTo(0f).Within(0.0001f));
            Assert.That(center.b, Is.GreaterThan(0.99f));
            Assert.That(center.a, Is.GreaterThan(0.99f));
        }

        [Test]
        public void PatchBuilder_CreatesSingleQuadWithFullZeroToOneUv()
        {
            var mesh = TerrainMaskBrushPatchBuilder.CreatePatchMesh(20f, 10f);

            try
            {
                Assert.That(mesh.vertexCount, Is.EqualTo(4));
                Assert.That(mesh.triangles, Is.EqualTo(new[] { 0, 2, 1, 1, 2, 3 }));
                Assert.That(mesh.uv[0], Is.EqualTo(new Vector2(0f, 0f)));
                Assert.That(mesh.uv[1], Is.EqualTo(new Vector2(1f, 0f)));
                Assert.That(mesh.uv[2], Is.EqualTo(new Vector2(0f, 1f)));
                Assert.That(mesh.uv[3], Is.EqualTo(new Vector2(1f, 1f)));
                Assert.That(mesh.normals[0].y, Is.GreaterThan(0.99f));
                Assert.That(mesh.bounds.size.x, Is.EqualTo(20f).Within(0.0001f));
                Assert.That(mesh.bounds.size.z, Is.EqualTo(10f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mesh);
            }
        }

        [Test]
        public void PatchBuilder_SplitsQuadIntoTwoUvMappedTriangles()
        {
            var mesh = TerrainMaskBrushPatchBuilder.CreatePatchMesh(20f, 10f);

            try
            {
                var triangles = mesh.triangles;
                var uv = mesh.uv;

                Assert.That(GetTriangleUvCenter(uv, triangles, 0), Is.EqualTo(new Vector2(1f / 3f, 1f / 3f)).Within(0.0001f));
                Assert.That(GetTriangleUvCenter(uv, triangles, 3), Is.EqualTo(new Vector2(2f / 3f, 2f / 3f)).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mesh);
            }
        }

        [Test]
        public void PatchBuilder_CreatesSceneObjectWithRendererFilterAndCollider()
        {
            var parent = new GameObject("PatchBuilderTestParent");

            try
            {
                var patch = TerrainMaskBrushPatchBuilder.CreatePatchObject("Patch", new Vector3(1f, 2f, 3f), 8f, 6f, parent.transform);

                Assert.That(patch.transform.parent, Is.EqualTo(parent.transform));
                Assert.That(patch.transform.position, Is.EqualTo(new Vector3(1f, 2f, 3f)));
                Assert.That(patch.GetComponent<MeshFilter>(), Is.Not.Null);
                Assert.That(patch.GetComponent<MeshRenderer>(), Is.Not.Null);
                Assert.That(patch.GetComponent<MeshCollider>(), Is.Not.Null);
                Assert.That(patch.GetComponent<MeshCollider>().sharedMesh, Is.EqualTo(patch.GetComponent<MeshFilter>().sharedMesh));
            }
            finally
            {
                Object.DestroyImmediate(parent);
            }
        }

        [Test]
        public void PatchBuilder_ResetsProfileToStableSingleTileUv()
        {
            var profile = ScriptableObject.CreateInstance<TerrainMaskBrushProfile>();

            try
            {
                Assert.DoesNotThrow(() => TerrainMaskBrushPatchBuilder.ResetProfileForPatch(profile));
            }
            finally
            {
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void AssetUtility_ResolvesGeneratedAssetsUnderArtMapSceneFolders()
        {
            const string scenePath = "Assets/Res/ArtEx/ModuleScenes/1900_eDungeon/1907_edungeonMuLan1/3Dmap/Scene_ZD_HML1_xbxlcyc/Scene_ZD_HML1_xbxlcyc.unity";

            var hasModels = TerrainMaskBrushAssetUtility.TryGetArtMapSiblingFolder(scenePath, "Models", out var models);
            var hasMats = TerrainMaskBrushAssetUtility.TryGetArtMapSiblingFolder(scenePath, "Mats", out var mats);
            var hasTexs = TerrainMaskBrushAssetUtility.TryGetArtMapSiblingFolder(scenePath, "Texs", out var texs);

            Assert.That(hasModels, Is.True);
            Assert.That(hasMats, Is.True);
            Assert.That(hasTexs, Is.True);
            Assert.That(models, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Models"));
            Assert.That(mats, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Mats"));
            Assert.That(texs, Is.EqualTo("Assets/Res/Art/Maps/BattleMap/Scene_ZD_HML1_xbxlcyc/Texs"));
        }

        [Test]
        public void TerrainMaskBrush_IsIndependentFromGrassBrushWindow()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";
            const string grassWindowPath = "Assets/Editor/GrassBrush/GrassBrushWindow.cs";

            Assert.That(File.Exists(terrainWindowPath), Is.True);
            var terrainWindow = File.ReadAllText(terrainWindowPath);
            var grassWindow = File.ReadAllText(grassWindowPath);

            Assert.That(terrainWindow, Does.Contain("class TerrainMaskBrushWindow"));
            Assert.That(grassWindow, Does.Not.Contain("TerrainMaskBrushWindow"));
        }

        [Test]
        public void TerrainMaskBrushWindow_ClaimsSceneViewMouseControlToPreventBoxSelection()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("HandleUtility.AddDefaultControl"));
            Assert.That(terrainWindow, Does.Contain("GUIUtility.GetControlID(FocusType.Passive)"));
        }

        [Test]
        public void CreateEditableCopy_LoadsMaskPixelsWithoutRequiringReadableImporter()
        {
            const string folder = "Assets/TerrainMaskBrush/TestGenerated";
            const string path = folder + "/UnreadableMask.png";
            EnsureFolder(folder);
            var source = TerrainMaskBrushPainter.CreateEditableMask(4, 4, new Color(0.25f, 0.5f, 0.75f, 1f));
            File.WriteAllBytes(path, source.EncodeToPNG());
            Object.DestroyImmediate(source);
            AssetDatabase.ImportAsset(path);
            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.isReadable = false;
            importer.SaveAndReimport();
            var imported = AssetDatabase.LoadAssetAtPath<Texture2D>(path);

            var editable = TerrainMaskBrushAssetUtility.CreateEditableMaskCopy(imported, 4);

            try
            {
                Assert.That(editable, Is.Not.Null);
                Assert.That(editable.isReadable, Is.True);
                Assert.That(editable.GetPixel(0, 0).r, Is.EqualTo(0.25f).Within(0.02f));
                Assert.That(((TextureImporter)AssetImporter.GetAtPath(path)).isReadable, Is.False);
            }
            finally
            {
                Object.DestroyImmediate(editable);
                AssetDatabase.DeleteAsset(path);
            }
        }

        [Test]
        public void CreateEditableCopy_ClearsLegacyPureRedAlphaPollution()
        {
            const string folder = "Assets/TerrainMaskBrush/TestGenerated";
            const string path = folder + "/LegacyRedAlphaMask.png";
            EnsureFolder(folder);
            var source = TerrainMaskBrushPainter.CreateEditableMask(4, 4, Color.red);
            source.SetPixel(1, 1, new Color(0f, 1f, 0f, 1f));
            source.SetPixel(2, 2, new Color(0f, 1f, 0f, 0.75f));
            source.Apply(false, false);
            File.WriteAllBytes(path, source.EncodeToPNG());
            Object.DestroyImmediate(source);
            AssetDatabase.ImportAsset(path);
            var imported = AssetDatabase.LoadAssetAtPath<Texture2D>(path);

            var editable = TerrainMaskBrushAssetUtility.CreateEditableMaskCopy(imported, 4);

            try
            {
                Assert.That(editable.GetPixel(0, 0).r, Is.GreaterThan(0.99f));
                Assert.That(editable.GetPixel(0, 0).g, Is.LessThan(0.01f));
                Assert.That(editable.GetPixel(0, 0).b, Is.LessThan(0.01f));
                Assert.That(editable.GetPixel(0, 0).a, Is.LessThan(0.01f));
                Assert.That(editable.GetPixel(1, 1).a, Is.GreaterThan(0.99f));
                Assert.That(editable.GetPixel(2, 2).a, Is.EqualTo(0.75f).Within(0.02f));
            }
            finally
            {
                Object.DestroyImmediate(editable);
                AssetDatabase.DeleteAsset(path);
            }
        }

        [Test]
        public void PaintGroundOverlayChannel_ChangesOnlyPaintedAlphaArea()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16, TerrainMaskBrushPainter.DefaultGrassMaskColor);

            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.GrassEdge, 0.25f, 1f, 0f, false);
            TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.EdgeBreakup, 0.1f, 1f, 0f, false);

            var center = mask.GetPixel(8, 8);
            var groundOnly = mask.GetPixel(5, 8);
            Assert.That(center.g, Is.GreaterThan(0.99f));
            Assert.That(center.a, Is.GreaterThan(0.99f));
            Assert.That(groundOnly.g, Is.GreaterThan(0.99f));
            Assert.That(groundOnly.a, Is.LessThan(0.01f));
        }

        [Test]
        public void TerrainMaskBrushProfile_ExposesTextureLayerSlots()
        {
            var profile = ScriptableObject.CreateInstance<TerrainMaskBrushProfile>();

            try
            {
                Assert.That(profile.roadTexture, Is.Null);
                Assert.That(profile.grassEdgeTexture, Is.Null);
                Assert.That(profile.roadTiling, Is.EqualTo(Vector2.one));
                Assert.That(profile.grassEdgeTiling, Is.EqualTo(Vector2.one));
                Assert.That(profile.roadRotation, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(profile.grassEdgeRotation, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(profile.roadColor.a, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassColor.a, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.roadOverlayColor, Is.EqualTo(Color.white));
                Assert.That(profile.grassOverlayColor, Is.EqualTo(Color.white));
                Assert.That(profile.roadBrightness, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassBrightness, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.roadOverlayBrightness, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassOverlayBrightness, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassEdgeOutlineColor, Is.EqualTo(Color.black));
                Assert.That(profile.grassEdgeOutlineWidth, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassEdgeOutlineStrength, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(profile.roadOverlayOutlineColor, Is.EqualTo(Color.black));
                Assert.That(profile.roadOverlayOutlineWidth, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.roadOverlayOutlineStrength, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(profile.grassOverlayOutlineColor, Is.EqualTo(Color.black));
                Assert.That(profile.grassOverlayOutlineWidth, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(profile.grassOverlayOutlineStrength, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(profile.useOutlineMask, Is.False);
                Assert.That(profile.outlineThreshold, Is.EqualTo(0.05f).Within(0.0001f));
                Assert.That(profile.outlineSoftness, Is.EqualTo(0.15f).Within(0.0001f));
                Assert.That(profile.outlineBoost, Is.EqualTo(4f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void TerrainMaskBrushProfile_ExposesBrushDirectionSettings()
        {
            var profile = ScriptableObject.CreateInstance<TerrainMaskBrushProfile>();

            try
            {
                Assert.That(profile.brushDirectionMode, Is.EqualTo(TerrainMaskBrushDirectionMode.ManualAngle));
                Assert.That(profile.manualBrushAngle, Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(profile);
            }
        }

        [Test]
        public void TerrainMaskBlendShader_ExposesRgbaMaskContract()
        {
            const string shaderPath = "Assets/TerrainMaskBrush/Shaders/TerrainMaskBlend.shader";

            Assert.That(File.Exists(shaderPath), Is.True);
            var shader = File.ReadAllText(shaderPath);

            Assert.That(shader, Does.Contain("Shader \"SampleProject/Env/TerrainMaskBlend\""));
            Assert.That(shader, Does.Contain("CustomEditor \"SampleProject.EditorTools.TerrainMaskBrush.TerrainMaskBlendShaderGUI\""));
            Assert.That(shader, Does.Contain("_TerrainMask"));
            Assert.That(shader, Does.Contain("_RoadTex"));
            Assert.That(shader, Does.Contain("_GrassTex"));
            Assert.That(shader, Does.Contain("_RoadUvParams"));
            Assert.That(shader, Does.Contain("_GrassUvParams"));
            Assert.That(shader, Does.Contain("_RoadUvRotation"));
            Assert.That(shader, Does.Contain("_GrassUvRotation"));
            Assert.That(shader, Does.Contain("_TerrainMask (\"RGBA 地表绘制 Mask\""));
            Assert.That(shader, Does.Contain("_RoadTex (\"R 草地底图\""));
            Assert.That(shader, Does.Contain("_GrassTex (\"G 地面贴图\""));
            Assert.That(shader, Does.Contain("_RoadUvParams (\"草地 UV 参数\""));
            Assert.That(shader, Does.Contain("_GrassUvParams (\"地面 UV 参数\""));
            Assert.That(shader, Does.Contain("[HideInInspector] _RoadUvRotation"));
            Assert.That(shader, Does.Contain("[HideInInspector] _GrassUvRotation"));
            Assert.That(shader, Does.Not.Contain("RGBA Terrain Paint Mask"));
            Assert.That(shader, Does.Not.Contain("Grass UV Rotation Cos Sin"));
            Assert.That(shader, Does.Not.Contain("Ground UV Rotation Cos Sin"));
            Assert.That(shader, Does.Contain("_RoadOverlayColor"));
            Assert.That(shader, Does.Contain("_GrassOverlayColor"));
            Assert.That(shader, Does.Contain("_RoadOverlayOutlineColor"));
            Assert.That(shader, Does.Contain("_GrassOverlayOutlineColor"));
            Assert.That(shader, Does.Contain("_UseOutlineMask"));
            Assert.That(shader, Does.Contain("_OutlineMask"));
            Assert.That(shader, Does.Contain("#pragma shader_feature_local _TERRAIN_MASK_BRUSH_OUTLINE_MASK"));
            Assert.That(shader, Does.Contain("#if defined(_TERRAIN_MASK_BRUSH_OUTLINE_MASK)"));
            Assert.That(shader, Does.Not.Contain("_OutlineMaskChannel"));
            Assert.That(shader, Does.Contain("groundWeight = saturate(mask.g * (1.0h - mask.r))"));
            Assert.That(shader, Does.Contain("grassWeight = 1.0h - groundWeight"));
            Assert.That(shader, Does.Contain("grassOverlayWeight = saturate(mask.b * grassWeight)"));
            Assert.That(shader, Does.Contain("groundOverlayWeight = saturate(mask.a * groundWeight)"));
            Assert.That(shader, Does.Contain("color = lerp(grassTex, groundTex, groundWeight)"));
            Assert.That(shader, Does.Not.Contain("totalBaseWeight"));
            Assert.That(shader, Does.Not.Contain("max(roadWeight + grassWeight"));
            Assert.That(shader, Does.Contain("CalculateFwidthOutline"));
            Assert.That(shader, Does.Contain("bool useBaseOutline = _GrassOutlineStrength > 0.0001h"));
            Assert.That(shader, Does.Contain("if (useBaseOutline || useGrassOverlayOutline || useGroundOverlayOutline)"));
            Assert.That(shader, Does.Contain("if (useBaseOutline)"));
            Assert.That(shader, Does.Contain("half baseOutline = CalculateFwidthOutline(grassWeight, _GrassOutlineWidth)"));
            Assert.That(shader, Does.Contain("half grassOverlayOutline = CalculateFwidthOutline(grassOverlayWeight, _RoadOverlayOutlineWidth)"));
            Assert.That(shader, Does.Contain("half groundOverlayOutline = CalculateFwidthOutline(groundOverlayWeight, _GrassOverlayOutlineWidth)"));
            Assert.That(shader, Does.Contain("ApplyOutline(color, _GrassOutlineColor.rgb, baseOutline * _GrassOutlineStrength * outlineRange)"));
            Assert.That(shader, Does.Contain("ApplyOutline(color, _RoadOverlayOutlineColor.rgb, grassOverlayOutline * _RoadOverlayOutlineStrength * outlineRange)"));
            Assert.That(shader, Does.Contain("ApplyOutline(color, _GrassOverlayOutlineColor.rgb, groundOverlayOutline * _GrassOverlayOutlineStrength * outlineRange)"));
            Assert.That(shader, Does.Contain("GetOutlineRange(maskUv)"));
            Assert.That(shader, Does.Contain("float2 grassUv = TransformLayerUv(input.uv0, _RoadUvParams, _RoadUvRotation)"));
            Assert.That(shader, Does.Contain("float2 groundUv = TransformLayerUv(input.uv0, _GrassUvParams, _GrassUvRotation)"));
            Assert.That(shader, Does.Not.Contain("sin(angleRad)"));
            Assert.That(shader, Does.Not.Contain("cos(angleRad)"));
            Assert.That(shader, Does.Contain("SAMPLE_TEXTURE2D(_TerrainMask"));
            Assert.That(shader, Does.Contain("SAMPLE_TEXTURE2D(_RoadTex"));
            Assert.That(shader, Does.Contain("SAMPLE_TEXTURE2D(_GrassTex"));
            Assert.That(shader, Does.Contain("SAMPLE_TEXTURE2D(_OutlineMask"));
            Assert.That(CountOccurrences(shader, "SAMPLE_TEXTURE2D("), Is.EqualTo(4));
            Assert.That(shader, Does.Not.Contain("_DirtDarkTex"));
            Assert.That(shader, Does.Not.Contain("_NoiseTex"));
            Assert.That(shader, Does.Not.Contain("CalculateLayerEdge"));
            Assert.That(shader, Does.Not.Contain("CalculateStoneMask"));
            Assert.That(shader, Does.Not.Contain("Hash21"));
            Assert.That(shader, Does.Not.Contain("SAMPLE_TEXTURE2D(_DirtDarkTex"));
            Assert.That(shader, Does.Not.Contain("SAMPLE_TEXTURE2D(_NoiseTex"));
            Assert.That(shader, Does.Not.Contain("_TerrainMask_TexelSize"));
            Assert.That(shader, Does.Not.Contain("_OutlineEraseMask"));
        }

        [Test]
        public void TerrainMaskBlendShaderGUI_UsesCompactGroupedInspector()
        {
            const string shaderGuiPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBlendShaderGUI.cs";

            Assert.That(File.Exists(shaderGuiPath), Is.True);
            var shaderGui = File.ReadAllText(shaderGuiPath);

            Assert.That(shaderGui, Does.Contain("class TerrainMaskBlendShaderGUI : ShaderGUI"));
            Assert.That(shaderGui, Does.Contain("Shader 贴图层"));
            Assert.That(shaderGui, Does.Contain("Shader 颜色与边缘描边"));
            Assert.That(shaderGui, Does.Contain("地表/叠色边缘描边"));
            Assert.That(shaderGui, Does.Contain("描边范围控制"));
            Assert.That(shaderGui, Does.Contain("DrawTextureLayer(materialEditor, properties, \"R 草地贴图\", \"_RoadTex\", \"_RoadUvParams\", \"_RoadUvRotation\")"));
            Assert.That(shaderGui, Does.Contain("DrawTextureLayer(materialEditor, properties, \"G 地面贴图\", \"_GrassTex\", \"_GrassUvParams\", \"_GrassUvRotation\")"));
            Assert.That(shaderGui, Does.Contain("EditorGUILayout.GetControlRect(false, 64f)"));
            Assert.That(shaderGui, Does.Contain("EditorGUI.ObjectField(rect, label, property.textureValue, typeof(Texture), false)"));
            Assert.That(shaderGui, Does.Not.Contain("TexturePropertySingleLine"));
            Assert.That(shaderGui, Does.Not.Contain("materialEditor.TextureProperty(property, label)"));
            Assert.That(shaderGui, Does.Contain("EditorGUILayout.LabelField(\"Tiling\""));
            Assert.That(shaderGui, Does.Contain("EditorGUILayout.LabelField(\"Rot\""));
            Assert.That(shaderGui, Does.Contain("rotationProperty.vectorValue = BuildUvRotation(uvParams.z)"));
            Assert.That(shaderGui, Does.Contain("material.EnableKeyword(OutlineKeyword)"));
            Assert.That(shaderGui, Does.Contain("material.DisableKeyword(OutlineKeyword)"));
            Assert.That(shaderGui, Does.Contain("materialEditor.RenderQueueField()"));
            Assert.That(shaderGui, Does.Contain("materialEditor.EnableInstancingField()"));
            Assert.That(shaderGui, Does.Contain("materialEditor.DoubleSidedGIField()"));
            Assert.That(shaderGui, Does.Contain("private const float FloatFieldWidth = 64f"));
            Assert.That(shaderGui, Does.Contain("GUILayout.Width(FloatFieldWidth)"));
            Assert.That(shaderGui, Does.Not.Contain("GUILayout.Width(44f)"));
            Assert.That(shaderGui, Does.Not.Contain("base.OnGUI(materialEditor, properties);"));
        }

        [Test]
        public void TerrainMaskBrushAssetUtility_CreatesGrassBaseMaskByDefault()
        {
            const string assetUtilityPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushAssetUtility.cs";

            var assetUtility = File.ReadAllText(assetUtilityPath);

            Assert.That(assetUtility, Does.Contain("TerrainMaskBrushPainter.DefaultGrassMaskColor"));
            var mask = TerrainMaskBrushPainter.CreateEditableMask(2, 2, TerrainMaskBrushPainter.DefaultGrassMaskColor);
            try
            {
                var pixel = mask.GetPixel(0, 0);
                Assert.That(pixel.r, Is.EqualTo(1f).Within(0.0001f));
                Assert.That(pixel.g, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(pixel.b, Is.EqualTo(0f).Within(0.0001f));
                Assert.That(pixel.a, Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mask);
            }
        }

        [Test]
        public void TerrainMaskBrushAssetUtility_BindsProfileTexturesToMaterial()
        {
            var material = new Material(Shader.Find("SampleProject/Env/TerrainMaskBlend"));
            var profile = ScriptableObject.CreateInstance<TerrainMaskBrushProfile>();
            var road = TerrainMaskBrushPainter.CreateEditableMask(2, 2, Color.red);
            var grass = TerrainMaskBrushPainter.CreateEditableMask(2, 2, Color.green);
            profile.roadTexture = road;
            profile.grassEdgeTexture = grass;
            profile.roadTiling = new Vector2(4f, 5f);
            profile.roadRotation = 30f;
            profile.grassEdgeTiling = new Vector2(6f, 7f);
            profile.grassEdgeRotation = 45f;
            profile.roadColor = Color.red;
            profile.grassColor = Color.green;
            profile.roadOverlayColor = Color.yellow;
            profile.grassOverlayColor = Color.blue;
            profile.roadBrightness = 1.1f;
            profile.grassBrightness = 1.25f;
            profile.roadOverlayBrightness = 1.5f;
            profile.grassOverlayBrightness = 1.75f;
            profile.grassEdgeOutlineColor = Color.gray;
            profile.grassEdgeOutlineWidth = 2.5f;
            profile.grassEdgeOutlineStrength = 0.35f;
            profile.roadOverlayOutlineColor = Color.cyan;
            profile.roadOverlayOutlineWidth = 3.5f;
            profile.roadOverlayOutlineStrength = 0.45f;
            profile.grassOverlayOutlineColor = Color.magenta;
            profile.grassOverlayOutlineWidth = 4.5f;
            profile.grassOverlayOutlineStrength = 0.55f;
            profile.useOutlineMask = true;
            profile.outlineThreshold = 0.12f;
            profile.outlineSoftness = 0.22f;
            profile.outlineBoost = 8f;

            try
            {
                TerrainMaskBrushAssetUtility.ApplyProfileToMaterial(material, profile);

                Assert.That(material.GetTexture("_RoadTex"), Is.EqualTo(road));
                Assert.That(material.GetTexture("_GrassTex"), Is.EqualTo(grass));
                Assert.That(material.GetVector("_RoadUvParams"), Is.EqualTo(new Vector4(4f, 5f, 30f, 0f)));
                Assert.That(material.GetVector("_GrassUvParams"), Is.EqualTo(new Vector4(6f, 7f, 45f, 0f)));
                Assert.That(material.GetVector("_RoadUvRotation").x, Is.EqualTo(Mathf.Cos(30f * Mathf.Deg2Rad)).Within(0.0001f));
                Assert.That(material.GetVector("_RoadUvRotation").y, Is.EqualTo(Mathf.Sin(30f * Mathf.Deg2Rad)).Within(0.0001f));
                Assert.That(material.GetVector("_GrassUvRotation").x, Is.EqualTo(Mathf.Cos(45f * Mathf.Deg2Rad)).Within(0.0001f));
                Assert.That(material.GetVector("_GrassUvRotation").y, Is.EqualTo(Mathf.Sin(45f * Mathf.Deg2Rad)).Within(0.0001f));
                Assert.That(material.GetColor("_RoadColor"), Is.EqualTo(Color.red));
                Assert.That(material.GetColor("_GrassColor"), Is.EqualTo(Color.green));
                Assert.That(material.GetColor("_RoadOverlayColor"), Is.EqualTo(Color.yellow));
                Assert.That(material.GetColor("_GrassOverlayColor"), Is.EqualTo(Color.blue));
                Assert.That(material.GetFloat("_RoadBrightness"), Is.EqualTo(1.1f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassBrightness"), Is.EqualTo(1.25f).Within(0.0001f));
                Assert.That(material.GetFloat("_RoadOverlayBrightness"), Is.EqualTo(1.5f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassOverlayBrightness"), Is.EqualTo(1.75f).Within(0.0001f));
                Assert.That(material.GetColor("_GrassOutlineColor"), Is.EqualTo(Color.gray));
                Assert.That(material.GetFloat("_GrassOutlineWidth"), Is.EqualTo(2.5f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassOutlineStrength"), Is.EqualTo(0.35f).Within(0.0001f));
                Assert.That(material.GetColor("_RoadOverlayOutlineColor"), Is.EqualTo(Color.cyan));
                Assert.That(material.GetFloat("_RoadOverlayOutlineWidth"), Is.EqualTo(3.5f).Within(0.0001f));
                Assert.That(material.GetFloat("_RoadOverlayOutlineStrength"), Is.EqualTo(0.45f).Within(0.0001f));
                Assert.That(material.GetColor("_GrassOverlayOutlineColor"), Is.EqualTo(Color.magenta));
                Assert.That(material.GetFloat("_GrassOverlayOutlineWidth"), Is.EqualTo(4.5f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassOverlayOutlineStrength"), Is.EqualTo(0.55f).Within(0.0001f));
                Assert.That(material.GetFloat("_UseOutlineMask"), Is.EqualTo(1f).Within(0.0001f));
                Assert.That(material.IsKeywordEnabled("_TERRAIN_MASK_BRUSH_OUTLINE_MASK"), Is.True);
                Assert.That(material.GetFloat("_GrassOutlineThreshold"), Is.EqualTo(0.12f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassOutlineSoftness"), Is.EqualTo(0.22f).Within(0.0001f));
                Assert.That(material.GetFloat("_GrassOutlineBoost"), Is.EqualTo(8f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(material);
                Object.DestroyImmediate(profile);
                Object.DestroyImmediate(road);
                Object.DestroyImmediate(grass);
            }
        }

        [Test]
        public void TerrainMaskBrushWindow_UsesSingleTileTextureCoordAndScrollView()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("BeginScrollView"));
            Assert.That(terrainWindow, Does.Contain("EndScrollView"));
            Assert.That(terrainWindow, Does.Contain("lastMaskUv = hit.textureCoord"));
            Assert.That(terrainWindow, Does.Contain("var activePaintMask = GetActivePaintMask();"));
            Assert.That(terrainWindow, Does.Contain("TerrainMaskBrushPainter.Paint(activePaintMask, lastMaskUv"));
            Assert.That(terrainWindow, Does.Not.Contain("TerrainMaskBrushPainter.Paint(editableMask, hit.textureCoord"));
            Assert.That(terrainWindow, Does.Not.Contain("UV Mask 映射"));
            Assert.That(terrainWindow, Does.Not.Contain("UV 诊断"));
            Assert.That(terrainWindow, Does.Not.Contain("AutoDetectUvTiles"));
            Assert.That(terrainWindow, Does.Not.Contain("DrawUvDiagnostics"));
        }

        [Test]
        public void TerrainMaskBrushPresetUtility_LoadsUnityBrushPresets()
        {
            var presets = TerrainMaskBrushPresetUtility.LoadBrushPresets();

            Assert.That(presets.Count, Is.GreaterThan(0));
            Assert.That(presets[0].brushAsset, Is.Not.Null);
            Assert.That(presets[0].maskTexture, Is.Not.Null);
            Assert.That(presets[0].readableMask, Is.Not.Null);
            Assert.That(presets[0].radiusScale, Is.GreaterThan(0f));
        }

        [Test]
        public void TerrainMaskBrushWindow_DefaultsToFirstLoadedBrushPreset()
        {
            var terrainWindow = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs");

            Assert.That(terrainWindow, Does.Contain("ResolveBrushIndex(selectedName, selectedBrushIndex, brushPresets.Count)"));
            Assert.That(terrainWindow, Does.Contain("FindFirstReadableBrushIndex"));
            Assert.That(terrainWindow, Does.Contain("brushPresets[index].readableMask != null"));
            Assert.That(terrainWindow, Does.Contain("var itemCount = Mathf.Max(1, brushPresets.Count)"));
            Assert.That(terrainWindow, Does.Contain("DrawDefaultBrushButton"));
            Assert.That(terrainWindow, Does.Contain("使用默认圆形"));
            Assert.That(terrainWindow, Does.Not.Contain("brushPresets.Count + 1"));
            Assert.That(terrainWindow, Does.Not.Contain("DrawBrushPresetGridItem(item - 1"));
            Assert.That(terrainWindow, Does.Contain("readable Mask：已加载"));
            Assert.That(terrainWindow, Does.Not.Contain("? $\"已加载 {brushPresets.Count} 个笔刷配置。当前：默认圆形笔刷\""));
        }

        [Test]
        public void TerrainMaskBrushWindow_SyncsMeshColliderWhenBindingEditableMask()
        {
            var terrainWindow = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs");

            Assert.That(terrainWindow, Does.Contain("SyncTargetMeshCollider"));
            Assert.That(terrainWindow, Does.Contain("meshCollider.sharedMesh = null;"));
            Assert.That(terrainWindow, Does.Contain("meshCollider.sharedMesh = meshFilter.sharedMesh;"));
        }

        [Test]
        public void TerrainMaskBrushWindow_UsesDedicatedPreviewShaderBeforeFallbacks()
        {
            var terrainWindow = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs");

            Assert.That(terrainWindow, Does.Contain("Shader.Find(\"Hidden/TerrainMaskBrush/Preview\")"));
            Assert.That(terrainWindow.IndexOf("Hidden/TerrainMaskBrush/Preview", System.StringComparison.Ordinal), Is.LessThan(terrainWindow.IndexOf("UI/Default", System.StringComparison.Ordinal)));
            Assert.That(terrainWindow, Does.Contain("Graphics.DrawMeshNow(previewMesh, Matrix4x4.identity);"));
        }

        [Test]
        public void TerrainMaskBrushPreviewShader_UsesBrushMaskAlphaForTransparentOverlay()
        {
            const string shaderPath = "Assets/TerrainMaskBrush/Shaders/TerrainMaskBrushPreview.shader";

            Assert.That(File.Exists(shaderPath), Is.True);
            var shader = File.ReadAllText(shaderPath);

            Assert.That(shader, Does.Contain("Shader \"Hidden/TerrainMaskBrush/Preview\""));
            Assert.That(shader, Does.Contain("Blend SrcAlpha OneMinusSrcAlpha"));
            Assert.That(shader, Does.Contain("ZWrite Off"));
            Assert.That(shader, Does.Contain("ZTest Always"));
            Assert.That(shader, Does.Contain("Cull Off"));
            Assert.That(shader, Does.Contain("tex2D(_MainTex"));
            Assert.That(shader, Does.Contain("grayscale * mask.a"));
        }

        [Test]
        public void PaintChannel_UsesBrushPresetMaskAlpha()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);
            var brushMask = TerrainMaskBrushPainter.CreateEditableMask(4, 4, Color.black);
            brushMask.SetPixel(2, 2, Color.white);
            brushMask.Apply(false, false);
            var preset = new TerrainMaskBrushPreset(null, null, brushMask, AnimationCurve.Linear(0f, 0f, 1f, 1f), 1f, 0f, 1f, false);

            try
            {
                TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 0f, false, preset);

                Assert.That(mask.GetPixel(8, 8).r, Is.GreaterThan(0.5f));
                Assert.That(mask.GetPixel(2, 2).r, Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mask);
                Object.DestroyImmediate(brushMask);
            }
        }

        [Test]
        public void PaintChannel_UsesBrushSoftnessForPresetMaskAlpha()
        {
            var hardMask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);
            var softMask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);
            var brushMask = TerrainMaskBrushPainter.CreateEditableMask(4, 4, new Color(0.25f, 0.25f, 0.25f, 1f));
            var preset = new TerrainMaskBrushPreset(null, null, brushMask, AnimationCurve.Linear(0f, 1f, 1f, 1f), 1f, 0f, 1f, false);

            try
            {
                TerrainMaskBrushPainter.Paint(hardMask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 0f, false, preset);
                TerrainMaskBrushPainter.Paint(softMask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 1f, false, preset);

                Assert.That(hardMask.GetPixel(8, 8).r, Is.GreaterThan(0.05f));
                Assert.That(hardMask.GetPixel(8, 8).r, Is.LessThan(softMask.GetPixel(8, 8).r));
                Assert.That(softMask.GetPixel(8, 8).r, Is.GreaterThan(0.2f));
            }
            finally
            {
                Object.DestroyImmediate(hardMask);
                Object.DestroyImmediate(softMask);
                Object.DestroyImmediate(brushMask);
            }
        }

        [Test]
        public void PaintChannel_WithBrushPresetDoesNotClipToCircle()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);
            var brushMask = TerrainMaskBrushPainter.CreateEditableMask(4, 4, Color.white);
            var preset = new TerrainMaskBrushPreset(null, null, brushMask, AnimationCurve.Linear(0f, 1f, 1f, 1f), 1f, 0f, 1f, false);

            try
            {
                TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 0f, false, preset);

                Assert.That(mask.GetPixel(4, 4).r, Is.GreaterThan(0.5f));
            }
            finally
            {
                Object.DestroyImmediate(mask);
                Object.DestroyImmediate(brushMask);
            }
        }

        [Test]
        public void PaintChannel_WithBrushPresetRotationRotatesSampledMask()
        {
            var mask = TerrainMaskBrushPainter.CreateEditableMask(16, 16);
            var brushMask = TerrainMaskBrushPainter.CreateEditableMask(8, 8, Color.black);
            for (var y = 0; y < brushMask.height; y++)
            {
                brushMask.SetPixel(6, y, Color.white);
                brushMask.SetPixel(7, y, Color.white);
            }

            brushMask.Apply(false, false);
            var preset = new TerrainMaskBrushPreset(null, null, brushMask, AnimationCurve.Linear(0f, 1f, 1f, 1f), 1f, 0f, 1f, false);

            try
            {
                TerrainMaskBrushPainter.Paint(mask, new Vector2(0.5f, 0.5f), TerrainMaskBrushChannel.Road, 0.25f, 1f, 0f, false, preset, 90f);

                Assert.That(mask.GetPixel(8, 11).r, Is.GreaterThan(0.5f));
                Assert.That(mask.GetPixel(11, 8).r, Is.EqualTo(0f).Within(0.0001f));
            }
            finally
            {
                Object.DestroyImmediate(mask);
                Object.DestroyImmediate(brushMask);
            }
        }

        [Test]
        public void TerrainMaskBrushWindow_ExposesPaintablePatchCreationWorkflow()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("创建地表绘制面片"));
            Assert.That(terrainWindow, Does.Contain("一键创建可绘制面片"));
            Assert.That(terrainWindow, Does.Contain("G 地面"));
            Assert.That(terrainWindow, Does.Contain("B 草地叠色"));
            Assert.That(terrainWindow, Does.Contain("A 地面叠色"));
            Assert.That(terrainWindow, Does.Contain("R 草地贴图"));
            Assert.That(terrainWindow, Does.Contain("G 地面贴图"));
            Assert.That(terrainWindow, Does.Not.Contain("new[] { \"R 草地\", \"G 地面\", \"B 草地叠色\", \"A 地面叠色\" }"));
            Assert.That(terrainWindow, Does.Contain("NormalizePaintChannel"));
            Assert.That(terrainWindow, Does.Not.Contain("R 道路"));
            Assert.That(terrainWindow, Does.Not.Contain("G 草地"));
            Assert.That(terrainWindow, Does.Not.Contain("B 道路叠色"));
            Assert.That(terrainWindow, Does.Not.Contain("A 草地叠色"));
            Assert.That(terrainWindow, Does.Contain("笔刷数量"));
            Assert.That(terrainWindow, Does.Contain("当前笔刷模式"));
            Assert.That(terrainWindow, Does.Contain("DrawBrushPresetGrid"));
            Assert.That(terrainWindow, Does.Contain("笔刷方向模式"));
            Assert.That(terrainWindow, Does.Contain("跟随拖动方向"));
            Assert.That(terrainWindow, Does.Contain("手动角度"));
            Assert.That(terrainWindow, Does.Contain("随机旋转"));
            Assert.That(terrainWindow, Does.Contain("EventType.MouseDown"));
            Assert.That(terrainWindow, Does.Contain("hasPreviousPaintUv = false"));
            Assert.That(terrainWindow, Does.Contain("UnityEngine.Random.Range(0f, 360f)"));
            Assert.That(terrainWindow, Does.Not.Contain("EditorGUILayout.Popup(\"笔刷配置\""));
            Assert.That(terrainWindow, Does.Contain("DrawBrushPresetPreview"));
            Assert.That(terrainWindow, Does.Contain("CreatePaintablePatch"));
            Assert.That(terrainWindow, Does.Contain("ResetProfileForPatch"));
            Assert.That(terrainWindow, Does.Contain("SavePatchMesh"));
            Assert.That(terrainWindow, Does.Contain("CreateMaterialInstance"));
            Assert.That(terrainWindow, Does.Contain("DrawTextureTransformControls"));
            Assert.That(terrainWindow, Does.Contain("DrawCompactSliderInline"));
            Assert.That(terrainWindow, Does.Contain("EditorGUIUtility.labelWidth"));
            Assert.That(terrainWindow, Does.Contain("previousLabelWidth"));
            Assert.That(terrainWindow, Does.Contain("Rot"));
            Assert.That(terrainWindow, Does.Contain("roadBrightness"));
            Assert.That(terrainWindow, Does.Contain("grassBrightness"));
            Assert.That(terrainWindow, Does.Contain("roadOverlayBrightness"));
            Assert.That(terrainWindow, Does.Contain("grassOverlayBrightness"));
            Assert.That(terrainWindow, Does.Contain("DrawCompactColor"));
            Assert.That(terrainWindow, Does.Contain("DrawOutlineControls"));
            Assert.That(terrainWindow, Does.Contain("GUILayout.Width(32f)"));
            Assert.That(terrainWindow, Does.Contain("EditorGUILayout.ColorField(GUIContent.none"));
            Assert.That(terrainWindow, Does.Contain("grassEdgeOutlineColor"));
            Assert.That(terrainWindow, Does.Contain("roadOverlayOutlineColor"));
            Assert.That(terrainWindow, Does.Contain("grassOverlayOutlineColor"));
            Assert.That(terrainWindow, Does.Not.Contain("DrawStoneControls"));
            Assert.That(terrainWindow, Does.Not.Contain("A 小石块散布"));
            Assert.That(terrainWindow, Does.Contain("启用描边范围遮罩"));
            Assert.That(terrainWindow, Does.Contain("描边 Mask"));
            Assert.That(terrainWindow, Does.Not.Contain("描边 Mask 通道"));
            Assert.That(terrainWindow, Does.Not.Contain("DrawTextureLayerControls(\"B"));
            Assert.That(terrainWindow, Does.Not.Contain("DrawTextureLayerControls(\"A"));
            Assert.That(terrainWindow, Does.Contain("outlineThreshold"));
            Assert.That(terrainWindow, Does.Contain("outlineSoftness"));
            Assert.That(terrainWindow, Does.Contain("outlineBoost"));
            Assert.That(terrainWindow, Does.Contain("基底边缘描边"));
            Assert.That(terrainWindow, Does.Contain("B 草地叠色描边"));
            Assert.That(terrainWindow, Does.Contain("A 地面叠色描边"));
            Assert.That(terrainWindow, Does.Not.Contain("stoneDensity"));
            Assert.That(terrainWindow, Does.Not.Contain("stoneScale"));
            Assert.That(terrainWindow, Does.Not.Contain("stoneRandomness"));
        }

        [Test]
        public void TerrainMaskBrushWindow_ExposesSceneViewDirectionShortcuts()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("ToggleEraseShortcut"));
            Assert.That(terrainWindow, Does.Contain("ManualAngleShortcut"));
            Assert.That(terrainWindow, Does.Contain("KeyCode.X"));
            Assert.That(terrainWindow, Does.Contain("KeyCode.R"));
            Assert.That(terrainWindow, Does.Contain("AdjustManualBrushAngle"));
        }

        [Test]
        public void TerrainMaskBrushWindow_RandomizesBrushAngleForEveryPaintEvent()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("GenerateRandomBrushAngle"));
            Assert.That(terrainWindow, Does.Contain("UpdateBrushAngleForEvent(currentEvent, lastMaskUv);"));
            Assert.That(terrainWindow, Does.Not.Contain("if (currentEvent.type == EventType.MouseDown)\r\n                {\r\n                    activeBrushAngle = Random.Range(0f, 360f);\r\n                }"));
        }

        [Test]
        public void TerrainMaskBrushWindow_DrawsTransparentBrushMaskPreview()
        {
            const string terrainWindowPath = "Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs";

            var terrainWindow = File.ReadAllText(terrainWindowPath);

            Assert.That(terrainWindow, Does.Contain("DrawTransparentBrushMaskPreview"));
            Assert.That(terrainWindow, Does.Contain("EnsurePreviewMaterial"));
            Assert.That(terrainWindow, Does.Contain("EnsurePreviewMesh"));
            Assert.That(terrainWindow, Does.Contain("preset.readableMask != null ? preset.readableMask : preset.maskTexture"));
            Assert.That(terrainWindow, Does.Contain("GetPreviewAlphaTexture"));
            Assert.That(terrainWindow, Does.Contain("BuildPreviewAlphaTexture"));
            Assert.That(terrainWindow, Does.Contain("Mathf.InverseLerp(preset.remapMin, preset.remapMax, alpha)"));
            Assert.That(terrainWindow, Does.Contain("preset.falloff.Evaluate(alpha)"));
            Assert.That(terrainWindow, Does.Contain("preset.invert"));
            Assert.That(terrainWindow, Does.Not.Contain("GetPreviewFootprintTexture"));
            Assert.That(terrainWindow, Does.Not.Contain("previewFootprintTexture"));
            Assert.That(terrainWindow, Does.Contain("DrawPreviewTexture(GetPreviewAlphaTexture(preset, previewTexture), previewColor)"));
            Assert.That(terrainWindow, Does.Contain("previewMaterial.SetTexture(\"_MainTex\", texture)"));
            Assert.That(terrainWindow, Does.Contain("previewMaterial.SetColor(\"_Color\", color)"));
            Assert.That(terrainWindow, Does.Contain("currentEvent.type == EventType.Repaint"));
            Assert.That(terrainWindow, Does.Contain("Graphics.DrawMeshNow(previewMesh"));
            Assert.That(terrainWindow, Does.Contain("normal * PreviewSurfaceOffset"));
            Assert.That(terrainWindow, Does.Contain("previewMesh.triangles = new[] { 0, 1, 2, 0, 2, 3 }"));
            Assert.That(terrainWindow, Does.Not.Contain("Hidden/Internal-Colored"));
            Assert.That(terrainWindow, Does.Not.Contain("Hidden/Internal-GUITextureClip"));
            Assert.That(terrainWindow, Does.Not.Contain("Shader.Find(\"Unlit/Transparent\")"));
            Assert.That(terrainWindow, Does.Contain("GetCurrentBrushAngle()"));
            Assert.That(terrainWindow, Does.Contain("preset.radiusScale"));
            Assert.That(terrainWindow, Does.Contain("Handles.DrawWireDisc(hit.point, hit.normal"));
            Assert.That(terrainWindow, Does.Contain("DestroyImmediate(previewMaterial)"));
            Assert.That(terrainWindow, Does.Contain("DestroyImmediate(previewMesh)"));
        }

        [Test]
        public void TerrainMaskBrushWindow_UsesPaintableOutlineMaskInsteadOfExternalTextureChannel()
        {
            var terrainWindow = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushWindow.cs");
            var data = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushData.cs");
            var assetUtility = File.ReadAllText("Assets/TerrainMaskBrush/Editor/TerrainMaskBrushAssetUtility.cs");
            var shader = File.ReadAllText("Assets/TerrainMaskBrush/Shaders/TerrainMaskBlend.shader");

            Assert.That(data, Does.Not.Contain("outlineMaskTexture"));
            Assert.That(data, Does.Not.Contain("outlineMaskChannel"));
            Assert.That(terrainWindow, Does.Contain("outlineMaskTexture"));
            Assert.That(terrainWindow, Does.Contain("editableOutlineMask"));
            Assert.That(terrainWindow, Does.Contain("CreateOutlineMask"));
            Assert.That(terrainWindow, Does.Contain("SaveOutlineMask"));
            Assert.That(terrainWindow, Does.Contain("描边范围遮罩"));
            Assert.That(terrainWindow, Does.Contain("创建描边 Mask"));
            Assert.That(terrainWindow, Does.Contain("保存描边 Mask"));
            Assert.That(terrainWindow, Does.Not.Contain("描边 Mask 通道"));
            Assert.That(terrainWindow, Does.Contain("PaintOutlineMask"));
            Assert.That(terrainWindow, Does.Contain("GetActivePaintMask"));
            Assert.That(assetUtility, Does.Contain("BuildOutlineMaskPath"));
            Assert.That(assetUtility, Does.Contain("OutlineMaskSize = 512"));
            Assert.That(terrainWindow, Does.Contain("CreateOutlineMaskAsset(targetRenderer)"));
            Assert.That(assetUtility, Does.Contain("SaveOutlineMask"));
            Assert.That(assetUtility, Does.Contain("TextureFormat.R8"));
            Assert.That(assetUtility, Does.Contain("GraphicsFormat.R8_UNorm"));
            Assert.That(assetUtility, Does.Contain("ImageConversion.EncodeArrayToPNG"));
            Assert.That(assetUtility, Does.Contain("TextureImporterFormat.R8"));
            Assert.That(assetUtility, Does.Contain("ConfigureOutlineMaskImporter"));
            Assert.That(assetUtility, Does.Contain("importer.sRGBTexture = false"));
            Assert.That(shader, Does.Contain("SAMPLE_TEXTURE2D(_OutlineMask"));
            Assert.That(assetUtility, Does.Not.Contain("CreateOutlineMaskAsset(Renderer renderer, int size)"));
            Assert.That(terrainWindow, Does.Not.Contain("CreateOutlineMaskAsset(targetRenderer, profile.maskSize)"));
        }

        private static Vector2 GetTriangleUvCenter(Vector2[] uv, int[] triangles, int triangleStart)
        {
            return (uv[triangles[triangleStart]] + uv[triangles[triangleStart + 1]] + uv[triangles[triangleStart + 2]]) / 3f;
        }

        private static int CountOccurrences(string text, string value)
        {
            var count = 0;
            var index = 0;
            while ((index = text.IndexOf(value, index, System.StringComparison.Ordinal)) >= 0)
            {
                count++;
                index += value.Length;
            }

            return count;
        }

        private static void EnsureFolder(string folder)
        {
            if (AssetDatabase.IsValidFolder(folder))
            {
                return;
            }

            var parent = Path.GetDirectoryName(folder).Replace("\\", "/");
            var name = Path.GetFileName(folder);
            EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, name);
        }
    }
}
#endif




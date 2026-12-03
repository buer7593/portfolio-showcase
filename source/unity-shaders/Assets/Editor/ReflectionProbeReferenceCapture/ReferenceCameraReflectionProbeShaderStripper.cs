#if UNITY_EDITOR
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Rendering;
using UnityEngine;
using UnityEngine.Rendering;

namespace SampleProject.EditorTools.ReflectionProbeCapture
{
    internal sealed class ReferenceCameraReflectionProbeShaderStripper :
        IPreprocessShaders
    {
        public int callbackOrder => 0;

        internal static bool ShouldStrip(
            IEnumerable<string> keywordNames)
        {
            return keywordNames.Any(
                keywordName =>
                    keywordName ==
                    ReferenceCameraReflectionProbeCapture.CaptureKeyword);
        }

        internal static bool ShouldStripForBuild(
            bool isBuildingPlayer,
            IEnumerable<string> keywordNames)
        {
            return isBuildingPlayer && ShouldStrip(keywordNames);
        }

        public void OnProcessShader(
            Shader shader,
            ShaderSnippetData snippet,
            IList<ShaderCompilerData> data)
        {
            // Editor 烘焙必须保留捕捉变体；仅在 Player 构建时剔除。
            if (!BuildPipeline.isBuildingPlayer)
            {
                return;
            }

            for (var index = data.Count - 1; index >= 0; index--)
            {
                var keywordNames = data[index]
                    .shaderKeywordSet
                    .GetShaderKeywords()
                    .Select(keyword => keyword.name);

                if (ShouldStrip(keywordNames))
                {
                    data.RemoveAt(index);
                }
            }
        }
    }
}
#endif

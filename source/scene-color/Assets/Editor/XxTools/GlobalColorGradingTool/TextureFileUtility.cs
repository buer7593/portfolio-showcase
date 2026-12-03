using System;
using System.IO;
using System.Security.Cryptography;
using UnityEditor;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    public static class TextureFileUtility
    {
        private const int PngHeaderLength = 26;
        private const int PngBitDepthOffset = 24;

        public static Texture2D LoadOriginalPngTexture(string assetPath, byte[] pngBytes)
        {
            ValidateEightBitPng(assetPath, pngBytes);

            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            var isLinear = importer != null && !importer.sRGBTexture;
            var importedTexture = AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
            var texture = new Texture2D(2, 2, TextureFormat.RGBA32, false, isLinear)
            {
                name = Path.GetFileNameWithoutExtension(assetPath) + "_GlobalColorSource",
                hideFlags = HideFlags.HideAndDontSave,
                filterMode = importedTexture != null ? importedTexture.filterMode : FilterMode.Bilinear,
                wrapMode = importedTexture != null ? importedTexture.wrapMode : TextureWrapMode.Clamp,
                anisoLevel = importedTexture != null ? importedTexture.anisoLevel : 1,
                mipMapBias = importedTexture != null ? importedTexture.mipMapBias : 0f
            };

            if (ImageConversion.LoadImage(texture, pngBytes, false))
            {
                return texture;
            }

            UnityEngine.Object.DestroyImmediate(texture);
            throw new InvalidDataException("无法解码原始 PNG：" + assetPath);
        }

        public static Vector2Int ReadPngDimensions(string assetPath)
        {
            var absolutePath = AssetPathToAbsolutePath(assetPath);
            var header = new byte[24];
            using (var stream = File.OpenRead(absolutePath))
            {
                var offset = 0;
                while (offset < header.Length)
                {
                    var read = stream.Read(header, offset, header.Length - offset);
                    if (read == 0)
                    {
                        break;
                    }
                    offset += read;
                }
                if (offset != header.Length)
                {
                    throw new InvalidDataException("PNG 文件头不完整：" + assetPath);
                }
            }

            if (!HasPngSignature(header)
                || header[12] != 73
                || header[13] != 72
                || header[14] != 68
                || header[15] != 82)
            {
                throw new InvalidDataException("PNG 文件头或 IHDR 无效：" + assetPath);
            }

            var width = ReadBigEndianInt32(header, 16);
            var height = ReadBigEndianInt32(header, 20);
            if (width <= 0 || height <= 0)
            {
                throw new InvalidDataException("PNG 尺寸无效：" + assetPath);
            }
            return new Vector2Int(width, height);
        }

        public static void ValidateEightBitPng(string assetPath, byte[] pngBytes)
        {
            if (pngBytes == null || pngBytes.Length < PngHeaderLength || !HasPngSignature(pngBytes))
            {
                throw new InvalidDataException("文件不是有效 PNG：" + assetPath);
            }

            var bitDepth = pngBytes[PngBitDepthOffset];
            if (bitDepth != 8)
            {
                throw new NotSupportedException(
                    "为避免精度损失，工具不会覆盖非 8 位 PNG：" + assetPath + "（当前位深 " + bitDepth + "）");
            }
        }

        public static string AssetPathToAbsolutePath(string assetPath)
        {
            var projectRoot = Directory.GetParent(Application.dataPath).FullName;
            return Path.Combine(projectRoot, assetPath.Replace('/', Path.DirectorySeparatorChar));
        }

        public static void WriteAllBytesAtomically(string absolutePath, byte[] bytes)
        {
            if (string.IsNullOrEmpty(absolutePath))
            {
                throw new ArgumentException("写入路径不能为空。", "absolutePath");
            }
            if (bytes == null)
            {
                throw new ArgumentNullException("bytes");
            }

            var directory = Path.GetDirectoryName(absolutePath);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }

            var temporaryPath = absolutePath + ".xxtools-" + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllBytes(temporaryPath, bytes);
                if (File.Exists(absolutePath))
                {
                    File.Replace(temporaryPath, absolutePath, null);
                }
                else
                {
                    File.Move(temporaryPath, absolutePath);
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

        public static void CopyFileAtomically(string sourcePath, string destinationPath)
        {
            if (string.IsNullOrEmpty(sourcePath) || !File.Exists(sourcePath))
            {
                throw new FileNotFoundException("复制源文件不存在。", sourcePath);
            }
            if (string.IsNullOrEmpty(destinationPath))
            {
                throw new ArgumentException("写入路径不能为空。", "destinationPath");
            }

            var directory = Path.GetDirectoryName(destinationPath);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }

            var temporaryPath = destinationPath + ".xxtools-" + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.Copy(sourcePath, temporaryPath, true);
                if (File.Exists(destinationPath))
                {
                    File.Replace(temporaryPath, destinationPath, null);
                }
                else
                {
                    File.Move(temporaryPath, destinationPath);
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

        public static string ComputeSha256(string filePath)
        {
            using (var stream = File.OpenRead(filePath))
            using (var sha = SHA256.Create())
            {
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", string.Empty).ToLowerInvariant();
            }
        }

        private static bool HasPngSignature(byte[] bytes)
        {
            if (bytes == null || bytes.Length < 8)
            {
                return false;
            }

            return bytes[0] == 137
                && bytes[1] == 80
                && bytes[2] == 78
                && bytes[3] == 71
                && bytes[4] == 13
                && bytes[5] == 10
                && bytes[6] == 26
                && bytes[7] == 10;
        }

        private static int ReadBigEndianInt32(byte[] bytes, int offset)
        {
            return (bytes[offset] << 24)
                | (bytes[offset + 1] << 16)
                | (bytes[offset + 2] << 8)
                | bytes[offset + 3];
        }
    }
}

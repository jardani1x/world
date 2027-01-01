using UnityEditor;
using UnityEngine;

namespace World.EditorTools
{
    /// <summary>How the four loose pictures are imported. The other hundred are packed into arrays by WorldSetup.</summary>
    sealed class TextureRules : AssetPostprocessor
    {
        const string Folder = "Assets/World/Textures/";

        void OnPreprocessTexture()
        {
            if (!assetPath.StartsWith(Folder)) return;
            var t = (TextureImporter)assetImporter;
            string name = System.IO.Path.GetFileNameWithoutExtension(assetPath);
            bool cut = name == "leaves" || name == "far_a", colour = cut;
            t.textureType = TextureImporterType.Default;
            t.sRGBTexture = colour;
            t.alphaSource = TextureImporterAlphaSource.FromInput;
            t.alphaIsTransparency = cut; // leaves bleed their green into the gaps, so that far ones get no dark rim
            t.mipmapEnabled = true;
            t.mipMapsPreserveCoverage = cut;
            t.alphaTestReferenceValue = 0.42f;
            t.wrapMode = name == "wear" ? TextureWrapMode.Repeat : TextureWrapMode.Clamp;
            t.filterMode = FilterMode.Trilinear;
            t.anisoLevel = 4;
            t.maxTextureSize = 1024;
            t.textureCompression = TextureImporterCompression.CompressedHQ;
        }
    }
}

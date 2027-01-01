using UnityEngine;

namespace World
{
    /// <summary>
    /// Everything that all towns share: modelled parts and trees, pictures of surfaces, materials. Made by the editor the first time the
    /// project opens (WorldSetup.cs); "World > Set up again" makes it anew.
    /// </summary>
    public sealed class WorldKit : ScriptableObject
    {
        [HideInInspector] public int version;

        [Header("Made by tools/unity/kit.mjs")]
        public TextAsset parts;
        public TextAsset trees;

        [Header("Pictures")]
        public Texture2DArray wallColour;
        public Texture2DArray wallBump;
        public Texture2DArray partColour;
        public Texture2DArray partBump;
        public Texture2DArray partLight;
        public Texture2D wear;
        public Texture2D leaves;
        public Texture2D farTreeColour;
        public Texture2D farTreeBump;

        [Header("Materials")]
        public Material walls;
        public Material solidParts;
        public Material panes;
        public Material ground;
        public Material cover; // parks and fields: the shader of `paint`, drawn before the water
        public Material paint;
        public Material water;
        public Material modelledTrees;
        public Material farTrees;
        public Material sky;

        static readonly int WallA = Shader.PropertyToID("_WallA"), WallB = Shader.PropertyToID("_WallB"),
            PartA = Shader.PropertyToID("_PartA"), PartB = Shader.PropertyToID("_PartB"), PartC = Shader.PropertyToID("_PartC"),
            Wear = Shader.PropertyToID("_Wear"), Leaves = Shader.PropertyToID("_Leaves"), FarA = Shader.PropertyToID("_FarA"),
            FarN = Shader.PropertyToID("_FarN");

        /// <summary>Hands the pictures to all shaders at once.</summary>
        public void Share()
        {
            Shader.SetGlobalTexture(WallA, wallColour);
            Shader.SetGlobalTexture(WallB, wallBump);
            Shader.SetGlobalTexture(PartA, partColour);
            Shader.SetGlobalTexture(PartB, partBump);
            Shader.SetGlobalTexture(PartC, partLight);
            Shader.SetGlobalTexture(Wear, wear);
            Shader.SetGlobalTexture(Leaves, leaves);
            Shader.SetGlobalTexture(FarA, farTreeColour);
            Shader.SetGlobalTexture(FarN, farTreeBump);
        }

        public bool Complete =>
            parts && trees && wallColour && wallBump && partColour && partBump && partLight && wear && leaves && farTreeColour
            && farTreeBump && walls && solidParts && panes && ground && cover && paint && water && modelledTrees && farTrees && sky;
    }
}

using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace World
{
    /// <summary>A tree in its place, as it goes to the graphics card (WorldTrees.hlsl: struct Tree).</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct TreeSpot
    {
        public float X, Y, Z, Height;
        public float Cos, Sin, Any, Kind;
        public const int Size = 32;
    }

    /// <summary>A corner of the picture that stands for a tree far away (WorldTrees.hlsl: struct FarCorner).</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct FarVertex
    {
        public float X, Y, Z; // the foot of the trunk, for all four corners
        public float Right, Up, Height, Kind; // -0.5 or 0.5 twice; the kind + a number at random below 1
        public const int Size = 28;
    }

    /// <summary>The trees around the eye that are drawn with trunk, branches and leaves. All others are pictures.</summary>
    public sealed class TreePlanner
    {
        /// <summary>Metres: finest trees, all modelled trees.</summary>
        public float Fine = 50, Far = 170;
        public TreeSpot[] Spots = new TreeSpot[512];
        public int Count;
        /// <summary>`Cell` counts kinds of trees here.</summary>
        public readonly List<Batch> Batches = new List<Batch>();
        TreeSpot[] raw = new TreeSpot[512];
        int[] keys = new int[512];
        readonly int[] many = new int[TreeKit.Kinds * 2], start = new int[TreeKit.Kinds * 2];

        /// <summary>Four corners for every tree of a tile; its triangles are 0 2 1, 1 2 3, 4 6 5 and so on.</summary>
        public static FarVertex[] Pictures(CityTile tile)
        {
            var v = new FarVertex[tile.TreeCount * 4];
            float[] t = tile.Trees;
            for (int i = 0; i < v.Length; i++)
            {
                int o = (i >> 2) * CityTile.TreeSize;
                v[i] = new FarVertex
                {
                    X = t[o], Y = t[o + 1], Z = t[o + 2], Right = (i & 1) - 0.5f, Up = (i >> 1 & 1) - 0.5f,
                    Height = t[o + 3], Kind = t[o + 4] + Math.Min(0.99f, t[o + 5]),
                };
            }
            return v;
        }

        public void Plan(in View eye, IReadOnlyList<Site> sites)
        {
            int n = 0;
            foreach (Site site in sites)
            {
                float ex = eye.X - site.East, ez = eye.Z - site.North;
                if (Math.Max(Math.Abs(ex), Math.Abs(ez)) > site.Tile.Size / 2 + Far) continue;
                float[] t = site.Tile.Trees;
                for (int o = 0; o < t.Length; o += CityTile.TreeSize)
                {
                    // the same sum as in WorldTrees.hlsl, so that no tree is drawn twice or not at all
                    float x = t[o] - ex, y = t[o + 1] - eye.Y, z = t[o + 2] - ez, d2 = x * x + y * y + z * z;
                    if (d2 >= Far * Far) continue;
                    if (n == raw.Length)
                    {
                        Array.Resize(ref raw, n * 2);
                        Array.Resize(ref keys, n * 2);
                    }
                    double turn = t[o + 5] * Math.PI * 2 * 7;
                    keys[n] = (int)t[o + 4] * 2 + (d2 < Fine * Fine ? 0 : 1);
                    raw[n++] = new TreeSpot
                    {
                        X = t[o] + site.East, Y = t[o + 1], Z = t[o + 2] + site.North, Height = t[o + 3],
                        Cos = (float)Math.Cos(turn), Sin = (float)Math.Sin(turn), Any = t[o + 5], Kind = t[o + 4],
                    };
                }
            }
            Batches.Clear();
            Array.Clear(many, 0, many.Length);
            for (int i = 0; i < n; i++) many[keys[i]]++;
            for (int k = 0, at = 0; k < many.Length; k++)
            {
                if (many[k] == 0) continue;
                start[k] = at;
                Batches.Add(new Batch { Cell = k >> 1, Fine = (k & 1) == 0, Casts = true, First = at, Count = many[k] });
                at += many[k];
            }
            if (Spots.Length < n) Spots = new TreeSpot[raw.Length];
            for (int i = 0; i < n; i++) Spots[start[keys[i]]++] = raw[i];
            Count = n;
        }
    }
}

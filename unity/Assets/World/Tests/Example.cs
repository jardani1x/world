using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace World.Tests
{
    /// <summary>The project's own files, read once. The tests use nothing of Unity, so they also run under plain .NET.</summary>
    static class Example
    {
        static string root;
        public static string Root
        {
            get
            {
                if (root != null) return root;
                // Unity starts tests in the project's folder, dotnet beside its own output
                string from = Environment.GetEnvironmentVariable("WORLD_UNITY_PROJECT") ?? Directory.GetCurrentDirectory();
                for (var d = new DirectoryInfo(from); d != null; d = d.Parent)
                    foreach (string at in new[] { d.FullName, Path.Combine(d.FullName, "unity") })
                        if (File.Exists(Path.Combine(at, "Assets/World/Kit/parts.bytes"))) return root = at;
                throw new DirectoryNotFoundException("Run this in the Unity project, or set WORLD_UNITY_PROJECT to its folder.");
            }
        }

        static PartsKit parts;
        static TreeKit trees;
        static List<Site> town;
        public static PartsKit Parts => parts ??= new PartsKit(File.ReadAllBytes(Path.Combine(Root, "Assets/World/Kit/parts.bytes")));
        public static TreeKit Trees => trees ??= new TreeKit(File.ReadAllBytes(Path.Combine(Root, "Assets/World/Kit/trees.bytes")));
        public static string[] Files => Directory.GetFiles(Path.Combine(Root, "Assets/StreamingAssets/Cities/utrecht"), "*.city").OrderBy(f => f, StringComparer.Ordinal).ToArray();

        /// <summary>All tiles of the example town in their places.</summary>
        public static List<Site> Town
        {
            get
            {
                if (town != null) return town;
                CityTile[] tiles = Files.Select(f => new CityTile(File.ReadAllBytes(f))).ToArray();
                float mx = (tiles.Min(t => t.X) + tiles.Max(t => t.X)) / 2f, my = (tiles.Min(t => t.Y) + tiles.Max(t => t.Y)) / 2f;
                return town = tiles.Select(t => new Site(t, (t.X - mx) * t.Size, (my - t.Y) * t.Size)).ToList();
            }
        }

        /// <summary>An eye that stands in the town and looks along a compass direction.</summary>
        public static View Eye(float x, float y, float z, float compass)
        {
            double a = compass * Math.PI / 180;
            return new View { X = x, Y = y, Z = z, LookX = (float)Math.Sin(a), LookY = 0, LookZ = (float)Math.Cos(a), Open = 0.9f, Zoom = 1.3f };
        }
    }
}

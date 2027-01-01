using System;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace World
{
    /// <summary>What city.json says about a town (tools/unity/export.mjs).</summary>
    [Serializable]
    public sealed class Town
    {
        [Serializable]
        public sealed class Tile
        {
            public string file;
            public float east, north, tallest;
        }
        [Serializable]
        public sealed class Start
        {
            public float east, north, compass;
        }

        public int version;
        public string name, credit;
        public double latitude, longitude;
        public float size, lowest;
        public bool hills;
        public int buildings, guessed, roads, trees; // guessed: buildings whose height the map does not know
        public Start start;
        public List<Tile> tiles;

        public const int Version = 1;
        public static string Folder(string town) => Path.Combine(Application.streamingAssetsPath, "Cities", town);

        public static Town Read(string json)
        {
            var t = JsonUtility.FromJson<Town>(json);
            if (t == null || t.tiles == null || t.tiles.Count == 0) throw new InvalidDataException("There are no tiles in this city.json.");
            if (t.version != Version) throw new InvalidDataException("This town was made for another version of the project. Export it again.");
            return t;
        }

        /// <summary>Metres from a place to the square of a tile, 0 = on it.</summary>
        public float Distance(Tile t, float x, float z)
        {
            float dx = Mathf.Max(0, Mathf.Abs(x - t.east) - size / 2), dz = Mathf.Max(0, Mathf.Abs(z - t.north) - size / 2);
            return Mathf.Sqrt(dx * dx + dz * dz);
        }
    }
}

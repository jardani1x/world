using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;

namespace World
{
    /// <summary>
    /// One tile of a town in the scene: walls and roofs in 64 blocks, ground, roads, water, far trees. All sums are done beforehand on a
    /// thread (Prepared); making the meshes is cut into small steps, so that no frame takes long.
    /// </summary>
    sealed class CityTileView : IDisposable
    {
        /// <summary>Lists of corners, ready for the graphics card.</summary>
        public sealed class Prepared
        {
            public CityTile Tile;
            public (WallVertex[] vertices, int[] index)[] Blocks;
            public (GroundVertex[] vertices, int[] index, int roads) Paint;
            public (float[] places, int[] index) Land, Water;
            public FarVertex[] Trees;
            public int[] TreeIndex;
            public byte[] Kinds;

            /// <summary>Uses nothing of Unity: runs on any thread.</summary>
            public static Prepared From(byte[] file)
            {
                var tile = new CityTile(file);
                var p = new Prepared
                {
                    Tile = tile, Paint = tile.Paint(), Land = tile.Land(), Water = tile.Water(), Trees = TreePlanner.Pictures(tile),
                    Kinds = tile.Ground, Blocks = new (WallVertex[], int[])[CityTile.Blocks * CityTile.Blocks],
                };
                for (int i = 0; i < p.Blocks.Length; i++)
                    if (!tile.Empty(i)) p.Blocks[i] = tile.Block(i);
                p.TreeIndex = new int[tile.TreeCount * 6];
                for (int i = 0, k = 0, v = 0; i < tile.TreeCount; i++, v += 4)
                {
                    p.TreeIndex[k++] = v; p.TreeIndex[k++] = v + 2; p.TreeIndex[k++] = v + 1;
                    p.TreeIndex[k++] = v + 1; p.TreeIndex[k++] = v + 2; p.TreeIndex[k++] = v + 3;
                }
                tile.Forget();
                return p;
            }
        }

        static readonly int GivenId = Shader.PropertyToID("_Given"), KindsId = Shader.PropertyToID("_Kinds"), TileId = Shader.PropertyToID("_Tile");

        public readonly Site Site;
        public readonly Town.Tile Where;
        /// <summary>True once everything stands.</summary>
        public bool Ready { get; private set; }

        readonly WorldKit kit;
        readonly float size;
        readonly int layer;
        readonly GameObject root;
        readonly List<UnityEngine.Object> made = new List<UnityEngine.Object>();
        readonly Dictionary<int, MeshCollider> solid = new Dictionary<int, MeshCollider>();
        GraphicsBuffer given;
        Material walls;
        Prepared left;
        int step;

        public CityTileView(WorldKit kit, Town town, Town.Tile where, Prepared prepared, Transform parent)
        {
            this.kit = kit;
            size = town.size;
            Where = where;
            left = prepared;
            layer = parent.gameObject.layer;
            Site = new Site(prepared.Tile, where.east, where.north);
            root = new GameObject(where.file) { layer = layer };
            root.transform.SetParent(parent, false);
            root.transform.localPosition = new Vector3(where.east, 0, where.north);
        }

        /// <summary>One more piece of the tile. Returns true when it is complete.</summary>
        public bool Step()
        {
            if (Ready) return true;
            Prepared p = left;
            CityTile t = p.Tile;
            var square = new Bounds(new Vector3(0, 30, 0), new Vector3(size, 200, size));
            if (t.Heights != null) square = Heights(t.Heights);
            switch (step++)
            {
                case 0:
                    // the ground comes first: nobody should fall through or look below
                    var kinds = Keep(new Texture2D(CityTile.Kinds, CityTile.Kinds, TextureFormat.RGBA32, true, true) { name = "ground", wrapMode = TextureWrapMode.Clamp });
                    kinds.SetPixelData(p.Kinds, 0);
                    kinds.Apply(true, true);
                    var ground = Keep(new Material(kit.ground));
                    ground.SetTexture(KindsId, kinds);
                    ground.SetVector(TileId, new Vector4(Where.east, Where.north, 1 / size, 0));
                    Mesh land = Keep(Meshes.Plain("ground", p.Land.places, p.Land.index, true));
                    GameObject g = Show("Ground", land, ground, t.Heights != null ? ShadowCastingMode.On : ShadowCastingMode.Off);
                    g.AddComponent<MeshCollider>().sharedMesh = land;
                    break;
                case 1:
                    if (p.Water.index.Length > 0)
                        Show("Water", Keep(Meshes.Plain("water", p.Water.places, p.Water.index, false)), kit.water, ShadowCastingMode.Off);
                    if (p.Paint.index.Length > 0)
                        // parks and fields lie under the water, roads and bridges over it
                        Show("Roads and parks", Keep(Meshes.Make("paint", p.Paint.vertices, Meshes.Paint, p.Paint.index, square, p.Paint.roads)), kit.cover, ShadowCastingMode.Off)
                            .GetComponent<MeshRenderer>().sharedMaterials = new[] { kit.cover, kit.paint };
                    break;
                case 2:
                    if (p.TreeIndex.Length > 0)
                        Show("Far trees", Keep(Meshes.Make("trees", p.Trees, Meshes.FarTree, p.TreeIndex, square)), kit.farTrees, ShadowCastingMode.On);
                    given = new GraphicsBuffer(GraphicsBuffer.Target.Structured, Site.Given.Length / 2, 8);
                    given.SetData(Site.Given);
                    walls = Keep(new Material(kit.walls));
                    walls.SetBuffer(GivenId, given);
                    break;
                default:
                    int b = step - 4;
                    while (b < p.Blocks.Length && p.Blocks[b].index == null) b++;
                    step = b + 4;
                    if (b < p.Blocks.Length)
                    {
                        Show("Block " + b, Keep(Meshes.Make("block", p.Blocks[b].vertices, Meshes.Wall, p.Blocks[b].index, Block(b))), walls, ShadowCastingMode.On);
                        p.Blocks[b] = default;
                        break;
                    }
                    left = null;
                    Ready = true;
                    return true;
            }
            return false;
        }

        T Keep<T>(T o) where T : UnityEngine.Object
        {
            o.hideFlags = HideFlags.DontSave;
            made.Add(o);
            return o;
        }

        GameObject Show(string name, Mesh mesh, Material material, ShadowCastingMode shadows)
        {
            var o = new GameObject(name) { layer = layer };
            o.transform.SetParent(root.transform, false);
            o.AddComponent<MeshFilter>().sharedMesh = mesh;
            var r = o.AddComponent<MeshRenderer>();
            r.sharedMaterial = material;
            r.shadowCastingMode = shadows;
            r.lightProbeUsage = LightProbeUsage.Off;
            r.reflectionProbeUsage = ReflectionProbeUsage.Off;
            return o;
        }

        Bounds Heights(float[] h)
        {
            float low = float.MaxValue, high = float.MinValue;
            foreach (float y in h)
            {
                low = Mathf.Min(low, y);
                high = Mathf.Max(high, y);
            }
            var b = new Bounds();
            b.SetMinMax(new Vector3(-size / 2, low - 1, -size / 2), new Vector3(size / 2, high + 60, size / 2));
            return b;
        }

        Bounds Block(int block)
        {
            (float x0, float x1, float z0, float z1) = Site.Tile.Sides(block);
            (float low, float high) = Site.Tile.Reach(block);
            var b = new Bounds();
            b.SetMinMax(new Vector3(x0, low, z0), new Vector3(x1, high, z1));
            return b;
        }

        /// <summary>Hands over which walls have made way for modelled parts.</summary>
        public void Give()
        {
            if (given != null && Site.Changed) given.SetData(Site.Given);
        }

        /// <summary>Makes the walls around a place solid, at most one block for each call. Returns true if it did so.</summary>
        public bool Harden(float x, float z, float reach)
        {
            if (!Ready) return false;
            x -= Where.east;
            z -= Where.north;
            if (Mathf.Max(Mathf.Abs(x), Mathf.Abs(z)) > size / 2 + reach + 200) return false;
            for (int b = 0; b < CityTile.Blocks * CityTile.Blocks; b++)
            {
                if (Site.Tile.Empty(b)) continue;
                (float x0, float x1, float z0, float z1) = Site.Tile.Sides(b);
                float far = Mathf.Max(Mathf.Max(x0 - x, x - x1), Mathf.Max(z0 - z, z - z1));
                bool has = solid.TryGetValue(b, out MeshCollider c);
                if (has && far > reach * 3)
                {
                    Meshes.Destroy(c.sharedMesh);
                    Meshes.Destroy(c.gameObject);
                    solid.Remove(b);
                }
                if (has || far > reach) continue;
                (float[] places, int[] index) = Site.Tile.Solid(b);
                var o = new GameObject("Solid " + b) { layer = layer };
                o.transform.SetParent(root.transform, false);
                c = o.AddComponent<MeshCollider>();
                c.sharedMesh = Meshes.Plain("solid", places, index, true);
                solid[b] = c;
                return true;
            }
            return false;
        }

        public void Dispose()
        {
            given?.Dispose();
            given = null;
            foreach (MeshCollider c in solid.Values)
                if (c) Meshes.Destroy(c.sharedMesh);
            solid.Clear();
            if (root) Meshes.Destroy(root);
            foreach (UnityEngine.Object o in made) Meshes.Destroy(o);
            made.Clear();
            left = null;
        }
    }
}

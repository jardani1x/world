using System;
using System.Runtime.InteropServices;

namespace World
{
    /// <summary>A corner of the plain walls and roofs, as it goes to the graphics card. The layout is repeated in Meshes.cs.</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct WallVertex
    {
        public float X, Y, Z;
        public uint Normal; // three signed bytes
        public uint Tint;
        public float U, V; // bays and storeys; on roofs repeats of the picture
        public uint Look; // layer, layer of the ground floor (255 = none), seed, 0 = wall 1 = roof
        public float Wall; // 0 = never makes way; else the wall's number + 1, below zero at its foot
        public const int Size = 36;
    }

    /// <summary>A corner of what is painted on the ground: roads, paths, parks.</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct GroundVertex
    {
        public float X, Y, Z;
        public uint Look; // layer, opacity, kind of road, seed
        public float Along, Across, Half; // metres along the road, from its middle, and half its width
        public const int Size = 28;
    }

    /// <summary>
    /// One map tile of a city, about 1.5 km wide: x east, y up, z north, in metres from the tile's middle. Made by
    /// tools/unity/city.mjs; needs nothing of Unity, so that it can be read on any thread and tested without the editor.
    /// </summary>
    public sealed class CityTile
    {
        // repeated in city.mjs
        const float Step = 0.0125f, Rise = 0.02f, Low = -60f;
        public const int Blocks = 8, Grid = 64, Kinds = 256;

        /// <summary>Numbers for each wall that can make way for modelled parts.</summary>
        public const int WallSize = 20;
        public const int X0 = 0, Z0 = 1, X1 = 2, Z1 = 3, NX = 4, NZ = 5, Bays = 6, Rows = 7, High = 8, Layer = 9, Shop = 10,
            Seed = 11, Tint = 12, FirstBay = 13, Foot = 14, FirstRow = 15, Lists = 16, Door = 17;
        /// <summary>Numbers for each thing on a roof: x, y, z, its right-hand side x and z, kind, tint, seed.</summary>
        public const int PropSize = 8;
        /// <summary>Numbers for each tree: x, y, z, height, kind, a number at random.</summary>
        public const int TreeSize = 6;

        public readonly float Size, Tallest;
        public readonly int X, Y, Buildings, WallCount, TreeCount, PropCount;
        public readonly float[] Walls, Props, Trees;
        /// <summary>For every bay of every wall: how many rows from the ground up stand against a neighbour, and how much room is behind.</summary>
        public readonly byte[] Veil, Rooms;
        /// <summary>Heights of the ground, Grid + 1 squared, south-west corner first. Null = level.</summary>
        public readonly float[] Heights;
        /// <summary>What bare ground is: grass, earth, paving. Kinds x Kinds x 4 bytes, southern row first.</summary>
        public byte[] Ground { get; private set; }

        readonly float[] blocks;
        readonly float[] sides = new float[Blocks * Blocks * 4];
        readonly ushort[] place;
        readonly int[] index;
        byte[] normal, look, tint;
        float[] uv;
        int[] wall;
        Sections paint;

        public CityTile(byte[] file)
        {
            var s = new Sections(file);
            float[] info = s.Floats("INFO");
            Size = info[0];
            X = (int)info[1];
            Y = (int)info[2];
            Tallest = info[6];
            Buildings = (int)info[7];
            blocks = s.Floats("BLOK");
            place = s.Shorts("VPOS");
            normal = s.Bytes("VNRM");
            uv = s.Floats("VUV");
            look = s.Bytes("VMAT");
            tint = s.Bytes("VTIN");
            wall = s.Ints("VWAL");
            index = s.Ints("INDX");
            Walls = s.Floats("WALL");
            Veil = s.Bytes("VEIL");
            Rooms = s.Bytes("ROOM");
            Props = s.Floats("PROP");
            Trees = s.Floats("TREE");
            Ground = s.Bytes("KIND");
            Heights = s.Has("HGTS") ? s.Floats("HGTS") : null;
            WallCount = Walls.Length / WallSize;
            PropCount = Props.Length / PropSize;
            TreeCount = Trees.Length / TreeSize;
            paint = s;
            if (blocks.Length != Blocks * Blocks * 8 || Ground.Length != Kinds * Kinds * 4)
                throw new System.IO.InvalidDataException("The tile was made for another version of this project.");
            Measure();
        }

        /// <summary>What only matters until the meshes are made is let go.</summary>
        public void Forget()
        {
            normal = look = tint = Ground = null;
            uv = null;
            wall = null;
            paint = null;
        }

        /// <summary>Lowest and highest place in a block; both 0 = nothing stands there.</summary>
        public (float low, float high) Reach(int block) => (blocks[block * 8 + 6], blocks[block * 8 + 7]);

        public bool Empty(int block) => blocks[block * 8 + 3] == 0;

        /// <summary>From where to where a block reaches: west, east, south, north. Its houses may stand over the edge of its square.</summary>
        public (float x0, float x1, float z0, float z1) Sides(int block) =>
            (sides[block * 4], sides[block * 4 + 1], sides[block * 4 + 2], sides[block * 4 + 3]);

        void Measure()
        {
            for (int b = 0; b < Blocks * Blocks; b++)
            {
                float x0 = float.MaxValue, x1 = float.MinValue, z0 = x0, z1 = x1;
                int first = (int)blocks[b * 8], many = (int)blocks[b * 8 + 1];
                for (int i = first; i < first + many; i++)
                {
                    Place(i, blocks[b * 8 + 4], blocks[b * 8 + 5], out float x, out _, out float z);
                    x0 = Math.Min(x0, x);
                    x1 = Math.Max(x1, x);
                    z0 = Math.Min(z0, z);
                    z1 = Math.Max(z1, z);
                }
                if (many == 0) x0 = x1 = z0 = z1 = 0;
                sides[b * 4] = x0;
                sides[b * 4 + 1] = x1;
                sides[b * 4 + 2] = z0;
                sides[b * 4 + 3] = z1;
            }
        }

        void Place(int i, float mx, float mz, out float x, out float y, out float z)
        {
            x = mx + (short)place[i * 4] * Step;
            y = Low + place[i * 4 + 1] * Rise;
            z = mz + (short)place[i * 4 + 2] * Step;
        }

        /// <summary>Walls and roofs of one of the Blocks x Blocks blocks.</summary>
        public (WallVertex[] vertices, int[] index) Block(int block)
        {
            int o = block * 8,
                first = (int)blocks[o],
                many = (int)blocks[o + 1],
                from = (int)blocks[o + 2],
                count = (int)blocks[o + 3];
            float mx = blocks[o + 4], mz = blocks[o + 5];
            var v = new WallVertex[many];
            for (int k = 0; k < many; k++)
            {
                int i = first + k, b = i * 4;
                ref WallVertex q = ref v[k];
                Place(i, mx, mz, out q.X, out q.Y, out q.Z);
                q.Normal = Four(normal, b);
                q.U = uv[i * 2];
                q.V = uv[i * 2 + 1];
                q.Look = Four(look, b);
                q.Tint = Four(tint, b);
                q.Wall = wall[i] < 0 ? 0 : place[b + 3] == 1 ? -(wall[i] + 1) : wall[i] + 1;
            }
            var t = new int[count];
            Array.Copy(index, from, t, 0, count);
            return (v, t);
        }

        /// <summary>The same block as bare places (x, y, z) and triangles, for things that bump into it.</summary>
        public (float[] places, int[] index) Solid(int block)
        {
            int o = block * 8, first = (int)blocks[o], many = (int)blocks[o + 1];
            var p = new float[many * 3];
            for (int k = 0; k < many; k++)
                Place(first + k, blocks[o + 4], blocks[o + 5], out p[k * 3], out p[k * 3 + 1], out p[k * 3 + 2]);
            var t = new int[(int)blocks[o + 3]];
            Array.Copy(index, (int)blocks[o + 2], t, 0, t.Length);
            return (p, t);
        }

        static uint Four(byte[] a, int i) => a[i] | (uint)a[i + 1] << 8 | (uint)a[i + 2] << 16 | (uint)a[i + 3] << 24;

        /// <summary>Roads, paths and parks, in the order in which they are painted; the triangles before `roads` lie under the water.</summary>
        public (GroundVertex[] vertices, int[] index, int roads) Paint()
        {
            float[] p = paint.Floats("GPOS"), r = paint.Floats("GROD");
            byte[] m = paint.Bytes("GMAT");
            var v = new GroundVertex[p.Length / 3];
            for (int i = 0; i < v.Length; i++)
                v[i] = new GroundVertex
                {
                    X = p[i * 3], Y = p[i * 3 + 1], Z = p[i * 3 + 2],
                    Along = r[i * 3], Across = r[i * 3 + 1], Half = r[i * 3 + 2],
                    Look = Four(m, i * 4),
                };
            return (v, paint.Ints("GIDX"), paint.Ints("GCUT")[0]);
        }

        /// <summary>Rivers, canals and lakes: places (x, y, z) and triangles.</summary>
        public (float[] places, int[] index) Water() => (paint.Floats("WPOS"), paint.Ints("WIDX"));

        /// <summary>The bare ground: one square when it is level, else a grid that everything painted on it was cut along.</summary>
        public (float[] places, int[] index) Land()
        {
            int n = Heights == null ? 1 : Grid;
            var p = new float[(n + 1) * (n + 1) * 3];
            var t = new int[n * n * 6];
            for (int j = 0, k = 0; j <= n; j++)
                for (int i = 0; i <= n; i++, k++)
                {
                    p[k * 3] = ((float)i / n - 0.5f) * Size;
                    p[k * 3 + 1] = Heights == null ? 0 : Heights[k];
                    p[k * 3 + 2] = ((float)j / n - 0.5f) * Size;
                }
            for (int j = 0, k = 0; j < n; j++)
                for (int i = 0; i < n; i++)
                {
                    int a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
                    t[k++] = a; t[k++] = d; t[k++] = b;
                    t[k++] = a; t[k++] = c; t[k++] = d;
                }
            return (p, t);
        }

        /// <summary>Height of the ground at a place in the tile, the same as the drawn one.</summary>
        public float HeightAt(float x, float z)
        {
            if (Heights == null) return 0;
            float k = Grid / Size,
                fx = Math.Min(Grid - 1e-3f, Math.Max(0, (x + Size / 2) * k)),
                fz = Math.Min(Grid - 1e-3f, Math.Max(0, (z + Size / 2) * k));
            int i = (int)fx, j = (int)fz, a = j * (Grid + 1) + i;
            float u = fx - i, v = fz - j, p = Heights[a], q = Heights[a + 1], r = Heights[a + Grid + 1], s = Heights[a + Grid + 2];
            return u > v ? p + u * (q - p) + v * (s - q) : p + v * (r - p) + u * (s - r);
        }
    }
}

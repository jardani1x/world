using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace World
{
    /// <summary>One modelled part in its place, as it goes to the graphics card (WorldParts.hlsl: struct Part).</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct Part
    {
        public float X, Y, Z, Tall; // its lower left corner; height by modelled height
        public float RightX, RightZ, Wide, Bay; // its right-hand side; width by modelled width; number along the wall
        public uint Tint;
        public float Seed, Row;
        public uint Look; // layer of the façade + 64 x role + 256 x (how much shallower the room behind must be, 0-255)
        public const int Size = 48;
        public const uint Wall = 0, Shop = 64, Door = 128, OnRoof = 192;
    }

    /// <summary>Parts of one kind that lie one after the other in the list and are drawn in one go.</summary>
    public struct Batch
    {
        public int Cell, First, Count;
        public bool Fine, Casts;
    }

    /// <summary>A loaded tile and where its middle is in the scene.</summary>
    public sealed class Site
    {
        public readonly CityTile Tile;
        public readonly float East, North;
        /// <summary>For each wall the height of a row and how many rows parts have taken over (+ 1000 if these throw shadows).</summary>
        public float[] Given;
        public bool Changed;
        internal readonly List<int> Taken = new List<int>();

        public Site(CityTile tile, float east, float north)
        {
            Tile = tile;
            East = east;
            North = north;
            Given = new float[Math.Max(1, tile.WallCount) * 2];
            for (int w = 0; w < tile.WallCount; w++) Given[w * 2] = tile.Walls[w * CityTile.WallSize + CityTile.High];
        }
    }

    /// <summary>Where the eye is and what it can see.</summary>
    public struct View
    {
        public float X, Y, Z;
        public float LookX, LookY, LookZ;
        /// <summary>Half the angle from corner to corner of the picture, radians, with some room for turning.</summary>
        public float Open;
        /// <summary>1 = a picture in which a metre at one metre is 1200 dots tall; distances grow with it.</summary>
        public float Zoom;
    }

    /// <summary>
    /// Decides which walls near the eye are drawn from modelled parts in place of the flat ones, and which parts go where. The flat
    /// walls carry pictures of the same parts, so that the change can hardly be seen. The same choice as src/photo/facades.js.
    /// Uses nothing of Unity and makes no garbage, so that it can run on a thread of its own.
    /// </summary>
    public sealed class DetailPlanner
    {
        public sealed class Limits
        {
            /// <summary>Metres: finest parts, all parts, things on roofs.</summary>
            public float Near = 45, Far = 190, Roofs = 320;
            /// <summary>At most this many parts of walls, and things on roofs.</summary>
            public int Parts = 6000, Things = 900;
        }

        public readonly Limits Most = new Limits();
        /// <summary>The result of the last Plan().</summary>
        public Part[] Parts = new Part[1024];
        public int Count;
        public readonly List<Batch> Batches = new List<Batch>();
        public int Walls { get; private set; }

        readonly PartsKit kit;
        readonly int[] many;
        readonly int[] start;
        Part[] raw = new Part[1024];
        int[] keys = new int[1024];
        int n;
        float[] distance = new float[4096];
        long[] found = new long[4096];
        int hits;

        public DetailPlanner(PartsKit kit)
        {
            this.kit = kit;
            many = new int[kit.Cells.Length * 4];
            start = new int[many.Length];
        }

        public void Plan(in View eye, IReadOnlyList<Site> sites)
        {
            n = 0;
            Walls = 0;
            foreach (Site s in sites)
            {
                s.Changed = s.Taken.Count > 0;
                foreach (int w in s.Taken) s.Given[w * 2 + 1] = 0;
                s.Taken.Clear();
            }
            Find(eye, sites);
            Array.Sort(distance, found, 0, hits); // nearest first, until there are enough
            for (int i = 0; i < hits && n < Most.Parts; i++)
            {
                Site s = sites[(int)(found[i] >> 32)];
                int w = (int)(found[i] & 0xffffffff);
                bool casts = distance[i] < Most.Near * eye.Zoom;
                int rows = Build(eye, s, w, casts);
                if (rows == 0) continue;
                // a wall that parts replace from top to bottom is not drawn at all; it would leave a line where its foot meets its top
                bool whole = rows >= (int)s.Tile.Walls[w * CityTile.WallSize + CityTile.Rows];
                s.Given[w * 2 + 1] = whole ? (casts ? -2 : -1) : rows + (casts ? 1000 : 0);
                s.Taken.Add(w);
                s.Changed = true;
                Walls++;
            }
            Things(eye, sites);
            Sort();
        }

        void Keep(float d, int site, int item)
        {
            if (hits == found.Length)
            {
                Array.Resize(ref found, hits * 2);
                Array.Resize(ref distance, hits * 2);
            }
            distance[hits] = d;
            found[hits++] = (long)site << 32 | (uint)item;
        }

        /// <summary>The walls in reach that face the eye and stand in its view.</summary>
        void Find(in View eye, IReadOnlyList<Site> sites)
        {
            hits = 0;
            float far = Most.Far * eye.Zoom, far2 = far * far,
                wide = (float)Math.Cos(Math.Min(eye.Open, Math.PI)), slim = (float)Math.Sin(Math.Min(eye.Open, Math.PI));
            for (int k = 0; k < sites.Count; k++)
            {
                Site site = sites[k];
                CityTile t = site.Tile;
                float ex = eye.X - site.East, ez = eye.Z - site.North;
                if (Math.Max(Math.Abs(ex), Math.Abs(ez)) > t.Size / 2 + far + 20) continue;
                float[] s = t.Walls;
                for (int o = 0; o < s.Length; o += CityTile.WallSize)
                {
                    float x = s[o] - ex, z = s[o + 1] - ez;
                    if (x * s[o + 4] + z * s[o + 5] > -0.05f) continue; // it looks the other way
                    float dx = s[o + 2] - s[o], dz = s[o + 3] - s[o + 1], l2 = dx * dx + dz * dz,
                        u = Math.Min(1, Math.Max(0, -(x * dx + z * dz) / l2)),
                        hx = x + dx * u, hz = z + dz * u, h2 = hx * hx + hz * hz;
                    if (h2 > far2) continue;
                    float y0 = s[o + CityTile.Foot] - eye.Y, y1 = y0 + s[o + CityTile.Rows] * s[o + CityTile.High],
                        hy = y0 > 0 ? y0 : y1 < 0 ? y1 : 0, d2 = h2 + hy * hy;
                    if (d2 > far2) continue;
                    // the ball around it, against the cone of the view
                    float mx = x + dx / 2, mz = z + dz / 2, my = (y0 + y1) / 2,
                        m = (float)Math.Sqrt(mx * mx + my * my + mz * mz),
                        r = (float)Math.Sqrt(l2 + (y1 - y0) * (y1 - y0)) / 2 + 1.5f;
                    if (m > r && !Sees(mx, my, mz, m, r, eye, wide, slim)) continue;
                    Keep((float)Math.Sqrt(d2), k, o / CityTile.WallSize);
                }
            }
        }

        static bool Sees(float x, float y, float z, float m, float r, in View eye, float wide, float slim)
        {
            // angle to its middle - half its own angle <= half the view, without a single arc cosine
            float c = (x * eye.LookX + y * eye.LookY + z * eye.LookZ) / m, own = r / m,
                a = (float)Math.Sqrt(Math.Max(0, 1 - own * own)); // cosine of its own half
            float cos = wide * a - slim * own; // of the sum
            return slim * a + wide * own < 0 || c >= cos; // a sum beyond 180 degrees sees everything
        }

        void Add(int cell, bool fine, bool casts, in Part p)
        {
            if (n == raw.Length)
            {
                Array.Resize(ref raw, n * 2);
                Array.Resize(ref keys, n * 2);
            }
            keys[n] = cell * 4 + (fine ? 0 : 2) + (casts ? 1 : 0);
            raw[n++] = p;
        }

        /// <summary>One wall from parts. Returns how many rows of it, 0 = it stays flat.</summary>
        int Build(in View eye, Site site, int wall, bool casts)
        {
            CityTile t = site.Tile;
            float[] s = t.Walls;
            int o = wall * CityTile.WallSize,
                bays = (int)s[o + CityTile.Bays],
                all = (int)s[o + CityTile.Rows],
                layer = (int)s[o + CityTile.Layer],
                first = (int)s[o + CityTile.FirstBay],
                low = (int)s[o + CityTile.FirstRow],
                blank = kit.Blank(layer);
            if (blank < 0) return 0;
            float x0 = s[o] + site.East, z0 = s[o + 1] + site.North,
                dx = s[o + 2] - s[o], dz = s[o + 3] - s[o + 1],
                length = (float)Math.Sqrt(dx * dx + dz * dz),
                rx = dx / length, rz = dz / length,
                high = s[o + CityTile.High], foot = s[o + CityTile.Foot];
            var p = new Part
            {
                X = x0, Y = foot, Z = z0, Tall = all * high, RightX = rx, RightZ = rz, Wide = length,
                Tint = (uint)s[o + CityTile.Tint], Seed = s[o + CityTile.Seed], Row = low, Look = (uint)layer,
            };
            if (bays == 0)
            {
                Add(blank + (first == 1 ? 1 : 0), false, casts, p);
                return all;
            }
            int facade = kit.Facade(layer);
            if (facade < 0) return 0;
            float w = length / bays, near = Most.Near * eye.Zoom, far = Most.Far * eye.Zoom,
                along = (eye.X - x0) * rx + (eye.Z - z0) * rz,
                beside = Math.Max(0, Math.Abs(along - length / 2) - length / 2),
                off = (eye.X - x0) * rz - (eye.Z - z0) * rx,
                reach = eye.Y - foot + (float)Math.Sqrt(Math.Max(0, far * far - beside * beside - off * off));
            // how high up parts still make a difference
            int rows = Math.Min(all, Math.Max(1, Math.Min(250, (int)(reach / high)))),
                lists = (int)s[o + CityTile.Lists], door = low == 0 ? (int)s[o + CityTile.Door] : -1;
            bool shop = low == 0 && s[o + CityTile.Shop] != 0;
            if (n + bays * rows > Most.Parts + 2000) return 0; // one endless wall must not eat everything
            for (int b = 0; b < bays; b++)
            {
                int hidden = Math.Min(rows, t.Veil[lists + b]);
                if (hidden > 0 && (b == 0 || Math.Min(rows, t.Veil[lists + b - 1]) != hidden))
                {
                    // against a neighbour's wall: nothing sticks out there, but it must not be a hole either
                    int run = 1;
                    while (b + run < bays && Math.Min(rows, t.Veil[lists + b + run]) == hidden) run++;
                    Part q = p;
                    q.X = x0 + rx * w * b;
                    q.Z = z0 + rz * w * b;
                    q.Tall = hidden * high;
                    q.Wide = w * run;
                    Add(blank, false, casts, q);
                }
                float cx = (b + 0.5f) * w - along, c2 = cx * cx + off * off;
                for (int r = hidden; r < rows; r++)
                {
                    int row = low + r, cell = facade + (first + b) % 4 + 4 * (row % 4);
                    uint role = Part.Wall;
                    if (row == 0 && b == door && kit.Door(layer) >= 0)
                    {
                        cell = kit.Door(layer);
                        role = Part.Door;
                    }
                    else if (row == 0 && shop)
                    {
                        cell = kit.Facade(PartsKit.ShopLayer) + (first + b) % 4;
                        role = Part.Shop;
                    }
                    ref readonly PartsKit.Cell c = ref kit.Cells[cell];
                    float cy = foot + (r + 0.5f) * high - eye.Y;
                    Part q = p;
                    q.X = x0 + rx * w * b;
                    q.Y = foot + r * high;
                    q.Z = z0 + rz * w * b;
                    q.Tall = high / c.High;
                    q.Wide = w / c.Wide;
                    q.Bay = first + b;
                    q.Row = row;
                    q.Look = (uint)layer + role + 256 * Squeeze(t.Rooms[lists + b], c.In);
                    Add(cell, c2 + cy * cy < near * near, casts, q);
                }
            }
            return rows;
        }

        /// <summary>How much shallower than modelled a room must be, 0 to 250 of 255. `room`: what the house has behind the wall in
        /// steps of 5 cm; ten centimetres are left for the wall at the back.</summary>
        public static uint Squeeze(byte room, float deep) =>
            deep <= 0 ? 0 : (uint)Math.Max(0, Math.Min(250, Math.Ceiling(255 * (1 - (room * 0.05f - 0.1f) / deep))));

        /// <summary>What stands on the roofs.</summary>
        void Things(in View eye, IReadOnlyList<Site> sites)
        {
            hits = 0;
            float far = Most.Roofs * eye.Zoom, near = Most.Near * eye.Zoom;
            for (int k = 0; k < sites.Count; k++)
            {
                float[] p = sites[k].Tile.Props;
                float ex = eye.X - sites[k].East, ez = eye.Z - sites[k].North;
                if (Math.Max(Math.Abs(ex), Math.Abs(ez)) > sites[k].Tile.Size / 2 + far) continue;
                for (int o = 0; o < p.Length; o += CityTile.PropSize)
                {
                    float x = p[o] - ex, y = p[o + 1] - eye.Y, z = p[o + 2] - ez, d2 = x * x + y * y + z * z;
                    if (d2 < far * far) Keep((float)Math.Sqrt(d2), k, o);
                }
            }
            Array.Sort(distance, found, 0, hits);
            for (int i = 0; i < Math.Min(hits, Most.Things); i++)
            {
                Site site = sites[(int)(found[i] >> 32)];
                int o = (int)(found[i] & 0xffffffff);
                float[] p = site.Tile.Props;
                Add(kit.Roof + (int)p[o + 5], distance[i] < near, true, new Part
                {
                    X = p[o] + site.East, Y = p[o + 1], Z = p[o + 2] + site.North, Tall = 1,
                    RightX = p[o + 3], RightZ = p[o + 4], Wide = 1,
                    Tint = (uint)p[o + 6], Seed = p[o + 7], Look = Part.OnRoof,
                });
            }
        }

        /// <summary>Parts of a kind go next to each other.</summary>
        void Sort()
        {
            Batches.Clear();
            Array.Clear(many, 0, many.Length);
            for (int i = 0; i < n; i++) many[keys[i]]++;
            for (int k = 0, at = 0; k < many.Length; k++)
            {
                if (many[k] == 0) continue;
                start[k] = at;
                Batches.Add(new Batch { Cell = k >> 2, Fine = (k & 2) == 0, Casts = (k & 1) == 1, First = at, Count = many[k] });
                at += many[k];
            }
            if (Parts.Length < n) Parts = new Part[raw.Length];
            for (int i = 0; i < n; i++) Parts[start[keys[i]]++] = raw[i];
            Count = n;
        }
    }
}

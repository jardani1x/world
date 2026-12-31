using System;
using System.IO;
using System.Runtime.InteropServices;

namespace World
{
    /// <summary>A corner of a modelled part, as it goes to the graphics card. The layout is repeated in Meshes.cs.</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct PartVertex
    {
        public float X, Y, Z; // right along the wall, up from the floor, out towards the street
        public uint Normal;
        public uint Paint; // square root of the colour; then a code: surface, takes the building's tint, kind (WorldParts.hlsl)
        public float U, V; // metres along the surface
        public float Left, Right, Bottom, Top; // the opening it belongs to
        public const int Size = 44;
    }

    /// <summary>A corner of a tree of height 1.</summary>
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct TreeVertex
    {
        public float X, Y, Z, NX, NY, NZ, U, V, Leaf, Light, Sway, Any;
        public const int Size = 48;
    }

    /// <summary>A stretch of triangles in the big list of a kit; they count from `First`.</summary>
    public struct Stretch
    {
        public int First, Corners, At, Count;
    }

    /// <summary>
    /// All modelled parts: façades of 4 x 4 cells (a bay wide, a storey high), shop fronts, doors, walls without windows, things on
    /// roofs. Every cell has a fine and a coarse version, each with solid triangles and see-through panes. From tools/unity/kit.mjs.
    /// </summary>
    public sealed class PartsKit
    {
        public const int ShopLayer = 9;
        public struct Cell
        {
            /// <summary>The size it was modelled in; how deep it goes behind the wall; how far it sticks out.</summary>
            public float Wide, High, In, Out;
        }
        public readonly Cell[] Cells;
        /// <summary>Four for each cell: fine solid, fine panes, coarse solid, coarse panes.</summary>
        public readonly Stretch[] Stretches;
        public readonly PartVertex[] Vertices;
        public readonly ushort[] Index;
        public readonly int Roof;
        readonly int[] table;

        public PartsKit(byte[] file)
        {
            var s = new Sections(file);
            float[] c = s.Floats("CELL");
            table = s.Ints("TABL");
            Roof = s.Ints("ROOF")[0];
            Index = s.Shorts("INDX");
            byte[] b = s.Bytes("VERT");
            const int Stride = 28;
            Vertices = new PartVertex[b.Length / Stride];
            for (int i = 0; i < Vertices.Length; i++)
            {
                int o = i * Stride;
                float At(int byteAt, float whole) => BitConverter.ToInt16(b, o + byteAt) / whole;
                Vertices[i] = new PartVertex
                {
                    X = At(0, 4096), Y = At(2, 4096), Z = At(4, 4096),
                    Normal = BitConverter.ToUInt32(b, o + 8) & 0xffffff,
                    Paint = BitConverter.ToUInt32(b, o + 12),
                    U = At(16, 1024), V = At(18, 1024),
                    Left = At(20, 4096), Right = At(22, 4096), Bottom = At(24, 4096), Top = At(26, 4096),
                };
            }
            const int Words = 14;
            Cells = new Cell[c.Length / Words];
            Stretches = new Stretch[Cells.Length * 4];
            for (int i = 0; i < Cells.Length; i++)
            {
                int o = i * Words;
                Cells[i] = new Cell { Wide = c[o], High = c[o + 1], In = c[o + 2], Out = c[o + 3] };
                for (int l = 0; l < 2; l++)
                {
                    int q = o + 4 + l * 5, first = (int)c[q], n = (int)c[q + 1], at = (int)c[q + 2], solid = (int)c[q + 3];
                    Stretches[i * 4 + l * 2] = new Stretch { First = first, Corners = n, At = at, Count = solid };
                    Stretches[i * 4 + l * 2 + 1] =
                        new Stretch { First = first, Corners = n, At = at + solid, Count = (int)c[q + 4] };
                }
            }
        }

        /// <summary>First of the 16 cells of a façade, by its layer; -1 = there is none.</summary>
        public int Facade(int layer) => table[layer * 3];
        /// <summary>The wall without windows that goes with it, one metre square.</summary>
        public int Blank(int layer) => table[layer * 3 + 1];
        public int Door(int layer) => table[layer * 3 + 2];
    }

    /// <summary>Four kinds of trees, fine and coarse. From tools/unity/trees.mjs.</summary>
    public sealed class TreeKit
    {
        public const int Kinds = 4;
        public readonly Stretch[] Stretches = new Stretch[Kinds * 2];
        public readonly TreeVertex[] Vertices;
        public readonly ushort[] Index;

        public TreeKit(byte[] file)
        {
            var s = new Sections(file);
            int[] c = s.Ints("CELL");
            Index = s.Shorts("INDX");
            Vertices = MemoryMarshal.Cast<float, TreeVertex>(s.Floats("VERT")).ToArray();
            if (c.Length != Stretches.Length * 4) throw new InvalidDataException("These are not the trees of this version.");
            for (int i = 0; i < Stretches.Length; i++)
                Stretches[i] = new Stretch { First = c[i * 4], Corners = c[i * 4 + 1], At = c[i * 4 + 2], Count = c[i * 4 + 3] };
        }
    }
}

using UnityEngine;
using UnityEngine.Rendering;

namespace World
{
    /// <summary>Turns lists of corners into meshes without copying them more often than needed.</summary>
    static class Meshes
    {
        const VertexAttributeFormat F = VertexAttributeFormat.Float32, U = VertexAttributeFormat.UNorm8, S = VertexAttributeFormat.SNorm8;
        const MeshUpdateFlags Trust = MeshUpdateFlags.DontRecalculateBounds | MeshUpdateFlags.DontValidateIndices
            | MeshUpdateFlags.DontNotifyMeshUsers | MeshUpdateFlags.DontResetBoneBounds;

        // Unity wants the attributes of a corner in this order: position, normal, tangent, colour, uv0, uv1 ...
        public static readonly VertexAttributeDescriptor[] Wall =
        {
            new VertexAttributeDescriptor(VertexAttribute.Position, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.Normal, S, 4),
            new VertexAttributeDescriptor(VertexAttribute.Color, U, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, F, 2),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord1, U, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord2, F, 1),
        };
        public static readonly VertexAttributeDescriptor[] Paint =
        {
            new VertexAttributeDescriptor(VertexAttribute.Position, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.Color, U, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, F, 3),
        };
        public static readonly VertexAttributeDescriptor[] Part =
        {
            new VertexAttributeDescriptor(VertexAttribute.Position, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.Normal, S, 4),
            new VertexAttributeDescriptor(VertexAttribute.Color, U, 4),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, F, 2),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord1, F, 4),
        };
        public static readonly VertexAttributeDescriptor[] Tree =
        {
            new VertexAttributeDescriptor(VertexAttribute.Position, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.Normal, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, F, 2),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord1, F, 4),
        };
        public static readonly VertexAttributeDescriptor[] FarTree =
        {
            new VertexAttributeDescriptor(VertexAttribute.Position, F, 3),
            new VertexAttributeDescriptor(VertexAttribute.TexCoord0, F, 4),
        };

        /// <summary>One mesh; with `cut` its triangles from there on are a second sub-mesh, for a material of its own.</summary>
        public static Mesh Make<T>(string name, T[] vertices, VertexAttributeDescriptor[] layout, int[] index, Bounds bounds, int cut = -1) where T : struct
        {
            Mesh m = Start(name, vertices, layout);
            m.SetIndexBufferParams(index.Length, IndexFormat.UInt32);
            m.SetIndexBufferData(index, 0, 0, index.Length, Trust);
            int first = cut < 0 ? index.Length : cut;
            var all = new SubMeshDescriptor(0, first) { vertexCount = vertices.Length, bounds = bounds };
            if (cut < 0) m.SetSubMesh(0, all, Trust);
            else m.SetSubMeshes(new[] { all, new SubMeshDescriptor(first, index.Length - first) { vertexCount = vertices.Length, bounds = bounds } }, Trust);
            m.bounds = bounds;
            m.UploadMeshData(true); // the copy for scripts is let go
            return m;
        }

        /// <summary>One mesh with a sub-mesh for every stretch.</summary>
        public static Mesh Kit<T>(string name, T[] vertices, VertexAttributeDescriptor[] layout, ushort[] index, Stretch[] stretches) where T : struct
        {
            Mesh m = Start(name, vertices, layout);
            m.SetIndexBufferParams(index.Length, IndexFormat.UInt16);
            m.SetIndexBufferData(index, 0, 0, index.Length, Trust);
            var bounds = new Bounds(Vector3.zero, Vector3.one * 100);
            var sub = new SubMeshDescriptor[stretches.Length];
            for (int i = 0; i < sub.Length; i++)
            {
                Stretch s = stretches[i];
                sub[i] = new SubMeshDescriptor(s.At, s.Count) { baseVertex = s.First, firstVertex = s.First, vertexCount = s.Corners, bounds = bounds };
            }
            m.SetSubMeshes(sub, Trust);
            m.bounds = bounds;
            m.UploadMeshData(true);
            return m;
        }

        static Mesh Start<T>(string name, T[] vertices, VertexAttributeDescriptor[] layout) where T : struct
        {
            var m = new Mesh { name = name, hideFlags = HideFlags.DontSave };
            m.SetVertexBufferParams(vertices.Length, layout);
            m.SetVertexBufferData(vertices, 0, 0, vertices.Length, 0, Trust);
            return m;
        }

        /// <summary>A mesh from bare places and triangles; it keeps its copy, because colliders read that.</summary>
        public static Mesh Plain(string name, float[] places, int[] index, bool readable)
        {
            var p = new Vector3[places.Length / 3];
            for (int i = 0; i < p.Length; i++) p[i] = new Vector3(places[i * 3], places[i * 3 + 1], places[i * 3 + 2]);
            var m = new Mesh { name = name, hideFlags = HideFlags.DontSave, indexFormat = p.Length > 65535 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            m.SetVertices(p);
            m.SetTriangles(index, 0);
            m.RecalculateNormals();
            if (!readable) m.UploadMeshData(true);
            return m;
        }

        public static void Destroy(Object o)
        {
            if (!o) return;
            if (Application.isPlaying) Object.Destroy(o);
            else Object.DestroyImmediate(o);
        }
    }
}

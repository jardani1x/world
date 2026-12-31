using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;

namespace World
{
    /// <summary>A file of named lists of numbers, as tools/unity/city.mjs packs them (pack()).</summary>
    public sealed class Sections
    {
        const int Version = 1;
        static readonly int[] Sizes = { 1, 2, 2, 4, 4 }; // u8, i16, u16, i32, f32

        readonly byte[] bytes;
        readonly Dictionary<string, (int type, int count, int at)> list = new Dictionary<string, (int, int, int)>();

        public Sections(byte[] packed)
        {
            using (var source = new MemoryStream(packed))
            using (var zip = new GZipStream(source, CompressionMode.Decompress))
            using (var all = new MemoryStream(packed.Length * 4))
            {
                zip.CopyTo(all);
                bytes = all.ToArray();
            }
            if (bytes.Length < 12 || Encoding.ASCII.GetString(bytes, 0, 4) != "WCTY")
                throw new InvalidDataException("This is not a file of the World project.");
            int version = BitConverter.ToInt32(bytes, 4);
            if (version != Version)
                throw new InvalidDataException(
                    $"The file has version {version}, this project reads version {Version}. Make it again with tools/unity.");
            int many = BitConverter.ToInt32(bytes, 8);
            for (int i = 0; i < many; i++)
            {
                int o = 12 + i * 16;
                string name = Encoding.ASCII.GetString(bytes, o, 4).Trim();
                int type = BitConverter.ToInt32(bytes, o + 4),
                    count = BitConverter.ToInt32(bytes, o + 8),
                    at = BitConverter.ToInt32(bytes, o + 12);
                if (type < 0 || type >= Sizes.Length || count < 0 || at < 0 || at + (long)count * Sizes[type] > bytes.Length)
                    throw new InvalidDataException($"The file is damaged ({name}).");
                list[name] = (type, count, at);
            }
        }

        public bool Has(string name) => list.ContainsKey(name);

        T[] Get<T>(string name, int type)
        {
            if (!list.TryGetValue(name, out var s) || s.type != type)
                throw new InvalidDataException($"The file has no {name}.");
            var a = new T[s.count];
            Buffer.BlockCopy(bytes, s.at, a, 0, s.count * Sizes[type]);
            return a;
        }

        public byte[] Bytes(string name) => Get<byte>(name, 0);
        public ushort[] Shorts(string name) => Get<ushort>(name, 2);
        public int[] Ints(string name) => Get<int>(name, 3);
        public float[] Floats(string name) => Get<float>(name, 4);
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using NUnit.Framework;

namespace World.Tests
{
    public sealed class TownTests
    {
        [Test]
        public void EveryWallFacesTheWayItSays()
        {
            int all = 0, wrong = 0;
            foreach (Site s in Example.Town)
                for (int b = 0; b < CityTile.Blocks * CityTile.Blocks; b++)
                {
                    if (s.Tile.Empty(b)) continue;
                    (WallVertex[] v, int[] index) = s.Tile.Block(b);
                    Assert.That(index.Length % 3, Is.Zero);
                    for (int i = 0; i < index.Length; i += 3)
                    {
                        Assert.That(index[i], Is.InRange(0, v.Length - 1));
                        WallVertex p = v[index[i]], q = v[index[i + 1]], r = v[index[i + 2]];
                        double ax = q.X - p.X, ay = q.Y - p.Y, az = q.Z - p.Z, bx = r.X - p.X, by = r.Y - p.Y, bz = r.Z - p.Z;
                        // the front of a triangle in Unity is where its corners run clockwise
                        double nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
                        if (Math.Sqrt(nx * nx + ny * ny + nz * nz) < 0.01) continue; // thinner than its places are exact
                        all++;
                        if (nx * (sbyte)(p.Normal & 255) + ny * (sbyte)(p.Normal >> 8 & 255) + nz * (sbyte)(p.Normal >> 16 & 255) <= 0) wrong++;
                    }
                }
            Assert.That(all, Is.GreaterThan(100000));
            Assert.That(wrong, Is.LessThan(all / 10000), $"{wrong} of {all} triangles would be seen from inside the house");
        }

        [Test]
        public void WallsStandWithTheirFeetUnderTheirTops()
        {
            foreach (Site s in Example.Town)
            {
                float[] w = s.Tile.Walls;
                for (int o = 0; o < w.Length; o += CityTile.WallSize)
                {
                    Assert.That(w[o + CityTile.Rows], Is.GreaterThanOrEqualTo(1));
                    Assert.That(w[o + CityTile.High], Is.InRange(0.05f, 400f));
                    double dx = w[o + CityTile.X1] - w[o + CityTile.X0], dz = w[o + CityTile.Z1] - w[o + CityTile.Z0], l = Math.Sqrt(dx * dx + dz * dz);
                    Assert.That(l, Is.GreaterThan(0.03));
                    // from left to right as seen from outside
                    Assert.That((-dz * w[o + CityTile.NX] + dx * w[o + CityTile.NZ]) / l, Is.LessThan(-0.99));
                }
            }
        }

        [Test]
        public void TilesJoin()
        {
            List<Site> town = Example.Town;
            int pairs = 0;
            foreach (Site a in town)
                foreach (Site b in town)
                {
                    if (b.Tile.X != a.Tile.X + 1 || b.Tile.Y != a.Tile.Y) continue;
                    pairs++;
                    float half = a.Tile.Size / 2;
                    Assert.That(a.East + half, Is.EqualTo(b.East - half).Within(0.01));
                    for (float z = -half; z <= half; z += 50) Assert.That(a.Tile.HeightAt(half, z), Is.EqualTo(b.Tile.HeightAt(-half, z)).Within(0.02));
                }
            Assert.That(pairs, Is.GreaterThan(0));
        }

        [Test]
        public void RoadsLieOnTheGround()
        {
            foreach (Site s in Example.Town)
            {
                (GroundVertex[] v, int[] index, int roads) = s.Tile.Paint();
                Assert.That(roads, Is.InRange(0, index.Length));
                foreach (int i in index) Assert.That(i, Is.InRange(0, v.Length - 1));
                for (int i = 0; i < v.Length; i += 7) Assert.That(v[i].Y, Is.EqualTo(s.Tile.HeightAt(v[i].X, v[i].Z)).Within(0.05));
                // CityTileView draws what comes before `roads`, then the water, then the rest: a field after it would hide a lake
                Assert.That(roads % 3, Is.Zero);
                for (int i = 0; i < index.Length; i++) Assert.That(v[index[i]].Half > 0, Is.EqualTo(i >= roads), "land cover first, then roads, which have a width");
            }
        }

        [Test]
        public void TreesHaveAKindAndAHeight()
        {
            foreach (Site s in Example.Town)
                for (int i = 0; i < s.Tile.Trees.Length; i += CityTile.TreeSize)
                {
                    Assert.That(s.Tile.Trees[i + 3], Is.InRange(1.5f, 45f));
                    Assert.That(s.Tile.Trees[i + 4], Is.InRange(0f, TreeKit.Kinds - 1f));
                }
        }

        [Test]
        public void ABrokenFileIsNoticed()
        {
            byte[] file = File.ReadAllBytes(Example.Files[0]);
            Assert.That(() => new CityTile(new byte[] { 1, 2, 3 }), Throws.InstanceOf<InvalidDataException>());
            Array.Resize(ref file, file.Length / 2);
            Assert.That(() => new CityTile(file), Throws.InstanceOf<InvalidDataException>());
        }
    }
}

using System;
using System.Collections.Generic;
using NUnit.Framework;

namespace World.Tests
{
    public sealed class PlannerTests
    {
        [Test]
        public void TheKitIsWhole()
        {
            PartsKit kit = Example.Parts;
            foreach (Stretch s in kit.Stretches)
            {
                Assert.That(s.At + s.Count, Is.LessThanOrEqualTo(kit.Index.Length));
                for (int i = s.At; i < s.At + s.Count; i++) Assert.That(kit.Index[i], Is.LessThan(s.Corners));
                Assert.That(s.First + s.Corners, Is.LessThanOrEqualTo(kit.Vertices.Length));
            }
            foreach (Stretch s in Example.Trees.Stretches) Assert.That(s.Count, Is.GreaterThan(100), "a tree without leaves");
        }

        [Test]
        public void NearWallsAreModelledAndLimitsHold()
        {
            List<Site> town = Example.Town;
            var plan = new DetailPlanner(Example.Parts);
            plan.Most.Parts = 3000;
            foreach (float compass in new[] { 0f, 90f, 180f, 270f })
            {
                plan.Plan(Example.Eye(-370, 1.7f, 1465, compass), town);
                Assert.That(plan.Walls, Is.GreaterThan(5));
                Assert.That(plan.Count, Is.InRange(50, 3000 + 2000 + plan.Most.Things));
                int sum = 0;
                foreach (Batch b in plan.Batches)
                {
                    Assert.That(b.First, Is.EqualTo(sum));
                    Assert.That(b.Cell, Is.InRange(0, Example.Parts.Cells.Length - 1));
                    sum += b.Count;
                }
                Assert.That(sum, Is.EqualTo(plan.Count), "parts that no batch draws");
            }
        }

        [Test]
        public void WhatIsLeftBehindBecomesFlatAgain()
        {
            List<Site> town = Example.Town;
            var plan = new DetailPlanner(Example.Parts);
            plan.Plan(Example.Eye(-370, 1.7f, 1465, 227), town);
            Assert.That(Taken(town), Is.EqualTo(plan.Walls));
            plan.Plan(Example.Eye(90000, 1.7f, 90000, 0), town);
            Assert.That(plan.Count, Is.Zero);
            Assert.That(Taken(town), Is.Zero);
        }

        static int Taken(List<Site> town)
        {
            int n = 0;
            foreach (Site s in town)
                for (int i = 1; i < s.Given.Length; i += 2)
                    if (s.Given[i] != 0) n++;
            return n;
        }

        [Test]
        public void PlanningMakesNoGarbage()
        {
            List<Site> town = Example.Town;
            var plan = new DetailPlanner(Example.Parts);
            var wood = new TreePlanner();
            View eye = Example.Eye(-370, 1.7f, 1465, 227);
            for (int i = 0; i < 3; i++)
            {
                plan.Plan(eye, town);
                wood.Plan(eye, town);
            }
            long before = GC.GetAllocatedBytesForCurrentThread();
            for (int i = 0; i < 10; i++)
            {
                plan.Plan(eye, town);
                wood.Plan(eye, town);
            }
            Assert.That(GC.GetAllocatedBytesForCurrentThread() - before, Is.LessThan(4096), "bytes for ten plans");
        }

        [Test]
        public void NearTreesAreModelled()
        {
            var wood = new TreePlanner();
            wood.Plan(Example.Eye(-370, 1.7f, 1465, 227), Example.Town);
            Assert.That(wood.Count, Is.GreaterThan(3));
            for (int i = 0; i < wood.Count; i++)
            {
                double dx = wood.Spots[i].X + 370, dz = wood.Spots[i].Z - 1465;
                Assert.That(Math.Sqrt(dx * dx + dz * dz), Is.LessThan(wood.Far * 1.5));
            }
        }
    }
}

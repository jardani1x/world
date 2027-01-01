// What a crash, a skid, a meadow and a puddle look like: the effects of the drive, for Effekseer.
// Each becomes one file in assets/drive/fx/ that the page plays and that the Effekseer editor opens.
//
// An effect is a tree of nodes; a node throws off particles. Metres and seconds here, metres and 1/60 s in Effekseer.
// Effects that run on leave their particles where they were born (`Stay`). +Z is "away": out of the wall that was hit, or behind the car.
using System;
using System.IO;
using System.Linq;
using Effekseer;
using Effekseer.Data;
using Effekseer.Data.Value;
using Common = Effekseer.Data.RendererCommonValues;
using Draw = Effekseer.Data.RendererValues;
using Move = Effekseer.Data.LocationValues;
using Size = Effekseer.Data.ScaleValues;
using Turn = Effekseer.Data.RotationValues;
using Path = System.IO.Path;

namespace World.Effects
{
    static class Program
    {
        const float Fps = 60, Fall = -9.81f / Fps / Fps;
        static string folder;

        static void Main(string[] args)
        {
            System.Globalization.CultureInfo.CurrentCulture = System.Globalization.CultureInfo.InvariantCulture;
            folder = Path.GetFullPath(args.Length > 0 ? args[0] : "assets/drive/fx");
            if (!File.Exists(Path.Combine(folder, "puff.png"))) throw new Exception($"no pictures in {folder}: run tools/effects/textures.py first");
            Core.Initialize("en");
            Write("crash", Crash);
            Write("wreck", Wreck);
            Write("tap", Tap);
            Write("breath", Breath);
            Write("scrape", Scrape);
            Write("smoke", Smoke);
            Write("dust", Dust);
            Write("splash", Splash);
            Core.Dispose();
        }

        static void Write(string name, Action<NodeBase> make)
        {
            string file = Path.Combine(folder, name + ".efkefc");
            File.Delete(file);
            Core.New();
            Core.Root.ClearChildren();
            Core.SaveTo(file); // so that pictures are found beside it
            make(Core.Root);
            Core.SaveTo(file);
            Console.WriteLine($"[effects] {name}: {Core.Root.Children.Count} kinds of particles, {new FileInfo(file).Length} bytes");
        }

        // ---------------- the effects ----------------

        /// <summary>A hard hit: a flash and sparks. What glows is apart from what is lit: by night the page dims only the latter.</summary>
        static void Crash(NodeBase all)
        {
            Glow(all, 1, 0.08f, 1.7f);
            At(Sparks(all, 44, (-6.5f, 6.5f), (0.6f, 6.4f), (0.3f, 7.0f), (0.35f, 1.0f)), (0.4f, 0.8f), 0.3f);
        }

        /// <summary>What a hard hit breaks: glass, bits of bumper, dust.</summary>
        static void Wreck(NodeBase all)
        {
            Node glass = Bits(all, "glass", "shard.png", 30, (1.1f, 2.4f), (0.03f, 0.075f), 0.22f);
            At(glass, (0.55f, 0.9f), 0.4f);
            Throw(glass, (-3.8f, 3.8f), (0.8f, 4.6f), (-0.4f, 5.0f));
            Paint(glass, (214, 236, 231, 255), (226, 246, 242, 255), null);
            Node bits = Bits(all, "bits", "chip.png", 10, (1.4f, 2.6f), (0.04f, 0.13f), 0.3f);
            At(bits, (0.35f, 0.7f), 0.4f);
            Throw(bits, (-3.2f, 3.2f), (1.0f, 4.2f), (0.0f, 4.6f));
            Paint(bits, (26, 26, 28, 255), (40, 40, 42, 255), null);
            At(Cloud(all, "dust", 9, 0, (1.0f, 2.1f), (0.4f, 0.7f), (1.5f, 2.8f), (-2.6f, 2.6f), (0.3f, 2.2f), (0.1f, 2.2f), 0.44f, (170, 161, 148)), (0.3f, 0.8f), 0.4f);
        }

        /// <summary>A knock: a few sparks.</summary>
        static void Tap(NodeBase all)
        {
            At(Sparks(all, 16, (-3.0f, 3.0f), (0.1f, 2.6f), (0.2f, 4.0f), (0.25f, 0.65f)), (0.35f, 0.65f), 0.2f);
        }

        /// <summary>And its breath of dust.</summary>
        static void Breath(NodeBase all)
        {
            At(Cloud(all, "dust", 4, 0, (0.6f, 1.1f), (0.25f, 0.45f), (0.8f, 1.3f), (-0.8f, 0.8f), (0.0f, 0.5f), (0.0f, 0.9f), 0.32f, (170, 161, 148)), (0.3f, 0.6f), 0.3f);
        }

        /// <summary>Along a wall: sparks for as long as it lasts.</summary>
        static void Scrape(NodeBase all)
        {
            Node n = Sparks(all, 0, (-1.1f, 1.1f), (-0.4f, 2.4f), (1.5f, 7.5f), (0.2f, 0.6f));
            At(n, (0.4f, 0.6f));
            Every(n, 0.006f, 0.016f);
            Stay(n);
        }

        // Clouds behind a moving car: the air under it drags them along a little (z below 0), then lets go of them.

        /// <summary>Tyres that slide on a hard road.</summary>
        static void Smoke(NodeBase all)
        {
            Stay(Cloud(all, "smoke", 0, 0.017f, (1.2f, 2.3f), (0.42f, 0.62f), (2.0f, 3.3f), (-0.7f, 0.7f), (0.3f, 1.3f), (-7.0f, 0.0f), 0.3f, (236, 236, 240)));
        }

        /// <summary>Wheels on bare earth and grass: dust, and clods that fly.</summary>
        static void Dust(NodeBase all)
        {
            Stay(Cloud(all, "dust", 0, 0.02f, (0.9f, 1.8f), (0.38f, 0.6f), (1.7f, 2.8f), (-0.8f, 0.8f), (0.2f, 1.2f), (-6.0f, 0.5f), 0.34f, (166, 143, 112)));
            Node clods = Bits(all, "clods", "chip.png", 0, (0.5f, 1.1f), (0.025f, 0.075f), 0.12f);
            Every(clods, 0.02f, 0.045f);
            Throw(clods, (-1.1f, 1.1f), (1.4f, 4.4f), (-6.0f, 1.5f));
            Paint(clods, (62, 48, 30, 255), (74, 60, 40, 255), null);
            Stay(clods);
        }

        /// <summary>Wheels in water: drops, sheets of spray, faint rings on the surface.</summary>
        static void Splash(NodeBase all)
        {
            Node drops = Streaks(all, "drops", 0, (0.5f, 0.95f), 0.03f, 0.22f);
            Every(drops, 0.003f, 0.007f);
            Throw(drops, (-3.4f, 3.4f), (1.4f, 5.2f), (-7.0f, 1.0f));
            Paint(drops, (206, 224, 234, 190), (255, 255, 255, 230), (220, 236, 244, 0));
            Stay(drops);
            Stay(Cloud(all, "spray", 0, 0.013f, (0.35f, 0.65f), (0.35f, 0.55f), (1.4f, 2.3f), (-2.4f, 2.4f), (1.4f, 3.6f), (-7.0f, 0.0f), 0.27f, (236, 244, 250), fall: 1.0f));
            Node ring = Particle(all, "rings", "ring.png", 0, (0.8f, 1.3f));
            Every(ring, 0.1f, 0.24f);
            ring.DrawingValues.Sprite.Billboard.SetValue(Draw.BillboardType.Fixed);
            ring.RotationValues.Type.SetValue(Turn.ParamaterType.Fixed);
            ring.RotationValues.Fixed.Rotation.X.SetValue(-90);
            At(ring, (0.03f, 0.03f), 0.35f);
            Grow(ring, (0.2f, 0.4f), (1.5f, 2.6f));
            Paint(ring, (236, 246, 250, 40), (255, 255, 255, 75), (236, 246, 250, 0));
            Stay(ring);
        }

        // ---------------- kinds of particles ----------------

        static void Glow(NodeBase all, int many, float life, float size)
        {
            Node n = Particle(all, "flash", "glow.png", many, (life, life * 1.3f));
            n.RendererCommonValues.AlphaBlend.SetValue(AlphaBlendType.Add);
            Grow(n, (size * 0.6f, size * 0.7f), (size, size * 1.2f));
            Paint(n, (255, 226, 170, 255), (255, 236, 196, 255), (255, 150, 60, 0));
            At(n, (0.55f, 0.55f));
            n.GenerationLocationValues.Point.Location.Z.SetCenter(0.2f);
        }

        static Node Sparks(NodeBase all, int many, (float, float) x, (float, float) y, (float, float) z, (float, float) life)
        {
            Node n = Streaks(all, "sparks", many, life, 0.03f, 0.42f);
            n.RendererCommonValues.AlphaBlend.SetValue(AlphaBlendType.Add);
            Throw(n, x, y, z);
            Paint(n, (255, 214, 130, 255), (255, 244, 214, 255), (255, 84, 12, 0));
            Bounce(n, 0.38f, 0.25f);
            return n;
        }

        /// <summary>Thin things that point the way they fly.</summary>
        static Node Streaks(NodeBase all, string name, int many, (float, float) life, float thick, float length)
        {
            Node n = Particle(all, name, "streak.png", many, life);
            n.DrawingValues.Sprite.Billboard.SetValue(Draw.BillboardType.DirectionalBillboard);
            n.ScalingValues.Type.SetValue(Size.ParamaterType.Easing);
            Vector3DEasingParamater e = n.ScalingValues.Easing;
            Range(e.Start.X, (thick * 0.7f, thick * 1.3f));
            Range(e.Start.Y, (length * 0.6f, length * 1.4f));
            Range(e.End.X, (thick * 0.4f, thick * 0.6f));
            Range(e.End.Y, (length * 0.2f, length * 0.4f));
            return n;
        }

        /// <summary>Flat pieces that tumble, fall and come to rest.</summary>
        static Node Bits(NodeBase all, string name, string picture, int many, (float, float) life, (float, float) size, float bounce)
        {
            Node n = Particle(all, name, picture, many, life);
            n.DrawingValues.Sprite.Billboard.SetValue(Draw.BillboardType.Fixed);
            Sheet(n, 2);
            n.ScalingValues.Type.SetValue(Size.ParamaterType.SinglePVA);
            Range(n.ScalingValues.SinglePVA.Scale, size);
            n.RotationValues.Type.SetValue(Turn.ParamaterType.PVA);
            foreach (FloatWithRandom a in new[] { n.RotationValues.PVA.Rotation.X, n.RotationValues.PVA.Rotation.Y, n.RotationValues.PVA.Rotation.Z })
                Range(a, (-180, 180));
            foreach (FloatWithRandom a in new[] { n.RotationValues.PVA.Velocity.X, n.RotationValues.PVA.Velocity.Y, n.RotationValues.PVA.Velocity.Z })
                Range(a, (-11, 11));
            n.RendererCommonValues.FadeOutType.SetValue(Common.FadeOutMethod.WithinLifetime);
            n.RendererCommonValues.FadeOut.Frame.SetValue(18);
            Bounce(n, bounce, 0.55f);
            return n;
        }

        /// <summary>Soft balls of smoke or dust that swell, slow down and thin out.</summary>
        static Node Cloud(NodeBase all, string name, int many, float every, (float, float) life, (float, float) from, (float, float) to,
            (float, float) x, (float, float) y, (float, float) z, float thick, (int r, int g, int b) c, float fall = 0)
        {
            Node n = Particle(all, name, "puff.png", many, life);
            if (every > 0) Every(n, every * 0.7f, every * 1.3f);
            Sheet(n, 2);
            n.RendererCommonValues.UVFlipHorizontalProbability.SetValue(50);
            n.DrawingValues.Sprite.Billboard.SetValue(Draw.BillboardType.RotatedBillboard);
            n.RotationValues.Type.SetValue(Turn.ParamaterType.PVA);
            Range(n.RotationValues.PVA.Rotation.Z, (-35, 35)); // not all the way round: their upper sides are the lit ones
            Range(n.RotationValues.PVA.Velocity.Z, (-0.3f, 0.3f));
            Throw(n, x, y, z, fall);
            // the air brakes them
            LocalForceField air = n.LocationAbsValues.LocalForceField1;
            air.Type.SetValue(LocalForceFieldType.Drag);
            air.Power.SetValue(0.035f);
            Grow(n, from, to);
            n.DepthValues.DepthOffset.SetValue(1.1f); // drawn as if nearer, or the street cuts them off in a straight line
            int a = (int)(thick * 255);
            Paint(n, (c.r, c.g, c.b, (int)(a * 0.6f)), (c.r, c.g, c.b, a), (c.r, c.g, c.b, 0)); // one colour: by chance, red would part from green
            n.RendererCommonValues.FadeInType.SetValue(Common.FadeInMethod.Use);
            n.RendererCommonValues.FadeIn.Frame.SetValue(4);
            return n;
        }

        // ---------------- what they are made of ----------------

        static Node Particle(NodeBase all, string name, string picture, int many, (float from, float to) life)
        {
            Node n = all.AddChild();
            n.Name.SetValue(name);
            CommonValues c = n.CommonValues;
            if (many > 0) c.MaxGeneration.Value.SetValue(many);
            else c.MaxGeneration.Infinite.SetValue(true);
            c.Life.SetCenter((int)MathF.Round((life.from + life.to) / 2 * Fps));
            c.Life.SetAmplitude((int)MathF.Round((life.to - life.from) / 2 * Fps));
            c.Generation.GenerationTime.SetCenter(0.02f);
            n.DrawingValues.Type.SetValue(Draw.ParamaterType.Sprite);
            n.DrawingValues.Sprite.Billboard.SetValue(Draw.BillboardType.Billboard);
            n.RendererCommonValues.ColorTexture.SetAbsolutePath(Path.Combine(folder, picture));
            n.RendererCommonValues.Wrap.SetValue(Common.WrapType.Clamp);
            n.RendererCommonValues.AlphaBlend.SetValue(AlphaBlendType.Blend);
            n.GenerationLocationValues.EffectsRotation.SetValue(false);
            return n;
        }

        /// <summary>Born this high above the street, and this far to either side.</summary>
        static void At(Node n, (float, float) y, float side = 0)
        {
            Range(n.GenerationLocationValues.Point.Location.Y, y);
            Range(n.GenerationLocationValues.Point.Location.X, (-side, side));
        }

        static void Every(Node n, float from, float to) => Range(n.CommonValues.Generation.GenerationTime, (from * Fps, to * Fps));

        static void Stay(Node n)
        {
            n.CommonValues.LocationEffectType.SetValue(TranslationParentEffectType.WhenCreating);
            n.CommonValues.RotationEffectType.SetValue(ParentEffectType.WhenCreating);
            n.CommonValues.ScaleEffectType.SetValue(ParentEffectType.WhenCreating);
        }

        /// <summary>Metres a second, and how much of its weight pulls it down.</summary>
        static void Throw(Node n, (float, float) x, (float, float) y, (float, float) z, float fall = 1)
        {
            n.LocationValues.Type.SetValue(Move.ParamaterType.PVA);
            Move.PVAParamater p = n.LocationValues.PVA;
            Range(p.Velocity.X, Frame(x));
            Range(p.Velocity.Y, Frame(y));
            Range(p.Velocity.Z, Frame(z));
            p.Acceleration.Y.SetCenter(Fall * fall);
            static (float, float) Frame((float a, float b) v) => (v.a / Fps, v.b / Fps);
        }

        static void Bounce(Node n, float back, float rub)
        {
            n.CollisionsValues.IsGroundCollisionEnabled.SetValue(true);
            n.CollisionsValues.WorldCoordinateSyatem.SetValue(WorldCoordinateSyatemType.Local);
            n.CollisionsValues.Bounce.SetCenter(back);
            n.CollisionsValues.Friction.SetCenter(rub);
        }

        static void Grow(Node n, (float, float) from, (float, float) to)
        {
            n.ScalingValues.Type.SetValue(Size.ParamaterType.SingleEasing);
            Range(n.ScalingValues.SingleEasing.Start, from);
            Range(n.ScalingValues.SingleEasing.End, to);
            n.ScalingValues.SingleEasing.StartSpeed.SetValue(EasingStart.StartRapidly2);
        }

        /// <summary>A colour between the first two, which turns into the third over its life (null = it stays).</summary>
        static void Paint(Node n, (int r, int g, int b, int a) lo, (int r, int g, int b, int a) hi, (int r, int g, int b, int a)? end)
        {
            StandardColor c = n.DrawingValues.ColorAll;
            ColorWithRandom first = end == null ? c.Random : c.Easing.Start;
            c.Type.SetValue(end == null ? StandardColorType.Random : StandardColorType.Easing);
            first.SetMax(hi.r, hi.g, hi.b, hi.a);
            first.SetMin(lo.r, lo.g, lo.b, lo.a);
            if (end is not (int r, int g, int b, int a)) return;
            c.Easing.End.SetMax(r, g, b, a);
            c.Easing.End.SetMin(r, g, b, a);
        }

        /// <summary>One of k × k pictures in the file, by chance.</summary>
        static void Sheet(Node n, int k)
        {
            n.RendererCommonValues.UV.SetValue(Common.UVType.Animation);
            Common.UVAnimationParamater p = n.RendererCommonValues.UVAnimation.AnimationParams;
            p.Size.X.SetValue(128);
            p.Size.Y.SetValue(128);
            p.FrameLength.Infinite.SetValue(true);
            p.FrameCountX.SetValue(k);
            p.FrameCountY.SetValue(k);
            p.StartSheet.SetCenter(0);
            p.StartSheet.SetMax(k * k - 1);
        }

        static void Range(FloatWithRandom v, (float from, float to) r)
        {
            v.SetCenter((r.from + r.to) / 2);
            v.SetAmplitude(MathF.Abs(r.to - r.from) / 2);
        }
    }
}

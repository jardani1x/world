using System;

namespace World
{
    /// <summary>
    /// What the sun, the moon and a clear sky give in light, and a picture of that sky. Sunlight scattered once by air, haze and ozone
    /// (a second bounce roughly), then fitted to one afternoon and one night that the streets were tuned to. The same sums as
    /// src/sun/sky.js. Uses nothing of Unity; a whole sky takes some milliseconds, so work it out on a thread of its own.
    /// </summary>
    public sealed class SkyLight
    {
        public const int Width = 128, Height = 96;

        /// <summary>The one strong light: the sun, or the moon when the sun is well down. From the ground towards it.</summary>
        public float LightX, LightY, LightZ;
        public readonly float[] Light = new float[3];
        public SunClock.Heaven Sun, Moon;
        public float MoonLit;
        /// <summary>0 = day, 1 = night.</summary>
        public float Night;
        /// <summary>How far the camera opens up.</summary>
        public float Exposure;
        /// <summary>Red, green, blue, 1 for each dot; lowest row first, half of them below the horizon. From left to right: south, west,
        /// north, east, south.</summary>
        public readonly float[] Picture = new float[Width * Height * 4];
        /// <summary>Light on surfaces that face east, west, up, down, north and south; red, green, blue, 0 each.</summary>
        public readonly float[] Ambient = new float[24];

        const double Earth = 6360e3, Air = 6420e3, Haze = 6.0e-6, HazeAll = 6.7e-6, G = 0.78, Deg = Math.PI / 180;
        static readonly double[] Rayleigh = { 5.802e-6, 13.558e-6, 33.1e-6 }, Ozone = { 0.65e-6, 1.881e-6, 0.085e-6 };
        // the two looks everything is measured against (src/photo/city.js: LOOK)
        const double Tuned = 41;
        static readonly double[] DaySun = { 5.1, 4.45, 3.55 }, DaySky = { 0.6, 0.68, 0.8 }, NightSun = { 0.13, 0.16, 0.24 },
            NightSky = { 0.055, 0.062, 0.085 };
        const double DayExposure = 0.78, NightExposure = 1.12;

        static double Mix(double a, double b, double t) => a + (b - a) * t;
        static double Clamp(double v, double a, double b) => Math.Min(b, Math.Max(a, v));
        static double Step(double a, double b, double x)
        {
            double t = Clamp((x - a) / (b - a), 0, 1);
            return t * t * (3 - 2 * t);
        }
        static double Lum(double[] c) => 0.27 * c[0] + 0.67 * c[1] + 0.06 * c[2];

        static double WayOut(double r, double mu) => -r * mu + Math.Sqrt(Math.Max(0, r * r * (mu * mu - 1) + Air * Air));
        static void AirAt(double h, out double thin, out double thick, out double ozone)
        {
            thin = Math.Exp(-h / 8000);
            thick = Math.Exp(-h / 1200);
            ozone = Math.Max(0, 1 - Math.Abs(h - 25000) / 15000);
        }

        /* light that reaches each height, for each height of the sun: a table, made once */
        const int Heights = 24, Suns = 96;
        static readonly Lazy<float[]> Table = new Lazy<float[]>(() =>
        {
            var t = new float[Heights * Suns * 3];
            for (int i = 0; i < Heights; i++)
                for (int j = 0; j < Suns; j++)
                {
                    double u = (double)j / (Suns - 1) * 2 - 1, y = (double)i / (Heights - 1), r = Earth + y * y * 60e3, mu = Math.Sign(u) * u * u;
                    if (mu < 0 && r * r * (1 - mu * mu) < Earth * Earth) continue; // the Earth is in the way
                    double way = WayOut(r, mu);
                    var deep = new double[3];
                    const int N = 24;
                    for (int q = 0; q < N; q++)
                    {
                        double a = (q + 0.5) / N, b = (q + 1.0) / N, c = (double)q / N, at = a * a * way, w = (b * b - c * c) * way;
                        AirAt(Math.Sqrt(r * r + at * at + 2 * r * mu * at) - Earth, out double thin, out double thick, out double ozone);
                        for (int k = 0; k < 3; k++) deep[k] += (Rayleigh[k] * thin + HazeAll * thick + Ozone[k] * ozone) * w;
                    }
                    for (int k = 0; k < 3; k++) t[(i * Suns + j) * 3 + k] = (float)Math.Exp(-deep[k]);
                }
            return t;
        });

        static void Reaching(double h, double mu, double[] o)
        {
            float[] t = Table.Value;
            double y = Math.Sqrt(Clamp(h / 60e3, 0, 1)) * (Heights - 1), x = (Math.Sign(mu) * Math.Sqrt(Math.Abs(mu)) + 1) / 2 * (Suns - 1);
            int i = Math.Min(Heights - 2, (int)y), j = (int)Clamp(Math.Floor(x), 0, Suns - 2), a = (i * Suns + j) * 3, b = a + Suns * 3;
            double v = y - i, u = x - j;
            for (int k = 0; k < 3; k++)
                o[k] = Mix(Mix(t[a + k], t[a + 3 + k], u), Mix(t[b + k], t[b + 3 + k], u), v);
        }

        /// <summary>Colour of the clear sky: up = upward part of the direction, side = cosine of the angle to the sun.</summary>
        static void Glow(double up, double side, double sunUp, double[] c, double[] s, double[] more, double[] deep)
        {
            double r0 = Earth + 60, way = WayOut(r0, Math.Max(up, 0.0005)), g2 = G * G,
                pr = 3 / (16 * Math.PI) * (1 + side * side),
                pm = 3 / (8 * Math.PI) * (1 - g2) * (1 + side * side) / ((2 + g2) * Math.Pow(1 + g2 - 2 * G * side, 1.5));
            for (int k = 0; k < 3; k++) c[k] = deep[k] = 0;
            const int N = 18;
            for (int i = 0; i < N; i++)
            {
                double a = (i + 0.5) / N, b = (i + 1.0) / N, q = (double)i / N, t = a * a * way, w = (b * b - q * q) * way,
                    r = Math.Sqrt(r0 * r0 + t * t + 2 * r0 * up * t), h = r - Earth,
                    // the sun's height as seen from there: far along the look the ground has curved away
                    ms = Clamp((r0 * sunUp + t * side) / r, -1, 1), second = 0.055 * Step(-0.16, 0.12, ms);
                AirAt(h, out double thin, out double thick, out double ozone);
                Reaching(h, ms, s);
                Reaching(h, Math.Max(ms, 0.12), more);
                for (int k = 0; k < 3; k++)
                {
                    double e = (Rayleigh[k] * thin + HazeAll * thick + Ozone[k] * ozone) * w, m = second * more[k];
                    c[k] += Math.Exp(-(deep[k] + e / 2)) * w * (Rayleigh[k] * thin * (s[k] * pr + m) + Haze * thick * (s[k] * pm + m));
                    deep[k] += e;
                }
            }
        }

        sealed class Dome
        {
            public const int Rows = Height / 2, Cols = Width / 2 + 1;
            public readonly double[] Dots = new double[Rows * Cols * 3], Mean = new double[3];

            /// <summary>Half a turn of sky, from the sun's side to the other, for one height of the sun.</summary>
            public Dome(double el)
            {
                double su = Math.Sin(el * Deg), sc = Math.Cos(el * Deg), all = 0;
                double[] g = new double[3], a = new double[3], b = new double[3], d = new double[3];
                for (int y = 0; y < Rows; y++)
                {
                    double e = (y + 0.5) / Rows * 90 * Deg, up = Math.Sin(e), c = Math.Cos(e);
                    for (int x = 0; x < Cols; x++)
                    {
                        Glow(up, Clamp(up * su + c * sc * Math.Cos((double)x / (Cols - 1) * Math.PI), -1, 1), su, g, a, b, d);
                        double w = c * up * (x > 0 && x < Cols - 1 ? 1 : 0.5);
                        all += w;
                        for (int k = 0; k < 3; k++)
                        {
                            Dots[(y * Cols + x) * 3 + k] = g[k];
                            Mean[k] += g[k] * w;
                        }
                    }
                }
                for (int k = 0; k < 3; k++) Mean[k] /= all;
            }
        }
        static readonly Lazy<Dome> TunedDome = new Lazy<Dome>(() => new Dome(Tuned));

        public SkyLight(double latitude, double longitude, DateTime utc)
        {
            Sun = SunClock.Sun(latitude, longitude, utc);
            Moon = SunClock.Moon(latitude, longitude, utc, out double moonLit);
            MoonLit = (float)moonLit;
            double el = Sun.Up;
            Dome dome = new Dome(Clamp(el, -18, 90)), was = TunedDome.Value;
            double[] now = new double[3], then = new double[3], beam = new double[3], sky = new double[3];
            Reaching(60, Math.Sin(Math.Max(el, 0.2) * Deg), now);
            Reaching(60, Math.Sin(Tuned * Deg), then);
            double disc = Step(-0.9, 0.6, el), // the disc itself, crossing the horizon
                // the simple sum in Glow() gives a low sun too bright a sky; measured skies leave clear shadows until the sun is almost down
                clearer = Mix(1, 0.52, Step(41, 16, el) * Step(-1.5, 5, el));
            for (int k = 0; k < 3; k++)
            {
                beam[k] = DaySun[k] * now[k] * disc * (2 - clearer) / then[k];
                sky[k] = DaySky[k] * dome.Mean[k] * clearer / was.Mean[k];
            }
            // eyes and cameras open up as the light fades: a hundredth of the light looks about a tenth as bright
            double full = Lum(DaySun) * Math.Sin(Tuned * Deg) + Lum(DaySky) * 1.9,
                level = (Lum(beam) * Math.Max(0, Math.Sin(el * Deg)) + Lum(sky) * 1.9) / full,
                open = Math.Min(14, Math.Pow(Math.Max(level, 1e-5), -0.62)),
                n = Step(1.5, -8.5, el), shine = Step(0, 8, Moon.Up) * Math.Pow(moonLit, 1.5),
                total = Clamp(level * open, 0, 1.1), dim = Clamp(Mix(Math.Pow(total, 0.6), 0.25, n), 0.25, 1);
            bool byMoon = el < -5 && shine > 0;
            Night = (float)n;
            Exposure = (float)Mix(DayExposure, NightExposure, n);
            // shadows longer than 26 times the height would leave the map
            double lowest = Math.Max(byMoon ? Moon.Up : el, 2.2), compass = byMoon ? Moon.Compass : Sun.Compass;
            LightX = (float)(Math.Sin(compass * Deg) * Math.Cos(lowest * Deg));
            LightY = (float)Math.Sin(lowest * Deg);
            LightZ = (float)(Math.Cos(compass * Deg) * Math.Cos(lowest * Deg));
            var over = new double[3]; // the sky's light on open ground
            for (int k = 0; k < 3; k++)
            {
                Light[k] = (float)((byMoon ? NightSun[k] * 1.5 * shine * Step(-5, -9, el) : beam[k] * open) / Math.PI);
                over[k] = (sky[k] * open * (1 - n * 0.4) + NightSky[k] * n * (0.8 + 0.35 * shine)) * 0.62;
            }
            Paint(dome, was, open * (1 - n * 0.4), n, dim);
            Gather(over);
        }

        void Paint(Dome dome, Dome was, double open, double n, double dim)
        {
            double[] c = new double[3], scale = { 1, 1.5, 2.3 }, zenith = { 0.0105, 0.012, 0.0205 }, rim = { 0.036, 0.034, 0.047 },
                ground = { 0.126, 0.131, 0.12 }, groundNight = { 0.031, 0.023, 0.0156 };
            // at dusk a camera set for the street would burn the sky out, so it opens less for it
            double k0 = 0.34 * Math.Pow(open, open > 1 ? 0.42 : 1), rich = Mix(1.12, 1.45, Step(2, 30, Sun.Up));
            for (int y = 0; y < Height; y++)
            {
                int row = y - Dome.Rows;
                double e = Math.Abs(row + 0.5) / Dome.Rows * 90;
                for (int x = 0; x < Width; x++)
                {
                    int o = (y * Width + x) * 4;
                    Picture[o + 3] = 1;
                    if (row < 0) // the ground below, as light thrown back up
                    {
                        for (int k = 0; k < 3; k++) Picture[o + k] = (float)(ground[k] * Clamp(dim * 1.05, 0, 1) * (1 - n) + n * groundNight[k]);
                        continue;
                    }
                    double a = Math.Abs((((x + 0.5) / Width * 360 - 180 - Sun.Compass) % 360 + 540) % 360 - 180), f = a / 180 * (Dome.Cols - 1);
                    int i = Math.Min(Dome.Cols - 2, (int)f), p = (row * Dome.Cols + i) * 3;
                    for (int k = 0; k < 3; k++) c[k] = Mix(dome.Dots[p + k], dome.Dots[p + 3 + k], f - i) * k0 * scale[k] / was.Mean[k];
                    double l = Lum(c);
                    for (int k = 0; k < 3; k++)
                        Picture[o + k] = (float)(Math.Max(0, l + (c[k] - l) * rich) + n * Mix(zenith[k], rim[k], Math.Exp(-e / 9)));
                }
            }
        }

        /// <summary>The light of the picture on six ways a surface can face, scaled so that level ground gets `over`.</summary>
        void Gather(double[] over)
        {
            var sum = new double[18];
            for (int y = 0; y < Height; y++)
            {
                double e = ((y + 0.5) / Height * 180 - 90) * Deg, up = Math.Sin(e), c = Math.Cos(e), w = c * (Math.PI / Height) * (2 * Math.PI / Width);
                for (int x = 0; x < Width; x++)
                {
                    double a = ((x + 0.5) / Width * 360 - 180) * Deg, dx = c * Math.Sin(a), dz = c * Math.Cos(a);
                    int o = (y * Width + x) * 4;
                    for (int k = 0; k < 3; k++)
                    {
                        double v = Picture[o + k] * w / Math.PI;
                        sum[(dx > 0 ? 0 : 3) + k] += v * Math.Abs(dx);
                        sum[(up > 0 ? 6 : 9) + k] += v * Math.Abs(up);
                        sum[(dz > 0 ? 12 : 15) + k] += v * Math.Abs(dz);
                    }
                }
            }
            for (int f = 0; f < 6; f++)
                for (int k = 0; k < 3; k++) Ambient[f * 4 + k] = (float)(sum[f * 3 + k] * over[k] / Math.Max(1e-6, sum[6 + k]));
        }
    }
}

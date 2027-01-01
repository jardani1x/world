using System;

namespace World
{
    /// <summary>
    /// Where the sun and the moon stand, from a place on Earth and a moment. After Meeus, "Astronomical Algorithms": the sun to about a
    /// hundredth of a degree, the moon to about a fifth. The same sums as src/sun/sky.js.
    /// </summary>
    public static class SunClock
    {
        public struct Heaven
        {
            /// <summary>Compass direction and height above the horizon as seen (the air bends light), degrees.</summary>
            public double Compass, Up;
            /// <summary>Direction from the ground: x east, y up, z north.</summary>
            public float X, Y, Z;
        }

        const double R = Math.PI / 180;
        static double Sin(double d) => Math.Sin(d * R);
        static double Cos(double d) => Math.Cos(d * R);
        static double Wrap(double d) => (d % 360 + 360) % 360;
        static double Days(DateTime utc) => (utc - new DateTime(2000, 1, 1, 12, 0, 0, DateTimeKind.Utc)).TotalDays;
        static double Centuries(double days) => (days + 69.2 / 86400) / 36525; // with the 69 s between clocks and orbits
        static double Tilt(double t) => 23.4392911 - 0.0130042 * t;

        static double SunLong(double t)
        {
            double m = 357.52911 + 35999.05029 * t - 0.0001537 * t * t,
                c = (1.914602 - 0.004817 * t) * Sin(m) + (0.019993 - 0.000101 * t) * Sin(2 * m) + 0.000289 * Sin(3 * m);
            return 280.46646 + 36000.76983 * t + 0.0003032 * t * t + c - 0.00569 - 0.00478 * Sin(125.04 - 1934.136 * t);
        }

        static Heaven See(double along, double beside, double tilt, double km, double latitude, double longitude, double days)
        {
            double right = Math.Atan2(Sin(along) * Cos(tilt) - Math.Tan(beside * R) * Sin(tilt), Cos(along)) / R,
                north = Math.Asin(Sin(beside) * Cos(tilt) + Cos(beside) * Sin(tilt) * Sin(along)) / R,
                hour = Wrap(280.46061837 + 360.98564736629 * days) + longitude - right,
                up = Math.Asin(Math.Max(-1, Math.Min(1, Sin(latitude) * Sin(north) + Cos(latitude) * Cos(north) * Cos(hour)))) / R,
                compass = Wrap(Math.Atan2(Sin(hour), Cos(hour) * Sin(latitude) - Math.Tan(north * R) * Cos(latitude)) / R + 180);
            if (km > 0) up -= Math.Asin(6378.14 / km) / R * Cos(up); // the moon is near enough to stand lower than from the Earth's middle
            if (up > -1.5) up += 0.0167 / Math.Tan((up + 7.31 / (up + 4.4)) * R);
            return new Heaven
            {
                Compass = compass, Up = up, X = (float)(Sin(compass) * Cos(up)), Y = (float)Sin(up), Z = (float)(Cos(compass) * Cos(up)),
            };
        }

        public static Heaven Sun(double latitude, double longitude, DateTime utc)
        {
            double days = Days(utc), t = Centuries(days);
            return See(SunLong(t), 0, Tilt(t) + 0.00256 * Cos(125.04 - 1934.136 * t), 0, latitude, longitude, days);
        }

        /// <summary>`lit`: the share of its disc that shines.</summary>
        public static Heaven Moon(double latitude, double longitude, DateTime utc, out double lit)
        {
            double days = Days(utc), t = Centuries(days), l0 = 218.3164477 + 481267.88123421 * t, d = 297.8501921 + 445267.1114034 * t,
                s = 357.5291092 + 35999.0502909 * t, m = 134.9633964 + 477198.8675055 * t, f = 93.272095 + 483202.0175233 * t,
                along = l0 + 6.288774 * Sin(m) + 1.274027 * Sin(2 * d - m) + 0.658314 * Sin(2 * d) + 0.213618 * Sin(2 * m)
                    - 0.185116 * Sin(s) - 0.114332 * Sin(2 * f) + 0.058793 * Sin(2 * d - 2 * m) + 0.057066 * Sin(2 * d - s - m)
                    + 0.053322 * Sin(2 * d + m) + 0.045758 * Sin(2 * d - s) - 0.040923 * Sin(s - m) - 0.03472 * Sin(d) - 0.030383 * Sin(s + m),
                beside = 5.128122 * Sin(f) + 0.280602 * Sin(m + f) + 0.277693 * Sin(m - f) + 0.173237 * Sin(2 * d - f)
                    + 0.055413 * Sin(2 * d - m + f) + 0.046271 * Sin(2 * d - m - f) + 0.032573 * Sin(2 * d + f),
                km = 385000.56 - 20905.355 * Cos(m) - 3699.111 * Cos(2 * d - m) - 2955.968 * Cos(2 * d),
                apart = Math.Acos(Math.Max(-1, Math.Min(1, Cos(beside) * Cos(along - SunLong(t))))) / R;
            lit = (1 - Math.Cos((apart + 0.1468 * Sin(apart)) * R)) / 2;
            return See(along, beside, Tilt(t), km, latitude, longitude, days);
        }
    }
}

using System;
using NUnit.Framework;

namespace World.Tests
{
    public sealed class SkyTests
    {
        const double Latitude = 52.09, Longitude = 5.12; // Utrecht
        static DateTime At(int year, int month, int day, int hour, int minute = 0) => new DateTime(year, month, day, hour, minute, 0, DateTimeKind.Utc);

        [Test]
        public void TheSunStandsWhereAlmanacsSay()
        {
            // at noon by the sun it stands 90° - latitude + 23.44° high on the longest day, and - 23.44° on the shortest
            Assert.That(SunClock.Sun(Latitude, Longitude, At(2026, 6, 21, 11, 41)).Up, Is.EqualTo(61.35).Within(0.1));
            SunClock.Heaven winter = SunClock.Sun(Latitude, Longitude, At(2026, 12, 21, 11, 38));
            Assert.That(winter.Up, Is.EqualTo(14.47).Within(0.1));
            Assert.That(winter.Compass, Is.EqualTo(180).Within(0.6));
            // south of the equator it is in the north at noon
            Assert.That(Math.Cos(SunClock.Sun(-33.4, -70.6, At(2026, 6, 21, 16, 44)).Compass * Math.PI / 180), Is.GreaterThan(0.99));
        }

        [Test]
        public void TheMoonIsFullAndNewOnTheRightDays()
        {
            // new moon with an eclipse of the sun on 12 August 2026, 17:47; full moon with one of the moon on 28 August 2026, 04:13
            SunClock.Moon(Latitude, Longitude, At(2026, 8, 12, 17, 47), out double dark);
            SunClock.Moon(Latitude, Longitude, At(2026, 8, 28, 4, 13), out double full);
            Assert.That(dark, Is.LessThan(0.005));
            Assert.That(full, Is.GreaterThan(0.995));
        }

        [Test]
        public void DayIsBrightAndNightIsDark()
        {
            var day = new SkyLight(Latitude, Longitude, At(2026, 6, 21, 11, 41));
            var evening = new SkyLight(Latitude, Longitude, At(2026, 6, 21, 19, 30));
            var night = new SkyLight(Latitude, Longitude, At(2026, 12, 21, 23, 40));
            foreach (SkyLight s in new[] { day, evening, night })
            {
                foreach (float v in s.Picture) Assert.That(v, Is.InRange(0f, 60000f)); // more does not fit into 16 bits
                foreach (float v in s.Ambient) Assert.That(v, Is.InRange(0f, 1000f));
                Assert.That(s.Exposure, Is.GreaterThan(0));
                Assert.That(s.LightX * s.LightX + s.LightY * s.LightY + s.LightZ * s.LightZ, Is.EqualTo(1).Within(1e-3));
                Assert.That(s.LightY, Is.GreaterThan(0), "light from below");
            }
            // the light is as an eye sees it that has got used to the dusk, so only its colour can be compared, and day with night
            Assert.That(evening.Light[0] / evening.Light[2], Is.GreaterThan(3 * day.Light[0] / day.Light[2]), "evening light is redder");
            Assert.That(day.Night, Is.LessThan(0.01));
            Assert.That(night.Night, Is.GreaterThan(0.95));
            Assert.That(night.Light[0], Is.LessThan(day.Light[0] / 20));
        }
    }
}

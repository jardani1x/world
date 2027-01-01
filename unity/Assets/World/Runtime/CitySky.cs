using System;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace World
{
    /// <summary>
    /// The sun, the moon and the sky over the town, at any moment. The sums (SkyLight.cs) run on a thread; here they reach the light, the
    /// shaders and the camera's exposure. Clouds and stars are made up, sun and moon are not.
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class CitySky : MonoBehaviour
    {
        [SerializeField] City city;
        [SerializeField, Tooltip("The one light that is the sun by day and the moon by night")] Light sun;
        [SerializeField, Tooltip("Has the exposure")] Volume picture;

        [SerializeField, Tooltip("The real time of this moment")] bool now;
        [SerializeField, Range(0, 24), Tooltip("Hours by the sun: 12 = about noon. Counts when \"now\" is off")] float hour = 15.5f;
        [SerializeField, Range(1, 366)] int dayOfYear = 172;
        [SerializeField, Tooltip("Hours that pass in a minute")] float hoursPerMinute;
        [SerializeField, Range(0, 1)] float clouds = 0.45f;
        [SerializeField, Range(0, 0.001f), Tooltip("How thick the air is, per metre")] float haze = 0.00017f;

        static readonly int NightId = Shader.PropertyToID("_WorldNight"), HazeId = Shader.PropertyToID("_WorldHaze"), CloudsId = Shader.PropertyToID("_WorldClouds"),
            AmbientId = Shader.PropertyToID("_WorldAmbient"), SunId = Shader.PropertyToID("_WorldSun"), MoonId = Shader.PropertyToID("_WorldMoon"), SkyId = Shader.PropertyToID("_WorldSky");

        public City City { get => city; set => city = value; }
        public Light Sun { get => sun; set => sun = value; }
        public Volume Picture { get => picture; set => picture = value; }
        public bool Now { get => now; set => now = value; }
        public float Hour { get => hour; set => hour = Mathf.Repeat(value, 24); }
        public int DayOfYear { get => dayOfYear; set => dayOfYear = Mathf.Clamp(value, 1, 366); }
        /// <summary>The sky that is shown; null until the first is worked out.</summary>
        public SkyLight Shown { get; private set; }

        Task<SkyLight> work;
        DateTime asked;
        Texture2D texture;
        readonly ushort[] dots = new ushort[SkyLight.Width * SkyLight.Height * 4];
        readonly Vector4[] ambient = new Vector4[6];
        ColorAdjustments exposure;

        void OnEnable()
        {
            // before the first sky is ready nothing may be pink or black
            texture = new Texture2D(SkyLight.Width, SkyLight.Height, TextureFormat.RGBAHalf, true, true)
            {
                name = "sky", hideFlags = HideFlags.DontSave, wrapModeU = TextureWrapMode.Repeat, wrapModeV = TextureWrapMode.Clamp, filterMode = FilterMode.Trilinear,
            };
            Shader.SetGlobalTexture(SkyId, texture);
            if (picture) picture.profile.TryGet(out exposure);
            asked = default;
        }

        void OnDisable()
        {
            Meshes.Destroy(texture);
            texture = null;
        }

        /// <summary>The moment that is shown, in world time.</summary>
        public DateTime Moment
        {
            get
            {
                if (now) return DateTime.UtcNow;
                double longitude = city && city.Town != null ? city.Town.longitude : 0;
                return new DateTime(DateTime.UtcNow.Year, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddDays(dayOfYear - 1).AddHours(hour - longitude / 15);
            }
        }

        void Update()
        {
            if (!city || city.Town == null) return;
            if (!now && hoursPerMinute != 0) Hour = hour + hoursPerMinute * Time.deltaTime / 60;
            if (work != null && work.IsCompleted)
            {
                if (work.IsFaulted) Debug.LogException(work.Exception, this);
                else Show(work.Result);
                work = null;
            }
            DateTime at = Moment;
            if (work == null && Math.Abs((at - asked).TotalSeconds) > 20)
            {
                asked = at;
                double latitude = city.Town.latitude, longitude = city.Town.longitude;
#if UNITY_WEBGL && !UNITY_EDITOR
                work = Task.FromResult(new SkyLight(latitude, longitude, at));
#else
                work = Task.Run(() => new SkyLight(latitude, longitude, at));
#endif
            }
            Shader.SetGlobalFloat(HazeId, haze);
            Shader.SetGlobalFloat(CloudsId, clouds);
        }

        void Show(SkyLight s)
        {
            Shown = s;
            for (int i = 0; i < dots.Length; i++) dots[i] = Mathf.FloatToHalf(s.Picture[i]);
            texture.SetPixelData(dots, 0);
            texture.Apply(true, false);
            for (int i = 0; i < 6; i++) ambient[i] = new Vector4(s.Ambient[i * 4], s.Ambient[i * 4 + 1], s.Ambient[i * 4 + 2], 0);
            Shader.SetGlobalVectorArray(AmbientId, ambient);
            Shader.SetGlobalFloat(NightId, s.Night);
            Shader.SetGlobalVector(SunId, new Vector4(s.Sun.X, s.Sun.Y, s.Sun.Z, 0));
            Shader.SetGlobalVector(MoonId, new Vector4(s.Moon.X, s.Moon.Y, s.Moon.Z, s.MoonLit));
            if (sun)
            {
                float strong = Mathf.Max(1e-4f, s.Light[0], s.Light[1], s.Light[2]);
                sun.transform.rotation = Quaternion.LookRotation(-new Vector3(s.LightX, s.LightY, s.LightZ));
                sun.color = new Color(s.Light[0] / strong, s.Light[1] / strong, s.Light[2] / strong).gamma; // the pipeline makes it linear again
                sun.intensity = strong;
            }
            if (exposure) exposure.postExposure.Override(Mathf.Log(s.Exposure, 2));
            // for things that you add with ordinary materials
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = Plain(ambient[2]);
            RenderSettings.ambientEquatorColor = Plain((ambient[0] + ambient[1] + ambient[4] + ambient[5]) / 4);
            RenderSettings.ambientGroundColor = Plain(ambient[3]);
        }

        static Color Plain(Vector4 linear) => new Color(linear.x, linear.y, linear.z).gamma;
    }
}

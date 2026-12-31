using System;
using System.IO;
using UnityEngine;
#if ENABLE_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace World
{
    /// <summary>The few words on the screen: whose map it is (its licence asks for that), the keys, the time of day. H hides all but the
    /// first; P saves a picture.</summary>
    [DisallowMultipleComponent]
    public sealed class CityPanel : MonoBehaviour
    {
        [SerializeField] City city;
        [SerializeField] CitySky sky;
        [SerializeField] bool open = true;

        public City City { get => city; set => city = value; }
        public CitySky Sky { get => sky; set => sky = value; }

        GUIStyle text, small;
        string line = "", said = "";
        float next;

        void Update()
        {
#if ENABLE_INPUT_SYSTEM
            Keyboard b = Keyboard.current;
            bool help = b != null && b.hKey.wasPressedThisFrame, shoot = b != null && b.pKey.wasPressedThisFrame;
#elif ENABLE_LEGACY_INPUT_MANAGER
            bool help = Input.GetKeyDown(KeyCode.H), shoot = Input.GetKeyDown(KeyCode.P);
#else
            bool help = false, shoot = false;
#endif
            if (help) open = !open;
            if (shoot)
            {
                string file = Path.Combine(Application.persistentDataPath, $"town {DateTime.Now:yyyy-MM-dd HH-mm-ss}.png");
                ScreenCapture.CaptureScreenshot(file);
                said = "Picture saved: " + file;
                Debug.Log(said, this);
            }
            if (Time.unscaledTime < next || !city || city.Town == null) return;
            next = Time.unscaledTime + 0.5f;
            (int walls, int parts, int trees) = city.Modelled;
            line = $"{city.Town.name}: {city.Town.buildings:N0} buildings, {city.Loaded} tiles here, {city.Coming} coming. "
                + $"Modelled now: {walls} walls from {parts:N0} parts, {trees} trees. "
                + $"Outlines, roads and water are from the map. Roofs, façades, trees and {100f * city.Town.guessed / Mathf.Max(1, city.Town.buildings):0} % of the heights are estimates.";
        }

        void OnGUI()
        {
            text ??= new GUIStyle(GUI.skin.label) { fontSize = 14, wordWrap = true };
            small ??= new GUIStyle(GUI.skin.label) { fontSize = 11, alignment = TextAnchor.LowerRight };
            if (city && city.Trouble != null)
            {
                GUI.Box(new Rect(20, 20, Mathf.Min(560, Screen.width - 40), 90), GUIContent.none);
                GUI.Label(new Rect(32, 28, Mathf.Min(536, Screen.width - 64), 76), city.Trouble, text);
                return;
            }
            if (!city || city.Town == null) return;
            GUI.Label(new Rect(Screen.width - 520, Screen.height - 24, 512, 20), city.Town.credit, small);
            if (!open) return;
            GUI.Box(new Rect(12, 12, 460, 200), GUIContent.none);
            GUILayout.BeginArea(new Rect(22, 18, 440, 190));
            GUILayout.Label("W A S D move, right mouse button looks, Shift faster, E Q up and down, F walk or fly, wheel speed, P picture, H hides this", text);
            GUILayout.Label(said.Length > 0 ? said : line, text);
            if (sky)
            {
                GUILayout.BeginHorizontal();
                sky.Now = GUILayout.Toggle(sky.Now, " now", GUILayout.Width(56));
                float hour = GUILayout.HorizontalSlider(sky.Hour, 0, 23.99f);
                if (Mathf.Abs(hour - sky.Hour) > 0.001f)
                {
                    sky.Hour = hour;
                    sky.Now = false;
                }
                GUILayout.Label(sky.Now ? "real time" : $"{(int)sky.Hour:00}:{(int)(sky.Hour * 60 % 60):00} by the sun", GUILayout.Width(110));
                GUILayout.EndHorizontal();
            }
            GUILayout.EndArea();
        }
    }
}

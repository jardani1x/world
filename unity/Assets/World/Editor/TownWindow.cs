using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;
using Debug = UnityEngine.Debug;

namespace World.EditorTools
{
    /// <summary>Brings another town into the project: runs tools/unity/export.mjs, which downloads the open map and builds it.</summary>
    sealed class TownWindow : EditorWindow
    {
        [SerializeField] string town = "";
        [SerializeField] string place = "";
        [SerializeField] float kilometres = 4;
        [SerializeField] bool hills = true;
        Process work;
        readonly StringBuilder said = new StringBuilder();
        Vector2 scroll;

        [MenuItem("World/Add a town...", priority = 20)]
        static void Open() => GetWindow<TownWindow>(true, "Add a town").minSize = new Vector2(460, 320);

        static string Repository => Path.GetFullPath(Path.Combine(Application.dataPath, "../.."));

        void OnGUI()
        {
            EditorGUILayout.HelpBox("Any town on Earth. Right-click a place on openstreetmap.org and choose \"Show address\" to see its two numbers. "
                + "This needs Node.js 22 (nodejs.org) and the internet.", MessageType.Info);
            town = EditorGUILayout.TextField(new GUIContent("Name", "Small letters, digits and hyphens"), town);
            place = EditorGUILayout.TextField(new GUIContent("Latitude, longitude", "For example 52.0907, 5.1214"), place);
            kilometres = EditorGUILayout.Slider(new GUIContent("Kilometres across", "At least one map tile (about 1.5 km) is taken whole. 5 km of a city are about 15 MB"), kilometres, 1, 20);
            hills = EditorGUILayout.Toggle(new GUIContent("Heights of the ground", "Off = level"), hills);
            string wrong = Check(out string at);
            if (wrong != null) EditorGUILayout.HelpBox(wrong, MessageType.None);
            using (new EditorGUI.DisabledScope(wrong != null || work != null))
                if (GUILayout.Button(work != null ? "Working ..." : "Get it", GUILayout.Height(28))) Go(at);
            scroll = EditorGUILayout.BeginScrollView(scroll);
            string text;
            lock (said) text = said.ToString();
            EditorGUILayout.SelectableLabel(text, EditorStyles.wordWrappedLabel, GUILayout.ExpandHeight(true));
            EditorGUILayout.EndScrollView();
        }

        string Check(out string at)
        {
            at = null;
            if (!Regex.IsMatch(town, "^[a-z0-9][a-z0-9-]{0,40}$")) return "Give it a name of small letters, digits and hyphens.";
            Match m = Regex.Match(place, @"^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$");
            if (!m.Success) return "Two numbers with a comma between them.";
            double lat = double.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture), lon = double.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
            if (Math.Abs(lat) > 84 || Math.Abs(lon) > 180) return "There is no town there.";
            at = lat.ToString(CultureInfo.InvariantCulture) + "," + lon.ToString(CultureInfo.InvariantCulture);
            return null;
        }

        /// <summary>Programs that were started from the Mac's Dock do not know the folders where Node.js usually lies.</summary>
        static string Node()
        {
            foreach (string p in new[] { "/opt/homebrew/bin/node", "/usr/local/bin/node" })
                if (File.Exists(p)) return p;
            return "node";
        }

        void Go(string at)
        {
            var how = new ProcessStartInfo(Node())
            {
                WorkingDirectory = Repository, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            };
            foreach (string a in new[] { "tools/unity/export.mjs", "--name", town, "--at", at, "--km", (kilometres / 2).ToString(CultureInfo.InvariantCulture), "--hills", hills ? "auto" : "off" })
                how.ArgumentList.Add(a);
            lock (said) said.Clear();
            work = new Process { StartInfo = how };
            work.OutputDataReceived += (_, e) => Hear(e.Data);
            work.ErrorDataReceived += (_, e) => Hear(e.Data);
            try
            {
                work.Start();
                work.BeginOutputReadLine();
                work.BeginErrorReadLine();
                EditorApplication.update += Wait;
            }
            catch (Exception e)
            {
                Hear("Node.js did not start: " + e.Message + "\nInstall it from nodejs.org, then start Unity again.");
                work.Dispose();
                work = null;
            }
        }

        void Hear(string line)
        {
            if (line == null) return;
            lock (said) said.AppendLine(line);
        }

        void Wait()
        {
            Repaint();
            if (work == null || !work.HasExited) return;
            work.WaitForExit(); // the last lines
            bool good = work.ExitCode == 0;
            work.Dispose();
            work = null;
            EditorApplication.update -= Wait;
            AssetDatabase.Refresh();
            if (!good)
            {
                Hear("It did not work; nothing in the scene was changed.");
                return;
            }
            var city = FindAnyObjectByType<City>();
            if (!city) return;
            Undo.RecordObject(city, "Another town");
            city.TownName = town;
            EditorUtility.SetDirty(city);
            Hear($"Done. The town in the scene is now \"{town}\". Press Play.");
            Debug.Log($"The town in the scene is now \"{town}\".", city);
        }

        void OnDisable()
        {
            EditorApplication.update -= Wait;
            if (work == null) return;
            try
            {
                if (!work.HasExited) work.Kill();
            }
            catch (InvalidOperationException)
            {
                // it had just ended
            }
            work.Dispose();
            work = null;
        }
    }
}

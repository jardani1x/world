using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace World.EditorTools
{
    /// <summary>Makes a program that runs without the editor. From a command line:
    /// Unity -batchmode -quit -projectPath unity -executeMethod World.EditorTools.WorldBuild.FromCommandLine</summary>
    public static class WorldBuild
    {
        [MenuItem("World/Build for this computer", priority = 50)]
        static void FromMenu()
        {
            string folder = Build();
            if (folder != null) EditorUtility.RevealInFinder(folder);
        }

        public static void FromCommandLine()
        {
            if (Build() == null) EditorApplication.Exit(1);
        }

        /// <summary>Returns the folder, or null when it failed.</summary>
        static string Build()
        {
            if (!File.Exists(WorldSetup.ScenePath)) WorldSetup.Run();
            BuildTarget target = Application.platform switch
            {
                RuntimePlatform.WindowsEditor => BuildTarget.StandaloneWindows64,
                RuntimePlatform.OSXEditor => BuildTarget.StandaloneOSX,
                _ => BuildTarget.StandaloneLinux64,
            };
            string end = target == BuildTarget.StandaloneWindows64 ? "Town.exe" : target == BuildTarget.StandaloneOSX ? "Town.app" : "Town.x86_64",
                folder = Path.GetFullPath(Path.Combine(Application.dataPath, "../Builds", target.ToString()));
            Directory.CreateDirectory(folder);
            BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray(),
                locationPathName = Path.Combine(folder, end), target = target, targetGroup = BuildTargetGroup.Standalone, options = BuildOptions.None,
            });
            BuildSummary s = report.summary;
            if (s.result != BuildResult.Succeeded)
            {
                Debug.LogError($"The build failed: {s.result}, {s.totalErrors} errors.");
                return null;
            }
            Debug.Log($"Built in {s.totalTime.TotalMinutes:0.0} minutes, {s.totalSize / 1048576f:0} MB: {folder}");
            return folder;
        }
    }
}

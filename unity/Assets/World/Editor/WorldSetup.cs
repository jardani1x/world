using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;

namespace World.EditorTools
{
    /// <summary>
    /// Makes everything that Unity keeps in its own files: pictures packed for the graphics card, materials, the render pipeline's
    /// settings, the scene. Runs by itself the first time the project opens; the results lie in Assets/World/Generated and are not in git,
    /// because they follow from the sources and depend on the version of Unity.
    /// </summary>
    [InitializeOnLoad]
    public static class WorldSetup
    {
        const string Root = "Assets/World", Made = Root + "/Generated", KitPath = Made + "/Kit.asset";
        public const string ScenePath = Made + "/Town.unity";
        const string Again = "World/Set up again";
        /// <summary>Raise it when Generated has to be made anew.</summary>
        const int Version = 1;

        static WorldSetup()
        {
            if (!Application.isBatchMode) EditorApplication.delayCall += Once;
        }

        static void Once()
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode) return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating)
            {
                EditorApplication.delayCall += Once;
                return;
            }
            var kit = AssetDatabase.LoadAssetAtPath<WorldKit>(KitPath);
            if (kit && kit.Complete && kit.version == Version && File.Exists(ScenePath)) return;
            Run();
        }

        [MenuItem(Again, priority = 100)]
        public static void Run()
        {
            if (EditorApplication.isPlaying)
            {
                Debug.LogWarning("Stop the game first.");
                return;
            }
            try
            {
                if (!AssetDatabase.IsValidFolder(Made)) AssetDatabase.CreateFolder(Root, "Generated");
                PlayerSettings.colorSpace = ColorSpace.Linear;
                PlayerSettings.runInBackground = true;
                Pipeline(out VolumeProfile picture);
                WorldKit kit = Kit();
                AssetDatabase.SaveAssets();
                Scene(kit, picture);
                Debug.Log("The town is ready. Press Play.");
            }
            finally
            {
                EditorUtility.ClearProgressBar();
            }
        }

        // ---- pictures and materials ----

        static WorldKit Kit()
        {
            // on the very first start they may have been read before TextureRules.cs was there
            foreach (string f in new[] { "wear.png", "leaves.png", "far_a.png", "far_n.jpg" }) AssetDatabase.ImportAsset($"{Root}/Textures/{f}", ImportAssetOptions.ForceUpdate);
            var kit = AssetDatabase.LoadAssetAtPath<WorldKit>(KitPath);
            if (!kit)
            {
                kit = ScriptableObject.CreateInstance<WorldKit>();
                AssetDatabase.CreateAsset(kit, KitPath);
            }
            kit.parts = Need<TextAsset>(Root + "/Kit/parts.bytes");
            kit.trees = Need<TextAsset>(Root + "/Kit/trees.bytes");
            kit.wallColour = Pack("Walls/a", "WallColour", false);
            kit.wallBump = Pack("Walls/b", "WallBump", true);
            kit.partColour = Pack("Parts/a", "PartColour", true); // square roots of numbers, not colours
            kit.partBump = Pack("Parts/b", "PartBump", true);
            kit.partLight = Pack("Parts/c", "PartLight", true);
            kit.wear = Need<Texture2D>(Root + "/Textures/wear.png");
            kit.leaves = Need<Texture2D>(Root + "/Textures/leaves.png");
            kit.farTreeColour = Need<Texture2D>(Root + "/Textures/far_a.png");
            kit.farTreeBump = Need<Texture2D>(Root + "/Textures/far_n.jpg");
            kit.walls = Material("Walls");
            kit.solidParts = Material("Parts");
            kit.panes = Material("Panes");
            kit.ground = Material("Ground");
            kit.paint = Material("Paint");
            kit.water = Material("Water");
            kit.cover = Material("Paint", "Cover");
            kit.cover.renderQueue = kit.water.renderQueue - 5; // after the bare ground, before the water
            kit.modelledTrees = Material("Trees");
            kit.farTrees = Material("FarTrees");
            kit.sky = Material("Sky");
            kit.version = Version;
            EditorUtility.SetDirty(kit);
            return kit;
        }

        static T Need<T>(string path) where T : UnityEngine.Object
        {
            var o = AssetDatabase.LoadAssetAtPath<T>(path);
            return o ? o : throw new FileNotFoundException($"{path} is missing or could not be imported. \"node tools/unity/kit.mjs\" makes it.");
        }

        static Material Material(string name, string file = null)
        {
            var shader = Need<Shader>($"{Root}/Shaders/World{name}.shader");
            if (ShaderUtil.ShaderHasError(shader))
            {
                var m0 = ShaderUtil.GetShaderMessages(shader).FirstOrDefault(q => (int)q.severity == 0); // 0 = an error
                throw new InvalidOperationException($"The shader World{name} does not compile here: {m0.message} ({m0.file}, line {m0.line}). "
                    + "It was checked against the render pipelines of Unity 6.3 and 6.7; this is " + Application.unityVersion + ".");
            }
            string path = $"{Made}/{file ?? name}.mat";
            var m = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (m) m.shader = shader;
            else AssetDatabase.CreateAsset(m = new Material(shader), path);
            return m;
        }

        /// <summary>The numbered pictures of a folder that Unity does not import (its name ends in ~), as one array.</summary>
        static Texture2DArray Pack(string pictures, string name, bool numbers)
        {
            string folder = Path.Combine(Application.dataPath, "World/Textures/Layers~", Path.GetDirectoryName(pictures)), start = Path.GetFileName(pictures) + "_";
            string[] files = Directory.GetFiles(folder, start + "*.jpg").OrderBy(f => f, StringComparer.Ordinal).ToArray();
            if (files.Length == 0) throw new FileNotFoundException($"There are no pictures {folder}/{start}*.jpg. \"node tools/unity/kit.mjs\" makes them.");
            TextureFormat format = Format();
            Texture2DArray all = null;
            try
            {
                for (int i = 0; i < files.Length; i++)
                {
                    EditorUtility.DisplayProgressBar("Setting up the town", $"Packing pictures: {name}, {i + 1} of {files.Length}", (float)i / files.Length);
                    var one = new Texture2D(2, 2, TextureFormat.RGBA32, true, numbers);
                    try
                    {
                        if (!one.LoadImage(File.ReadAllBytes(files[i]), false)) throw new InvalidDataException(files[i] + " is not a picture.");
                        EditorUtility.CompressTexture(one, format, TextureCompressionQuality.Fast);
                        if (!all) all = new Texture2DArray(one.width, one.height, files.Length, format, one.mipmapCount, numbers);
                        if (one.width != all.width || one.height != all.height) throw new InvalidDataException(files[i] + " has another size than the first.");
                        for (int mip = 0; mip < one.mipmapCount; mip++) all.SetPixelData(one.GetPixelData<byte>(mip), mip, i);
                    }
                    finally
                    {
                        UnityEngine.Object.DestroyImmediate(one);
                    }
                }
                all.name = name;
                all.wrapMode = TextureWrapMode.Repeat;
                all.filterMode = FilterMode.Trilinear;
                all.anisoLevel = 8;
                all.Apply(false, false);
            }
            catch
            {
                if (all) UnityEngine.Object.DestroyImmediate(all);
                throw;
            }
            string path = $"{Made}/{name}.asset";
            AssetDatabase.DeleteAsset(path);
            AssetDatabase.CreateAsset(all, path);
            Change(all, so => Put(so, "m_IsReadable", p => p.boolValue = false)); // the game needs no second copy in memory
            return all;
        }

        static TextureFormat Format()
        {
            switch (EditorUserBuildSettings.activeBuildTarget)
            {
                case BuildTarget.Android:
                case BuildTarget.iOS:
                case BuildTarget.tvOS:
                    return TextureFormat.ASTC_6x6;
                default:
                    return TextureFormat.BC7;
            }
        }

        // ---- render pipeline ----

        static void Pipeline(out VolumeProfile picture)
        {
            string rendererPath = Made + "/Renderer.asset", assetPath = Made + "/Pipeline.asset";
            var renderer = AssetDatabase.LoadAssetAtPath<UniversalRendererData>(rendererPath);
            if (!renderer)
            {
                renderer = ScriptableObject.CreateInstance<UniversalRendererData>();
                AssetDatabase.CreateAsset(renderer, rendererPath);
                ResourceReloader.ReloadAllNullIn(renderer, UniversalRenderPipelineAsset.packagePath);
                renderer.postProcessData = AssetDatabase.LoadAssetAtPath<PostProcessData>(UniversalRenderPipelineAsset.packagePath + "/Runtime/Data/PostProcessData.asset");
            }
            renderer.renderingMode = RenderingMode.ForwardPlus; // any number of lamps; and the sun reaches things drawn from buffers
            EditorUtility.SetDirty(renderer);
            Occlusion(renderer);

            var asset = AssetDatabase.LoadAssetAtPath<UniversalRenderPipelineAsset>(assetPath);
            if (!asset) AssetDatabase.CreateAsset(asset = UniversalRenderPipelineAsset.Create(renderer), assetPath);
            asset.supportsHDR = true;
            asset.msaaSampleCount = 4;
            Change(asset, so =>
            {
                Put(so, "m_MainLightShadowsSupported", p => p.boolValue = true);
                Put(so, "m_MainLightShadowmapResolution", p => p.intValue = 4096);
                Put(so, "m_SoftShadowsSupported", p => p.boolValue = true);
                Put(so, "m_SoftShadowQuality", p => p.intValue = 2);
                Put(so, "m_ColorGradingMode", p => p.intValue = 1); // high dynamic range
                Put(so, "m_ShadowDepthBias", p => p.floatValue = 1);
                Put(so, "m_ShadowNormalBias", p => p.floatValue = 1);
                // Unity 6.3 to 6.6 keep these here; since 6.7 they are in the volume, see Picture()
                Put(so, "m_ShadowDistance", p => p.floatValue = ShadowsReach);
                Put(so, "m_ShadowCascadeCount", p => p.intValue = 4);
                Put(so, "m_Cascade4Split", p => p.vector3Value = Cascades);
                Put(so, "m_CascadeBorder", p => p.floatValue = 0.1f);
            });
            GraphicsSettings.defaultRenderPipeline = asset;
            // every level of quality uses it, or the game would look different in a build
            int now = QualitySettings.GetQualityLevel();
            for (int i = 0; i < QualitySettings.names.Length; i++)
            {
                QualitySettings.SetQualityLevel(i, false);
                QualitySettings.renderPipeline = asset;
                QualitySettings.anisotropicFiltering = AnisotropicFiltering.Enable;
            }
            QualitySettings.SetQualityLevel(now, false);
            picture = Picture();
        }

        const float ShadowsReach = 260;
        static readonly Vector3 Cascades = new Vector3(0.055f, 0.17f, 0.42f);

        /// <summary>Soft shade in corners and under eaves. A part of the pipeline whose settings are not open to scripts in all versions.</summary>
        static void Occlusion(UniversalRendererData renderer)
        {
            Type type = TypeCache.GetTypesDerivedFrom<ScriptableRendererFeature>().FirstOrDefault(t => t.Name == "ScreenSpaceAmbientOcclusion");
            if (type == null)
            {
                Debug.LogWarning("This version of the render pipeline has no ambient occlusion under the known name; corners stay a little brighter.");
                return;
            }
            ScriptableRendererFeature feature = renderer.rendererFeatures.FirstOrDefault(f => f && f.GetType() == type);
            if (!feature)
            {
                feature = (ScriptableRendererFeature)ScriptableObject.CreateInstance(type);
                feature.name = "Ambient occlusion";
                AssetDatabase.AddObjectToAsset(feature, renderer);
                AssetDatabase.TryGetGUIDAndLocalFileIdentifier(feature, out string _, out long id);
                Change(renderer, so =>
                {
                    Put(so, "m_RendererFeatures", p => p.GetArrayElementAtIndex(p.arraySize++).objectReferenceValue = feature);
                    Put(so, "m_RendererFeatureMap", p => p.GetArrayElementAtIndex(p.arraySize++).longValue = id);
                });
            }
            Change(feature, so =>
            {
                Put(so, "m_Settings.Intensity", p => p.floatValue = 1.6f);
                Put(so, "m_Settings.Radius", p => p.floatValue = 0.35f);
                Put(so, "m_Settings.DirectLightingStrength", p => p.floatValue = 0.15f);
                Put(so, "m_Settings.Falloff", p => p.floatValue = 150);
            });
        }

        /// <summary>What happens to the finished picture: exposure (set by CitySky), film curve, a glow around lights.</summary>
        static VolumeProfile Picture()
        {
            string path = Made + "/Picture.asset";
            var profile = AssetDatabase.LoadAssetAtPath<VolumeProfile>(path);
            if (!profile) AssetDatabase.CreateAsset(profile = ScriptableObject.CreateInstance<VolumeProfile>(), path);
            One<Tonemapping>(profile).mode.Override(TonemappingMode.ACES);
            One<ColorAdjustments>(profile).postExposure.Override(0);
            var bloom = One<Bloom>(profile);
            bloom.threshold.Override(1.1f);
            bloom.intensity.Override(0.22f);
            bloom.scatter.Override(0.6f);
            // Unity 6.7 moved the reach of shadows and the strength of ambient occlusion here
            VolumeComponent shadows = One(profile, "ShadowsVolumeOverride");
            if (shadows)
            {
                Override(shadows, "maxShadowDistance", ShadowsReach);
                Override(shadows, "cascadeCount", 4);
                Override(shadows, "cascadeSplit0", Cascades.x);
                Override(shadows, "cascadeSplit1", Cascades.y);
                Override(shadows, "cascadeSplit2", Cascades.z);
                Override(shadows, "lastCascadeBorder", 0.1f);
            }
            VolumeComponent corners = One(profile, "ScreenSpaceAmbientOcclusionVolumeOverride");
            if (corners)
            {
                Override(corners, "m_Intensity", 0.7f);
                Override(corners, "m_Radius", 0.6f);
                Override(corners, "m_DirectLightingStrength", 0.15f);
                Override(corners, "m_FalloffDistance", 150f);
            }
            EditorUtility.SetDirty(profile);
            return profile;
        }

        static T One<T>(VolumeProfile profile) where T : VolumeComponent => (T)One(profile, typeof(T));

        static VolumeComponent One(VolumeProfile profile, string type)
        {
            Type t = typeof(Bloom).Assembly.GetType("UnityEngine.Rendering.Universal." + type);
            return t == null ? null : One(profile, t);
        }

        static VolumeComponent One(VolumeProfile profile, Type type)
        {
            VolumeComponent c = profile.components.FirstOrDefault(q => q && q.GetType() == type);
            if (c) return c;
            c = profile.Add(type);
            c.hideFlags = HideFlags.HideInInspector | HideFlags.HideInHierarchy;
            AssetDatabase.AddObjectToAsset(c, profile);
            return c;
        }

        static void Override(VolumeComponent c, string field, object value)
        {
            FieldInfo f = c.GetType().GetField(field, BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic);
            PropertyInfo v = f?.FieldType.GetProperty("value");
            if (v == null || !v.PropertyType.IsInstanceOfType(value))
            {
                Debug.LogWarning($"{c.GetType().Name} has no setting \"{field}\" of the expected kind in this version of the render pipeline; it stays as it is.");
                return;
            }
            var p = (VolumeParameter)f.GetValue(c);
            v.SetValue(p, value);
            p.overrideState = true;
            EditorUtility.SetDirty(c);
        }

        static void Change(UnityEngine.Object o, Action<SerializedObject> how)
        {
            using var so = new SerializedObject(o);
            how(so);
            so.ApplyModifiedPropertiesWithoutUndo();
            EditorUtility.SetDirty(o);
        }

        /// <summary>Sets what is there under this name; versions of Unity differ, and a missing setting must not stop the rest.</summary>
        static void Put(SerializedObject so, string name, Action<SerializedProperty> how)
        {
            SerializedProperty p = so.FindProperty(name);
            if (p != null) how(p);
        }

        // ---- scene ----

        static void Scene(WorldKit kit, VolumeProfile picture)
        {
            if (!Application.isBatchMode && !EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;
            string town = "utrecht";
            Vector3 stand = new Vector3(0, 1.7f, 0);
            UnityEngine.SceneManagement.Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            var light = new GameObject("Sun and moon").AddComponent<Light>();
            light.type = LightType.Directional;
            light.shadows = LightShadows.Soft;
            light.transform.rotation = Quaternion.Euler(45, 200, 0);
            light.gameObject.AddComponent<UniversalAdditionalLightData>();

            var eye = new GameObject("Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            eye.transform.position = stand;
            eye.nearClipPlane = 0.15f;
            eye.farClipPlane = 12000;
            eye.fieldOfView = 60;
            eye.clearFlags = CameraClearFlags.Skybox;
            eye.gameObject.AddComponent<AudioListener>();
            var more = eye.gameObject.AddComponent<UniversalAdditionalCameraData>();
            more.renderPostProcessing = true;
            more.renderShadows = true;
            more.dithering = true;
            eye.gameObject.AddComponent<CityCamera>();

            var volume = new GameObject("Picture").AddComponent<Volume>();
            volume.isGlobal = true;
            volume.sharedProfile = picture;

            var place = new GameObject("Town");
            var city = place.AddComponent<City>();
            city.Kit = kit;
            city.Eye = eye;
            city.TownName = town;
            var sky = place.AddComponent<CitySky>();
            sky.City = city;
            sky.Sun = light;
            sky.Picture = volume;
            var panel = place.AddComponent<CityPanel>();
            panel.City = city;
            panel.Sky = sky;

            RenderSettings.skybox = kit.sky;
            RenderSettings.sun = light;
            RenderSettings.fog = false; // the shaders have their own haze
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.defaultReflectionMode = DefaultReflectionMode.Skybox;
            EditorSceneManager.SaveScene(scene, ScenePath);
            List<EditorBuildSettingsScene> list = EditorBuildSettings.scenes.Where(s => s.path != ScenePath).ToList();
            list.Insert(0, new EditorBuildSettingsScene(ScenePath, true));
            EditorBuildSettings.scenes = list.ToArray();
        }

        [MenuItem("World/Open the town", priority = 1)]
        static void Open()
        {
            if (!File.Exists(ScenePath)) Run();
            else if (EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) EditorSceneManager.OpenScene(ScenePath);
        }
    }
}

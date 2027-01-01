using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace World
{
    /// <summary>
    /// A whole town around the camera. Reads tiles while you move and lets go of those far behind; walls near the eye are drawn from
    /// modelled parts, trees near it with branches and leaves. Files come from StreamingAssets/Cities (tools/unity/export.mjs).
    /// </summary>
    [DisallowMultipleComponent]
    public sealed class City : MonoBehaviour
    {
        [SerializeField] WorldKit kit;
        [SerializeField, Tooltip("A folder in StreamingAssets/Cities")] string town = "utrecht";
        [SerializeField, Tooltip("Empty = the main camera")] Camera eye;

        [Header("How much is loaded")]
        [SerializeField, Min(200), Tooltip("Metres to the nearest edge of a tile")] float loadWithin = 2600;
        [SerializeField, Range(0.5f, 20), Tooltip("Milliseconds of a frame for setting up new tiles")] float loadingTime = 3;

        [Header("Modelled parts")]
        [SerializeField] bool closeUp = true;
        [SerializeField, Range(10, 120), Tooltip("Metres: finest parts, with real shadows")] float finest = 45;
        [SerializeField, Range(30, 400), Tooltip("Metres: all parts of walls")] float allParts = 190;
        [SerializeField, Range(500, 30000), Tooltip("At most this many parts at once")] int mostParts = 6000;

        [Header("Modelled trees")]
        [SerializeField, Range(10, 120)] float finestTrees = 50;
        [SerializeField, Range(30, 400)] float allTrees = 170;

        public WorldKit Kit { get => kit; set => kit = value; }
        public string TownName { get => town; set => town = value; }
        public Camera Eye { get => eye; set => eye = value; }
        /// <summary>What city.json says; null until it is read.</summary>
        public Town Town { get; private set; }
        /// <summary>What went wrong, in words for the screen; null = nothing.</summary>
        public string Trouble { get; private set; }
        /// <summary>Tiles that stand complete, and those still to come.</summary>
        public int Loaded { get; private set; }
        public int Coming { get; private set; }
        /// <summary>Walls, parts and trees that are modelled just now.</summary>
        public (int walls, int parts, int trees) Modelled => detail == null ? default : detail.Now;
        /// <summary>True once the tile under the camera stands.</summary>
        public bool Ready { get; private set; }

        readonly List<CityTileView> views = new List<CityTileView>();
        readonly Dictionary<Town.Tile, Task<CityTileView.Prepared>> reading = new Dictionary<Town.Tile, Task<CityTileView.Prepared>>();
        readonly HashSet<Town.Tile> broken = new HashSet<Town.Tile>();
        readonly System.Diagnostics.Stopwatch watch = new System.Diagnostics.Stopwatch();
        CityDetail detail;
        GameObject beyond;
        Mesh beyondMesh;
        Material beyondMaterial;
        Texture2D beyondKind;
        const int AtOnce = 3;

        async void Start()
        {
            if (!kit || !kit.Complete)
            {
                Say("The kit is missing. In the Unity editor choose \"World > Set up again\".");
                return;
            }
            if (!SystemInfo.supportsComputeShaders || SystemInfo.maxComputeBufferInputsVertex < 1)
            {
                Say("This graphics card cannot read buffers in vertex shaders, and all modelled parts need that.");
                return;
            }
            if (!eye) eye = Camera.main;
            kit.Share();
            try
            {
                byte[] file = await ReadFile(Path.Combine(Town.Folder(town), "city.json"));
                if (!this) return; // the scene was closed meanwhile
                Town = Town.Read(System.Text.Encoding.UTF8.GetString(file));
            }
            catch (Exception e)
            {
                Debug.LogException(e, this);
                Say($"There is no town \"{town}\" in StreamingAssets/Cities, or it cannot be read. See README.md: \"Another town\".");
                return;
            }
            detail = new CityDetail(kit);
            MakeBeyond();
            if (eye && eye.TryGetComponent(out CityCamera walker)) walker.Arrive(this);
        }

        void Say(string trouble)
        {
            Trouble = trouble;
            Debug.LogError(trouble, this);
        }

        /// <summary>Level country without houses from the edge of the town to the horizon, so that the world does not end at a cliff.</summary>
        void MakeBeyond()
        {
            const float Far = 30000;
            beyondMesh = Meshes.Plain("beyond", new[] { -Far, 0, -Far, Far, 0, -Far, -Far, 0, Far, Far, 0, Far }, new[] { 0, 2, 1, 1, 2, 3 }, false);
            beyondKind = new Texture2D(1, 1, TextureFormat.RGBA32, false, true) { hideFlags = HideFlags.DontSave };
            beyondKind.SetPixel(0, 0, new Color(0.62f, 0.38f, 0, 1));
            beyondKind.Apply(false, true);
            beyondMaterial = new Material(kit.ground) { hideFlags = HideFlags.DontSave };
            beyondMaterial.SetTexture("_Kinds", beyondKind);
            beyond = new GameObject("Beyond the town") { layer = gameObject.layer };
            beyond.transform.SetParent(transform, false);
            beyond.AddComponent<MeshFilter>().sharedMesh = beyondMesh;
            var r = beyond.AddComponent<MeshRenderer>();
            r.sharedMaterial = beyondMaterial;
            r.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
        }

        /// <summary>A file of the game. On phones and in browsers it is packed away and has to be asked for.</summary>
        static async Task<byte[]> ReadFile(string path)
        {
            if (!path.Contains("://")) return await Task.Run(() => File.ReadAllBytes(path));
            using UnityWebRequest ask = UnityWebRequest.Get(path);
            UnityWebRequestAsyncOperation going = ask.SendWebRequest();
            while (!going.isDone) await Task.Yield();
            if (ask.result != UnityWebRequest.Result.Success) throw new IOException($"{path}: {ask.error}");
            return ask.downloadHandler.data;
        }

        static async Task<CityTileView.Prepared> Prepare(string path)
        {
            byte[] file = await ReadFile(path);
#if UNITY_WEBGL && !UNITY_EDITOR
            return CityTileView.Prepared.From(file); // no threads there
#else
            return await Task.Run(() => CityTileView.Prepared.From(file));
#endif
        }

        void Update()
        {
            if (Town == null || !eye) return;
            Vector3 at = transform.InverseTransformPoint(eye.transform.position);
            watch.Restart();
            Fetch(at);
            Build(at);
        }

        /// <summary>Starts reading what came near and drops what is far.</summary>
        void Fetch(Vector3 at)
        {
            for (int i = views.Count - 1; i >= 0; i--)
                if (Town.Distance(views[i].Where, at.x, at.z) > loadWithin * 1.25f)
                {
                    views[i].Dispose();
                    views.RemoveAt(i);
                }
            Coming = 0;
            while (true)
            {
                Town.Tile next = null;
                float near = loadWithin;
                int waiting = 0;
                foreach (Town.Tile t in Town.tiles)
                {
                    if (reading.ContainsKey(t) || broken.Contains(t) || Stands(t)) continue;
                    float d = Town.Distance(t, at.x, at.z);
                    if (d > loadWithin) continue;
                    waiting++;
                    if (d >= near && next != null) continue;
                    near = d;
                    next = t;
                }
                Coming = waiting + reading.Count;
                if (next == null || reading.Count >= AtOnce) return;
                reading[next] = Prepare(Path.Combine(Town.Folder(town), next.file));
            }
        }

        bool Stands(Town.Tile t)
        {
            foreach (CityTileView v in views)
                if (v.Where == t) return true;
            return false;
        }

        /// <summary>Sets up what has been read, as long as the frame has time for it.</summary>
        void Build(Vector3 at)
        {
            Town.Tile done = null;
            foreach (KeyValuePair<Town.Tile, Task<CityTileView.Prepared>> r in reading)
                if (r.Value.IsCompleted) done = r.Key;
            if (done != null)
            {
                Task<CityTileView.Prepared> t = reading[done];
                reading.Remove(done);
                if (t.IsFaulted)
                {
                    broken.Add(done);
                    Debug.LogException(t.Exception, this);
                }
                else views.Add(new CityTileView(kit, Town, done, t.Result, transform));
            }
            Loaded = 0;
            bool under = false, solid = false;
            foreach (CityTileView v in views)
            {
                while (!v.Ready && watch.Elapsed.TotalMilliseconds < loadingTime) v.Step();
                if (!v.Ready) continue;
                Loaded++;
                under |= Town.Distance(v.Where, at.x, at.z) <= 0;
                // walls near the eye become solid, one block in a frame
                if (!solid) solid = v.Harden(at.x, at.z, 60);
            }
            Ready = under || (Coming == 0 && Loaded == views.Count);
        }

        void LateUpdate()
        {
            if (detail == null || !eye) return;
            // the country around lies a little lower than the town and moves along
            Vector3 at = eye.transform.position;
            beyond.transform.position = new Vector3(Mathf.Round(at.x / 100) * 100, transform.position.y - 0.45f, Mathf.Round(at.z / 100) * 100);
            detail.Limit(closeUp, finest, allParts, mostParts, finestTrees, allTrees);
            detail.Update(views, eye);
        }

        /// <summary>Height of the ground, as far as it is loaded.</summary>
        public bool GroundAt(float x, float z, out float height)
        {
            foreach (CityTileView v in views)
                if (Town.Distance(v.Where, x, z) <= 0)
                {
                    height = v.Site.Tile.HeightAt(x - v.Where.east, z - v.Where.north);
                    return true;
                }
            height = 0;
            return false;
        }

        void OnDestroy()
        {
            detail?.Dispose();
            detail = null;
            foreach (CityTileView v in views) v.Dispose();
            views.Clear();
            reading.Clear();
            Meshes.Destroy(beyondMesh);
            Meshes.Destroy(beyondKind);
            Meshes.Destroy(beyondMaterial);
        }
    }
}

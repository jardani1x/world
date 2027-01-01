using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Rendering;

namespace World
{
    /// <summary>
    /// Draws modelled parts and trees around the eye. What goes where is worked out on a thread (DetailPlanner, TreePlanner); here the
    /// result goes to the graphics card and is drawn, all copies of a part in one call.
    /// </summary>
    sealed class CityDetail : IDisposable
    {
        static readonly int PartsId = Shader.PropertyToID("_Parts"), TreesId = Shader.PropertyToID("_Trees"), FirstId = Shader.PropertyToID("_First"),
            CellId = Shader.PropertyToID("_Cell"), TreeEyeId = Shader.PropertyToID("_TreeEye");

        readonly PartsKit parts;
        readonly TreeKit trees;
        readonly DetailPlanner planner;
        readonly TreePlanner wood = new TreePlanner();
        readonly Mesh partsMesh, treesMesh;
        readonly Material solid, panes, leaves;
        readonly List<MaterialPropertyBlock> blocks = new List<MaterialPropertyBlock>();
        readonly List<Batch> partBatches = new List<Batch>(), treeBatches = new List<Batch>();

        GraphicsBuffer partList, treeList;
        List<CityTileView> planned = new List<CityTileView>();
        readonly List<Site> sites = new List<Site>();
        Task work;
        bool on = true;
        View asked, shown;
        int known = -1;

        public (int walls, int parts, int trees) Now { get; private set; }

        public CityDetail(WorldKit kit)
        {
            parts = new PartsKit(kit.parts.bytes);
            trees = new TreeKit(kit.trees.bytes);
            planner = new DetailPlanner(parts);
            partsMesh = Meshes.Kit("parts", parts.Vertices, Meshes.Part, parts.Index, parts.Stretches);
            treesMesh = Meshes.Kit("trees", trees.Vertices, Meshes.Tree, trees.Index, trees.Stretches);
            solid = new Material(kit.solidParts) { hideFlags = HideFlags.DontSave };
            panes = new Material(kit.panes) { hideFlags = HideFlags.DontSave };
            leaves = new Material(kit.modelledTrees) { hideFlags = HideFlags.DontSave };
        }

        public void Limit(bool closeUp, float near, float far, int most, float fineTrees, float allTrees)
        {
            if (work != null) return; // the planner is reading them
            on = closeUp;
            planner.Most.Near = near;
            planner.Most.Far = far;
            planner.Most.Roofs = far * 1.7f;
            planner.Most.Parts = closeUp ? most : 0;
            planner.Most.Things = closeUp ? 900 : 0;
            wood.Fine = fineTrees;
            wood.Far = allTrees;
        }

        /// <summary>Once a frame, after the camera has moved.</summary>
        public void Update(List<CityTileView> views, Camera eye)
        {
            if (work != null && work.IsCompleted) Take();
            if (work == null) Ask(views, eye);
            Draw();
        }

        void Ask(List<CityTileView> views, Camera eye)
        {
            int key = on ? 1 : 0;
            foreach (CityTileView v in views)
                if (v.Ready) key = key * 31 + v.Site.GetHashCode();
            Transform t = eye.transform;
            Vector3 p = t.position, f = t.forward;
            // half the angle between two corners of the picture, and some more for turning the head
            float high = Mathf.Tan(eye.fieldOfView * 0.5f * Mathf.Deg2Rad), wide = high * eye.aspect;
            var view = new View
            {
                X = p.x, Y = p.y, Z = p.z, LookX = f.x, LookY = f.y, LookZ = f.z,
                Open = Mathf.Atan(Mathf.Sqrt(high * high + wide * wide)) + 0.35f,
                Zoom = Mathf.Clamp(eye.pixelHeight / (2 * high) / 1200, 0.5f, 3),
            };
            bool moved = (view.X - asked.X) * (view.X - asked.X) + (view.Y - asked.Y) * (view.Y - asked.Y) + (view.Z - asked.Z) * (view.Z - asked.Z) > 0.25f
                || view.LookX * asked.LookX + view.LookY * asked.LookY + view.LookZ * asked.LookZ < 0.9995f || Mathf.Abs(view.Open - asked.Open) > 0.02f
                || Mathf.Abs(view.Zoom - asked.Zoom) > 0.05f;
            if (!moved && key == known) return;
            asked = view;
            known = key;
            planned.Clear();
            sites.Clear();
            foreach (CityTileView v in views)
                if (v.Ready)
                {
                    planned.Add(v);
                    sites.Add(v.Site);
                }
#if UNITY_WEBGL && !UNITY_EDITOR
            Plan();
            work = Task.CompletedTask;
#else
            work = Task.Run(Plan);
#endif
        }

        void Plan()
        {
            planner.Plan(asked, sites);
            wood.Plan(asked, sites);
        }

        /// <summary>The result goes to the graphics card: parts, and which walls make way for them, in the same frame.</summary>
        void Take()
        {
            Task done = work;
            work = null;
            if (done.IsFaulted)
            {
                Debug.LogException(done.Exception);
                return;
            }
            foreach (CityTileView v in planned) v.Give();
            if (planner.Count > 0)
            {
                Fit(ref partList, planner.Count, Part.Size);
                partList.SetData(planner.Parts, 0, 0, planner.Count);
                solid.SetBuffer(PartsId, partList);
                panes.SetBuffer(PartsId, partList);
            }
            if (wood.Count > 0)
            {
                Fit(ref treeList, wood.Count, TreeSpot.Size);
                treeList.SetData(wood.Spots, 0, 0, wood.Count);
                leaves.SetBuffer(TreesId, treeList);
            }
            partBatches.Clear();
            partBatches.AddRange(planner.Batches);
            treeBatches.Clear();
            treeBatches.AddRange(wood.Batches);
            shown = asked;
            Shader.SetGlobalVector(TreeEyeId, new Vector4(shown.X, shown.Y, shown.Z, wood.Far));
            Now = (planner.Walls, planner.Count, wood.Count);
        }

        static void Fit(ref GraphicsBuffer b, int count, int size)
        {
            if (b != null && b.count >= count) return;
            b?.Dispose();
            b = new GraphicsBuffer(GraphicsBuffer.Target.Structured, Mathf.NextPowerOfTwo(Mathf.Max(count, 256)), size);
        }

        void Draw()
        {
            int used = 0;
            var at = new Vector3(shown.X, shown.Y, shown.Z);
            float near = planner.Most.Near * shown.Zoom, far = planner.Most.Roofs * shown.Zoom;
            Bounds close = new Bounds(at, Vector3.one * (near * 2 + 80)), wide = new Bounds(at, Vector3.one * (far * 2 + 80)),
                woods = new Bounds(at, Vector3.one * (wood.Far * 2 + 60));
            foreach (Batch b in partBatches)
            {
                MaterialPropertyBlock block = Block(used++);
                PartsKit.Cell c = parts.Cells[b.Cell];
                block.SetFloat(FirstId, b.First);
                block.SetVector(CellId, new Vector4(c.Wide, c.High, b.Casts ? 1 : 0, 0));
                int sub = b.Cell * 4 + (b.Fine ? 0 : 2);
                bool roof = b.Cell >= parts.Roof;
                var how = new RenderParams(solid)
                {
                    matProps = block, worldBounds = b.Casts && !roof ? close : wide,
                    shadowCastingMode = b.Casts ? ShadowCastingMode.On : ShadowCastingMode.Off, receiveShadows = true,
                };
                if (parts.Stretches[sub].Count > 0) Graphics.RenderMeshPrimitives(how, partsMesh, sub, b.Count);
                if (parts.Stretches[sub + 1].Count == 0) continue;
                how.material = panes;
                how.shadowCastingMode = ShadowCastingMode.Off;
                Graphics.RenderMeshPrimitives(how, partsMesh, sub + 1, b.Count);
            }
            foreach (Batch b in treeBatches)
            {
                MaterialPropertyBlock block = Block(used++);
                block.SetFloat(FirstId, b.First);
                var how = new RenderParams(leaves) { matProps = block, worldBounds = woods, shadowCastingMode = ShadowCastingMode.On, receiveShadows = true };
                Graphics.RenderMeshPrimitives(how, treesMesh, b.Cell * 2 + (b.Fine ? 0 : 1), b.Count);
            }
        }

        MaterialPropertyBlock Block(int i)
        {
            if (i == blocks.Count) blocks.Add(new MaterialPropertyBlock());
            return blocks[i];
        }

        public void Dispose()
        {
            try
            {
                work?.Wait();
            }
            catch (AggregateException e)
            {
                Debug.LogException(e);
            }
            work = null;
            partList?.Dispose();
            treeList?.Dispose();
            partList = treeList = null;
            foreach (UnityEngine.Object o in new UnityEngine.Object[] { partsMesh, treesMesh, solid, panes, leaves }) Meshes.Destroy(o);
        }
    }
}

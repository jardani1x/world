# World 3D: notes for Claude

A static site (no build step): MapLibre + three.js r160, photo view of any town on Earth. Read `README.md` for how it works.
Live: https://jardani1x.github.io/world/

## House rules

- Write to the owner in plain words, answer first, short.
- Nothing about the owner's home area in this repo (text, pictures, test data). The test town is Utrecht.
- No keys, host names or private setup in the repo or in chat. The Google key is typed into the site's own 3D panel.
- Do not redeploy the relay (`relay/`) to Supabase without a clear yes.
- Never show made-up things as live or real. Say what is generated and what was not tested.
- After changing `src/` or `assets/`: `node tools/stamp.mjs`. Before a commit: `npm run format && npm run lint && npm run check`; Python: `ruff format . && ruff check .`
- Browser tests: `npm run vendor`, `node tests/make_tiles.mjs`, `python3 tests/run.py [group …]`. Tests not about the sun open the page with `?sun=off`.
- Work on a branch, push, give the owner the pull request link.

## In progress on branch `buildings`

The owner asked for lifelike, game-ready buildings: real geometry for windows, doors, balconies and roofs; PBR materials; glass; weathering;
rooftop equipment; interiors; varied styles; collision, atlases, LODs; CC0 photo materials; a reusable library. "Do not accept plain
cubes with window textures as final assets for buildings viewed at close range." Render and look at every asset before exporting it.

### Done

- `tools/blender/archkit/`, the reusable kit (Blender 5.3 as a Python module: `pip install bpy==5.3.1 --extra-index-url https://download.blender.org/pypi/`):
  - `surfaces.py`: 16 materials (albedo, normal, roughness, metallic, AO) and `wear` (streaks, cracks, dirt, chips) → `assets/photo/arch/{1024,512}/`, `library/materials/`. Procedural, NOT photo scans.
  - `parts.py`: windows, sashes, sills, cornices, rails, air conditioners, pipes, shutters, awnings, doors, shelves, tables, at two levels of detail.
  - `facades.py`: 13 façade families of 4 × 4 cells, doors with a lobby or porch, 10 roof machines, a plinth.
  - `blend.py`, `preview.py`: Kit → Blender objects; renders to look at (`preview.py OUT [family …|roof|entry]`).
  - `modules.py` → `*_raw.bin`; `node tools/models/optimise.mjs arch assets/photo/arch` → `*.bin` (1.9 MB for all 15 files; one per family, to be fetched when needed).
- `tools/blender/kit.py` bakes the far-away pictures from the same cells (layers 0–9, 24–26), so far and near match.
- `src/photo/citygen.js`: three new styles; `slots` (walls that can be built from parts) and `props` (things on roofs) in every tile.
- `src/photo/shaders.js` (`patchWalls`): a wall whose foot has `aUv.y < 0` can make way: set `aT.w` of its 4 vertices to `255 - storeys`.

### Not done: `src/photo/facades.js`, the close-up view

Nothing reads `slots`, `props` or `assets/photo/arch` yet, so the site shows only the new far pictures. The plan:

1. `createFacades({ T, U, base, phone })`, called from `city.js` like `monuments.js`; decode a family's `.bin` with meshoptimizer as `models.js` does (format: `modules.py`, and `arch()` in `optimise.mjs`; `g` = see-through triangles, last in the list).
2. When the eye has moved 4 m, or tiles or their growth change: take walls within about 190 m (phone 110) that face the eye, nearest first, up to about 5,000 cells (phone 1,400); level 0 within 45 m (phone 26), else level 1. Rows are covered from the ground up. Set `aT.w`; give it back when the wall leaves. These limits are guesses: measure.
3. One instanced mesh per family, cell and level. Cell = `(u0 + bay) % 4 + 4 * (row % 4)`. Row 0 of a shop uses family `shop`; the door bay in row 0 uses family `entry` (order: `WALLS` in `modules.py`).
   Slot, 20 numbers: x0, z0 (left end seen from the street), x1, z1, nx, nz, bays, rows, storey height, layer, shop, seed, tint (r + 256 g + 65536 b, each over 128), u0, chunk, first vertex, anchor x, anchor z (ground height while driving), door bay or -1, foot.
   Prop, 8 numbers: x, y, z, turn, kind (order: `ROOF`), tint, anchor x, anchor z.
   Frame of a part: right = (nz, 0, -nx), up, out = n; scale x by real bay ÷ `bw`, y by real storey ÷ `sh`.
4. Material: MeshStandardMaterial patched as in `monuments.js`; texture arrays `pbr_a` (rgb = √(shade ÷ 4), a = AO), `pbr_b` (rg normal, b roughness, a metallic), `wear`. Kinds: 1 pane (interior mapping, blinds and curtains from the vertex colour, see `glass()` in `parts.py`; use the lit-window formula of `patchWalls` so lights match), 2 see-through (second, transparent pass), 3 lamp, 4 inside (lit from within).
   Shade recesses exactly: trace the sun against the opening (`aO`) and the cell's `boxes`. Take the traced light with `found()`; push the shadow-map lookup out to the wall's face.
5. While driving over hills lift each wall by `C.heightAt(anchor)` and put a `plinth` under row 0. `solid` walls already stop the car.
6. Tests: a Node check of the files and slots (cells join up, doors only at the ground, nothing over a roof's edge) and a browser group; then README, attribution, the Places note.

### After that

- `building.py`: whole buildings from a footprint with a Geometry Nodes group that places the cells (points along each wall, Instance on Points, Pick Instance), exported as GLB with LOD0–2, `UCX_` collision boxes and packed textures → `library/buildings/`; `library/README.md`.
- Photo materials: Poly Haven and ambientCG (CC0) were not reachable from the cloud session. Replace the maps of `surfaces.py` layer by layer, keep the packing (divide albedo by its mean), then bake again with `kit.py`.
- Measure speed on a real graphics card and a phone.
- Licences checked: Building Tools is MIT; BuildingNodes has no licence file, so copy nothing from it; Blosm's repository holds only a README. For real street layouts, `tools/blender/export_city.mjs` and `city.py` turn the site's own OpenStreetMap tiles into Blender scenes (written for 24 texture layers: check them against the 27 there are now).
- Seen in the test pictures, already before this branch: an orange patch of bare ground at the top left of `21_photo_streets_day.png`. Probably the stand-in satellite picture; check that ground colours cannot run away like that on the real one (`groundmap.js`).
- `README.md` does not mention any of this yet.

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

- `tools/blender/archkit/`, the reusable kit (Blender 5.3 as a Python module: `pip install bpy==5.3.1 OpenEXR`; the wheel is on PyPI too, if download.blender.org is blocked):
  - `surfaces.py`: 16 materials (albedo, normal, roughness, metallic, AO) and `wear` (streaks, cracks, dirt, chips) → `assets/photo/arch/{1024,512}/`, `library/materials/`. Procedural, NOT photo scans. `pbr_a_NN` = rgb √(shade ÷ 4), a = AO. `pbr_b_NN` and `wear` are grey pictures of four stacked squares (normal right, normal up, roughness, metallic): in one picture with alpha the colours under alpha 0 were lost.
  - `parts.py`: windows, sashes, sills, cornices, rails, air conditioners, pipes, shutters, awnings, doors, shelves, tables, at two levels of detail.
  - `facades.py`: 13 façade families of 4 × 4 cells, doors with a lobby or porch, 10 roof machines, a plinth.
  - `blend.py`, `preview.py`: Kit → Blender objects; renders to look at (`preview.py OUT [family …|roof|entry]`).
  - `modules.py` (numpy only) → `*_raw.bin`; `node tools/models/optimise.mjs arch assets/photo/arch` → `*.bin` (2 MB for all 16 files; one per family, fetched when needed; `blank` = walls without windows).
- `tools/blender/kit.py` bakes the far-away pictures from the same cells (layers 0–9, 24–26), so far and near match. After a change that shows from afar: `kit.py <layer>`.
- `src/photo/citygen.js`: `slots` (walls; their numbers are described above `SLOT`), `veil` (rows that stand against a neighbour), `rooms` (how deep a shop or hall may be), `props` (things on roofs), one front door per building.
- `src/photo/facades.js`, `facadeshaders.js`: the close-up view. `__w.photo.city.C.close.F` (`?debug`) holds its limits and what it did; `F.on = false` shows the flat walls.
- `src/photo/shaders.js` (`patchWalls`): a wall whose foot has `aUv.y < 0` makes way: `aT.w` of its vertices = `255 - rows covered`.
- Tests: `tests/facades_check.mjs`, group `facades`. In a cloud session without a graphics card the group `drive` fails one check, “hills are real height”, also before this branch: the heights take longer than the 14 s that `src/drive/index.js` waits. With 60 s there it passes.
- Repaired on the way: walls around courtyards looked into the house instead of the yard; where the map has two buildings in one place (a row of shops and the flats over it) the lower wall is left out (`covered`), or both show through each other.
- Repaired on the way: on hills the ground's own mesh was never drawn (`uClip` was not a number), so whatever reached below the street showed through it.

- `unity/`: a whole town (Utrecht) as a Unity 6.7 / URP project; `unity/README.md` says how it works and what was tested. **Never opened in Unity**: no editor in the cloud session. `tools/unity/export.mjs` makes towns (`houses.mjs` guesses heights and roofs: the map knows 44 of 19,790 in Utrecht), `kit.mjs` converts `assets/photo/arch` and must run again after `modules.py`; `src/photo/citygen.js` has properties beginning with `_` for it, which the site never sets. Order on the ground: bare ground, land cover (`kit.cover`), water, roads (`kit.paint`); `GCUT` in a `.city` file is where the roads begin. Tests: `tests/unity_check.mjs`, `dotnet test tools/unity/tests`.
- To look at the Unity project without Unity: compile its shaders with DXC against the render pipeline's source on GitHub, SPIRV-Cross to GLSL, and draw the buffers that the C# code makes. Paint the sky magenta to find holes: that showed gaps between window leaves (also on the site, repaired in `parts.py`) and roofs without an underside.

### Ten repositories the owner named (reviewed 2027-01-01)

- In use before: Jolt Physics, Recast Navigation, meshoptimizer, Material Maker; Terrain3D's method in `src/drive/relief.js`.
- New: **Effekseer** (`tools/effects/` → `assets/drive/fx/`, `src/drive/fx.js`), **ozz-animation** (`tools/people/` → `assets/photo/life/moves.bin`, skinning in `src/photo/lifeshaders.js`), **FastNoise Lite** (`src/drive/rough.js`, felt but not drawn).
- Left out: Voxel Tools (a module for Godot only) and bgfx (would replace three.js and MapLibre).
- Effects draw in the car layer's turn; afterwards unbind the vertex array and call three's `resetState`. The map's camera hides its rotation in the projection matrix: `unturn()` splits it, or sprites lie flat.
- People: `ROUND` in `lifesim.js` must match `stride` in `moves.bin` (tested). After a change to `bones.py` run `life.py`, `optimise.mjs life` and `retarget.py`; `retarget.py` needs the samples of `tools/people/sample.cpp`.

### Buses, and the driver's seat (2027-01-01)

- The owner sent ten photos of two model buses and asked for both in Blender, as a vehicle for Follow me, with a driver's seat view. **The photos are not in the repo and must not be:** they show a home. Signs say “WORLD 3D”, number plates are blank. The liveries carry real names and marks: see the credits in `README.md`.
- `tools/blender/buses/` (`models.py` shapes, `body.py` the kit, `livery.py` the painted sheet) → `node tools/models/optimise.mjs bus OUT` → `assets/drive/bus.glb`, `bus2.glb`. Light indoors comes from its own rays (`light` in `__main__.py`): Blender's bake to vertex colours left whole walls black, reason never found.
- `src/drive/vehicles.js` holds everything that differs between the car and the buses. Drawings of buses begin at the nose, the car's in the middle (`from`). Jolt's anti-roll bars (`bars`) are not N/m: our version takes their push for a speed, hundreds of times too strong on a bus. With 14000 both buses jumped up and fell over on every slope (seen by the owner on a phone, 2027-01-01; the tests knew only level ground and one straight hill). Any change to a vehicle must pass “set down on a slope” and “driven over hills” in `drive_check.mjs`.
- `src/drive/carview.js`: `choose(name)` fetches and swaps, and the one asked for last wins (a bus still on its way when you stop must not end up in the next drive); `dash` turns the steering wheel (`steer_*` in the GLB) and the needles; the car's dials are a shader (`GAUGE`), a bus has a painted face. `SEAT` in `chase.js` is the fourth view.
- Buses in the traffic come from `bus()` in `life.py`; `kerb` in `src/photo/life.js` mirrors them where people drive on the right, so their doors face the pavement. The ones you drive are not mirrored: the writing on them would be too.
- Tests: “the buses” in `drive_check.mjs`, “bus” in `follow_check.mjs`, group `buses`.

### Lifelike streets and Singapore's railway (2027-01-02)

- The owner asked for scenes like a photo of a street corner, in twelve steps (the table in `README.md`, “What makes a street look real”), and for the North South and East West lines. They sent a catalogue of three collector's trains: **not in the repo and must not be.** Names on liveries are real, see the credits; car numbers are left out on purpose.
- `cinema.js` is a custom layer after the town: it copies picture and depth, then shade, beams, glow, motion blur, film colours. `uFilm.w` is 1 on the map, 0 while driving. Its greens are muted only where they are dull, or the green bus turns yellow. `F.fixed = true` in tests that compare pictures: it lowers its own quality on a slow machine.
- `reflect` in `city.js` draws the town upside down for water and puddles. Whatever must not be in it is hidden there by name; walls do not make way in it (`uWhole`).
- `citygen.js` with `opt.streets` (the site, not Node stills or Unity): kerbs, mouths, zebra crossings, `rims` (roof edges), darker flat roofs. Without it the output is what it was, which the Unity example town relies on.
- `a_0 … b_2` in `assets/photo/street/` come from `tools/street/surfaces.py`, the clouds from `tools/sky/clouds.c`. Computed, not photographed.
- Trees: 8 rows of 4 cells in one picture (`row()` in `shaders.js`); blue of the normal map = light through the leaves. After a change: `trees.py N`, `trees.py 9`, then `canopy.py`.
- Railway: `tools/rail/overture.py` → `tracks.py` → `pack.py` (data), `tools/blender/rail` → `optimise.mjs rail` (models), `raildata.js` (pure) and `rail.js`. Heights are worked out. In `rail.js` a bend is two rows of a matrix per instance: no mesh is built per piece of track. Light inside stations is baked to `hall.hdr`, `lightMap` on channel 1, `flipY = false`.
- Tests: `rail_check.mjs`, `streets_check.mjs`, group `scene`. The browser test of the railway looks at Kallang with streets lent from Utrecht (`net['lent']`): no map data of Singapore in the repo.
- Repaired on the way: close-up materials were upside down and their bumps lit from the wrong side; 51 km of tunnel were marked as drawn; after a graphics reset the picture stage stayed away on a still map.
- Open: colours, speed and clouds on a real graphics card and a phone; piers are no obstacles while driving; 264 piers on a road; photo-scanned materials and sky pictures (Poly Haven, ambientCG) in place of the computed ones.

### Known gaps of the close-up view

- Measured only with software graphics: a rebuild takes 3–12 ms, a street 0.3–0.7 million triangles and 100–220 draw calls. The limits in `F` are guesses until someone tries a real graphics card and a phone.
- The change from rough to fine parts is a jump, not a fade. Parts on walls throw no shadow beyond their own cell. Round walls stay flat.
- A low building in front of a higher one by 0.35 to 0.5 m still lets the balconies of the higher one stick through its wall. The check allows 1 in 10,000 bays of walls in the same place.
- Two shops at a corner share the space behind it: from one you can see the other's shelves.
- Repaired: without heights (their server does not answer within 14 s) a pale strip lay across the houses while driving. It was the map's own ground; `bare()` in `src/drive/index.js` takes it off and `stop()` puts it back.

### After that

- The owner dropped the Unity build on 2027-01-01. Leave `unity/` as it is: no more work on it, and do not bring it up, unless the owner asks.
- `building.py`: whole buildings from a footprint with a Geometry Nodes group that places the cells (points along each wall, Instance on Points, Pick Instance), exported as GLB with LOD0–2, `UCX_` collision boxes and packed textures → `library/buildings/`; `library/README.md`.
- Photo materials: Poly Haven and ambientCG (CC0) were not reachable from the cloud session. Replace the maps of `surfaces.py` layer by layer, keep the packing (divide albedo by its mean), then bake again with `kit.py`.
- Measure speed on a real graphics card and a phone, then set the limits in `F`.
- Licences checked: Building Tools is MIT; BuildingNodes has no licence file, so copy nothing from it; Blosm's repository holds only a README. For real street layouts, `tools/blender/export_city.mjs` and `city.py` turn the site's own OpenStreetMap tiles into Blender scenes (written for 24 texture layers: check them against the 27 there are now).
- Seen in the test pictures, already before this branch: an orange patch of bare ground at the top left of `21_photo_streets_day.png`. Probably the stand-in satellite picture; check that ground colours cannot run away like that on the real one (`groundmap.js`).

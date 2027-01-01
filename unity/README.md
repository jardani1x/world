# A whole town in Unity

Walk or fly through a real town: streets, canals, parks and every building outline from OpenStreetMap, with modelled walls, roofs, roads and trees. The example is a part of Utrecht: 19,790 buildings, 4,797 roads and 28,879 trees on 4.5 × 3 km. Any other town on Earth can be added in a few minutes.

![Utrecht: from above, a street by day and by night, shops, houses, a park](../docs/unity.jpg)

<sub>These pictures were drawn with this project's own shaders, models and C# code, but **not by Unity**: there was no Unity editor where the project was made. See [What was tested](#what-was-tested).</sub>

## Open it

1. Install [Unity Hub](https://unity.com/download) and in it **Unity 6.7 LTS** (6000.7). The free Personal licence is enough. Unity 6.3 LTS should also work; Unity then changes the version of the render pipeline by itself.
2. In Unity Hub: **Add → Add project from disk**, choose the folder `unity` of this repository, open it.
3. The first start takes some minutes. The project then sets itself up (pictures, materials, light, scene). When *“The town is ready. Press Play.”* stands in the Console, press **Play**.

If the scene is empty: menu **World → Open the town**. If something looks wrong: **World → Set up again**.

| Keys | |
|---|---|
| <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> | move |
| right mouse button, or <kbd>Tab</kbd> | look around |
| <kbd>F</kbd> | walk or fly |
| <kbd>E</kbd> <kbd>Q</kbd> | up and down |
| <kbd>Shift</kbd>, mouse wheel | faster, speed |
| <kbd>P</kbd> <kbd>H</kbd> | save a picture, hide the words |

A gamepad works too. The slider sets the time of day; **now** shows the real light of this moment.

**World → Build for this computer** makes a program that runs without the editor.

## Another town

**World → Add a town...** asks for a name and a place, fetches the map and puts the new town into the scene. It needs [Node.js](https://nodejs.org) 22 or newer and the internet. The same from a command line, in the folder of the repository:

```bash
node tools/unity/export.mjs --name lisbon --at 38.7139,-9.1394 --km 2
```

`--km` counts from the middle to each side. After the command line, choose the object *Town* in the scene and type the name into the field *Town* of its part *City*. Towns with hills stand on their hills (Terrain Tiles); towns that are as good as level stay level.

## What is real and what is not

| From the map | Made up, in the style of the region |
|---|---|
| outlines and places of buildings | façades, windows, doors, shops, roof shapes, what stands on roofs |
| heights, **where the map knows them** | all other heights: in Utrecht that is nearly every one (all but 44) |
| roads, paths, railways, water, parks, woods | single trees, their kind and size, road markings |
| sun, moon and the moon's phase | clouds, stars, rooms behind windows, fields beyond the edge of the map |

So a street has the right plan but not the real faces of its houses. The game says this too.

## How it works

- **`tools/unity/export.mjs`** turns map tiles into one file for each 1.5 km. It uses the website's own city generator (`src/photo/citygen.js`), and `houses.mjs` guesses missing heights and roofs from outline, row and neighbourhood.
- **Far away** a building is one mesh with pictures of windows. **Within 190 m** its walls make way for modelled parts: frames, sills, balconies, shutters, doors, shops with shelves. The parts are the website's (`assets/photo/arch`, made with `tools/blender/archkit`); `tools/unity/kit.mjs` converts them. All copies of a part are drawn in one call.
- **`Assets/World/Core`** plans which parts stand where. It is plain C# without Unity, runs on a thread and makes no garbage.
- **`Assets/World/Runtime`** loads tiles around the camera, draws, walks, and moves sun and moon.
- **`Assets/World/Shaders`** has the surfaces, for the Universal Render Pipeline.
- **`Assets/World/Editor`** sets the project up. What it makes lies in `Assets/World/Generated` and is not in git. Unity's `.meta` files are not in git either, because nothing here refers to them; `.gitignore` says when to change that.

To put something of your own into the town (cars, people), use ordinary Unity objects: the ground and near walls are solid, and the light is an ordinary sun.

## What was tested

- **Tested:** the C# code compiles against Unity 2021.3's libraries and stand-ins for the newer parts, in the editor's, the game's and the browser's variant. All 384 shader variants compile with the source of the render pipelines of Unity 6.7 and 6.3 (with Microsoft's DXC, not with Unity's own compiler). 14 tests of the planning, the files, the sun and the sky pass. The pictures above come from the same shaders and lists of parts, drawn with OpenGL by a small program outside this project.
- **Not tested:** fetching another town (the map's server was out of reach; the tool was run with saved map tiles instead), opening the project in Unity, playing it, building a program, speed on a real graphics card, phones and browsers. The first start may well show an error that nobody has seen yet. Please copy it from the Console into an issue.

Run the tests: **Window → General → Test Runner → EditMode**, or without Unity `dotnet test tools/unity/tests`.

## Known limits

- Walls change from rough to fine parts with a small jump.
- Beyond the edge of the map lies level made-up country. A town on hills ends there at a drop.
- No cars, people, street lamps or bridges with a deck; tunnels are left out. At night the light of lamps is painted on the street.
- From above, the pictures of far walls repeat.

## Credits

Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by OpenFreeMap and OpenMapTiles. Keep the line at the bottom of the screen: the licence asks for it. Heights: Terrain Tiles (Mapzen, AWS). Layout of the project, build script and checks follow the Unity guides in [awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0); no code was copied from there.

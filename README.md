# World 3D

A photorealistic 3D map of the whole Earth, built from satellite pictures, OpenStreetMap and textures made in Blender. From space it is a sunlit globe with clouds and city lights. Zoom in and mountains stand up in 3D, then streets rise with textured buildings, trees, water and shadows, in any mapped town. It has dark (night) and light (day) mode, you can **drive a car** through it, it can track your live location with the **Starship + Super Heavy** 3D pin, it shows **live news** for where you are or wherever you tap, and the **aircraft in the sky right now**.

It is a static site with no build step and needs no API keys (only the optional [Real 3D](#real-3d) view does). It uses [MapLibre GL JS](https://maplibre.org) 5.24.2 in globe projection, vector tiles from [OpenFreeMap](https://openfreemap.org), [three.js](https://threejs.org) r160 for the photo view and the pin, satellite pictures from [EOX](https://s2maps.eu) and [NASA GIBS](https://www.earthdata.nasa.gov/gibs), and the [GDELT Project](https://www.gdeltproject.org/)'s news index for headlines.

**Live (once GitHub Pages is on, see [Deploy](#deploy)):** https://jardani1x.github.io/world/

![The Earth by day, rendered in Blender from the same pictures as the live globe](docs/earth_day.jpg)

## The photo view

The **Photo** button (or <kbd>P</kbd>) switches between the photo view and the drawn map. The choice is remembered. `?look=photo` or `?look=map` in the address forces one. Phones with *data saver* on start with the drawn map.

| Zoom | What you see | Where it comes from |
|---|---|---|
| Whole Earth | globe with relief, sun glint on the sea, clouds, atmosphere; city lights at night | NASA imagery in `assets/photo/earth` |
| 4–13 | satellite pictures on 3D mountains, white place names | NASA Blue Marble, then Sentinel-2 cloudless 2024 (10 m per pixel); Tilezen elevation |
| 13.7 and closer | textured streets with sun shadows, forest, lawns and bare earth with real edges | OpenStreetMap tiles, the satellite's colours + surfaces made in Blender and Material Maker |
| Down in the street | windows, doors, balconies, shops and roof machines as real geometry, with rooms behind the glass | parts modelled in Python and Blender (`assets/photo/arch`), see [Buildings close up](#buildings-close-up) |

**What is real and what is not.** Building outlines, heights (where OpenStreetMap has them), roads, water, parks and woods are real map data. So are the ground's colours, and where forest, grass and bare earth lie (from the satellite). **Walls, windows, roofs, single trees, lit windows and the ground's fine detail are generated.** They are chosen by region, height and land use, so Singapore gets painted slab blocks and Paris gets old European fronts, but they are not pictures of the real buildings. The clouds on the globe are one fixed NASA picture and those over the streets are computed; neither is today's weather. The sun and moon stand where they really are ([below](#the-real-sun-and-ray-tracing)).

Known limits:

- Buildings stand on level ground: OpenStreetMap has no ground height for them, so the terrain eases flat where a town rises, and the 3D mountains return when you leave. (While you drive, streets and buildings do follow the real hills.)
- The satellite has one dot per 10 m. The map sorts those dots into forest, grass, earth and paving and draws each with its own texture, so the ground is sharp, but leaves, bushes, worn patches and the exact line of an edge are invented (right to about 10 m). Things smaller than that (a playground, parked cars) show only if OpenStreetMap maps them.
- Seven landmarks are [modelled](#landmarks). Any other landmark is a plain block of the right outline and height unless OpenStreetMap maps its parts.
- For the real look of buildings, junctions and trees, see [Real 3D](#real-3d).
- If the textures cannot load, plain 3D buildings stand in. If satellite pictures fail, a note points to the drawn map.

**Size:** the globe downloads about 0.9 MB on a phone and 3 MB on a computer; the street kit about 1.8 MB and 5.9 MB more, only when you first zoom into a town. The parts for close up add 0.5 MB on a phone and 2.2 MB on a computer once you are down in a street, and about 0.1 MB for each style of building there.

### The real sun and ray tracing

The photo view is lit for the place, date and time: when it is evening in Paris, Paris has long shadows. The ☀ button (or <kbd>T</kbd>) opens a clock for the place on the map. Drag the time, pick a date, or press **Play the day** (24 hours in 48 seconds); **Now** goes back to the present.

![The same streets at midday, in the evening, at sunset and by moonlight](docs/sun.jpg)

- **Sun and moon:** worked out in the page (`src/sun/sky.js`, after Meeus), to about 0.01° for the sun and 0.2° for the moon, with the moon's phase. They match the book's worked examples, and the solar eclipse of 12 August 2026 happens over Spain at the right minute.
- **Sky:** computed from how air scatters sunlight, so it is blue at noon, orange at sunset and dark at night. The clouds are computed too, lit by the real sun, and always the same fair-weather ones: there is no weather in it. The stars are made up.
- **Clock:** the local time of the place, summer time included.
- **Rays** (`src/sun/rays.js`, `tracer.js`): in the streets, each dot sends a ray to a random spot on the sun's disc and one into its surroundings, against the real outline of every building around. That gives shadows that soften with distance, darker courtyards, light thrown back by sunlit walls, and buildings mirrored in water (on a computer also in windows). Rays add up while the view stands still and rest after about 50 rounds.
- **What rays do not meet:** trees, landmarks, people and cars. Their shadows come from an ordinary shadow map. While you drive, everything uses the shadow map, but the sun is still the real one.
- **Slow devices** trace fewer dots, then fall back to ordinary shadows, and the panel says so. The **Ray tracing** box switches it off.
- **Light and Dark** still ask for day and night in the photo view; **Auto** brings the real sun back. The choice is remembered. `?sun=off`, `?rays=off` and `?time=2026-06-21T19:30Z` in the address do the same.
- Terrain does not throw shadows on a town, and zoomed out the light is that of the middle of the map. On the globe, day and night lie where they really are.

### Buildings close up

![Shops you can look into, a crossing at night, a front door with its hall, and driving through town](docs/buildings.jpg)
<sub>Utrecht: outlines and heights of the buildings are real map data. Everything on the walls is made up, in the style of the region. The hills in the last picture are a stand-in from the tests; Utrecht is flat.</sub>

From afar a wall is a flat picture. Within about 190 m (110 m on a phone) it makes way for modelled parts: frames set into the wall, sills, cornices, fire escapes, balconies with railings and plants, shutters, air conditioners, awnings, front doors with a porch, shops with shelves and tables inside, and on the roof tanks, ducts, stair heads and solar panels.

- **Twelve styles** of 4 bays by 4 storeys that repeat without a seam, shop fronts, eleven front doors and ten roof machines, each in a fine and a rough version. The far pictures are baked from the same parts, so near and far match.
- **Behind the glass** there is a room: curtains, blinds, furniture and lamps, worked out in the shader. The same windows are lit at night near and far.
- **Light:** the sun shines into recesses and rooms and past balconies exactly, worked out for every dot; with [ray tracing](#the-real-sun-and-ray-tracing) on, walls take their soft light from it too. Parts on a wall do not throw shadows on the street or on other houses; the machines on roofs do.
- **Surfaces** (`tools/blender/archkit/surfaces.py`): 16 physically based materials and a layer of streaks, cracks and dirt. They are computed, not photographed.
- **What is made up:** which style a house gets, and where its windows, doors, shops and machines are. The map knows only outline and height.
- **Not there:** you cannot walk in, round walls stay flat pictures, and a very shallow house gets shallower shops.
- **How it works:** `src/photo/citygen.js` lists the walls (`slots`), what stands against a neighbour (`veil`) and how deep a room may be (`rooms`), and leaves out walls that a higher building of the map covers; `src/photo/facades.js` picks the nearest walls, up to 5,000 cells (1,400 on a phone), and draws all cells of a kind at once.

### What makes a street look real

Twelve things, and where each one is done. All of it is computed or modelled; nothing here is a photograph.

| | What | Where |
|---|---|---|
| 1 | Procedural noise | cracks, tar and stains on roads (`tools/street/surfaces.py`), patches on lawns, clouds |
| 2, 3 | Normal and roughness maps | roads, pavements, walls, roofs, trains: bumps catch the light, wet and worn spots shine |
| 4 | Ambient occlusion | corners, under cars and awnings, worked out from the picture's depth (`src/photo/cinema.js`), next to the baked kind in the materials |
| 5 | Sky | clouds as real volumes that light travels through, computed once (`tools/sky/clouds.c`) and lit by the real sun for the hour (`src/photo/clouds.js`); the same sky lights the streets |
| 6 | Soft shadows | sharp at the foot, soft far away, half a degree of sun (`src/photo/softshadow.js`); with ray tracing exact |
| 7 | Planar reflection | water and puddles mirror the houses, trees and sky that are really above them (`reflect` in `src/photo/city.js`) |
| 8 | Subsurface scattering | leaves glow when the sun is behind them, skin has a soft edge of light |
| 9 | Particles | dust in the sunlight, falling leaves under trees (`src/photo/motes.js`); sparks, smoke and spray while driving |
| 10 | Volumetric light | beams between houses and trees when you look towards a low sun (`cinema.js`) |
| 11 | Motion blur | of everything but your own car, from how the camera moved (`cinema.js`) |
| 12 | Colour grade | a film curve, duller greens, warm lights, cool shadows, a little grain (`cinema.js`) |

- **On the street** (`src/photo/streets.js`): kerbs that open at side streets, lane lines, zebra crossings and stop lines at junctions of larger streets, and small puddles. The map knows none of these; they are worked out from how the streets lie.
- **Flat roofs** have a capping stone and a low wall around them, and come in felt, gravel and pale sheet.
- **Slow devices** get less: the picture stage first drops rays, then shade and beams, and keeps the colours. `?film=off` in the address switches all of it off.

### Singapore's North South and East West lines

Zoom in anywhere along them: 42 stations above ground with their platforms, 76 km of line on viaducts and on the ground, and trains that run. The tunnels in the city centre are left out.

- **Real:** where every track lies, which parts are viaduct, ground or tunnel, and where the stations are. That comes from OpenStreetMap by way of [Overture Maps](https://overturemaps.org) (`tools/rail/`).
- **Worked out:** heights (rails 9.5 m above the street, no slope over 3 in 100), where the piers stand, how wide the platforms are. Of 4,580 piers, 264 still stand on a road.
- **Modelled** in Blender (`tools/blender/rail/`): track with sleepers and a third rail, viaduct, stations with screen doors, benches, fans and signs, and three kinds of train, after photographs of 1/120 collector's models: C151A, C151B and C151C. All stations share one design, so no station looks exactly like the real one.
- **The trains are simulated.** They keep a made-up timetable, one every three minutes each way, up to 80 km/h. They are not where the real ones are. The walking-person button switches them off with the rest.
- **The pipeline:** every model has its rotation and scale applied, +Y up, its own second set of texture places for the light baked in Cycles (an HDR picture, used as `lightMap`), meshopt compression and KTX2 textures. 4 MB, fetched only near the lines.

### Landmarks

The Eiffel Tower, Marina Bay Sands, the Petronas Towers, the Burj Khalifa, the Sydney Opera House, The Shard and the Empire State Building stand as models of their own, made in Blender (`tools/blender/landmarks.py`) from published measurements. They have windows that light up at night, cast shadows and stop a car. Each is fetched when you get near it (12 to 305 KB).

![Six of the landmarks, on a test map with made-up neighbours](docs/landmarks.jpg)

- **From published figures:** heights, overall size where one is published, and the general form.
- **Approximate:** widths in between, the height of each setback, the spacing of windows and lattice bars, the exact curve of each Opera House shell. They are models from figures, not surveys, and nothing in them comes from Google's 3D pictures.
- **Place and direction** are read from the building's outline on OpenStreetMap while the page loads (`lay()` in `src/photo/landmarks.js`), so a model lines up with its streets. The Eiffel Tower's are fixed, and The Shard's direction is a guess. The plain block underneath is left out; if a model cannot load, it comes back.
- **To add one:** a function in `landmarks.py`, a line in `LANDMARKS`, colours in `LOOK` in `src/photo/monuments.js`.

### Sharp ground

![Before and after: smeared ground becomes forest, lawns and bare earth](docs/sharp_ground.jpg)
<sub>Utrecht, real map data. The satellite picture in this test view is a drawn stand-in (`tests/make_satellite.mjs`), because the build sandbox cannot reach the satellite server.</sub>

Stretched over a street, a 10 m dot is a smear, and roofs and roads bleed into the lawns beside them. So for every town tile the background thread (`src/photo/groundmap.js`):

1. **cleans** the satellite picture: dots under roofs, roads and building shadows are refilled from open ground nearby;
2. **sharpens** it, so a border three to five dots wide becomes one or two;
3. **sorts** each dot into tree canopy, grass, bare earth or paving by its colour, with the parks, woods and beaches of OpenStreetMap as hints;
4. **plants** trees where the satellite shows forest, also where the map has none.

The `land` shader then draws the four kinds with the kit's textures in the satellite's own colours. The higher surface wins at a border, so forest ends in crowns and grass ends in tufts. It needs a browser that can read pictures in a background thread (`OffscreenCanvas`: Safari 16.4, Chrome 69, Firefox 105 or newer); older ones, or a missing satellite picture, get the plain picture with fine grain, as before.

### Street life

In the photo view the streets are alive. The walking-person button under ◎ (or <kbd>M</kbd>) turns it off and on; the choice is remembered, and it starts off if your device asks for reduced motion. `?life=on` or `?life=off` forces it.

- **Traffic** (from zoom 14.6) drives on the real road network: in lane, on the correct side for the country, the right way down one-way streets, keeping its distance and stopping at junction lights. The mix of cars, vans, lorries, buses and motorbikes, and the taxi and bus colours, vary by region. At night there are fewer vehicles, with headlights on.
- **People** (from zoom 15.8) walk the pavements and footpaths at true size, alone, in pairs, with children or dogs. Zoom in to 19–20 to see them properly. They have knees and elbows: they walk, stand about, and two who stop turn to each other and talk; a few jog, mostly on footpaths. A foot that is on the ground stays where it is ([how](#people-moved-by-ozz-animation)).
- **Animals** fit the place: junglefowl and cats in Singapore, cows and sheep on mapped farmland, deer in woods.
- **Birds** circle in flocks. Small ones are drawn a little larger when you are high up, so you can see them.
- **Airliners** cross the sky over any place from zoom 9.6. On the globe, 95 of them (55 on a phone) fly great-circle routes between 58 real airports, sped up and drawn far larger than life.

**All of it is simulated.** It is not live traffic, not real people, and not real flights. For those, see [Live flights](#live-flights).

It keeps the map redrawing, so it uses more battery: about 30 frames a second on a phone, up to 60 on a computer. A device that cannot keep up gets fewer movers. The models add 0.4 MB.

### Drive

![Driving through a town by day and by night, on a phone](docs/drive.jpg)

![The car, made in Blender, in the light of the street](docs/drive_car.jpg)

![The double-decker and the city bus, one following someone through town, and the view from the driver's seat](docs/drive_bus.jpg)

The car button under the walking person (or <kbd>D</kbd>) puts you in a car on the nearest road, in any mapped town. Zoom in to a town first. The first drive fetches about 2.5 MB of libraries, car and sounds.

| | Touch | Keys | Game controller |
|---|---|---|---|
| Steer | left pad | <kbd>A</kbd> <kbd>D</kbd> or ← → | left stick |
| Accelerate | right pedal | <kbd>W</kbd> or ↑ | right trigger |
| Brake, then reverse | left pedal | <kbd>S</kbd> or ↓ | left trigger |
| Handbrake · horn | the two small buttons | <kbd>Space</kbd> · <kbd>H</kbd> | A · X |
| Self-driving | wheel button | <kbd>T</kbd> | Back |
| Follow me | the button under the small map | <kbd>F</kbd> | |
| Go somewhere | tap the small map, then a street | | |
| View: behind, high, bonnet, driver's seat | camera button | <kbd>C</kbd> | Y |
| Car, double-decker or city bus | car button | <kbd>B</kbd> | |
| Lights · sound · the car's paint | buttons (the paint is under the car button) | <kbd>L</kbd> · <kbd>M</kbd> · <kbd>V</kbd> | left bumper |
| Back onto the road | arrow button | <kbd>R</kbd> | B |
| Stop | × | <kbd>Esc</kbd> | Start |

- **The car** is simulated 60 times a second by [Jolt Physics](https://github.com/jrouwe/JoltPhysics) in its own WebAssembly build: springs, anti-roll bars, a six-speed automatic, tyres that slip. 0 to 100 km/h takes about 6 s and 100 to 0 takes 46 m. Grass has less grip than the road, and water drags. Off the road the ground has humps and hollows of up to 5 cm, made up by [FastNoise Lite](https://github.com/Auburn/FastNoiseLite) and pressed into the springs (`src/drive/rough.js`): at 50 km/h that shakes the car, slowly it rocks. You feel them, but the ground itself is drawn smooth. Walls and tree trunks are solid; cars you hit are knocked away.
- **Two buses** take the place of the car whenever you like, also while you follow someone or are on the way to a place: a green double-decker (12 m, 4.4 m high, three axles, 16.5 t) and a silver city bus (12 m, 11.8 t). They drive like buses: 0 to 50 km/h in 8 to 9 s, 100 km/h at most, and about 8 m of turning radius, so they swing out at corners. Everything that differs between them and the car is in one table, `src/drive/vehicles.js`. Each is fetched when you first choose it (510 and 612 KB).
- **The driver's seat** is the fourth view: you look out through the windscreen, past the steering wheel, which turns with you, and at dials that show the real speed and revs of the drive. The small map on a bus's dashboard is only a picture.
- **Self-driving and routes** use [Recast Navigation](https://github.com/recastnavigation/recastnavigation) through [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js). A route over the road network respects one-way streets and speeds. Recast builds a mesh of the drivable ground around the car, tile by tile, with buildings, trunks and water left out; it brings the car back from a yard or a car park. The car keeps its distance, stops at red lights and hands over when you touch the wheel. With no destination it goes for a tour.
- **Hills** are real: streets, buildings, trees and traffic rise and fall with the elevation tiles. [Terrain3D](https://github.com/TokisanGames/Terrain3D) is an add-on for the Godot engine and cannot run in a web page, so its method is rebuilt here: height maps, rings of ground around the car that get coarser with distance (a geometry clipmap), and collision made only where the car is.
- **The look:** the car was modelled in Blender (`tools/blender/drivecar.py`), an original design. Its materials are physically based and every surface is worked out in the shader, without pictures: metal-flake paint under clear coat, tyre tread and side walls, brushed rims, grained seats, mud after a drive over grass. The sun is the key light, dimmed by the same shadow map as the streets; the sky fills and a rim light picks out the edges. At night the lights are the headlamps and passing street lamps.
- **The buses** were modelled in Blender after photos of two model buses (`tools/blender/buses`): every pane, door, seat, pole and grab handle is real geometry, upstairs and downstairs. One sheet of 2,048 × 2,048 dots holds the livery with its relief, roughness and metal. The light indoors was worked out beforehand, ray by ray, and is turned down at night, when the lamps come on. The signs say “WORLD 3D” and the number plates are blank. Their doors are on the left, for driving on the left; where people keep to the right, they open on the wrong side.
- **Sparks, smoke and spray** are [Effekseer](https://github.com/effekseer/Effekseer) effects: sparks, glass and dust when you crash, sparks for as long as you scrape along a wall, smoke from tyres that slide, earth thrown up off the road, spray in water. They start where the physics says the car was touched, and take on the light of the place. [How they are made](#effects-made-with-effekseer).
- **The sounds** are synthesised in Python (`tools/sound/make_sounds.py`: numpy and Spotify's [pedalboard](https://github.com/spotify/pedalboard)), with no recordings: seven engine loops from 900 to 6,300 rpm, blended live by revs and load, plus tyres, gravel, wind, horn, bumps and crashes.
- **The street reacts.** Traffic stops behind you and honks if you block it. People run out of the way and animals step aside: nobody on foot can be hit. Motorbikes stay away while you drive.

#### Follow me

![The car following someone through town by day, and just started at night, on a phone](docs/follow_me.jpg)
<sub>From the tests: the position is played back, nobody was being followed.</sub>

Tap **Follow me** while you are in the car and it goes where you go in real life, on foot or as a passenger. **Never use it while you are driving a real vehicle.** If you are somewhere else in the world, the drive moves there first.

- **It drives; it is not dragged along.** Each position from your device is matched to the streets, weighing how far each road is, which way it runs, how fast you go, and whether you could have come from the last road. The self-driver then takes the car there. It ignores the simulated traffic lights, and simulated cars make way.
- **It stays a little behind you on purpose:** about two seconds, plus a car's length. GPS arrives once a second, so this is how it sees you turn before it gets to the corner. When you stop, it pulls up next to you.
- **It jumps** when driving there would take too long: after a wrong guess between two roads, when you come out of the underground, or when GPS leaps.
- **Off the roads:** on foot over open ground it comes along, round buildings and trees; a bus stays on the road and waits at the nearest one. In a train or on water it waits at the nearest road and catches up in jumps.
- **The line at the bottom** says what it knows: your speed, how exact the position is, or how long GPS has been silent. You are the green dot on the small map. After about 10 seconds without GPS on the way, as in a tunnel, the car slows and stops until you are back.
- **Any vehicle, any view:** <kbd>B</kbd> or the car button changes to a bus on the way, <kbd>C</kbd> puts you in the driver's seat.
- **Touch a key, the self-driving button or a street on the small map** and you have the wheel back.

What it is not: the traffic lights, traffic and people are simulated, speed limits are guessed from the kind of road, and bridges and tunnels lie on the ground. The elevation data has one dot per 10 to 20 m and bumps from roofs, so it is smoothed; small dips and embankments are missing. Do not use it for real directions.

## Real 3D

The **3D** button (or <kbd>R</kbd>) opens Google's Photorealistic 3D Tiles at the place you are looking at: real buildings, roads, junctions and trees, scanned from the air, wherever Google has them. Elsewhere it shows satellite pictures on terrain. It needs a Google key of your own:

1. In the [Google Cloud console](https://console.cloud.google.com/), make a project and turn on billing.
2. Enable the **Map Tiles API**.
3. Create an API key. Restrict it to the website `https://jardani1x.github.io/*` and to the Map Tiles API.
4. Under the API's **Quotas**, lower the 3D tiles root requests per day (the standard is 10,000), so a mistake cannot get expensive.
5. Press **3D** on the site and paste the key there. It stays in that browser and goes only to Google.

- **Cost:** Google counts sessions, not tiles. The site starts one when you open the view and keeps it for up to 2.9 hours. In December 2026 Google's price list gave 1,000 free ones a month; check the [current prices](https://developers.google.com/maps/billing-and-pricing/pricing).
- **For every visitor:** put a restricted key in `REAL.key` in `src/config.js`. Anyone can read it there and every visitor uses up your quota, so set the restrictions and the quota first.
- **Why it is a view of its own:** Google's terms do not allow its map content with or near another map, so this site's map, pin, news, flights and car are hidden while it is open. The terms also forbid tracing or saving it.
- **Not a live picture:** the scans can be some years old.

## A town in Unity

![Utrecht from above, by day and by night, with shops, houses and a park](docs/unity.jpg)
<sub>Drawn with the Unity project's shaders, models and C# code, but not by Unity itself.</sub>

The folder [`unity/`](unity/README.md) is a project for the game engine **Unity 6** in which you walk or fly through a whole town: 19,790 buildings of Utrecht with modelled walls, roofs, roads and trees. Any other town can be added from the same open map. It shares the city generator and the building parts with this site; the site itself does not need it. **It has not been opened in Unity yet**, only checked outside it: [what was tested](unity/README.md#what-was-tested).

## Live flights

![The list of aircraft, one of them chosen, and riding along behind it, on a phone](docs/flights.jpg)
<sub>From the tests: the aircraft here are made up and the ground is a stand-in, because the build sandbox reaches neither the feeds nor the satellite server.</sub>

The plane button (or <kbd>F</kbd>), in both looks, shows real aircraft at their reported place, height, heading and speed: on the globe, on the flat map, over the 3D streets, and in the sky while you drive.

**It works through a relay.** The free feeds do not answer web pages, so one small file passes them on: `relay/flights.mjs`. The published site has its own, a Supabase function whose address is `FLIGHTS.relay` in `src/config.js`. To run another one, for a copy of this site or just for yourself, see [relay/README.md](relay/README.md); the sliders button in the panel takes its address. Without a relay, or when it does not answer, no aircraft are shown and the panel says why.

- **Tap an aircraft**, or pick one from the list, for its flight, airline, type, registration, height, speed, climb, and where it is going, with the way still to fly dashed on the map. Search covers the aircraft around the middle of the map, by flight (`SQ321` or `SIA321`), registration, type or airline.
- **Follow** keeps it in the middle; drag to stop. **Ride along** puts the camera behind it: drag to look around, pinch or scroll to move closer, <kbd>Esc</kbd> or **Leave** to get off.
- **The speedometer turns into a cockpit display** in both: speed on the left in knots with km/h under it, height on the right in feet with metres, climb in feet per minute, heading along the bottom, and the horizon. The speed is over the ground, marked GS as in a cockpit, because the speed through the air is not in the feed. Bank and pitch are not reported either: they are worked out from its turn and climb. Anything an aircraft does not report shows an amber flag. Your own speedometer comes back when you leave.
- **Between reports**, which come every 6 seconds or so, an aircraft is carried on by its last speed, course, turn and climb, and eased onto the next report. After 40 seconds without one it fades, and after 75 it is gone.
- **Size:** life size close up; from further away it is enlarged to stay visible. Heights are true in the ride and while driving. From above they are squeezed, or an airliner at 11 km would be behind the camera as soon as you zoom into a town.
- **The simulated airliners** of the photo view make way while live flights are on, so nothing made up flies among the real ones.

What to keep in mind: volunteers run the receivers, so oceans and some countries have gaps, and a wide view shows at most 780 km around its middle. Routes are looked up by flight number and can be missing or wrong; one is only shown when the aircraft really is on it. Aircraft whose owners asked for privacy are drawn without a name. Not for navigation.

## Surfaces made in Material Maker

Asphalt, paving, grass, scrub, soil, railway ballast, roof tiles, slate and metal roofs come from [Material Maker](https://github.com/RodZill4/material-maker) 1.8. `tools/materials/graphs.py` writes the graphs, `*.ptex`, which you can open in Material Maker; `make.py` exports them without a screen, keeps each surface's average colour (the shaders and the satellite's colours are tuned to it) and writes the kit's picture files:

```sh
MM=/path/to/material_maker_1_8_linux python3 tools/materials/make.py            # all nine, or name some: asphalt grass …
```

Without a graphics card it needs `apt install xvfb mesa-vulkan-drivers`. Material Maker then sometimes crashes at the start; the script tries again.

## 3D models, made light with meshoptimizer

`tools/models/optimise.mjs` runs every model through [meshoptimizer](https://github.com/zeux/meshoptimizer): triangles nobody can see the difference of go, vertices are put in the order a graphics chip likes, and the file is packed.

| | before | now |
|---|---|---|
| Starship | 1,142 KB, 124k triangles, always | 149 KB, 15k triangles; the full one (554 KB, 74k) only once it is drawn longer than 300 px |
| The car you drive | 315 KB, 42k triangles | 154 KB, 20k; its shadow uses a copy of 3k |
| The two buses you can drive | 2,907 and 3,930 KB, 33k and 43k triangles | 510 and 612 KB, 32k and 42k; fetched when chosen |
| Traffic, people, animals, aircraft | 1,157 KB, one version each | 371 KB, three versions each, chosen by their size on the screen |

## Effects made with Effekseer

`tools/effects/Effects.cs` describes the eight effects in code and writes them with the core of Effekseer's own editor, so each `assets/drive/fx/*.efkefc` also opens in the [Effekseer](https://github.com/effekseer/Effekseer) editor. `textures.py` draws the six small pictures they use. All of it is 120 KB; the player (Effekseer's WebGL build, 1.80.8) is 1.5 MB, about 0.4 MB as it travels, and is fetched with the first drive, which does not wait for it. Without it, simple puffs take its place.

```sh
git clone https://github.com/effekseer/Effekseer && python3 tools/effects/textures.py
dotnet run --project tools/effects -p:Effekseer=/path/to/Effekseer      # → assets/drive/fx/*.efkefc
```

`src/drive/fx.js` plays them on the map's own canvas, right after the car. Glowing things (sparks) and lit things (smoke, dust, water) are separate files, because only the lit ones darken at night.

## People, moved by ozz-animation

![One step of the walk, the jog, and two who talk](docs/people.jpg)
<sub>The figures as the graphics card poses them, on a plain floor.</sub>

The movements are four clips by Quaternius (CC0) that come with [ozz-animation](https://github.com/guillaumeblanc/ozz-animation). A web page does not need the library itself: the clips are sampled once, on your computer, and the graphics card does the rest.

```sh
cmake -S tools/people -B BUILD -DOZZ=/path/to/ozz-animation && cmake --build BUILD -j
Q=/path/to/ozz-animation/media/bin/quaternius
BUILD/sample $Q/skeleton.ozz 512 moves.json walk=$Q/Rig_Walk_Loop.ozz idle=$Q/Rig_Idle_Loop.ozz talk=$Q/Rig_Idle_Talking_Loop.ozz jog=$Q/Rig_Jog_Fwd_Loop.ozz
python3 tools/people/retarget.py moves.json                          # → assets/photo/life/moves.bin (31 KB)
```

- **`retarget.py`** puts them onto our own figures: every bone takes over how its counterpart turns, our own lengths decide where the joints go, and the foot that bears the weight decides how high the hips are. The library's people wait like boxers and jog almost at a sprint; ours stand upright, and their jog has shorter steps.
- **The figures** (man, woman, lady, student, runner) are built by `tools/blender/life.py` on the same bones (`tools/people/bones.py`). Each point of their skin hangs on one or two of them.
- **On the street** the shader blends the movements: standing, talking, walking and jogging run into each other, and the simulation moves the legs on by exactly the way that was walked.

## Made in Blender

The facades, trees, skies and moving things in `assets/photo`, and the car and the buses in `assets/drive`, were modelled and rendered with the scripts in `tools/blender` (Blender 5.3 as a Python module, Cycles):

```sh
pip install bpy==5.3.1 --extra-index-url https://download.blender.org/pypi/ && pip install numpy scipy pillow OpenEXR
python3 tools/blender/kit.py                     # repeating surfaces: 13 facades from the parts below, 3 flat roofs, water
python3 tools/blender/archkit/surfaces.py        # 16 materials and the wear on them, for close up (needs numpy and Pillow only)
python3 tools/blender/archkit/modules.py         # windows, doors, balconies, shops, roof machines → arch/*_raw.bin (numpy only)
node tools/models/optimise.mjs arch assets/photo/arch                # → arch/*.bin
python3 tools/blender/archkit/preview.py OUT     # pictures of the parts, to look at before you export
python3 tools/blender/trees.py                   # 8 trees from 4 heights (trees.py 0 … 7 one at a time, trees.py 9 puts them together)
python3 tools/blender/canopy.py                  # forest from above, made of the same trees
python3 tools/blender/sky.py                     # day and night skies
python3 tools/blender/life.py --sheet life.png   # 21 moving things: vehicles, people, animals, a bird, an airliner
node tools/models/optimise.mjs life assets/photo/life/life_raw.bin   # → life.bin (npm install first)
python3 tools/blender/drivecar.py --preview      # the car you drive → car_raw.glb, slimmed by the next line
node tools/models/optimise.mjs car assets/drive/car_raw.glb          # → car.glb
python3 tools/blender/buses --out OUT --preview OUT                  # the two buses, and pictures of them from all sides
node tools/models/optimise.mjs bus OUT           # → bus2.glb, bus.glb
python3 tools/blender/landmarks.py --sheet view  # seven landmarks → landmarks/NAME_raw.glb and a picture of each
node tools/models/optimise.mjs landmark assets/photo/landmarks/eiffel_raw.glb   # → eiffel.glb, and so on
python3 tools/blender/earth_textures.py SRC      # Earth textures from NASA pictures
python3 tools/blender/earth.py SRC OUT           # stills of the Earth
node tools/blender/export_city.mjs CITY tests/real-tiles/14/8425/5406.pbf tests/real-tiles/14/8424/5406.pbf tests/real-tiles/14/8425/5407.pbf tests/real-tiles/14/8424/5407.pbf
python3 tools/blender/city.py CITY OUT           # stills of a town (Utrecht), from the live map's own city generator
```

`SRC` is the `src/assets` folder of [franky-adl/threejs-earth](https://github.com/franky-adl/threejs-earth), which holds the NASA pictures.

![Southeast Asia at night, rendered in Blender](docs/earth_night.jpg)

## Features

- **Globe:** the first visit opens on the whole Earth, sized to your screen, with an atmosphere halo. Zooming in morphs the globe smoothly into a flat map, at about zoom 11–12. The **Globe** button (or <kbd>G</kbd>) switches to a flat Web Mercator map and back, and the choice is remembered.
- **3D buildings everywhere (drawn map):** every building OpenStreetMap knows about is extruded to its height from zoom 13. Buildings grow out of the ground between z13 and z14, and their colour deepens with height. A hint asks you to zoom in when you are close but not close enough.
- **Dark and light mode:** **Auto | Light | Dark** in the top bar. Auto follows your system setting live, and an explicit choice overrides it and is remembered. The theme switches the map style (OpenFreeMap *Liberty* for light, *Dark* for dark), the building colours, sky, atmosphere and light, the Starship's lighting, the page and its controls, and the browser's `theme-color`. The camera, projection, location tracking and Starship all carry across a switch. The page picks the theme before its first paint, so dark mode never flashes white.
- **Places and search:** **Places** lists 15 spots to fly to: the whole world, Marina Bay, Starbase and LC-39A, plus skylines in New York, Chicago, San Francisco, London, Paris, Dubai, Kuala Lumpur, Hong Kong, Shanghai, Tokyo and Sydney. The search box filters that list as you type, matching aliases too (for example, "spacex" finds Starbase and LC-39A). **Search OpenStreetMap for "…"** then looks up any address or place worldwide with [Nominatim](https://nominatim.org). It runs only when you ask, at most once a second, and caches answers, as Nominatim's usage policy requires.
- **Live location with the Starship pin:** the ◎ button under the zoom buttons, or <kbd>L</kbd>.
  - The browser asks for permission. The map then flies from wherever you are, even the whole globe, down to you at street level and follows you.
  - You are a blue dot, with a pale circle for the GPS accuracy. Above you flies the Starship + Super Heavy stack, tethered to the dot by a thin blue line.
  - **Nose first:** it flies level, 120 m up, with its nose the way you are going. It fires its engines while you move and keeps its last direction when you stop. Before you first move it is side-on, with its nose to the right of the screen. The direction comes from the device's GPS course, or else from the bearing between fixes.
  - **Size:** it is drawn at its real length (124 m) unless that would be shorter than about 100 px on screen. Then it is enlarged, and the status line says by how much (for example, "Starship ×14,000 size" on the globe).
  - **On the globe:** it stays over you all the way out to the whole-Earth view, and through the globe-to-flat morph. It is hidden while you are on the far side of the Earth. Taller buildings in front of it hide it.
  - **Loading:** three.js and the model (1.2 MB) load only when you first turn location on. If the model can't load, a flat cartoon rocket stands in.
  - **Follow:** dragging the map, or picking a place, pauses following (the dot keeps moving), and ◎ re-centres. Tap ◎ while following to stop.
- **Live news, where you are or wherever you tap:**
  - **Tap or click anywhere on the map** and a news panel opens for that place, with an orange pin where you tapped. On a phone it is a sheet over the lower half of the map. The **News** button (or <kbd>N</kbd>) opens it too: with location on it shows news near you, otherwise it invites a tap or **◎ Near me**. A first visit shows a short "Tap anywhere on the map for local news" hint.
  - **Which place:** OpenStreetMap's reverse geocoder names the spot as a ladder of areas, from the neighbourhood up to the country (for example Woodlands → Singapore, or Brooklyn → New York City → United States), plus its country code.
  - **Headlines first:** the country's latest headlines appear at once from this site itself (`news/<cc>.json`). Headlines that name the neighbourhood or city go on top ("In the headlines: Woodlands"), then the country's top stories. They come from Google News, fetched hourly by a GitHub Action ([Deploy](#deploy)). Because the file sits next to the page, no API key, CORS rule or per-network rate limit can block it on your phone.
  - **Live local search, as a bonus:** the panel also asks the [GDELT Project](https://www.gdeltproject.org/) for stories from the last 7 days that mention the neighbourhood, newest first, and puts them on top when it answers. GDELT allows one request every 5 seconds per network and often refuses busy mobile networks. When it does, the panel says so in a note, keeps the headlines, and leaves GDELT alone for 10 minutes (↻ tries again).
  - **Zoom decides the scale:** a tap on the globe shows the country's top stories, and a tap on a street also searches the neighbourhood. The chips name the areas; tap one to see it alone. Statistical areas such as Singapore's "North Region" get no chip, because headlines don't name them.
  - **Search terms:** a neighbourhood is searched together with its city, else its state, else its country (`"Woodlands" "Singapore"`, `"Brooklyn" "New York"`), so a namesake elsewhere is less likely to match. **English-language sources only** applies to the live search and is on by default.
  - **If nothing is published yet:** before the Action has run, or for a country with no headlines, the panel falls back to the live search alone, widening area by area until it has 5 stories.
  - **Live:** the open panel re-checks every 10 minutes, and ↻ checks now. **◎ Near me** follows you: after you move about 1 km it looks again, at most every 2 minutes.
  - **Safety:** headlines open the publisher's page in a new tab, are always shown as plain text, and only `http(s)` links are kept.
- **Mini speedometer:** while location is on, a small dial shows your speed in km/h (bottom-left; on a phone, top-left).
  - **Source:** it uses the phone's own GPS speed when the phone reports one. Otherwise it measures distance over the last ~8 seconds of positions, counting movement smaller than the GPS accuracy as standing still, so a parked phone reads 0.
  - **Dial:** the scale picks 0–20, 60, 120, 200, 400 or 1000 km/h to fit the last minute's top speed, and the needle eases to each reading.
  - **No signal:** with no fix for 8 seconds it drops to 0 and dims.
- **Live flights:** real aircraft in 3D; see [Live flights](#live-flights).
- **View link:** the address bar keeps the view as `#view=zoom/lat/lon/bearing/pitch`, so a link opens the same view, and the page reopens where you left it.
- **Phones:** touch gestures work, the top bar collapses to icons, and the controls are larger.

### Your location stays on your device, with two exceptions

Live location, the dot and the Starship use your position only in your browser. While the map follows you, it is kept out of the `#view` link and the saved view. **Follow me** works in your browser as well: your position goes nowhere else, and leaving the car keeps it out of the link. As with any map, the services that send the map tiles can tell which area you are looking at. (If you stop following and then save or share a view centred on yourself, that view is yours to share.) Location needs an `https` page or `localhost`.

**News near you** needs the place's name, so it sends your position, rounded to 2 decimal places (about 1 km), to OpenStreetMap Nominatim, and then that place name to GDELT. It does this only when you ask for news near you, and the panel says so while it is showing. A point you tap on the map is sent the same way, at 3 decimals, but that is a place you picked, not your location. The headline files come from this site and reveal nothing beyond which country's file was loaded. The speedometer works entirely on the device.

**Live flights**, while they are on, tell the relay where the middle of the map is, rounded to 2 decimal places (about 1 km), so while the map follows you that is about where you are. The relay is this site's own, or yours if you set one; its host (Supabase) keeps ordinary request logs. It asks the feeds for circles of 100 km or more whose centres lie on a coarse grid, never for your spot. Flight numbers go to the two route lists (adsb.lol and adsbdb) when you choose an aircraft.

## Controls

| Action | Mouse | Touch | Key |
|---|---|---|---|
| Move | drag | one-finger drag | arrow keys (map focused) |
| Rotate and tilt | right-drag, or <kbd>Ctrl</kbd> + drag | two-finger drag | <kbd>Shift</kbd> + arrows |
| Zoom | wheel | pinch | <kbd>+</kbd> / <kbd>−</kbd> |
| Face north, flatten | compass button | compass button | |
| Search | | | <kbd>/</kbd> |
| My location on/off | ◎ | ◎ | <kbd>L</kbd> |
| Photo view / drawn map | Photo button | Photo button | <kbd>P</kbd> |
| Street life on/off (photo view) | walking-person button | walking-person button | <kbd>M</kbd> |
| Sun, date and time (photo view) | sun button | sun button | <kbd>T</kbd>, <kbd>Esc</kbd> closes |
| Drive (photo view), see [Drive](#drive) | car button | car button | <kbd>D</kbd> |
| Real 3D, see [Real 3D](#real-3d) | 3D button | 3D button | <kbd>R</kbd>, <kbd>Esc</kbd> closes |
| Live flights, see [Live flights](#live-flights) | plane button | plane button | <kbd>F</kbd>, <kbd>Esc</kbd> steps back |
| Globe / flat map | Globe button | Globe button | <kbd>G</kbd> |
| News for a place | click the map | tap the map | |
| News panel on/off | News button | News button | <kbd>N</kbd>, <kbd>Esc</kbd> closes |

Shortcuts never fire while you are typing in the search box.

## Run it

- **Locally:** `python3 -m http.server` in this folder, then open http://localhost:8000. It needs an internet connection for the tiles and the libraries (jsDelivr). Opening `index.html` straight from disk does not work, because ES modules and the model need HTTP.
- **On a phone:** use the GitHub Pages link. Location needs `https`.

## Deploy

**With hourly headlines (recommended):** the workflow `.github/workflows/pages.yml` publishes the site together with fresh `news/<cc>.json` files on every push to `main` and every hour.

1. Turn it on once: **Settings → Pages → Build and deployment → Source: GitHub Actions**. Until then the workflow runs but deploys nothing, and says so in its log.
2. Start it from **Actions → Deploy site with fresh news → Run workflow**, or wait for the next hourly run.

The workflow runs `node tools/build_news.mjs`, which reads Google News RSS for about 240 countries. Countries with an English Google News edition get its top stories; the rest get a last-day search for the country's name. A country whose fetch fails keeps the file already on the site, and the site deploys even if every fetch fails. Only `index.html`, `src/`, `assets/` and `news/` are published; the tests and tools stay in the repository.

**Without it:** **Settings → Pages → Deploy from a branch → `main` / root** still works. There is nothing to build, but the news panel then has only the live GDELT search.

**Seeing an update:** GitHub Pages lets browsers reuse files for 10 minutes, and a new page mixed with old scripts looks like nothing changed. So every script is loaded by version (`?v=…`), and the page checks for a newer version when it opens, when you come back to it, and every 10 minutes. If there is one, **New version ready. Tap to reload** appears. The version you are on is named at the bottom of **Places**. After editing anything in `src/` or `assets/`, run `node tools/stamp.mjs`; the workflow also does it.

## Project structure

```
index.html            page shell: top bar, map, panels; loads MapLibre (UMD) and src/main.js (ES module)
src/
  main.js             wiring: map, style + theme, globe/flat, view link, keyboard, ?debug hooks
  config.js           data: tile/geocoder URLs, places, per-theme colours/sky/light, the Starship's size and credit
  gl.js               one three.js renderer on the map's own WebGL context, shared by every 3D layer; adds layers, notices
                      when the browser resets the graphics
  photo/
    index.js          the photo view: ties the parts below together, eases terrain flat under towns
    photostyle.js     buildPhotoStyle(): satellite, terrain and night-light sources under OpenFreeMap's labels
    globe.js          the shaded Earth, handing over to satellite tiles at zoom 3.4–5
    city.js           textured streets: tile queue, kit textures, sun and shadow map, day/night light
    citygen.js        vector tile → buildings, roofs, roads, water, trees (pure; also run in Node for Blender)
    lifenet.js        roads and pavements as a network, side of the road by country, spots for animals (in the worker)
    lifesim.js        the simulation: traffic, people, animals, birds, airliners (pure; tested in Node)
    life.js, lifeshaders.js, models.js   draws them, sharing the streets' camera, sun and shadows
    flights.js        airliners over the globe
    worker.js, vt.js  background thread and vector-tile decoder
    groundmap.js      satellite picture → clean colours, sorted into canopy, grass, earth, paving (pure)
    landmarks.js      which landmarks there are, and how one is laid on the map's outline (pure; in the worker)
    monuments.js      draws them: glass, stone, floodlights
    streets.js        kerbs, side streets, zebra crossings: worked out from the road lines (pure; in the worker)
    cinema.js         the last step of the picture: shade in corners, beams of light, glow, motion blur, film colours
    clouds.js         computed clouds over the computed sky
    softshadow.js     shadows that soften with distance
    motes.js          dust in the sun, falling leaves
    raildata.js       the railway as numbers, and the made-up timetable (pure; tested in Node)
    rail.js           draws it: track, viaduct, stations, trains
    facades.js        walls and roofs close by, built from modelled parts (its unpack() also runs in Node)
    facadeshaders.js  GLSL for them: rooms behind glass, sun through openings, wear
    shaders.js        GLSL for walls, ground, water, trees
    lib/earcut.js     polygon triangulation (Mapbox, ISC)
  drive/              the driving simulator; loaded on the first drive, except these small modules themselves
    index.js          runs it: start and stop, the frame loop, hills, where to
    vehicles.js       what there is to drive, the car and two buses: sizes, weight, engine, tyres, where the driver sits (data only)
    chase.js          the camera: behind, high and wide, on the bonnet, in the driver's seat
    others.js         the other traffic, as the car meets it: crashes, room ahead, red lights, making way
    vec.js            small vector maths (pure)
    physics.js        the car, walls and crashes in Jolt Physics (pure; tested in Node)
    rough.js          humps and hollows off the road, with FastNoise Lite (pure; tested in Node)
    fx.js             sparks, smoke, dust and spray: plays the Effekseer effects
    streets.js        what lies under and around the car, and routes over the road network (pure; tested in Node)
    nav.js            the Recast navigation mesh and the self-driver (pure; tested in Node)
    followme.js       Follow me: your GPS matched to the streets, and where the car should be (pure; tested in Node)
    relief.js         elevation tiles → smooth ground heights (pure; runs in the worker)
    carview.js        the car or bus: materials, glass, lights, dials, shadow, tyre marks, smoke, the line to follow
    hud.js, sound.js  the driving screen and controls; the sound mixer
  flights/            live flights
    index.js          the button, the panel, choosing, Follow and Ride along
    pfd.js            the cockpit display
    feed.js           asks the relay for the area in view; waits longer when something is wrong
    traffic.js        reports a few seconds apart → smooth movement, trails, great circles (pure; tested in Node)
    names.js          aircraft types and airlines; route lookup
    layer.js          draws them on the globe, the flat map, the streets and the drive
  sun/                the real sun over the photo view
    index.js          the ☀ button and the panel
    clock.js          local time anywhere (pure; tested in Node)
    sky.js            sun, moon, their light and the colours of the sky (pure; tested in Node)
    rays.js           the walls of a town in a grid that rays can walk quickly (pure; tested in Node)
    tracer.js         the same walk on the graphics chip, gathering light round by round
    lib/tz.js         time zones by place (tz-lookup, CC0)
  real/               Google's 3D view, loaded when first opened
    index.js          the 3D button, the panel for the key, credits, places
    view.js           its own canvas, camera and controls (3DTilesRendererJS)
    google.js         sessions, credits and errors of the Map Tiles API (pure; tested in Node)
  mapstyle.js         buildStyle(): turns an OpenFreeMap style into this app's style (3D buildings, sky, projection,
                      accuracy circle) before the first frame, for the first load and every theme switch
  theme.js            Auto / Light / Dark: <html data-theme>, theme-color, the segmented control, system changes
  search.js           places panel, search box, Nominatim lookup (rate-limited, cached)
  news.js             live news: tap/near-me → place ladder (Nominatim reverse) → this site's country headlines
                      (news/<cc>.json) + GDELT live local search; limiter, cache, pause on failure, panel, hint
  speedo.js           mini speedometer: GPS speed or smoothed fix-to-fix speed, auto-ranging dial
  location.js         geolocation watch, follow mode, the dot, accuracy circle, status chip, ◎ button
  craft.js            the Starship: three.js custom 3D layer; globe placement, transition blend, size, heading, lighting
  fresh.js            "New version ready": compares this page's version with the published one
  util.js             helpers: map maths, fetching with a time limit and trying again, storage, request limiters
                      (Nominatim 1/s shared) (pure; tested in Node)
  style.css           light + dark tokens, layout, phone layout
assets/
  starship.glb, starship-far.glb   the Starship + Super Heavy model, in full and for afar (by Clarence365, CC BY 4.0)
  photo/              earth/ (NASA), kit/ (made in Blender and Material Maker), arch/ (parts of buildings and their materials), sky/, life/, landmarks/ and rail/ (made in Blender), street/ and the clouds in sky/ (computed)
  drive/              car.glb, bus.glb and bus2.glb (made in Blender), fx/ (made with Effekseer) and sound/ (made in Python)
  lib/effekseer/      the player of the effects, as its authors built it
relay/                flights.mjs, the live flights relay you run yourself, and how to
docs/                 Blender stills and screenshots
tests/
  run.py              headless offline test (Playwright + Chrome): 514 checks, screenshots to tests/shots/
  groups/             the checks, one file per topic
  harness.py          what they share: the local server, stand-ins for every outside service, measuring tools
  check.mjs           runs the checks that need no browser (242 of them, about a minute and a half)
  core_check.mjs      checks of the shared helpers in Node
  models_check.mjs    checks of the packed 3D models: true size, rough copies that keep the shape, file sizes
  photo_net.py        offline stand-ins for the satellite and elevation services
  citygen_check.mjs   checks of the city generator in Node
  rail_check.mjs      checks of the railway's numbers and its timetable in Node
  streets_check.mjs   checks of kerbs, crossings, roof edges, clouds and soft shadows in Node
  facades_check.mjs   checks of the parts: no holes, nothing inside out, walls that look outwards, rooms that fit the house
  landmarks_check.mjs, landmark_shapes.mjs   checks of the landmarks' size and place, on made-up outlines
  sun_check.mjs       checks of sun, moon, clock, light and rays in Node
  real_check.mjs      checks of the talk with Google in Node
  make_google.mjs     a stand-in for Google's service: a small made-up Earth with a town
  ground_check.mjs    checks of the sharp ground in Node
  make_satellite.mjs  draws the stand-in satellite pictures next to the real tiles (not real pictures)
  life_check.mjs      checks of the road network and the simulation in Node
  drive_check.mjs     checks of the car, the buses, routes, self-driver, hills and sounds in Node
  unity_check.mjs     the tools behind the Unity project and its example town, in Node
  follow_check.mjs    trips with a drifting GPS on real streets, followed by the simulated car, in Node
  play_gps.js         a stand-in GPS and someone to carry it, for the page
  flights_check.mjs   checks of the relay (with stand-in feeds), movement, routes and names in Node
  feed_stub.mjs       stand-in flight feeds for the real relay
  real-tiles/         6 real OpenStreetMap tiles of Utrecht, the Netherlands (© OpenStreetMap contributors, ODbL)
  osm_layers.py, make_real_tiles.mjs   make such tiles for any place from an OpenStreetMap extract
  make_tiles.mjs      synthetic OpenMapTiles-shaped vector tiles for the test (not real map data)
tools/
  blender/            scripts that made most of assets/photo, the car and the stills
  effects/            the driving effects, written with the core of Effekseer's editor (C#), and their pictures (Python)
  people/             how people move: clips sampled with ozz-animation (C++), put onto our figures (Python)
  materials/          Material Maker graphs of roofs and grounds, and the script that exports them
  models/             makes the 3D models light, with meshoptimizer
  sound/              the script that made the car's sounds
  sky/                computes the clouds (C) and packs them
  street/             computes the surfaces of roads and pavements
  rail/               Singapore's tracks from Overture Maps → assets/photo/rail/singapore.*
  unity/              makes towns, building parts and trees for the Unity project; its C# tests without Unity
  stamp.mjs           writes the version of src/ and assets/ into index.html
  build_news.mjs      hourly news snapshots: Google News RSS → news/<cc>.json + news/index.json (no dependencies)
  fetch_vendor.sh     local copies of MapLibre, three.js, Jolt, Recast and FastNoise Lite, and tile tools for the tests
unity/                a whole town as a project for the Unity game engine (its own README); not part of the site
.github/workflows/
  pages.yml           deploy to GitHub Pages with fresh news: on push to main and hourly
  checks.yml          on every pull request: lint, format, version stamp and the checks that need no browser or Unity
package.json          the tools for checking; the site itself needs no install
eslint.config.mjs, .prettierrc.json, ruff.toml   how the code is linted and formatted
```

Data and rendering are kept apart. `config.js` holds data only. `buildStyle()` is a pure function of (style, theme, projection, accuracy data). The location state lives in `location.js`, and the Starship reads it through getters, so a style swap rebuilds the map without losing state.

## Tests

```sh
npm install                         # ESLint and Prettier
npm run vendor                      # local copies of the libraries the page loads
npm run format                      # before a commit; Python: ruff format . && ruff check .
npm run lint                        # unused or undefined names, format, version stamp
npm run check                       # everything that needs no browser

pip install playwright pillow numpy && python -m playwright install chromium   # or set CHROME=/path/to/chrome
node tests/make_tiles.mjs
python3 tests/run.py                # or: map | fresh | theme | location | news | snap | speedo | photo | facades | life | drive | follow | buses | flights | mobile | faults | real | landmarks | sun
```

`npm run lint` and `npm run check` also run on GitHub for every pull request. The browser test takes about half an hour without a graphics card, so run it by hand before a release. Each group has its own browser, and one that breaks off counts as a failure without stopping the others.

The browser test is fully offline. It serves the CDN libraries from `vendor/` and answers OpenFreeMap requests with cut-down *Liberty*-shaped and *Dark*-shaped styles over synthetic tiles: two blocks of towers, at Marina Bay and at Starbase, and a few big water areas. Nominatim (search and reverse) and GDELT are mocked. It checks:

- **Map:** loading with no console errors; the first globe view; the 3D-layer swap and its position in both style shapes; that buildings render and `hide_3d` parts are skipped; the zoom hint; globe/flat switching (button and <kbd>G</kbd>, remembered); places; search (local, aliases, Nominatim worldwide, caching, failure); the view link; a style that fails to load.
- **Fresh:** the version stamp is current; every script, the style sheet and the worker load by version; the new-version button appears and reloads to the same view.
- **Theme:** Auto following a dark system; switching keeps the camera and projection; dark is darker; arrow keys on the radio group; an explicit choice beats the system and survives reload; Auto follows live system changes.
- **Location:** flying from the globe to you; the Starship loading and being drawn over the dot; the credit; true size vs enlarged; heading and engines after a 60 m walk; dragging pausing follow; re-centring; position kept out of the link and storage while following; surviving a dark-mode switch; drawn on the globe at ~100 px; hidden on the far side of the Earth; staying put relative to the dot through the globe→flat morph (≤ 6 px); stopping; the <kbd>L</kbd> key; the flat-rocket fallback; a refused permission.
- **News:**
  - The pure parts: place ladders from address shapes in Nominatim's documentation and forum posts ("City of Birmingham", Brooklyn → "New York City", Washington D.C.), query building, GDELT dates, plain-text rate limits, stray control characters, de-duplication.
  - Tapping the map: pin, reverse lookup at 3 decimals, starting rung by zoom, widening Marina Bay → Singapore, requests ≥ 5 s apart.
  - Safety and ordering: hostile headline markup kept as text, `javascript:` links and images dropped, new-tab links.
  - Controls: area chips, the English toggle (remembered), a double-click not fetching, only the latest waiting tap being sent.
  - Edge cases: city → country widening, open sea, space around the globe, a 429 retried, a failure with Try again, the 10-minute live re-check, <kbd>Esc</kbd>.
  - Near me: rounded to 2 decimals with the privacy note shown, a re-check after a 1.5 km move, and the News button going straight to near-you when location is on.
- **Headlines:**
  - Snapshots built by the real `tools/build_news.mjs` from RSS fixtures: entities, CDATA, " - Publisher" suffixes, http links and repeats.
  - At the Woodlands view: headlines within a second, the Woodlands ones on top, and Woodlands pinned to "Singapore", not "North Region".
  - GDELT failing like a CORS-blocked 429: a note instead of an error, one attempt, then a 10-minute pause, with ↻ retrying.
  - GDELT answering: live stories on top. A globe tap: top stories only.
  - A country with no headlines while GDELT is down: an error with Try again. Before anything is published: GDELT alone, with one 404 per session.
  - The hint, shown once.
- **Speedometer:** window speed and dial ranges; hidden until location is on; about 36 km/h for 15 m every 1.5 s; 0 when still; the device's own speed preferred; dims after 8 s without a fix; hidden again when location is off.
- **Photo view:**
  - The city generator on real tiles of Utrecht: valid geometry, real heights, no building drawn twice at tile borders, a cut building matching on both sides, the same result every time, 13 world cities mapped to their regions.
  - The globe with sea, land and clouds; switching and remembering the look; streets rising in Utrecht; night lights; news taps; 3D terrain and sky away from town; tiles freed on leaving.
  - The Starship on a mountain; textures missing; satellite pictures failing; the light version on a phone.
- **Life:**
  - The simulation on real roads of Utrecht: a minute with no jumps, cars in lane and on the right (and on the left where people drive there), one-way streets, flow and overlaps, pavements, tile borders, animals by region, 50 cities' side of the road, flight routes; steps as long as the way, pairs who talk only while they stand.
  - The movement file: whole turns, no foot below the street or sliding on it.
  - In the page: movers drawn and moving, the button and <kbd>M</kbd>, night, the drawn map without them, flights on the globe and the flat map, airliners closer in, reduced motion, missing models, the phone version.
- **Drive:**
  - Without a browser: the car at rest, 0–100, top speed, braking, grass, steering, reversing, walls, rays, crashes, slopes; heights from elevation tiles with damaged dots; roads, walls and routes on real tiles of Utrecht; the navigation mesh going round buildings; 2.2 km of self-driving through town without a touch; finding the way out of yards; traffic stopping and people stepping aside on their own legs; humps off the road and none on it; the effects complete, with all their pictures; pitch, loudness and seams of every sound.
  - In the page: nothing fetched early; a start on hilly ground with wheels and picture agreeing; keys, thumbs and the gauge; sound and mute; a route, self-driving and taking over; four views; night; the map restored after; a second drive; the physics missing; a crash with sparks on the map's canvas, gone again after a few seconds, and the drive without the effects library; the phone's controls clear of each other; the small map.
- **Follow me:**
  - Without a browser: 15 trips with a GPS that drifts, over real streets and with the real car physics: town rides with stops, a poor GPS without speed, a tunnel, walking, turning back, open ground, a train, a leap, a motorway, sitting still; positions that are vague or late; telling walking from riding.
  - In the page: nothing asked before the tap; starting where you are, also when that is elsewhere; the warning; staying behind you at your speed; stopping next to you; silence; taking the wheel; location refused; the link staying free of your position; the phone's layout.
- **Landmarks:** each model's height and size against the published figures; laid on outlines that are moved and turned; the plain block making way and coming back when a model is missing; walls that face outwards; six of them in the page, by day and the Eiffel Tower by night. The outlines are made up.
- **Sun:** sun and moon against published moments of 2026 and a book's examples; clocks through summer time; smooth light from noon to night; 1,500 rays against a slow search through every wall; in the page, the graphics chip's shadows against the plain calculation (1,151 of 1,154 points agree, within one dot); the panel, the globe, the phone.
- **Real 3D:** against a stand-in, not Google: the panel for the key, a refused key, the same place and direction as the map, one session however often it is opened, credits, controls, forgetting the key, the phone's layout.
- **Flights:**
  - Without a browser: the relay passing on, trimming and marking reports; sharing one answer; spacing its questions; leaving a feed alone when told to; keys going only to their own feed; stale answers; who may use it and how often; an aircraft moving without jumps, through turns, over the date line and the pole; routes and wrong routes; names; the reader slowing down and recovering.
  - In the page: off until the button is tapped, then on through the site's own relay, credited on the map; the setup when there is none; good and bad addresses; an aircraft drawn where the feed says; the card; no news opened by the tap; hostile names kept as text; search; Follow; Ride along and back; the cockpit display against what the feed says, on a computer and a phone; a change of look and theme; the relay going away; the phone's sheet and ride; in front of the roofs over 3D streets; the real relay in its own process, also with its first feed refusing.
- **Buses:**
  - Without a browser: standing at their height, 0–50, braking, full lock at any speed without tipping over, holding and climbing a hill of 12 in 100; being put down where there is room; 2.3 and 1.7 km of self-driving; a town ride and a walk with Follow me.
  - In the page: the choice, with the car's colours; each file fetched only when chosen; the driver's seat, with the wheel and the needles moving; Follow me from there; changing on the way; a bus that cannot be fetched; the phone's layout, upright and on its side.
- **Mobile (390 × 844, dark):** the top bar fits; the globe fits; the Starship on tap; the places panel; the scale bar not covered; news as a bottom sheet with its chips intact; the speedometer clear of the chip, the buttons and the sheet.
- **Faults:** the connection dropping while the 3D parts load, and coming back; the browser resetting the graphics; the street builder not arriving; a drive that cannot fetch its parts, then can; a search that never answers, or answers late; a refused location in Near me; one panel at a time on a phone.

## Known limitations

- **Live tiles were not loaded during development.** The build sandbox could not reach `tiles.openfreemap.org`, so every check above ran on the synthetic fixture. The fixture styles mirror the real ones' structure (checked against the live *Dark* style JSON: vector source `openmaptiles`, a 2D `building` layer and no 3D layer of its own). Real-world colours, labels and the shaded-relief layer of the *Dark* style should still be looked over on the live site. The same goes for the photo view: EOX, NASA GIBS and the elevation tiles were out of reach, so it was tested with stand-in pictures cut from the NASA textures and with real OpenStreetMap tiles of Utrecht. It was drawn by a software renderer, so speed on real phones is untested too.
- **MapLibre is pinned to 5.24.2**, on purpose, and its two files are loaded with fingerprints (`integrity`), so the browser refuses a changed file. MapLibre 6 (6.23.1 at the time of writing) is ESM-only with a separate worker and drops `map.transform`, which the 3D layers use. Moving to it is a project of its own, and so is moving three.js on from r160.
- **Driving was tested without a graphics chip.** Physics, effects, routes and pictures were checked frame by frame in a headless browser. How smooth it is on a real phone, how it runs on live elevation and satellite tiles, how the sounds feel by ear and how the humps off the road feel in the hand were not. A device that falls below about 30 frames a second gets fewer pixels while you drive.
- **The buses** were driven through the same streets by the self-driver and by Follow me, in the tests only. On five trips of 12.5 km each of them brushed a wall twice, at walking pace, in one tight bend. On narrow old streets they will touch more often, and then Follow me puts them down further on.
- **Follow me was tested with made-up positions only,** never by someone walking or riding with a phone. In the tests it stayed on the right road for 95 to 100% of a town trip with ordinary GPS, and about 79% with poor GPS that reports no speed. Tall buildings, bridges over other roads and car parks will be harder. A browser stops sending positions when the phone is locked or shows another app; the car catches up when you come back.
- **Live flights met the real feed only briefly.** The relay answered with real aircraft from adsb.fi on 30 December 2026, from a Supabase function in Singapore and in the US. The app itself was only tested with stand-in answers. adsb.lol and FlyItalyADSB were never tried. The relay's own address (`/`) shows what each feed last said.
- The Starship placement on the globe uses `map.transform.getMatrixForModel()`, `isLocationOccluded()` and `map.style.projection.transitionState`. These are the calls MapLibre's own globe + three.js example uses, but they are not formally public. `craft.js` falls back to flat-map placement if a future version drops them.
- In globe projection, MapLibre 5's `queryRenderedFeatures()` does not return 3D buildings, even when zoomed in. Nothing in the app needs it today. A future "tap a building" feature would need it, so the test queries buildings on the flat map.
- Direction of travel comes from GPS (course or successive fixes), not the phone's compass, so it updates only while you move.
- Building heights are only as good as OpenStreetMap's tags. Untagged buildings get a default height.
- **Real 3D was never tried with Google itself,** only with a stand-in shaped from Google's documentation: that needs a key, and the sandbox cannot reach Google. How fast it is on a phone is untested too.
- **Ray tracing was tested without a graphics chip,** where one round takes a second or two. How fast and how warm a real phone gets is untested.
- **The film look, the railway and the new streets were drawn by a software renderer only.** There the picture takes about 40% longer than before. On a real graphics card and on a phone neither speed nor colours were seen.
- **The landmarks were never seen on the real map.** Their fit was checked on made-up outlines, so look them over on the live site.
- **News sources are not live-tested here either.** The sandbox could not reach Google News, GDELT or Nominatim, so the news tests run on fixtures and mocks shaped from their documented formats. Whether Google News answers GitHub's servers is only proven by the first workflow run; if it does not, the site still deploys and the panel falls back to GDELT.
- **GDELT's free endpoint often refuses phones.** It allows one request every 5 seconds per network, and its 429 answer carries no CORS header, so a browser only sees a failure. Mobile networks share IP addresses, so this happens often. That is why the published headlines come first.
- **Headlines are up to about an hour old,** or older when GitHub delays a scheduled run, and the panel shows each file's age. Google News links go through news.google.com to the publisher.
- **News matching is by name**, so its quality varies. Big places work best. A small neighbourhood often has no live stories of its own, a name shared with something else can still slip through, and areas OpenStreetMap names only in a non-Latin script are skipped.
- **Speed from positions lags by a few seconds**, because it averages over ~8 s. Phones that report their own GPS speed show it directly.

## Credits and licences

> Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). Tiles and styles by [OpenFreeMap](https://openfreemap.org) in the [OpenMapTiles](https://openmaptiles.org) schema. Search and place names by [Nominatim](https://nominatim.org). The attribution is shown on the map.
>
> Headlines: [Google News](https://news.google.com/) RSS, refreshed hourly for this personal, non-commercial project. Live local search: [The GDELT Project](https://www.gdeltproject.org/) (DOC 2.0 API). Both are credited in the news panel. Headlines and articles belong to their publishers; the panel shows titles and links only.
>
> Live flights: positions from [adsb.fi](https://adsb.fi) (personal, non-commercial use), [adsb.lol](https://adsb.lol) ([ODbL](https://opendatacommons.org/licenses/odbl/)) or [FlyItalyADSB](https://flyitalyadsb.com) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), whichever answers the relay; the map and the panel name it. Routes: [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) as served by adsb.lol, and [adsbdb](https://www.adsbdb.com).
>
> Railway: tracks and stations of the North South and East West lines from [Overture Maps](https://overturemaps.org) (release 2026-12-16.0), © OpenStreetMap contributors, Overture Maps Foundation, [ODbL](https://opendatacommons.org/licenses/odbl/). The trains are a fan's likeness of three collector's models; the names and marks on them and on the signs belong to their owners, and this project is not affiliated with or endorsed by them.
>
> Starship model: ["SpaceX Starship Block 3"](https://sketchfab.com/3d-models/spacex-starship-block-3-6f6c6f88a3eb4b4d822fdca66733fbb2) by [Clarence365](https://sketchfab.com/clarence365), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the logo decal was removed, and the meshes were merged and simplified from 913k to 74k triangles (and 15k in the copy for afar) with glTF-Transform and meshoptimizer. `assets/starship.glb` and `assets/starship-far.glb` are shared under the same licence. The model is a fan-made depiction; SpaceX, Starship and Super Heavy are SpaceX's names, and this project is not affiliated with or endorsed by SpaceX.
>
> Photo view: [Sentinel-2 cloudless](https://s2maps.eu) by [EOX IT Services GmbH](https://eox.at) (contains modified Copernicus Sentinel data 2024), licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), so **this map is for non-commercial use**; for anything else, take a licence from EOX or change `PHOTO.satellite` in `src/photo/photostyle.js`. Blue Marble and city lights from [NASA GIBS](https://www.earthdata.nasa.gov/gibs), part of NASA's Earth Science Data and Information System (ESDIS). Elevation: [Tilezen terrain tiles](https://registry.opendata.aws/terrain-tiles/) on AWS Open Data ([sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Globe pictures: NASA Visible Earth and NASA SVS ([Blue Marble](https://visibleearth.nasa.gov/images/57730/the-blue-marble-land-surface-ocean-color-and-sea-ice/82679l), [topography](https://visibleearth.nasa.gov/images/73934/topography/84331l), [clouds](https://visibleearth.nasa.gov/images/57747/blue-marble-clouds/57749l), [city lights](https://visibleearth.nasa.gov/images/55167/earths-city-lights/55169l), [ocean](https://svs.gsfc.nasa.gov/3487)), collected in [franky-adl/threejs-earth](https://github.com/franky-adl/threejs-earth). The Utrecht test tiles come from an OpenStreetMap extract in the test data of [Valhalla](https://github.com/valhalla/valhalla). Polygon triangulation: [earcut](https://github.com/mapbox/earcut) (ISC). The `kit/` and `sky/` textures and the `life/` and `landmarks/` models were made for this project in Blender.
>
> [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) (BSD-3-Clause) and [three.js](https://github.com/mrdoob/three.js) (MIT) load from jsDelivr. So do, for driving only, [Jolt Physics](https://github.com/jrouwe/JoltPhysics) (MIT, through [JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js) 1.1.2), [FastNoise Lite](https://github.com/Auburn/FastNoiseLite) 1.1.1 (MIT) and [Recast Navigation](https://github.com/recastnavigation/recastnavigation) (Zlib, through [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js) 0.44.0, MIT). The ground while driving follows the method of [Terrain3D](https://github.com/TokisanGames/Terrain3D) (MIT); none of its code is used. The car, the buses and their sounds were made for this project. The buses are a fan's likeness of two model buses; the names and marks on them belong to their owners, and this project is not affiliated with or endorsed by them. [Effekseer](https://github.com/effekseer/Effekseer) (MIT) is kept in `assets/lib/effekseer` with its licence; the effects were made for this project. How people move: clips from the [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) by Quaternius (CC0), sampled with [ozz-animation](https://github.com/guillaumeblanc/ozz-animation) (MIT), which is not part of the site. Time zones: [tz-lookup](https://github.com/photostructure/tz-lookup) 11.8.0 (CC0). For Real 3D only, [3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) (Apache-2.0) 0.3.46.
>
> Real 3D: Photorealistic 3D Tiles by Google, credited in that view, under Google's [terms](https://cloud.google.com/maps-platform/terms). Used with your own key.

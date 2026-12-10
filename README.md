# World 3D

A 3D globe of the whole world built from OpenStreetMap. Buildings rise to their real heights when you zoom in. It has dark and light mode, and it can track your live location with the **Starship + Super Heavy** 3D pin from [jardani1x/sembawang](https://github.com/jardani1x/sembawang).

It is a static site with no build step and no API keys. It uses [MapLibre GL JS](https://maplibre.org) 5.24.1 in globe projection, vector tiles from [OpenFreeMap](https://openfreemap.org), and [three.js](https://threejs.org) r160 for the pin.

**Live (once GitHub Pages is on, see [Deploy](#deploy)):** https://jardani1x.github.io/world/

## Features

- **Globe:** the first visit opens on the whole Earth, sized to your screen, with an atmosphere halo. Zooming in morphs the globe smoothly into a flat map, at about zoom 11–12. The **Globe** button (or <kbd>G</kbd>) switches to a flat Web Mercator map and back, and the choice is remembered.
- **3D buildings everywhere:** every building OpenStreetMap knows about is extruded to its height from zoom 13. Buildings grow out of the ground between z13 and z14, and their colour deepens with height. A hint asks you to zoom in when you are close but not close enough.
- **Dark and light mode:** **Auto | Light | Dark** in the top bar. Auto follows your system setting live, and an explicit choice overrides it and is remembered. The theme switches the map style (OpenFreeMap *Liberty* for light, *Dark* for dark), the building colours, sky, atmosphere and light, the Starship's lighting, the page and its controls, and the browser's `theme-color`. The camera, projection, location tracking and Starship all carry across a switch. The page picks the theme before its first paint, so dark mode never flashes white.
- **Places and search:** **Places** lists 16 spots to fly to: the whole world, Sembawang Brook, Marina Bay, Starbase and LC-39A, plus skylines in New York, Chicago, San Francisco, London, Paris, Dubai, Kuala Lumpur, Hong Kong, Shanghai, Tokyo and Sydney. The search box filters that list as you type, matching aliases too (for example, "spacex" finds Starbase and LC-39A). **Search OpenStreetMap for "…"** then looks up any address or place worldwide with [Nominatim](https://nominatim.org). It runs only when you ask, at most once a second, and caches answers, as Nominatim's usage policy requires.
- **Live location with the Starship pin:** the ◎ button under the zoom buttons, or <kbd>L</kbd>.
  - The browser asks for permission. The map then flies from wherever you are, even the whole globe, down to you at street level and follows you.
  - You are a blue dot, with a pale circle for the GPS accuracy. Above you flies the Starship + Super Heavy stack, tethered to the dot by a thin blue line.
  - **Nose first:** it flies level, 120 m up, with its nose the way you are going. It fires its engines while you move and keeps its last direction when you stop. Before you first move it is side-on, with its nose to the right of the screen. The direction comes from the device's GPS course, or else from the bearing between fixes.
  - **Size:** it is drawn at its real length (124 m) unless that would be shorter than about 100 px on screen. Then it is enlarged, and the status line says by how much (for example, "Starship ×14,000 size" on the globe).
  - **On the globe:** it stays over you all the way out to the whole-Earth view, and through the globe-to-flat morph. It is hidden while you are on the far side of the Earth. Taller buildings in front of it hide it.
  - **Loading:** three.js and the model (1.2 MB) load only when you first turn location on. If the model can't load, a flat cartoon rocket stands in.
  - **Follow:** dragging the map, or picking a place, pauses following (the dot keeps moving), and ◎ re-centres. Tap ◎ while following to stop.
- **View link:** the address bar keeps the view as `#view=zoom/lat/lon/bearing/pitch`, so a link opens the same view, and the page reopens where you left it.
- **Phones:** touch gestures work, the top bar collapses to icons, and the controls are larger.

### Your location stays on your device

The position is used only in your browser. It is not sent anywhere. While the map follows you, it is kept out of the `#view` link and the saved view. (If you stop following and then save or share a view centred on yourself, that view is yours to share.) Location needs an `https` page or `localhost`.

## Controls

| Action | Mouse | Touch | Key |
|---|---|---|---|
| Move | drag | one-finger drag | arrow keys (map focused) |
| Rotate and tilt | right-drag, or <kbd>Ctrl</kbd> + drag | two-finger drag | <kbd>Shift</kbd> + arrows |
| Zoom | wheel | pinch | <kbd>+</kbd> / <kbd>−</kbd> |
| Face north, flatten | compass button | compass button | |
| Search | | | <kbd>/</kbd> |
| My location on/off | ◎ | ◎ | <kbd>L</kbd> |
| Globe / flat map | Globe button | Globe button | <kbd>G</kbd> |

Shortcuts never fire while you are typing in the search box.

## Run it

- **Locally:** `python3 -m http.server` in this folder, then open http://localhost:8000. It needs an internet connection for the tiles and the libraries (jsDelivr). Opening `index.html` straight from disk does not work, because ES modules and the model need HTTP.
- **On a phone:** use the GitHub Pages link. Location needs `https`.

## Deploy

GitHub Pages: **Settings → Pages → Deploy from a branch → `main` / root**. The site then appears at `https://jardani1x.github.io/world/` within a few minutes. There is nothing to build.

## Project structure

```
index.html            page shell: top bar, map, panels; loads MapLibre (UMD) and src/main.js (ES module)
src/
  main.js             wiring: map, style + theme, globe/flat, view link, keyboard, ?debug hooks
  config.js           data: tile/geocoder URLs, places, per-theme colours/sky/light, the Starship's size and credit
  mapstyle.js         buildStyle(): turns an OpenFreeMap style into this app's style (3D buildings, sky, projection,
                      accuracy circle) before the first frame, for the first load and every theme switch
  theme.js            Auto / Light / Dark: <html data-theme>, theme-color, the segmented control, system changes
  search.js           places panel, search box, Nominatim lookup (rate-limited, cached)
  location.js         geolocation watch, follow mode, the dot, accuracy circle, status chip, ◎ button
  craft.js            the Starship: three.js custom 3D layer; globe placement, transition blend, size, heading, lighting
  util.js             helpers: geodesy, formatting, storage
  style.css           light + dark tokens, layout, phone layout
assets/
  starship-block3.glb the Starship + Super Heavy model (from jardani1x/sembawang, CC BY 4.0)
tests/
  run.py              headless offline test (Playwright + Chrome): 62 checks, screenshots to tests/shots/
  make_tiles.mjs      synthetic OpenMapTiles-shaped vector tiles for the test (not real map data)
tools/
  fetch_vendor.sh     local MapLibre + three.js copies and tile tools for the tests
```

Data and rendering are kept apart. `config.js` holds data only. `buildStyle()` is a pure function of (style, theme, projection, accuracy data). The location state lives in `location.js`, and the Starship reads it through getters, so a style swap rebuilds the map without losing state.

## Tests

```sh
pip install playwright pillow && python -m playwright install chromium   # or set CHROME=/path/to/chrome
sh tools/fetch_vendor.sh
node tests/make_tiles.mjs
python3 tests/run.py                # or: map | theme | location | mobile
```

The test is fully offline. It serves the CDN libraries from `vendor/` and answers OpenFreeMap requests with cut-down *Liberty*-shaped and *Dark*-shaped styles over synthetic tiles: two blocks of towers, at Sembawang and at Starbase, and a few big water areas. Nominatim is mocked. It checks:

- **Map:** loading with no console errors; the first globe view; the 3D-layer swap and its position in both style shapes; that buildings render and `hide_3d` parts are skipped; the zoom hint; globe/flat switching (button and <kbd>G</kbd>, remembered); places; search (local, aliases, Nominatim worldwide, caching, failure); the view link; a style that fails to load.
- **Theme:** Auto following a dark system; switching keeps the camera and projection; dark is darker; arrow keys on the radio group; an explicit choice beats the system and survives reload; Auto follows live system changes.
- **Location:** flying from the globe to you; the Starship loading and being drawn over the dot; the credit; true size vs enlarged; heading and engines after a 60 m walk; dragging pausing follow; re-centring; position kept out of the link and storage while following; surviving a dark-mode switch; drawn on the globe at ~100 px; hidden on the far side of the Earth; staying put relative to the dot through the globe→flat morph (≤ 6 px); stopping; the <kbd>L</kbd> key; the flat-rocket fallback; a refused permission.
- **Mobile (390 × 844, dark):** the top bar fits; the globe fits; the Starship on tap; the places panel; the scale bar not covered.

## Known limitations

- **Live tiles were not loaded during development.** The build sandbox could not reach `tiles.openfreemap.org`, so every check above ran on the synthetic fixture. The fixture styles mirror the real ones' structure (checked against the live *Dark* style JSON: vector source `openmaptiles`, a 2D `building` layer and no 3D layer of its own). Real-world colours, labels and the shaded-relief layer of the *Dark* style should still be looked over on the live site.
- **MapLibre is pinned to 5.24.1**, the same as `sembawang`. MapLibre 6 (6.21.0 at the time of writing) is ESM-only with a separate worker, and moving to it needs its own testing.
- The Starship placement on the globe uses `map.transform.getMatrixForModel()`, `isLocationOccluded()` and `map.style.projection.transitionState`. These are the calls MapLibre's own globe + three.js example uses, but they are not formally public. `craft.js` falls back to flat-map placement if a future version drops them.
- In globe projection, MapLibre 5.24.1's `queryRenderedFeatures()` does not return 3D buildings, even when zoomed in. Nothing in the app needs it today. A future "tap a building" feature would need it, so the test queries buildings on the flat map.
- Direction of travel comes from GPS (course or successive fixes), not the phone's compass, so it updates only while you move.
- Building heights are only as good as OpenStreetMap's tags. Untagged buildings get a default height.

## Credits and licences

> Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). Tiles and styles by [OpenFreeMap](https://openfreemap.org) in the [OpenMapTiles](https://openmaptiles.org) schema. Search by [Nominatim](https://nominatim.org). The attribution is shown on the map.
>
> Starship model: ["SpaceX Starship Block 3"](https://sketchfab.com/3d-models/spacex-starship-block-3-6f6c6f88a3eb4b4d822fdca66733fbb2) by [Clarence365](https://sketchfab.com/clarence365), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the logo decal was removed, and the meshes were merged and simplified from 913k to 124k triangles (8.0 MB → 1.2 MB) in jardani1x/sembawang with its `tools/slim_model.mjs`. `assets/starship-block3.glb` is shared under the same licence. The model is a fan-made depiction; SpaceX, Starship and Super Heavy are SpaceX's names, and this project is not affiliated with or endorsed by SpaceX.
>
> [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) (BSD-3-Clause) and [three.js](https://github.com/mrdoob/three.js) (MIT) load from jsDelivr.

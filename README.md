# World 3D

A 3D globe of the whole world built from OpenStreetMap. Buildings rise to their real heights when you zoom in. It has dark and light mode, it can track your live location with the **Starship + Super Heavy** 3D pin from [jardani1x/sembawang](https://github.com/jardani1x/sembawang), and it shows **live news** for where you are or wherever you tap.

It is a static site with no build step and no API keys. It uses [MapLibre GL JS](https://maplibre.org) 5.24.1 in globe projection, vector tiles from [OpenFreeMap](https://openfreemap.org), [three.js](https://threejs.org) r160 for the pin, and the [GDELT Project](https://www.gdeltproject.org/)'s news index for headlines.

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
- **Live news, where you are or wherever you tap:**
  - **Tap or click anywhere on the map** and a news panel opens with the newest stories about that place, with an orange pin where you tapped. (On a phone it is a sheet over the lower half of the map.) The **News** button (or <kbd>N</kbd>) opens it too: with location on it shows news near you, otherwise it invites a tap or **◎ Near me**.
  - **Which place:** OpenStreetMap's reverse geocoder names the spot as a ladder of areas, from the neighbourhood up to the country (for example Sembawang → Singapore, or Brooklyn → New York City → United States). Where you start depends on the zoom. A tap on the globe gets the country's news, a tap on a city view gets the city's, and a tap on a street gets the neighbourhood's.
  - **Widening:** under 5 stories for a place, and it adds the next area up, listing each under its own heading. Chips name the areas, and tapping one shows that area alone.
  - **The stories:** the newest stories from the last 7 days that mention the place, newest first, each with its source, the source's country and how long ago it was seen. A neighbourhood is searched together with its area (`"Brooklyn" "New York"`), so a namesake elsewhere is less likely to match. **English-language sources only** is on by default; untick it for every language GDELT translates (65), and the choice is remembered.
  - **Live:** the open panel re-checks every 10 minutes (GDELT updates every 15), and ↻ checks now. **◎ Near me** follows you: after you move about 1 km it looks again, at most every 2 minutes.
  - **Links:** headlines open the publisher's page in a new tab. Headlines are always shown as plain text, and only `http(s)` links are kept.
  - **Being polite to free services:** GDELT allows one request every 5 seconds. Requests wait their turn, only the newest waiting request is sent, a "too many requests" answer gets one retry, slow answers time out after 25 s, and results are cached for 5 minutes. Place lookups share search's one-a-second Nominatim limit. A double-click to zoom does not also fetch news, and taps on the sky or on space around the globe do nothing.
- **View link:** the address bar keeps the view as `#view=zoom/lat/lon/bearing/pitch`, so a link opens the same view, and the page reopens where you left it.
- **Phones:** touch gestures work, the top bar collapses to icons, and the controls are larger.

### Your location stays on your device, except for news near you

Live location, the dot and the Starship use your position only in your browser. While the map follows you, it is kept out of the `#view` link and the saved view. (If you stop following and then save or share a view centred on yourself, that view is yours to share.) Location needs an `https` page or `localhost`.

**News near you** is the one exception. It needs the place's name, so it sends your position, rounded to 2 decimal places (about 1 km), to OpenStreetMap Nominatim, and then that place name to GDELT. It does this only when you ask for news near you, and the panel says so while it is showing. A point you tap on the map is sent the same way, at 3 decimals, but that is a place you picked, not your location.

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
| News for a place | click the map | tap the map | |
| News panel on/off | News button | News button | <kbd>N</kbd>, <kbd>Esc</kbd> closes |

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
  news.js             live news: tap/near-me → place ladder (Nominatim reverse) → GDELT headlines; limiter, cache, panel
  location.js         geolocation watch, follow mode, the dot, accuracy circle, status chip, ◎ button
  craft.js            the Starship: three.js custom 3D layer; globe placement, transition blend, size, heading, lighting
  util.js             helpers: geodesy, formatting, storage, request limiters (Nominatim 1/s shared)
  style.css           light + dark tokens, layout, phone layout
assets/
  starship-block3.glb the Starship + Super Heavy model (from jardani1x/sembawang, CC BY 4.0)
tests/
  run.py              headless offline test (Playwright + Chrome): 94 checks, screenshots to tests/shots/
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
python3 tests/run.py                # or: map | theme | location | news | mobile
```

The test is fully offline. It serves the CDN libraries from `vendor/` and answers OpenFreeMap requests with cut-down *Liberty*-shaped and *Dark*-shaped styles over synthetic tiles: two blocks of towers, at Sembawang and at Starbase, and a few big water areas. Nominatim (search and reverse) and GDELT are mocked. It checks:

- **Map:** loading with no console errors; the first globe view; the 3D-layer swap and its position in both style shapes; that buildings render and `hide_3d` parts are skipped; the zoom hint; globe/flat switching (button and <kbd>G</kbd>, remembered); places; search (local, aliases, Nominatim worldwide, caching, failure); the view link; a style that fails to load.
- **Theme:** Auto following a dark system; switching keeps the camera and projection; dark is darker; arrow keys on the radio group; an explicit choice beats the system and survives reload; Auto follows live system changes.
- **Location:** flying from the globe to you; the Starship loading and being drawn over the dot; the credit; true size vs enlarged; heading and engines after a 60 m walk; dragging pausing follow; re-centring; position kept out of the link and storage while following; surviving a dark-mode switch; drawn on the globe at ~100 px; hidden on the far side of the Earth; staying put relative to the dot through the globe→flat morph (≤ 6 px); stopping; the <kbd>L</kbd> key; the flat-rocket fallback; a refused permission.
- **News:**
  - The pure parts: place ladders from address shapes in Nominatim's documentation and forum posts ("City of Birmingham", Brooklyn → "New York City", Washington D.C.), query building, GDELT dates, plain-text rate limits, stray control characters, de-duplication.
  - Tapping the map: pin, reverse lookup at 3 decimals, starting rung by zoom, widening Sembawang → Singapore, requests ≥ 5 s apart.
  - Safety and ordering: hostile headline markup kept as text, `javascript:` links and images dropped, new-tab links.
  - Controls: area chips, the English toggle (remembered), a double-click not fetching, only the latest waiting tap being sent.
  - Edge cases: city → country widening, open sea, space around the globe, a 429 retried, a failure with Try again, the 10-minute live re-check, <kbd>Esc</kbd>.
  - Near me: rounded to 2 decimals with the privacy note shown, a re-check after a 1.5 km move, and the News button going straight to near-you when location is on.
- **Mobile (390 × 844, dark):** the top bar fits; the globe fits; the Starship on tap; the places panel; the scale bar not covered; news as a bottom sheet with its chips intact.

## Known limitations

- **Live tiles were not loaded during development.** The build sandbox could not reach `tiles.openfreemap.org`, so every check above ran on the synthetic fixture. The fixture styles mirror the real ones' structure (checked against the live *Dark* style JSON: vector source `openmaptiles`, a 2D `building` layer and no 3D layer of its own). Real-world colours, labels and the shaded-relief layer of the *Dark* style should still be looked over on the live site.
- **MapLibre is pinned to 5.24.1**, the same as `sembawang`. MapLibre 6 (6.21.0 at the time of writing) is ESM-only with a separate worker, and moving to it needs its own testing.
- The Starship placement on the globe uses `map.transform.getMatrixForModel()`, `isLocationOccluded()` and `map.style.projection.transitionState`. These are the calls MapLibre's own globe + three.js example uses, but they are not formally public. `craft.js` falls back to flat-map placement if a future version drops them.
- In globe projection, MapLibre 5.24.1's `queryRenderedFeatures()` does not return 3D buildings, even when zoomed in. Nothing in the app needs it today. A future "tap a building" feature would need it, so the test queries buildings on the flat map.
- Direction of travel comes from GPS (course or successive fixes), not the phone's compass, so it updates only while you move.
- Building heights are only as good as OpenStreetMap's tags. Untagged buildings get a default height.
- **News sources are not live-tested here either.** The sandbox could not reach GDELT or Nominatim, so the news tests run on mocked answers shaped from their documentation. GDELT documents a CORS `*` header on all its output, which is what lets the page call it directly, but no browser here has observed that header.
- **GDELT's free endpoint is often busy.** Others report it answering 429 to a first request, and taking over 20 s at busy times. The panel retries once and then offers Try again. "Seen 5 min ago" is when GDELT indexed the story, which is usually soon after publication but not the publisher's own timestamp.
- **News matching is by name**, so its quality varies. Big places work best. A small neighbourhood often has few stories (hence the widening), a name shared with something else can still slip through, and areas OpenStreetMap names only in a non-Latin script are skipped, because GDELT matches English (or translated) text.

## Credits and licences

> Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL](https://opendatacommons.org/licenses/odbl/). Tiles and styles by [OpenFreeMap](https://openfreemap.org) in the [OpenMapTiles](https://openmaptiles.org) schema. Search and place names by [Nominatim](https://nominatim.org). The attribution is shown on the map.
>
> News index: [The GDELT Project](https://www.gdeltproject.org/) (DOC 2.0 API), credited in the news panel. Headlines and articles belong to their publishers; the panel shows titles and links only.
>
> Starship model: ["SpaceX Starship Block 3"](https://sketchfab.com/3d-models/spacex-starship-block-3-6f6c6f88a3eb4b4d822fdca66733fbb2) by [Clarence365](https://sketchfab.com/clarence365), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the logo decal was removed, and the meshes were merged and simplified from 913k to 124k triangles (8.0 MB → 1.2 MB) in jardani1x/sembawang with its `tools/slim_model.mjs`. `assets/starship-block3.glb` is shared under the same licence. The model is a fan-made depiction; SpaceX, Starship and Super Heavy are SpaceX's names, and this project is not affiliated with or endorsed by SpaceX.
>
> [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) (BSD-3-Clause) and [three.js](https://github.com/mrdoob/three.js) (MIT) load from jsDelivr.

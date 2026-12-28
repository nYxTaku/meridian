# Meridian

A browser-based sailing experience on a 3D model of the real Earth. Pick a real port, pick a ship, then follow a calculated sea route or sail freely.

Experience Design open brief project.

**Live demo:** https://nyxtaku.github.io/meridian/ (prototype 07)
Earlier versions: [prototype 06](https://nyxtaku.github.io/meridian/p06/) · [prototype 05](https://nyxtaku.github.io/meridian/p05/) · [prototype 04](https://nyxtaku.github.io/meridian/p04/) · [prototype 03](https://nyxtaku.github.io/meridian/p03/) · [prototype 02](https://nyxtaku.github.io/meridian/p02/)

## Prototype 07: clouds and weather (current)

- **Weather that changes as you sail:** clear, cloudy, rain and storm. On **Auto** it moves one step at a time (never straight from clear to storm), each stage lasting 10–15 minutes; pick a preset on the title screen or in the menu to hold it
- **Gradual changes:** sea, sky, light, clouds and rain all blend into the next stage over about a minute
- **Clouds:** a cloud layer that thickens from high wisps to low storm cloud, drifts with the wind, and takes its colour from the sun or moon, so sunsets and moonlit nights look different in every weather
- **Overcast light:** the sky greys, sunlight dims, the sea turns grey-green and reflects less, and the fog closes in (about 3–5 km visibility in a storm)
- **Waves follow the wind:** height, extra chop, foam and wind direction change with the weather; waves running downwind grow stronger
- **Rain:** streaks that fall with the wind around the camera, denser and more slanted in a storm
- **Lightning** at the storm peak: a flicker that lights the clouds and sea, and a bolt in the distance
- **HUD:** the banner shows the weather and Beaufort force (its rim turns magenta in a gale); a short notice appears about 3 minutes before Auto changes the weather, and a gale warning when a storm arrives. Navigation lights also come on in rain and storms
- **Performance:** clouds are one shader layer (one draw call); rain is drawn on the GPU, only near the camera. Quality steps between Low, Medium and High on its own if frames slow down (shown in the F read-out); in thick weather the far terrain loads at lower detail because it is fogged anyway
- **Designed in Figma first:** see the page *v4 · P07 Weather (concept)*

## Previous versions

### Prototype 06: sky and day/night

- **Sun follows the clock:** real sun path for Piraeus (rises around 06:20, sets around 19:40) on the 30-minute day
- **Sky:** colours blend smoothly from night to dawn, day, golden hour, sunset and blue hour, with a warm band on the horizon, the sun disc, and at night the moon and twinkling stars
- **Light follows the sky:** sunlight and moonlight, sky light, fog, sea colour and reflections (sun glint by day, a moon path on the water at night)
- **Night lights:** red/green side lights and white masthead/stern lights come on after dusk (L or the lights button overrides)
- **Night UI:** HUD and paper panels fade to their night colours at dusk and back at dawn; the chart dims
- **Time-of-day picker** (title and menu) now changes the scene: dawn, noon, dusk, night, or the live time in Piraeus

### Prototype 05: chart and bridge UI

- **Two styles:** paper nautical chart for the title, ship select, About and the full map; dark brass instruments for the HUD while sailing. Designed in Figma first (Final UI page)
- **Title:** chart title block with the menu, ship card with **time of day** (dawn, noon, dusk, night, live Piraeus time) and **weather** (auto, clear, cloudy, rain, storm), loading shown as a course line out of Piraeus
- **HUD:**
  - clock banner with a heading plaque, weather and wind
  - throttle lever with five notches and a ship's wheel that turns with the rudder (both draggable on touch)
  - speed plate with a time badge
  - compass-card minimap with quick buttons: horn, lights, camera, chart, autopilot (with ports & routes)
  - magenta land-ahead warning
- **Chart:** map restyled as a nautical chart: shore contour lines, grid every 10′, striped latitude/longitude border with labels, a scale bar that follows the zoom, title block
- **Time speeds:** ×1 / ×5 / ×10, with ×5 as default. The wake keeps its spacing at every speed
- **Clock and weather (first part):** a 30-minute day runs and the sea follows the chosen weather. The sky, light and rain come in the next prototype; night colours for the UI are ready
- **Credits:** Cesium ion logo, Bing and OpenStreetMap credits always visible, kept small

### Prototype 04: title screen and map

- **Title screen** instead of loading straight into the ship select: wordmark, tilted menu (set sail, ships, ports & routes — coming soon, about), and a ship card with prev/next, stats, start port and sea state
- **Loads in the background:** terrain, sea level and coastline stream behind a veil with a progress bar; the camera holds still until the world has settled, then orbits the ship. SET SAIL unlocks when ready (or starts on its own if clicked early; unlocks after 45 s at the latest)
- **Map:** round north-up minimap (ship arrow, sailed trail, position); M or a click opens a full, pannable map with "centre on ship". MapLibre GL with OpenFreeMap vector tiles, recoloured to the game palette
- **Decluttered HUD:** the old left panel is split into a wordmark + MENU (ship, sea state, controls, about, back to title) and one bottom instrument bar (speed, heading with rudder, throttle, time speed). The controls list becomes a short hint after setting sail
- **UI in Figma:** colours, type styles, components and all screens so far documented in the project's Figma file

### Prototype 03: real world

- Real terrain and coastlines streamed from Cesium ion (Cesium World Terrain + Bing aerial imagery), starting off Piraeus
- Stylized look: real elevation, flat-shaded; satellite colours snapped to a small palette (scrub, soil, limestone, white towns, terracotta roofs)
- Sea level calibrated from Cesium's sea surface (Cesium heights are ellipsoidal; around Piraeus the sea sits ~38 m above zero)
- Ocean extends ~40 km and curves with the Earth
- Land collision with a "land ahead" warning; floating origin re-centres the world every 3 km
- Time speed ×1 / ×5 / ×20 / ×50
- Latitude/longitude in the HUD
- Performance: coarser terrain detail, limited tile processing per frame, throttled terrain raycasts

### Prototype 02: ships

- Ship select screen with three ships, each with its own handling:

  | Ship | Length | Top speed | Character |
  |---|---|---|---|
  | Fishing boat | 8 m | 19 kn | quick, sharp turns, rides every wave |
  | Freighter | 39 m | 15 kn | steady, wider turns |
  | Container ship | 61 m | 13 kn | slow to speed up and to turn, very stable |

- Real 3D models for the ships, buoys and a lighthouse
- V-shaped wake from the bow plus a stern trail
- Camera adapts to the ship's size and stays clear of land
- About panel with model credits

### Prototype 01: sailing

- Ocean with layered Gerstner waves and a sea-state slider (calm to very rough)
- Ships float on the waves: pitch and roll from four hull sample points
- Five-step throttle, rudder that only steers with speed
- Chase camera (drag to look, scroll to zoom)
- Placeholder islands with collision

## Controls

| Key | Action |
|---|---|
| 1 / 2 / 3, ◀ / ▶ | Pick a ship on the title screen |
| Enter | Set sail |
| W / S | Throttle up / down |
| A / D | Rudder left / right |
| C | Reset camera |
| R | Reset ship |
| T | Time speed ×1 / ×5 / ×10 (default ×5) |
| M | Open / close the chart |
| H / L | Horn / lights |
| F | Performance read-out (frame rate, draw calls, quality tier) |
| Esc | Close map, or open / close the menu |

Weather and time of day are set on the title screen's ship card or in the menu (Auto, Clear, Cloudy, Rain, Storm).

On touch devices, drag the throttle lever and the ship's wheel.

## Run locally

No build step, but the models load over HTTP, so serve the folder rather than opening the file directly:

```
npx serve .
```

## Stack

- [three.js](https://threejs.org) (loaded from jsDelivr)
- [3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) with Cesium ion (terrain + imagery)
- [MapLibre GL JS](https://maplibre.org) with [OpenFreeMap](https://openfreemap.org) vector tiles (map)

Next (prototype 07): clouds and weather; then pick a start port and destination on the map, real sea routes with searoute-ts and the World Port Index, autopilot.

## Credits

Terrain and imagery: Cesium World Terrain and Bing Maps aerial imagery via Cesium ion. Imagery © Microsoft.

Map: OpenFreeMap, © OpenMapTiles, data © OpenStreetMap contributors.

3D models: "Full Low Poly Sea & Ships Pack" (https://skfb.ly/pIT9V) by Muyaya Concept is licensed under Creative Commons Attribution (http://creativecommons.org/licenses/by/4.0/). Exported per model from the original file and scaled in code.

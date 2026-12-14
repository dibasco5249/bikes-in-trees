# Bikes in Trees

An unofficial, walkable, stylised model of Purdue University's West Lafayette campus in the fall. Walk around,
ride a share bike from any rack, switch the weather (clear, overcast, rain, snow) and the time of day, and hunt
for the 12 bikes stuck up in trees. Find an unlocked bike at a rack and you can hoist one up yourself.

Fan project. Not affiliated with or endorsed by Purdue University.

## Controls
- Desktop: WASD / arrows to move, mouse to look (click the view first), Shift to sprint or pedal hard,
  E to ride or leave a share bike, T to pick up an unlocked bike or hoist it into a tree, M for the map, Esc for the menu.
- Phone: left stick to move, drag anywhere to look, buttons for sprint and the current action.

## Put it online for free (GitHub Pages)
1. On github.com, create a new public repository, for example `bikes-in-trees`.
2. Upload everything in this folder, including the hidden `.github` folder (drag the folder contents onto
   "Add file → Upload files", or use `git push`).
3. In the repository: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. The workflow in `.github/workflows/deploy.yml` runs on every push. It downloads the campus from
   OpenStreetMap (one Overpass request), bakes `data/world.json`, and publishes the site at
   `https://<your-username>.github.io/bikes-in-trees/`.
   If Overpass is busy the bake step retries; if it still fails, re-run the workflow from the Actions tab.

To freeze the map (so every deploy is identical), run the bake once yourself and commit `data/world.json`; the
workflow then skips the download.

## Run it on your computer
```
python3 tools/bake_osm.py        # downloads OSM data once and writes data/world.json (needs internet)
python3 -m http.server 8000      # then open http://localhost:8000
```
Without `data/world.json` the game still runs, on a rough placeholder layout (only the 20 landmarks at
approximate positions) and says so on the title screen.

## How it is built
- `tools/bake_osm.py` – OpenStreetMap → local metres (origin at the Bell Tower, +x east, +z south), simplified
  footprints, heights from `height` / `building:levels` / type, paths, lawns, trees, bike racks. It snaps each of the
  20 landmarks in `data/landmarks.json` to its real footprint by name.
- `src/buildings.js` – every building extruded and batched into 250 m chunks with one facade shader (procedural
  windows, trim, lit windows at night); hand-built details for the landmarks (Bell Tower, Hovde's portico, PMU's
  tower and crenellations, the fountains, Ross–Ade's bowl, Mackey's dome, Slayter's stage and hill, and more).
- `src/look.js` – time-of-day table, weather presets, and the shared material patch (snow on up-facing surfaces,
  wet darkening in rain).
- `src/trees.js` – fall maples, sugar maples, locusts, oaks and spruces, instanced; leaves thin out under snow.
- `src/bikes.js`, `src/player.js`, `src/main.js` – racks and bikes, the bikes-in-trees mechanic, the walker/rider,
  camera, minimap, title flyover, settings, touch controls.
- Debug handles live on `window.bit` (`bit.goto(x, z)`, `bit.weather('snow')`, `bit.hour(18)`, `bit.bench()`).

## Credits and licences
- Map data © OpenStreetMap contributors, available under the Open Database License
  (https://www.openstreetmap.org/copyright). The baked `data/world.json` is a derivative database under the ODbL.
- three.js (MIT), vendored in `vendor/`.
- Landmark details are modelled by hand from general knowledge of the buildings; no photos, textures or
  third-party models are included.

# Nsuaem Terrain

An interactive 3D map for exploring terrain, water and small-scale mining around Nsuaem, near Tarkwa in Ghana's Western Region. It covers 15.8 × 13.9 km (220 km²) and runs in a web browser.

You can inspect any point, trace where runoff goes, find ground that meets site rules, compare satellite images from 2024 and 2026, and simulate a rainstorm flooding the valleys.

![Simulated flood water flowing through the valleys](docs/flood.png)

> **For exploration and screening only.** The results are estimates from 30 m elevation data. They are not a flood forecast, an engineering survey, or evidence that any site is legal, illegal, safe or suitable for mining.

## Quick start

You need Python 3 and an internet connection (Three.js loads from a CDN). The prepared map data is included, so there is nothing to install or build.

```
python scripts/serve.py
```

Open <http://127.0.0.1:8020>. Drag to orbit, scroll to zoom, right-drag to pan.

## What it does

| Tool | What you get |
|---|---|
| **Surface** | Switch between bare ground (FABDEM) and the surface including tree canopy (SRTM) |
| **Colour by** | Elevation, ground slope, or a Sentinel-2 satellite image (21 Dec 2024 or 8 Dec 2026) |
| **Inspect point** | Coordinates, both elevations, slope, downhill direction, height above the stream, distance to a stream, storm water depth |
| **Draw profile** | Elevation chart along a line, with CSV download |
| **Trace runoff** | The path water takes from a point to the map edge, and where it first meets a stream |
| **Streams** | Stream network, with a slider for how much land must drain into a stream before it is drawn |
| **Flood-prone ground** | Land within 1 to 10 m of the height of the stream it drains into |
| **Contours** | Every 5, 10 or 20 m |
| **Site finder** | Highlights ground that passes limits on slope, height above stream and distance to a stream, and lists the five largest areas |
| **Rainstorm** | Animated flood simulation with adjustable rainfall, duration and soaking in |

Height exaggeration and sun position are adjustable. They change only the view, never the measurements.

![Satellite image draped over the terrain, with computed streams](docs/satellite.png)

![Site finder highlighting matching ground in purple](docs/site-finder.png)

## Findings so far

- **Elevation:** 37 to 230 m on bare ground. A branching ridge system fills the north-west, with low, flatter ground in the south.
- **Slope:** 44% of the area is under 5°, and 12% is over 15°.
- **Low ground:** 21% of the area lies within 3 m of stream level.
- **Site finder:** with the default rules (slope up to 5°, at least 10 m above the stream, at least 500 m from one), 1,607 ha pass, or 7.3% of the area. The largest matching area includes a village, which shows why terrain rules are not enough on their own.
- **Likely mining:** the satellite images show strips of bare, sandy ground with small ponds along many valleys, typical of alluvial mining. They look more extensive in 2026. This is a visual reading that has not been measured or confirmed on the ground.

## How it works

**Terrain.** The elevation rasters are in degrees, so cell sizes are converted to metres and each cell becomes one point of a 3D mesh. Slope uses Horn's method on a 3 × 3 block of cells, so it describes ground about 90 m across.

**Streams and runoff.** Each cell drains to its steepest lower neighbour. In a hollow, water leaves by the lowest way out. Adding up the cells upstream gives the area draining through each point. This is calculated on an area 15 km wider on every side, because some streams start outside the map.

**Flood-prone ground.** This is HAND (height above nearest drainage): the height of a cell minus the height of the stream it drains into. Here, and in the site finder, a stream is any cell with at least 1 km² draining through it.

**Site finder.** Distance is a straight line to the nearest stream in any direction. Touching cells that pass every rule are grouped into areas and ranked by size.

**Rainstorm.** Rain falls evenly on every cell. Water then moves between neighbouring cells using the local inertial form of the shallow water equations (Bates et al., 2010), the method behind the LISFLOOD-FP flood model, with a Manning's friction value of 0.06. It runs in a separate browser thread and continues for 12 hours after the rain stops. Before a storm, about 4% of cells are lowered to remove false dams in the elevation data.

## How it was checked

| Check | Result |
|---|---|
| Bare-ground raster against the original FABDEM tiles | No difference at 5,000 sampled points |
| Computed streams against rivers mapped in OpenStreetMap, over the wider area | Typically 42 m apart, against 1,218 m for random points. 62% within 100 m |
| Site finder against a separate calculation | Same total and same five largest areas, for two sets of rules |
| Flood simulation on a uniform slope against theory | Depth within 0.3% |
| Flood simulation, water balance on the real terrain | No measurable gain or loss |

The scripts used for these checks are not part of this repository.

## Limitations

- **Resolution:** 30 m cells cannot show river channels, drains, culverts, small banks or most mining pits.
- **Bare ground is modelled, not measured.** FABDEM's authors report an average error of about 2.9 m in forest, so the 1 to 3 m flood-prone settings are only a rough guide.
- **Dates differ:** SRTM was captured in February 2000, and FABDEM is based on data from 2010 onwards. The gap between them is not exactly tree height.
- **Stream routes can be wrong on flat ground.** One known doubt is beside the large southern town, where the computed stream turns west through houses while the satellite image suggests it continues south.
- **Storms are made up** and have not been compared with a real flood. They leave out water from about 64 km² outside the map, so larger streams are probably underestimated.
- **Currents are drawn faster than real life** so they can be seen.
- **Cloud** hides parts of the 2026 image, mostly in the north-east.
- **Not included:** geology, gold, land rights, concessions, farms, homes and forest reserves.

## Rebuilding the data

Only needed if you change the source data or the calculations. Run everything from the project folder.

```
pip install -r requirements.txt
```

| Step | Command | Produces |
|---|---|---|
| 1 | `python scripts/clip_fabdem.py <folder of FABDEM tiles>` | The two `FABDEM_*.tif` files |
| 2 | `python scripts/prepare_terrain.py` | `terrain.json`, `bare.bin`, `srtm.bin` |
| 3 | `python scripts/prepare_streams.py` (about a minute) | `flow.bin`, `upstream.bin`, `above.bin`, `distance.bin` |
| 4 | `python scripts/prepare_imagery.py` (needs internet) | Satellite images and `imagery.json` |

Step 1 can be skipped, because its results are included. To repeat it, get tiles N04W002, N04W003, N05W002 and N05W003 from `N00W010-N10E000_FABDEM_V1-2.zip` on the [FABDEM download page](https://data.bris.ac.uk/data/dataset/s5hqmjcdj8yo2ibzi9b4ew3sn).

To add another satellite date, edit `SCENES` in `scripts/prepare_imagery.py` and run step 4 again.

Built with Python 3.12, rasterio 1.5, NumPy 2.5, SciPy 1.18 and Three.js 0.188.

## Project layout

```
scripts/
  clip_fabdem.py        Clip bare-ground tiles to the study area
  prepare_terrain.py    Elevation files for the browser
  prepare_streams.py    Drainage, height above stream, distance to stream
  prepare_imagery.py    Download and fit the satellite images
  serve.py              Local web server
web/
  index.html            Page layout and controls
  main.js               Loads the data and connects everything
  terrain-material.js   Terrain surface: colours, images, tints, contours
  colors.js             Elevation and slope colours
  terrain-math.js       Elevation, slope, coordinates, profiles
  inspect.js            Inspect, profile and runoff tools
  profile-chart.js      Elevation profile chart
  hydrology.js          Runoff tracing and stream segments
  streams.js            Draws the streams
  site-finder.js        Finds ground that passes the rules
  storm.js              Rainstorm controls
  flood-sim.js          Flood physics
  flood-worker.js       Runs the physics in its own thread
  flood-view.js         Draws the water and rain
  data/                 Prepared data
docs/                   Screenshots
```

## Possible next steps

- Map bare ground in 2024 and 2026, and measure the change
- Work out how much of that bare ground floods in a storm
- Include water flowing in from outside the map
- Add concession boundaries, mine sites and drone surveys

## Data and licences

| Data | Source | Terms |
|---|---|---|
| FABDEM V1-2 | University of Bristol and Fathom | CC BY-NC-SA 4.0, **non-commercial use only** |
| SRTM 1 arc-second | NASA / USGS | Public domain |
| Sentinel-2 L2A | Copernicus, via the Sentinel-2 COG archive on AWS | Free to use with credit |

The two `FABDEM_*.tif` files and the data derived from them (`bare.bin`, `flow.bin`, `upstream.bin`, `above.bin`, `distance.bin`) fall under the FABDEM licence. Commercial use needs permission from Fathom.

FABDEM is produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Satellite images contain modified Copernicus Sentinel data 2024 and 2026.

No licence has been chosen yet for the code in this repository.

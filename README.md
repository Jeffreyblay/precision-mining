# Nsuaem Terrain

An interactive 3D map for exploring terrain, water and small-scale mining around Nsuaem, near Tarkwa in Ghana's Western Region. It covers 15.8 × 13.9 km (220 km²) and runs in a web browser.

You can inspect any point, trace where runoff goes, find ground that meets site rules, compare satellite images from 2024 and 2026, and simulate a rainstorm flooding the valleys.

**[Open the live map](https://jeffreyblay.github.io/precision-mining/)**

![Simulated flood water flowing through the valleys](docs/flood.png)

> **For exploration and screening only.** The results are estimates from 30 m elevation data. They are not a flood forecast, an engineering survey, or evidence that any site is legal, illegal, safe or suitable for mining.

On a phone, the controls fold away behind a **Menu** button.

## Run it on your own computer

You need Python 3 and an internet connection (Three.js loads from a CDN). The prepared map data is included, so there is nothing to install or build.

```
python scripts/serve.py
```

Open <http://127.0.0.1:8020>. Drag to orbit, scroll to zoom, right-drag to pan.

## What it does

| Tool | What you get |
|---|---|
| **Colour by** | Elevation, ground slope, land cover, a Sentinel-2 satellite image (21 Dec 2024 or 8 Dec 2026), or how bare ground changed between the two |
| **Inspect point** | Coordinates, both elevations, slope, downhill direction, land cover, height above the stream, distance to a stream, storm water depth |
| **Draw profile** | Chart of bare ground and tree canopy height along a line, with CSV download |
| **Trace runoff** | The path water takes from a point to the map edge, and where it first meets a stream |
| **Streams** | Channels that at least 1 km² of land drains into |
| **Flood-prone ground** | Land within 3 m of the height of the stream it drains into |
| **Contours** | Every 10 m |
| **Site finder** | Highlights ground that passes limits on slope, height above stream and distance to a stream, and lists the five largest areas |
| **Rainstorm** | Animated flood simulation. Replay three real storms, or make your own with up to 500 mm of rain, and set the soil type, how wet the ground is and the land cover, including two what-ifs |

Height exaggeration is adjustable. It changes only the view, never the measurements.

![Satellite image draped over the terrain, with computed streams](docs/satellite.png)

![Bare ground in December 2024 and December 2026](docs/change.png)

![Site finder highlighting matching ground in purple](docs/site-finder.png)

## Findings so far

- **Land cover, December 2024:** 68% farmland or low growth, 27% tall trees, 4% bare ground and 1% town. Bare ground includes roads and town edges as well as likely mining.
- **Clearing the forest speeds up the flood:** see the table under "Land cover and floods".
- **Elevation:** 37 to 230 m on bare ground. A branching ridge system fills the north-west, with low, flatter ground in the south.
- **Slope:** 44% of the area is under 5°, and 12% is over 15°.
- **Low ground:** 21% of the area lies within 3 m of stream level.
- **Site finder:** with the default rules (slope up to 5°, at least 10 m above the stream, at least 500 m from one), 1,607 ha pass, or 7.3% of the area. The largest matching area includes a village, which shows why terrain rules are not enough on their own.
- **Rainfall, 2001 to 2025 (ERA5):** about 1,760 mm a year. The wettest month was June 2015 with 494 mm, and the wettest 24 hours was about 205 mm in May 2011.
- **Likely mining:** the satellite images show strips of bare, sandy ground with small ponds along many valleys, typical of alluvial mining. This is a visual reading that has not been confirmed on the ground.
- **Bare ground grew by about a quarter to a third in two years.** Between December 2024 and December 2026, 455 ha became bare and 188 ha regrew, a net gain of about 270 ha. 70% of the newly bare ground is on valley floors (within 5 m of stream level), which make up 28% of the land that could be seen. That pattern fits alluvial mining, but bare ground also includes roads, building and cleared farmland. Cloud hid 9% of the map.

## How it works

**Terrain.** The elevation rasters are in degrees, so cell sizes are converted to metres and each cell becomes one point of a 3D mesh. Slope uses Horn's method on a 3 × 3 block of cells, so it describes ground about 90 m across.

**Streams and runoff.** Each cell drains to its steepest lower neighbour. In a hollow, water leaves by the lowest way out. Adding up the cells upstream gives the area draining through each point. This is calculated on an area 15 km wider on every side, because some streams start outside the map.

**Flood-prone ground.** This is HAND (height above nearest drainage): the height of a cell minus the height of the stream it drains into. Here, and in the site finder, a stream is any cell with at least 1 km² draining through it.

**Site finder.** Distance is a straight line to the nearest stream in any direction. Touching cells that pass every rule are grouped into areas and ranked by size.

**Bare-ground change.** Bare ground is where NDVI, a measure of green growth, is below 0.4. A place counts as changed only if it crosses from below 0.4 to above 0.5 or back, and patches under 5 pixels (0.05 ha) are ignored. Both images are from December, so the season is the same. Towns are left out, and so are cloud and shadow with a 60 m margin. The mask supplied with the images misses some cloud, so a colour test finds the rest.

**Rainstorm.** Rain falls evenly on every cell. Water then moves between neighbouring cells using the local inertial form of the shallow water equations (Bates et al., 2010), the method behind the LISFLOOD-FP flood model. Manning's friction depends on the land cover. It runs in a separate browser thread and continues for 12 hours after the rain stops. Before a storm, about 4% of cells are lowered to remove false dams in the elevation data.

**Soaking in.** Each cell takes in water by the Green-Ampt method: quickly while the soil is dry, then more slowly as it fills. Soil values come from Rawls et al. (1983). The default, sandy clay loam, is what the SoilGrids map gives for the topsoil at four points in the area. The ground starts with 30%, 60% or 90% of its pores full (dry, normal or already soaked); these shares are assumptions.

**Land cover.** Each cell is farmland or low growth, tall trees, town or bare ground. Towns come from ESA WorldCover, bare ground from the December 2024 satellite image (NDVI below 0.4), and tall trees from the Meta and WRI canopy height map (at least 10 m on average). WorldCover was not used for the rest, because it calls 95% of the area tree cover and misses almost all of the bare ground.

| Cover | Friction (Manning's n) | Soaks in, compared with farmland |
|---|---|---|
| Farmland, low growth | 0.06 | 1 |
| Tall trees | 0.12 | 4 times |
| Town | 0.12 | 0.8 times |
| Bare ground | 0.027 | 0.5 times (assumed) |

Friction for trees, town and bare ground is mid-range for similar land in the [HEC-RAS 2D manual](https://www.hec.usace.army.mil/confluence/rasdocs/r2dum/latest/developing-a-terrain-model-and-geospatial-layers/creating-land-cover-mannings-n-values-and-impervious-layers). Soaking in for trees and town follows the ratios between cocoa, plantain and built-up land measured in Ghana's Ashanti region by [Herzog (2024)](https://stud.epsilon.slu.se/20588/1/herzog_j_20241010.pdf). No measured value was found for bare ground.

**Stream channels.** Streams here are narrower than a 30 m cell, so each stream cell gets a channel cut below the ground. Water fills it first and spreads over the ground once it is full, the idea behind the sub-grid channels of Neal et al. (2012). Sizes are the default estimates of the SWAT watershed model: width = 1.29 × area^0.6 and depth = 0.13 × area^0.4, in metres, with the area drained in km². That gives 1.3 × 0.13 m at 1 km² and 13 × 0.6 m at 49 km². Channels start one third full, and Manning's friction is 0.04.

**Water from outside.** About 21.7 km² of land beyond the map drains into it. The rain falling there is reduced by soaking in, then arrives where each stream enters, delayed by the distance it travels at 0.3 m/s. Where a stream leaves the map and comes straight back, its water is returned too.

**Real storms.** Hourly rain for 21 June 2023, 9 May 2011 and 5 June 2014 comes from the ERA5 reanalysis. Storms you make yourself build to a peak of twice the average rate.

## How it was checked

| Check | Result |
|---|---|
| Bare-ground raster against the original FABDEM tiles | No difference at 5,000 sampled points |
| Computed streams against rivers mapped in OpenStreetMap, over the wider area | Typically 42 m apart, against 1,218 m for random points. 62% within 100 m |
| Site finder against a separate calculation | Same total and same five largest areas, for two sets of rules |
| Bare-ground change over 20 days in December 2024, when little should change | 27 ha newly bare and 1 ha regrown, against 455 and 188 ha over two years |
| Newly bare ground against three other scenes from October to December 2026, where they had a clear view (51 to 70 ha each) | 89 to 98% also bare |
| Bare-ground change with stricter and looser NDVI limits | 401 to 598 ha newly bare. Total bare ground up 26 to 32% in every case |
| Flood simulation on a uniform slope against theory | Depth within 0.3% |
| Flood simulation, water balance on the real terrain | No measurable gain or loss |
| Soaking in against Green-Ampt theory, for three soil and wetness settings | Within 0.1 mm |
| Friction and soaking in for each land cover, against Manning's equation and Green-Ampt | Depth within 1%, soaking in within 0.01 mm |
| Land cover switched off, against the version before it was added | Same depths to within 0.02 mm |
| Flow in a straight channel against Manning's equation | Same depth to the millimetre |
| Outside water: an 80 km² window simulated on its own, against the same window in the full simulation | Adding outside water halves the typical depth error 2.5 to 5 hours into the storm (from 48–60 mm to 22–29 mm). Flooded areas overlap by 94–98% |

The scripts used for these checks are not part of this repository.

### Land cover and floods

A 3-hour storm building to a peak, on normally wet ground with the default soil and channels. Flooded means under more than 0.3 m of water at the same moment. Outflow is the highest 10-minute average leaving the map.

| Land cover | Flooded, 40 mm | Flooded, 100 mm | Peak outflow, 100 mm |
|---|---|---|---|
| Ignored | 3.8 km² | 18.5 km² | 526 m³/s |
| As in December 2024 | 2.6 km² | 17.3 km² | 480 m³/s |
| What if: tall trees cleared to bare ground | 4.4 km² | 18.0 km² | 643 m³/s |
| What if: bare ground regrown | not run | 17.4 km² | 452 m³/s |

These show how the model responds, not measured effects. The base soil rate matters more: with the looser soil, the 100 mm storm floods 7.8 km² instead of 17.3.

### Comparison with the 2023 floods: inconclusive

The 21 June 2023 storm (124 mm in 24 hours, an ERA5 estimate) was replayed and compared with two kinds of evidence. This was done before land cover was added, so it used the same ground everywhere.

- **News reports.** Of the communities named in [reports of the July 2023 floods](https://www.ghanaweb.com/GhanaHomePage/regional/Illegal-mining-activities-a-major-cause-of-flood-in-Tarkwa-Nsuaem-NADMO-1805117), only Nsuaem could be located inside the map. The simulation put 16% of the land within 600 m of the town centre under more than 0.3 m of water, against 6.5% of the whole map. That fits the report, but low ground floods easily: 18% of equally low places scored as high or higher, and so did Kedadwen, a village not named in the reports found. One town cannot validate a model. The storm replayed is also from June, while the report describes a week of rain in July.
- **Satellite radar.** Sentinel-1 passed over on 23 June 2023, about two days after the storm. It showed no open water where the simulation flooded, or anywhere else beyond the normal background. This neither supports nor contradicts the simulation: the water may have drained by then, and this radar cannot reliably see water under trees or between houses.

A real test needs flood marks, photos or dated accounts from residents.

Some comparisons above use options that the simulation code supports but the page does not offer: no land cover, and other channel sizes.

## Limitations

- **Resolution:** 30 m cells cannot show drains, culverts, small banks or most mining pits.
- **Bare ground is modelled, not measured.** FABDEM's authors report an average error of about 2.9 m in forest, so the 3 m flood-prone limit is only a rough guide.
- **Dates differ:** SRTM was captured in February 2000, and FABDEM is based on data from 2010 onwards. The gap between them is not exactly tree height.
- **Stream routes can be wrong on flat ground.** One known doubt is beside the large southern town, where the computed stream turns west through houses while the satellite image suggests it continues south.
- **The flood simulation has not been validated against a real flood.** The one comparison so far, with the 2023 floods, was inconclusive (see above).
- **Water from outside is estimated,** not simulated in full. It assumes the same rain and soil out there, and one average travel speed.
- **Stream channel sizes are estimates, not measurements.** No published figures for small streams in Ghana were found, and the SWAT formula is known to overstate width in some places. It matters most in small storms: going from no channels to the standard size cuts the flooded area by about 2% for 100 mm in 3 hours, and 11% for 40 mm. Channels twice that size cut it by 6% and 38%.
- **False deep water near 5.027, -1.976.** The elevation data rises 4.5 m downstream there, probably because of leftover trees or a spoil heap, so water backs up more than it should.
- **Past storms are estimates.** ERA5 is a weather model on a grid of roughly 25 km, so it smooths out short, intense bursts. It is not a rain gauge.
- **How fast water soaks in is the biggest unknown.** The default soil takes in 1.5 mm per hour once soaked, a textbook value. The Ashanti field study measured 20 to 50 mm per hour under plantain, though on sandier soils. If local ground behaves like that, floods here are overestimated. The land cover ratios are borrowed from the same study.
- **Land cover is approximate and mixes dates.** Tree heights and towns are older than the 2024 image, tall trees can include plantations, and the canopy data has some gaps inside the forest.
- **Currents are drawn faster than real life** so they can be seen.
- **Bare ground is not proof of mining,** and its change is measured from only two dates. Ground cleared and regrown in between is missed.
- **Cloud** hides parts of the 2026 image, mostly in the north and east.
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
| 3 | `python scripts/prepare_streams.py` (about a minute) | `flow.bin`, `upstream.bin`, `above.bin`, `distance.bin`, `inflow.json` |
| 4 | `python scripts/prepare_imagery.py` (needs internet) | Satellite images and `imagery.json` |
| 5 | `python scripts/prepare_storms.py` (needs internet) | `storms.json` |
| 6 | `python scripts/prepare_landcover.py` (needs internet) | `landcover.bin` |
| 7 | `python scripts/prepare_change.py` (needs internet) | `change.jpg`, `change.json` |

Step 1 can be skipped, because its results are included. To repeat it, get tiles N04W002, N04W003, N05W002 and N05W003 from `N00W010-N10E000_FABDEM_V1-2.zip` on the [FABDEM download page](https://data.bris.ac.uk/data/dataset/s5hqmjcdj8yo2ibzi9b4ew3sn).

To add another satellite date, edit `SCENES` in `scripts/prepare_imagery.py` and run step 4 again.

Built with Python 3.12, rasterio 1.5, NumPy 2.5, SciPy 1.18 and Three.js 0.188.

## Publishing

The site is the `web/` folder, with no server-side code. Every push to `main` publishes it to GitHub Pages through `.github/workflows/pages.yml`.

## Project layout

```
scripts/
  clip_fabdem.py        Clip bare-ground tiles to the study area
  prepare_terrain.py    Elevation files for the browser
  prepare_streams.py    Drainage, height above stream, distance to stream
  prepare_imagery.py    Download and fit the satellite images
  prepare_landcover.py  Farmland, tall trees, town or bare ground
  prepare_change.py     Bare ground in 2024 and 2026
  prepare_storms.py     Download hourly rain for real storms
  serve.py              Local web server
web/
  index.html            Page layout and controls
  main.js               Loads the data and connects everything
  terrain-material.js   Terrain surface: colours, images, tints, contours
  colors.js             Elevation, slope and land cover colours
  terrain-math.js       Elevation, slope, coordinates, profiles
  inspect.js            Inspect, profile and runoff tools
  profile-chart.js      Elevation profile chart
  hydrology.js          Runoff tracing and stream segments
  streams.js            Draws the streams
  site-finder.js        Finds ground that passes the rules
  storm.js              Rainstorm controls
  rain-and-soil.js      Storm patterns and soil settings
  land-cover.js         Friction and soaking in for each land cover
  outside-water.js      Water arriving from beyond the map
  channels.js           Stream channels for the simulation
  flood-sim.js          Flood physics
  flood-worker.js       Runs the physics in its own thread
  flood-view.js         Draws the water and rain
  data/                 Prepared data
docs/                   Screenshots
```

## Possible next steps

- Work out how much of the bare ground floods in a storm
- Measure a few real channels and use them in place of the estimates
- Measure how fast water soaks in at a few places
- Add concession boundaries, mine sites and drone surveys

## Data and licences

| Data | Source | Terms |
|---|---|---|
| FABDEM V1-2 | University of Bristol and Fathom | CC BY-NC-SA 4.0, **non-commercial use only** |
| SRTM 1 arc-second | NASA / USGS | Public domain |
| Sentinel-2 L2A | Copernicus, via the Sentinel-2 COG archive on AWS | Free to use with credit |
| ESA WorldCover 2021 | European Space Agency | CC BY 4.0 |
| Canopy height, 1 m | Meta and World Resources Institute | CC BY 4.0 |
| ERA5 hourly rainfall | Copernicus Climate Change Service, via [Open-Meteo](https://open-meteo.com) | CC BY 4.0 |
| Soil texture | SoilGrids, ISRIC | CC BY 4.0 |

The two `FABDEM_*.tif` files and the data derived from them (`bare.bin`, `flow.bin`, `upstream.bin`, `above.bin`, `distance.bin`, `inflow.json`) fall under the FABDEM licence. Commercial use needs permission from Fathom.

FABDEM is produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Satellite images contain modified Copernicus Sentinel data 2024 and 2026.

No licence has been chosen yet for the code in this repository.

"""Map how bare ground changed between the two satellite images.

Run from the project folder:  python scripts/prepare_change.py   (needs internet)

Bare ground is where little is growing: NDVI, a measure of green growth, below
0.4 (healthy plants here are about 0.7). To count as a change, a place must cross
from below 0.4 to above 0.5 or the other way, so small differences are ignored.
Towns, cloud and cloud shadow are left out.

Writes web/data/change.jpg, the changes in colour over a grey satellite image,
and change.json with the areas. Needs above.bin and landcover.bin first.
"""
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.features import sieve
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from scipy.ndimage import binary_dilation, binary_opening

from prepare_imagery import OUT, STUDY, TILES, URL, read_band  # also clears the PROJ settings

BEFORE, AFTER = ("S2B", "2024-12-21"), ("S2A", "2026-12-08")
BARE_BELOW, GREEN_ABOVE = 0.4, 0.5
SMALLEST = 5  # pixels of 10 m; smaller specks are ignored
CLOUD = (0, 1, 3, 8, 9, 10)  # no data, faulty, shadow, cloud, thin cloud
# The image's own cloud mask misses some cloud. Cloud is nearly as bright in blue as
# in red, bare ground much less: blue minus half of red is about 600 or more for
# cloud, and rarely over 200 for bare ground.
CLOUD_BLUENESS = 300
CLOUD_MARGIN = 6  # pixels also left out around cloud
VALLEY = 5  # metres above the stream that counts as valley floor
TOWN = 2  # number in landcover.bin

OTHER, STAYED, NEW, REGROWN, HIDDEN = range(5)
CLASSES = [
    (NEW, "Newly bare", "#d23a2e"),
    (STAYED, "Bare in both years", "#d9a72e"),
    (REGROWN, "Regrown", "#2f8fd0"),
    (HIDDEN, "Cloud, not counted", "#ffffff"),
]


def study_grid():
    """The same 10 m pixels as the satellite images, and the terrain cell each is in."""
    with rasterio.open(STUDY) as src:
        b, crs, dx, dy = src.bounds, src.crs, src.transform.a, -src.transform.e
        rows, cols = src.shape
    bounds = (b.left + dx / 2, b.bottom + dy / 2, b.right - dx / 2, b.top - dy / 2)
    height, width = (rows - 1) * 3, (cols - 1) * 3
    target = dict(bounds=bounds, crs=crs, shape=(height, width),
                  transform=from_bounds(*bounds, width, height))
    row = np.rint((np.arange(height) + 0.5) / 3).astype(int)
    col = np.rint((np.arange(width) + 0.5) / 3).astype(int)
    return target, (rows, cols), np.ix_(row, col)


def read_scene(scene, target):
    """Green growth (NDVI), red light, and where the ground can be seen."""
    satellite, date = scene
    year, month, _ = date.split("-")
    height, width = target["shape"]
    kinds = np.zeros(target["shape"], "uint8")
    with ThreadPoolExecutor(3) as pool:
        blue, red, infrared = pool.map(
            lambda band: read_band(satellite, date, band, target), ("B02", "B04", "B08"))
    for tile in TILES:
        url = URL.format(tile=tile, year=year, month=int(month), satellite=satellite,
                         day=date.replace("-", ""), band="SCL")
        with rasterio.open(url) as src, WarpedVRT(
            src, crs=target["crs"], transform=target["transform"], width=width, height=height,
        ) as view:
            kinds = np.where(kinds == 0, view.read(1), kinds)
    missed = binary_opening(blue - red / 2 > CLOUD_BLUENESS, np.ones((3, 3)))  # not single roofs
    cloud = binary_dilation(np.isin(kinds, CLOUD) | missed, iterations=CLOUD_MARGIN)
    return (infrared - red) / np.maximum(infrared + red, 1), red, ~cloud


def compare(before, after, town):
    """Class of each pixel, from two results of read_scene."""
    (growth0, _, clear0), (growth1, _, clear1) = before, after
    bare0, bare1 = growth0 < BARE_BELOW, growth1 < BARE_BELOW
    classes = np.full(growth0.shape, OTHER, "uint8")
    classes[(bare0 & (growth1 < GREEN_ABOVE)) | (bare1 & (growth0 < GREEN_ABOVE))] = STAYED
    classes[bare1 & (growth0 >= GREEN_ABOVE)] = NEW
    classes[bare0 & (growth1 >= GREEN_ABOVE)] = REGROWN
    classes[town] = OTHER
    classes = sieve(classes, SMALLEST)
    classes[~(clear0 & clear1)] = HIDDEN
    return classes


def main():
    target, shape, cell = study_grid()
    above = np.fromfile(OUT / "above.bin", "<f4").reshape(shape)[cell]
    town = np.fromfile(OUT / "landcover.bin", "uint8").reshape(shape)[cell] == TOWN
    with ThreadPoolExecutor(2) as pool:
        before, after = pool.map(lambda scene: read_scene(scene, target), (BEFORE, AFTER))
    classes = compare(before, after, town)

    terrain = json.loads((OUT / "terrain.json").read_text())
    hectares = terrain["cellX"] * terrain["cellZ"] / 9 / 10000
    listing = []
    for number, label, color in CLASSES:
        mask = classes == number
        listing.append({
            "label": label, "color": color, "hectares": round(float(mask.sum() * hectares)),
            "valley": round(float(mask[above <= VALLEY].sum() * hectares)),
        })
        print(f"{label}: {listing[-1]['hectares']} ha, {listing[-1]['valley']} on valley floors")

    grey = np.clip((after[1] - 100) / 2300, 0, 1) ** (1 / 1.7) * 0.75
    picture = np.repeat((grey * 255).astype("uint8")[None], 3, axis=0)
    for number, _, color in CLASSES:
        for band in range(3):
            picture[band][classes == number] = int(color[1 + 2 * band:3 + 2 * band], 16)
    height, width = target["shape"]
    with rasterio.open(OUT / "change.jpg", "w", driver="JPEG", width=width, height=height,
                       count=3, dtype="uint8", quality=92) as dst:
        dst.write(picture)
    (OUT / "change.json").write_text(json.dumps(
        {"file": "change.jpg", "from": BEFORE[1], "to": AFTER[1], "classes": listing}, indent=2))


if __name__ == "__main__":
    main()

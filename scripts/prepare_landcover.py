"""Work out what covers each cell of the terrain: farmland, tall trees, town or bare ground.

Run from the project folder:  python scripts/prepare_landcover.py   (needs internet)

Combines three free sources, because none is good enough alone here:
  towns       ESA WorldCover 2021 (it calls nearly everything else "tree cover")
  bare ground our own Sentinel-2 scene of 21 Dec 2024, where little is growing
  tall trees  Meta / WRI canopy height map, 1 m detail

Writes web/data/landcover.bin: one byte per cell, numbered as in CLASSES.
"""
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import rasterio
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.warp import Resampling
from scipy.ndimage import uniform_filter

from prepare_imagery import OUT, STUDY, read_band  # also clears the PROJ settings

CLASSES = ["farmland and low vegetation", "tall trees", "town", "bare ground"]
SCENE = ("S2B", "2024-12-21")
BARE_BELOW = 0.4  # NDVI, a measure of green growth: about 0.7 here for healthy plants
TALL = 10  # metres, average canopy height around a cell

WORLDCOVER = ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
              "ESA_WorldCover_10m_2021_v200_N03W003_Map.tif")
BUILT = 50  # WorldCover's number for built-up land
CANOPY = ("https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/"
          "alsgedi_global_v6_float/chm/{tile}.tif")


def map_tile(lon, lat, zoom=9):
    """Name of the web map tile holding a point."""
    x = int((lon + 180) / 360 * 2**zoom)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**zoom)
    return "".join(str((x >> i & 1) + 2 * (y >> i & 1)) for i in reversed(range(zoom)))


def read_web(url, target, resampling, nodata=None):
    height, width = target["shape"]
    with rasterio.open(url) as src, WarpedVRT(
        src, crs=target["crs"], transform=target["transform"], width=width, height=height,
        resampling=resampling, nodata=nodata,
    ) as view:
        return view.read(1, masked=True).filled(0)


def share_of_cell(pixels):
    """Average over each terrain cell (3 x 3 pixels). For a mask, the share that is true."""
    rows, cols = pixels.shape
    return pixels.reshape(rows // 3, 3, cols // 3, 3).mean(axis=(1, 3))


def main():
    with rasterio.open(STUDY) as src:
        b, crs, (rows, cols) = src.bounds, src.crs, src.shape
    height, width = rows * 3, cols * 3  # 10 m pixels
    target = dict(bounds=tuple(b), crs=crs, shape=(height, width),
                  transform=from_bounds(*b, width, height))
    corners = {map_tile(x, y) for x in (b.left, b.right) for y in (b.bottom, b.top)}

    with ThreadPoolExecutor(4) as pool:
        red, infrared = (pool.submit(read_band, *SCENE, band, target) for band in ("B04", "B08"))
        cover = pool.submit(read_web, WORLDCOVER, target, Resampling.nearest)
        canopy = [pool.submit(read_web, CANOPY.format(tile=t), target, Resampling.average, 255)
                  for t in corners]
        red, infrared, cover = red.result(), infrared.result(), cover.result()
        canopy = np.max([job.result() for job in canopy], axis=0).astype("float32")

    if not ((red > 0) & (infrared > 0)).all():
        raise SystemExit("The satellite scene does not cover the whole study area.")
    growth = (infrared - red) / (infrared + red)
    town = cover == BUILT
    bare = (growth < BARE_BELOW) & ~town

    classes = np.zeros((rows, cols), "uint8")
    # Averaged over 90 m, which hides a striped seam in the canopy data
    classes[share_of_cell(uniform_filter(canopy, 9)) >= TALL] = 1
    classes[share_of_cell(bare) >= 0.5] = 3
    classes[share_of_cell(town) >= 0.5] = 2
    classes.tofile(OUT / "landcover.bin")
    for i, name in enumerate(CLASSES):
        print(f"{name}: {100 * (classes == i).mean():.1f}%")


if __name__ == "__main__":
    main()

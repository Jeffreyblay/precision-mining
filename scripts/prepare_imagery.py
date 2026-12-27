"""Download Sentinel-2 satellite images of the study area and fit them to the terrain.

Run from the project folder:  python scripts/prepare_imagery.py   (needs internet)

Only the part of each image covering the study area is downloaded. Writes to
web/data/: one satellite-<date>.jpg per scene, and imagery.json listing them.

To add a date, find a low-cloud scene for tile 30NXL (for example at
https://browser.dataspace.copernicus.eu) and add its satellite and date to SCENES.
"""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# PostGIS sets these to its own, older PROJ database, which breaks rasterio.
os.environ.pop("PROJ_LIB", None)
os.environ.pop("PROJ_DATA", None)
os.environ["GDAL_DISABLE_READDIR_ON_OPEN"] = "EMPTY_DIR"  # fewer web requests

import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

ROOT = Path(__file__).resolve().parent.parent
STUDY = ROOT / "FABDEM_BareEarth_Nsuaem.tif"
OUT = ROOT / "web" / "data"

SCENES = [("S2A", "2026-12-08"), ("S2B", "2024-12-21")]
TILES = ["XL", "WL"]  # the study area just crosses from 30NXL into 30NWL
BANDS = ["B04", "B03", "B02"]  # red, green, blue
URL = ("https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/30/N/"
       "{tile}/{year}/{month}/{satellite}_30N{tile}_{day}_0_L2A/{band}.tif")
PIXEL = 10  # metres

# Reflectance (x 10000) shown as black and as white. The same for every date, so
# a difference between two images is not caused by the colour adjustment.
BLACK, WHITE, GAMMA = 100, 2400, 1.7


def read_band(satellite, date, band, target):
    year, month, _ = date.split("-")
    sources = [
        rasterio.open(URL.format(tile=t, year=year, month=int(month), satellite=satellite,
                                 day=date.replace("-", ""), band=band))
        for t in TILES
    ]
    crs = sources[0].crs
    west, south, east, north = transform_bounds(target["crs"], crs, *target["bounds"])
    # Line up with the image's own pixels, with a margin for interpolation
    bounds = [PIXEL * (np.floor(west / PIXEL) - 5), PIXEL * (np.floor(south / PIXEL) - 5),
              PIXEL * (np.ceil(east / PIXEL) + 5), PIXEL * (np.ceil(north / PIXEL) + 5)]
    data, transform = merge(sources, bounds=bounds, nodata=0)
    out = np.zeros(target["shape"], "float32")
    reproject(
        data[0].astype("float32"), out,
        src_transform=transform, src_crs=crs, src_nodata=0,
        dst_transform=target["transform"], dst_crs=target["crs"], dst_nodata=0,
        resampling=Resampling.bilinear, tolerance=0,
    )
    return out


def main():
    with rasterio.open(STUDY) as src:
        b, crs, dx, dy = src.bounds, src.crs, src.transform.a, -src.transform.e
        rows, cols = src.shape
    # The 3D surface runs between cell centres, half a cell inside the raster edge
    bounds = (b.left + dx / 2, b.bottom + dy / 2, b.right - dx / 2, b.top - dy / 2)
    height, width = (rows - 1) * 3, (cols - 1) * 3  # 30 m cells to 10 m pixels
    target = dict(bounds=bounds, crs=crs, shape=(height, width),
                  transform=from_bounds(*bounds, width, height))

    listing = []
    with ThreadPoolExecutor(6) as pool:
        jobs = {scene: [pool.submit(read_band, *scene, band, target) for band in BANDS]
                for scene in SCENES}
        for (satellite, date), bands in jobs.items():
            rgb = np.stack([job.result() for job in bands])
            if (rgb == 0).any():
                raise SystemExit(f"{date}: the image does not cover the whole study area.")
            scaled = np.clip((rgb - BLACK) / (WHITE - BLACK), 0, 1) ** (1 / GAMMA)
            name = f"satellite-{date}.jpg"
            with rasterio.open(OUT / name, "w", driver="JPEG", width=width, height=height,
                               count=3, dtype="uint8", quality=90) as dst:
                dst.write((scaled * 255).round().astype("uint8"))
            listing.append({"file": name, "date": date})
            print(f"{name}: {width} x {height} pixels, {(OUT / name).stat().st_size / 1e6:.1f} MB")
    (OUT / "imagery.json").write_text(json.dumps(listing, indent=2))


if __name__ == "__main__":
    main()

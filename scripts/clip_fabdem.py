"""Clip FABDEM tiles to the study area, on the same grid as the SRTM raster.

Also writes a wider clip, because rivers flow in from outside the study area and
the drainage calculation (prepare_streams.py) has to see where they come from.

Run from the project folder:  python scripts/clip_fabdem.py <folder with FABDEM .tif tiles>

Tiles needed: N04W002, N04W003, N05W002, N05W003 (FABDEM V1-2), found inside
N00W010-N10E000_FABDEM_V1-2.zip at
https://data.bris.ac.uk/data/dataset/s5hqmjcdj8yo2ibzi9b4ew3sn
Licence: CC BY-NC-SA 4.0 (non-commercial use only).
"""
import os
import sys
from pathlib import Path

# PostGIS sets these to its own, older PROJ database, which breaks rasterio.
os.environ.pop("PROJ_LIB", None)
os.environ.pop("PROJ_DATA", None)

import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.warp import Resampling, reproject

ROOT = Path(__file__).resolve().parent.parent
SRTM = ROOT / "SRTM_1ArcSec_Elevation_NSUAEM-TOP-new.tif"
OUT = ROOT / "FABDEM_BareEarth_Nsuaem.tif"
OUT_WIDE = ROOT / "FABDEM_BareEarth_Surroundings.tif"
MARGIN = 500  # extra cells on every side of the wide clip, about 15 km
NODATA = -9999.0


def clip(tiles, profile, margin, path):
    """Resample the tiles to the SRTM grid, extended by margin cells on each side."""
    profile = profile.copy()
    profile.update(
        width=profile["width"] + 2 * margin,
        height=profile["height"] + 2 * margin,
        transform=profile["transform"] * rasterio.Affine.translation(-margin, -margin),
        dtype="float32", nodata=NODATA,
    )
    b = rasterio.transform.array_bounds(profile["height"], profile["width"], profile["transform"])
    pad = 0.002  # degrees, so the edges have neighbours to interpolate from
    # Line the bounds up with the tiles' own cells. Otherwise merge() shifts the
    # data by up to half a cell.
    with rasterio.open(tiles[0]) as tile:
        grid = tile.transform
    left, top = grid * [round(v) for v in ~grid * (b[0] - pad, b[3] + pad)]
    right, bottom = grid * [round(v) for v in ~grid * (b[2] + pad, b[1] - pad)]
    mosaic, transform = merge(tiles, bounds=(left, bottom, right, top), nodata=NODATA)
    out = np.full((profile["height"], profile["width"]), NODATA, "float32")
    reproject(
        mosaic[0], out,
        src_transform=transform, src_crs=profile["crs"], src_nodata=NODATA,
        dst_transform=profile["transform"], dst_crs=profile["crs"], dst_nodata=NODATA,
        resampling=Resampling.bilinear, tolerance=0,
    )
    if (out == NODATA).any():
        raise SystemExit("The tiles do not cover the whole area.")
    with rasterio.open(path, "w", **profile) as dst:
        dst.write(out, 1)
    print(f"Wrote {path.name}: {out.min():.1f} to {out.max():.1f} m")


def main():
    tiles = sorted(Path(sys.argv[1]).glob("*.tif"))
    with rasterio.open(SRTM) as srtm:
        profile = srtm.profile
    clip(tiles, profile, 0, OUT)
    clip(tiles, profile, MARGIN, OUT_WIDE)


if __name__ == "__main__":
    main()

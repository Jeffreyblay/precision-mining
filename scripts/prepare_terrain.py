"""Convert the elevation GeoTIFFs into files a browser can load.

Run from the project folder:  python scripts/prepare_terrain.py

Writes to web/data/:
  bare.bin, srtm.bin  elevations in metres, float32 little-endian, row by row
                      from the north-west corner
  terrain.json        grid size, cell size in metres, geographic bounds, and the
                      min/max across both surfaces
"""
import json
import math
from pathlib import Path

import rasterio

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {
    "bare": ROOT / "FABDEM_BareEarth_Nsuaem.tif",  # trees and buildings removed
    "srtm": ROOT / "SRTM_1ArcSec_Elevation_NSUAEM-TOP-new.tif",  # includes canopy
}
OUT = ROOT / "web" / "data"


def metres_per_degree(lat):
    """Length of one degree of longitude and latitude on WGS84 at this latitude."""
    a, e2 = 6378137.0, 0.00669437999014
    phi = math.radians(lat)
    w = 1 - e2 * math.sin(phi) ** 2
    lon_m = math.radians(1) * a * math.cos(phi) / math.sqrt(w)
    lat_m = math.radians(1) * a * (1 - e2) / w**1.5
    return lon_m, lat_m


def main():
    surfaces, grids = {}, set()
    for name, path in SOURCES.items():
        with rasterio.open(path) as src:
            if not src.crs.is_geographic:
                raise SystemExit("Expected a raster in degrees (WGS84).")
            surfaces[name] = src.read(1).astype("<f4")
            bounds, transform = src.bounds, src.transform
            grids.add((src.shape, transform))
    if len(grids) != 1:
        raise SystemExit("The rasters must share the same grid.")

    # The raster is in degrees but elevation is in metres. Both must be in
    # metres, or the terrain would be drawn wildly out of proportion.
    lon_m, lat_m = metres_per_degree((bounds.top + bounds.bottom) / 2)
    rows, cols = surfaces["srtm"].shape
    meta = {
        "cols": cols,
        "rows": rows,
        "cellX": transform.a * lon_m,
        "cellZ": -transform.e * lat_m,
        "min": float(min(h.min() for h in surfaces.values())),
        "max": float(max(h.max() for h in surfaces.values())),
        "bounds": dict(west=bounds.left, south=bounds.bottom, east=bounds.right, north=bounds.top),
    }

    OUT.mkdir(parents=True, exist_ok=True)
    for name, heights in surfaces.items():
        (OUT / f"{name}.bin").write_bytes(heights.tobytes())
    (OUT / "terrain.json").write_text(json.dumps(meta, indent=2))
    print(f"{cols} x {rows} cells of {meta['cellX']:.1f} x {meta['cellZ']:.1f} m, "
          f"elevation {meta['min']:.0f} to {meta['max']:.0f} m")


if __name__ == "__main__":
    main()

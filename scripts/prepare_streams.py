"""Work out where water flows, from the bare-ground elevation.

Run from the project folder:  python scripts/prepare_streams.py   (takes under a minute)

Writes to web/data/, on the same grid as the terrain files:
  flow.bin      uint8, which of the 8 neighbours each cell drains to (index into
                NEIGHBOURS below), or 255 if it drains off the map
  upstream.bin  float32, area in km2 that drains through each cell
  above.bin     float32, metres each cell sits above the stream it drains into
                (NaN if the water leaves the wider area without meeting one)
  distance.bin  float32, metres in a straight line to the nearest stream
"""
import heapq
from pathlib import Path

import numpy as np
import rasterio
from scipy.ndimage import distance_transform_edt

from prepare_terrain import metres_per_degree

ROOT = Path(__file__).resolve().parent.parent
WIDE = ROOT / "FABDEM_BareEarth_Surroundings.tif"
STUDY = ROOT / "FABDEM_BareEarth_Nsuaem.tif"
OUT = ROOT / "web" / "data"

# (row, col) steps, clockwise from north. web/hydrology.js uses the same order.
NEIGHBOURS = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
OFF_MAP = 255
STREAM_KM2 = 1.0  # a cell counts as a stream once this much land drains through it


def flow_directions(heights, cell_x, cell_z):
    """Return the direction each cell drains, and the order cells were reached.

    Works inwards from the map edge, always taking the lowest cell reached so
    far. Each cell drains to its steepest lower neighbour. At the bottom of a
    hollow there isn't one, so it drains back along the path that reached it:
    the lowest way out. Every cell therefore has a route to the map edge.
    """
    rows, cols = heights.shape
    # A border of already-visited cells saves checking for the map edge
    width = cols + 2
    padded = np.pad(heights, 1, constant_values=np.inf)
    z = padded.ravel().tolist()
    reached = bytearray(np.isinf(padded).ravel().tobytes())
    done = bytearray(len(z))
    direction = bytearray([OFF_MAP]) * len(z)
    steps = [
        (k, dr * width + dc, 1 / np.hypot(dr * cell_z, dc * cell_x).item())
        for k, (dr, dc) in enumerate(NEIGHBOURS)
    ]

    heap = []
    for r in range(1, rows + 1):
        for c in range(1, cols + 1) if r in (1, rows) else (1, cols):
            i = r * width + c
            reached[i] = 1
            heap.append((z[i], i))
    heapq.heapify(heap)

    order = []
    while heap:
        h, i = heapq.heappop(heap)
        done[i] = 1
        order.append(i)
        steepest = 0.0
        for k, step, per_metre in steps:
            j = i + step
            if done[j]:
                drop = (h - z[j]) * per_metre
                if drop > steepest:
                    steepest = drop
                    direction[i] = k
            elif not reached[j]:
                reached[j] = 1
                direction[j] = (k + 4) % 8  # way back out, unless something steeper turns up
                heapq.heappush(heap, (z[j], j))
    return direction, order, width


def upstream_area(direction, order, width, cell_km2):
    """Pass every cell's area downstream, from the last cell reached to the first."""
    area = [cell_km2] * len(direction)
    step = [dr * width + dc for dr, dc in NEIGHBOURS]
    for i in reversed(order):
        if direction[i] != OFF_MAP:
            area[i + step[direction[i]]] += area[i]
    return area


def height_above_stream(heights, direction, order, width, area):
    """Metres between each cell and the stream it drains into.

    Goes from the map edge upstream, so the cell below has always been handled
    already and can pass on the level of the stream it leads to.
    """
    z = np.pad(heights, 1).ravel().tolist()
    step = [dr * width + dc for dr, dc in NEIGHBOURS]
    stream_level = [float("nan")] * len(z)
    above = [float("nan")] * len(z)
    for i in order:
        if area[i] >= STREAM_KM2:
            stream_level[i] = z[i]
        elif direction[i] != OFF_MAP:
            stream_level[i] = stream_level[i + step[direction[i]]]
        above[i] = z[i] - stream_level[i]
    return np.maximum(above, 0)  # hollows can sit slightly below the stream


def main():
    with rasterio.open(WIDE) as src:
        heights, transform, bounds = src.read(1).astype(float), src.transform, src.bounds
    with rasterio.open(STUDY) as src:
        shape, study_transform = src.shape, src.transform

    lon_m, lat_m = metres_per_degree((bounds.top + bounds.bottom) / 2)
    cell_x, cell_z = transform.a * lon_m, -transform.e * lat_m
    direction, order, width = flow_directions(heights, cell_x, cell_z)
    area = upstream_area(direction, order, width, cell_x * cell_z / 1e6)
    above = height_above_stream(heights, direction, order, width, area)

    is_stream = np.array(area).reshape(-1, width)[1:-1, 1:-1] >= STREAM_KM2
    distance = np.pad(distance_transform_edt(~is_stream, sampling=(cell_z, cell_x)), 1)

    def study_part(values, dtype):
        grid = np.array(values, dtype).reshape(-1, width)[1:-1, 1:-1]
        col, row = ~transform * (study_transform.c, study_transform.f)
        row, col = round(row), round(col)
        return grid[row:row + shape[0], col:col + shape[1]]

    flow = study_part(np.frombuffer(direction, "u1"), "u1")
    upstream = study_part(area, "<f4")
    above = study_part(above, "<f4")
    distance = study_part(distance, "<f4")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "flow.bin").write_bytes(flow.tobytes())
    (OUT / "upstream.bin").write_bytes(upstream.tobytes())
    (OUT / "above.bin").write_bytes(above.tobytes())
    (OUT / "distance.bin").write_bytes(distance.tobytes())
    print(f"Largest stream in the study area drains {upstream.max():.0f} km2; "
          f"{(upstream >= 1).sum()} cells drain at least 1 km2")
    print("Within 1, 3, 5, 10 m of stream level: "
          + ", ".join(f"{(above <= m).mean():.0%}" for m in (1, 3, 5, 10))
          + f"; no stream found: {np.isnan(above).mean():.1%}")


if __name__ == "__main__":
    main()

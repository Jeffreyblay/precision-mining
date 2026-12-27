// Terrain calculations. No drawing code here, so it can be tested on its own.
//
// Positions are given as (col, row) in the raster grid and may be fractional:
// (0, 0) is the centre of the north-west cell. All results use true heights,
// never the exaggerated ones on screen.

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const clamp = (v, low, high) => Math.min(Math.max(v, low), high);

/** Scene position in metres (x = east, z = south, origin at the centre) to grid. */
export function sceneToGrid(meta, x, z) {
  return {
    col: clamp(x / meta.cellX + (meta.cols - 1) / 2, 0, meta.cols - 1),
    row: clamp(z / meta.cellZ + (meta.rows - 1) / 2, 0, meta.rows - 1),
  };
}

export function gridToScene(meta, { col, row }) {
  return {
    x: (col - (meta.cols - 1) / 2) * meta.cellX,
    z: (row - (meta.rows - 1) / 2) * meta.cellZ,
  };
}

export function gridToLonLat(meta, { col, row }) {
  const { west, east, north, south } = meta.bounds;
  // + 0.5 because the bounds are cell edges and grid positions are cell centres
  return {
    lon: west + ((col + 0.5) / meta.cols) * (east - west),
    lat: north - ((row + 0.5) / meta.rows) * (north - south),
  };
}

/** Elevation between cell centres, blended from the four nearest cells. */
export function elevationAt(meta, heights, { col, row }) {
  const c = Math.min(Math.floor(col), meta.cols - 2);
  const r = Math.min(Math.floor(row), meta.rows - 2);
  const fc = col - c;
  const fr = row - r;
  const i = r * meta.cols + c;
  const north = heights[i] * (1 - fc) + heights[i + 1] * fc;
  const south = heights[i + meta.cols] * (1 - fc) + heights[i + meta.cols + 1] * fc;
  return north * (1 - fr) + south * fr;
}

/**
 * Slope in degrees and the downhill compass direction, from the 3 x 3 block of
 * cells around the point (Horn's method, the one QGIS and ArcGIS use).
 */
export function slopeAt(meta, heights, { col, row }) {
  const c = clamp(Math.round(col), 1, meta.cols - 2);
  const r = clamp(Math.round(row), 1, meta.rows - 2);
  const h = (dc, dr) => heights[(r + dr) * meta.cols + c + dc];
  const riseEast =
    (h(1, -1) + 2 * h(1, 0) + h(1, 1) - h(-1, -1) - 2 * h(-1, 0) - h(-1, 1)) / (8 * meta.cellX);
  const riseSouth =
    (h(-1, 1) + 2 * h(0, 1) + h(1, 1) - h(-1, -1) - 2 * h(0, -1) - h(1, -1)) / (8 * meta.cellZ);

  const degrees = (Math.atan(Math.hypot(riseEast, riseSouth)) * 180) / Math.PI;
  // Downhill is opposite to the rise. Bearing is clockwise from north.
  const bearing = ((Math.atan2(-riseEast, riseSouth) * 180) / Math.PI + 360) % 360;
  return { degrees, bearing, compass: COMPASS[Math.round(bearing / 45) % 8] };
}

/** Elevations along a straight line, about one sample per raster cell. */
export function profileBetween(meta, surfaces, start, end) {
  const length = Math.hypot(
    (end.col - start.col) * meta.cellX, (end.row - start.row) * meta.cellZ,
  );
  const steps = Math.max(1, Math.round(length / Math.min(meta.cellX, meta.cellZ)));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const point = {
      col: start.col + (end.col - start.col) * t,
      row: start.row + (end.row - start.row) * t,
    };
    return {
      ...point,
      distance: length * t,
      bare: elevationAt(meta, surfaces.bare, point),
      srtm: elevationAt(meta, surfaces.srtm, point),
    };
  });
}

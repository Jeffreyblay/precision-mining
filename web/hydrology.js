// Stream and runoff calculations, using the files from prepare_streams.py.
// No drawing code here, so it can be tested on its own.

// (row, col) steps, clockwise from north. Same order as in prepare_streams.py.
const NEIGHBOURS = [[-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1]];

/** The cell this one drains to, or null if the water leaves the map. */
export function downstream(meta, flow, { col, row }) {
  const step = NEIGHBOURS[flow[row * meta.cols + col]];
  if (!step) return null;
  const next = { row: row + step[0], col: col + step[1] };
  const inside = next.row >= 0 && next.row < meta.rows && next.col >= 0 && next.col < meta.cols;
  return inside ? next : null;
}

/** Follow the water from a point to the edge of the map. */
export function traceRunoff(meta, flow, upstream, start) {
  const path = [];
  let distance = 0;
  let cell = { col: Math.round(start.col), row: Math.round(start.row) };
  while (cell) {
    path.push({ ...cell, distance, upstream: upstream[cell.row * meta.cols + cell.col] });
    const next = downstream(meta, flow, cell);
    if (next) {
      distance += Math.hypot(
        (next.col - cell.col) * meta.cellX, (next.row - cell.row) * meta.cellZ,
      );
    }
    cell = next;
  }
  return path;
}

/** Pairs of cells joined by a stream that drains at least minArea km2. */
export function streamSegments(meta, flow, upstream, minArea) {
  const segments = [];
  for (let i = 0; i < upstream.length; i++) {
    if (upstream[i] < minArea) continue;
    const from = { col: i % meta.cols, row: Math.floor(i / meta.cols) };
    const to = downstream(meta, flow, from);
    if (to) segments.push({ from, to, area: upstream[i] });
  }
  return segments;
}

// Finds ground that passes every rule. No drawing code here, so it can be
// tested on its own.

/**
 * layers: slope (degrees), above (metres above the stream), distance (metres to
 *         the nearest stream), one value per cell
 * rules:  maxSlope, minAbove, minDistance, in the same units
 *
 * Returns passes (1 or 0 per cell) and areas: connected patches of passing
 * cells, largest first, each with its cell count and a point inside it.
 */
export function findSites(meta, layers, rules) {
  const total = meta.cols * meta.rows;
  const passes = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    passes[i] =
      layers.slope[i] <= rules.maxSlope &&
      layers.above[i] >= rules.minAbove && // unknown (NaN) never passes
      layers.distance[i] >= rules.minDistance ? 1 : 0;
  }

  // Collect patches by spreading out from each cell to its N, S, E, W neighbours
  const areas = [];
  const seen = new Uint8Array(total);
  for (let first = 0; first < total; first++) {
    if (!passes[first] || seen[first]) continue;
    const cells = [first];
    seen[first] = 1;
    let colSum = 0;
    let rowSum = 0;
    for (let k = 0; k < cells.length; k++) { // cells grows while we go through it
      const i = cells[k];
      const col = i % meta.cols;
      const row = Math.floor(i / meta.cols);
      colSum += col;
      rowSum += row;
      const visit = (j) => {
        if (passes[j] && !seen[j]) {
          seen[j] = 1;
          cells.push(j);
        }
      };
      if (col > 0) visit(i - 1);
      if (col < meta.cols - 1) visit(i + 1);
      if (row > 0) visit(i - meta.cols);
      if (row < meta.rows - 1) visit(i + meta.cols);
    }
    areas.push({ cells, col: colSum / cells.length, row: rowSum / cells.length });
  }
  areas.sort((a, b) => b.cells.length - a.cells.length);

  return {
    passes,
    count: passes.reduce((n, p) => n + p, 0),
    areas: areas.map(({ cells, col, row }) => ({
      count: cells.length, point: closestCell(meta, cells, col, row),
    })),
  };
}

/** The middle of a curved patch can fall outside it, so use its closest own cell. */
function closestCell(meta, cells, col, row) {
  let best = null;
  let bestGap = Infinity;
  for (const i of cells) {
    const c = i % meta.cols;
    const r = Math.floor(i / meta.cols);
    const gap = (c - col) ** 2 + (r - row) ** 2;
    if (gap < bestGap) {
      bestGap = gap;
      best = { col: c, row: r };
    }
  }
  return best;
}

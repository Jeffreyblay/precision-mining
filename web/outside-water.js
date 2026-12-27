// Water that reaches the map from land outside it, using inflow.json from
// prepare_streams.py. No drawing code here, so it can be tested on its own.

import { soakedDuring } from "./flood-sim.js";

// Metres per second, averaged over slopes and streams. Chosen by simulating a
// small window of the map this way and comparing it with the full simulation.
const TRAVEL_SPEED = 0.3;

export class OutsideWater {
  /** data: { band, inflows: [{ cell, km2 per distance band }] } */
  constructor(data, soil, speed = TRAVEL_SPEED) {
    this.soil = soil;
    this.inflows = data.inflows.map(({ cell, km2 }) => ({
      cell,
      parts: km2
        .map((area, b) => ({ area: area * 1e6, delay: ((b + 0.5) * data.band) / speed }))
        .filter(({ area }) => area > 0),
    }));
    this.inSoil = 0; // metres soaked in outside so far
    this.times = [0];
    this.runoff = [0]; // metres of water that has run off by each time
  }

  /** Rain falls outside for dt seconds. rain: metres of water per second. */
  rainFor(dt, rain) {
    const fallen = rain * dt;
    const soaked = this.soil && fallen > 0
      ? Math.min(fallen, soakedDuring(dt, this.inSoil, this.soil)) : 0;
    this.inSoil += soaked;
    this.times.push(this.times.at(-1) + dt);
    this.runoff.push(this.runoff.at(-1) + fallen - soaked);
  }

  runoffBy(time) {
    const { times, runoff } = this;
    if (time <= 0) return 0;
    if (time >= times.at(-1)) return runoff.at(-1);
    let low = 0;
    let high = times.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (times[middle] <= time) low = middle;
      else high = middle;
    }
    const part = (time - times[low]) / (times[high] - times[low]);
    return runoff[low] + part * (runoff[high] - runoff[low]);
  }

  /** Water arriving between two times, as [{ cell, volume in m3 }]. */
  arriving(from, to) {
    const delays = new Map(); // many inflows share the same delays
    const ranOff = (delay) => {
      if (!delays.has(delay)) {
        delays.set(delay, this.runoffBy(to - delay) - this.runoffBy(from - delay));
      }
      return delays.get(delay);
    };
    return this.inflows.map(({ cell, parts }) => ({
      cell, volume: parts.reduce((sum, { area, delay }) => sum + area * ranOff(delay), 0),
    }));
  }
}

/**
 * How water behaves at each cell on the map edge, for FloodSim.edges:
 * -1 leaves the map, -2 stays in (the ground outside slopes towards the map),
 * otherwise the cell where water leaving here comes back in.
 */
export function edgeRules(meta, flow, data, leavesMap) {
  const LEAVES = -1;
  const CLOSED = -2;
  const { cols, rows } = meta;
  const edges = new Int32Array(cols * rows).fill(LEAVES);
  const entries = new Set(data.inflows.map(({ cell }) => cell));
  for (const [, entry] of data.returns) entries.add(entry);
  for (const cell of entries) if (!leavesMap(cell)) edges[cell] = CLOSED;

  // A flooded stream is wider than one cell, so its neighbours return water too
  const onEdge = (c, r) => c === 0 || r === 0 || c === cols - 1 || r === rows - 1;
  const exits = new Map(data.returns);
  for (const [exit, entry] of exits) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const c = (exit % cols) + dc;
        const r = Math.floor(exit / cols) + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows || !onEdge(c, r)) continue;
        const cell = r * cols + c;
        if (edges[cell] === LEAVES && !exits.has(cell) && !leavesMap(cell)) edges[cell] = entry;
      }
    }
  }
  for (const [exit, entry] of exits) edges[exit] = entry;
  return edges;
}

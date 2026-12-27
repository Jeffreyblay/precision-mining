// Simulates rain running off the terrain. No drawing code here, so it can be
// tested on its own.
//
// Method: the "local inertial" form of the shallow water equations (Bates et
// al. 2010, used by the LISFLOOD-FP flood model). Water moves between each cell
// and its 4 neighbours, pushed by differences in water level and slowed by
// friction with the ground.

import { downstream } from "./hydrology.js";

const GRAVITY = 9.81;
const FRICTION = 0.06; // Manning's n where land cover is ignored
const THIN = 0.0002; // metres; films thinner than this stay put
const MIN_EDGE_SLOPE = 0.001; // lets water leave where the map edge is flat

// Powers of the water depth take most of the running time, so they are worked
// out once. The table is indexed by the leading bits of the depth stored as a
// 32-bit float, which spaces entries evenly in relative terms: every lookup is
// within 0.1% of the exact value.
const TABLE_SHIFT = 13;
const asFloat = new Float32Array(1);
const asInt = new Int32Array(asFloat.buffer);
const tableIndex = (depth) => {
  asFloat[0] = depth;
  return asInt[0] >> TABLE_SHIFT;
};
const TABLE_START = tableIndex(THIN);
const TABLE_SIZE = tableIndex(1000) - TABLE_START + 1; // far deeper than any flood here
const RESISTANCE = new Float32Array(TABLE_SIZE); // depth ^ (-7/3)
const WAVE_FLOW = new Float32Array(TABLE_SIZE); // depth x wave speed
for (let k = 0; k < TABLE_SIZE; k++) {
  asInt[0] = ((k + TABLE_START) << TABLE_SHIFT) + (1 << (TABLE_SHIFT - 1)); // middle of the entry
  const depth = asFloat[0];
  RESISTANCE[k] = depth ** (-7 / 3);
  WAVE_FLOW[k] = depth * Math.sqrt(GRAVITY * depth);
}

/**
 * Elevation data has false hollows and dams, where noise or leftover trees
 * block a valley. This lowers cells just enough that every flow path from
 * prepare_streams.py runs downhill without a barrier.
 */
export function openFlowPaths(meta, heights, flow) {
  const bed = Float64Array.from(heights);
  const total = bed.length;
  const next = new Int32Array(total).fill(-1);
  const waiting = new Uint8Array(total); // upstream neighbours not handled yet
  for (let i = 0; i < total; i++) {
    const to = downstream(meta, flow, { col: i % meta.cols, row: Math.floor(i / meta.cols) });
    if (!to) continue;
    next[i] = to.row * meta.cols + to.col;
    waiting[next[i]]++;
  }
  const ready = [];
  for (let i = 0; i < total; i++) if (!waiting[i]) ready.push(i);
  while (ready.length) {
    const i = ready.pop();
    const j = next[i];
    if (j < 0) continue;
    const dc = (j % meta.cols) - (i % meta.cols);
    if (dc !== 0 && Math.abs(j - i) > 1) {
      // Water can't move diagonally, so open the lower of the two corner cells
      const a = i + dc;
      const b = j - dc;
      const corner = bed[a] < bed[b] ? a : b;
      bed[corner] = Math.min(bed[corner], bed[i]);
    }
    bed[j] = Math.min(bed[j], bed[i]);
    if (--waiting[j] === 0) ready.push(j);
  }
  return bed;
}

/**
 * Green-Ampt: the most water (metres) the soil can take in during dt seconds,
 * when it has already taken in some. Dry soil pulls water down quickly. As more
 * soaks in, the pull weakens until only the soil's conductivity is left.
 */
export function soakedDuring(dt, already, { conductivity, pull }) {
  const base = conductivity * dt;
  const b = base - 2 * already;
  return 0.5 * (b + Math.sqrt(b * b + 8 * base * (already + pull)));
}

export class FloodSim {
  /**
   * bed: ground height per cell in metres
   * soil: from soilSettings in rain-and-soil.js, or null if nothing soaks in
   * edges: from edgeRules in outside-water.js, or null if water just leaves
   * channels: Channels from channels.js, or null for none
   * ground: from groundFor in land-cover.js, or null if the ground is the same everywhere
   */
  constructor({ cols, rows, cellX, cellZ }, bed, soil = null, edges = null, channels = null, ground = null) {
    Object.assign(this, { cols, rows, cellX, cellZ, bed, soil, edges, channels });
    const total = cols * rows;
    this.depth = new Float64Array(total); // metres
    this.peak = new Float32Array(total); // deepest so far
    this.east = new Float32Array(total); // flow to the next cell east, m2/s
    this.south = new Float32Array(total); // flow to the next cell south, m2/s
    this.share = new Float32Array(total);
    this.inSoil = new Float32Array(total); // metres soaked in so far
    this.friction = ground?.friction ?? new Float32Array(total).fill(FRICTION);
    this.soaking = ground?.soaking ?? null; // soaks in this many times faster
    // Friction squared on the side shared with the next cell east and south
    const shared = (offset) => this.friction.map((n, i) =>
      ((n + (this.friction[i + offset] ?? n)) / 2) ** 2);
    this.eastDrag = shared(1);
    this.southDrag = shared(cols);
    this.time = 0; // seconds
    this.rained = 0; // m3
    this.soaked = 0; // m3
    this.entered = 0; // m3 that has flowed in from outside the map
    this.left = 0; // m3 that has left the map
    this.deepest = 0;
  }

  /** Longest stable step: a wave must not cross a cell within one step. */
  stableStep() {
    const cell = Math.min(this.cellX, this.cellZ);
    return Math.min(10, (0.6 * cell) / Math.sqrt(GRAVITY * Math.max(this.deepest, 0.1)));
  }

  /** Add water flowing in from outside: [{ cell, volume in m3 }]. */
  addInflow(arriving) {
    const area = this.cellX * this.cellZ;
    for (const { cell, volume } of arriving) {
      this.depth[cell] += volume / area;
      this.entered += volume;
    }
  }

  /** Advance dt seconds. rain: metres of water per second, falling everywhere. */
  step(dt, rain) {
    const { cols, rows, cellX, cellZ, bed, depth, peak, east, south, share } = this;
    const total = cols * rows;

    if (rain > 0) {
      const added = rain * dt;
      for (let i = 0; i < total; i++) depth[i] += added;
      this.rained += added * total * cellX * cellZ;
    }
    if (this.soil) this.soakIn(dt);

    // Flow across each side shared by two cells: east first, then south
    const dragFactor = 4 * GRAVITY * dt;
    for (let axis = 0; axis < 2; axis++) {
      const flow = axis ? south : east;
      const rough = axis ? this.southDrag : this.eastDrag;
      const offset = axis ? cols : 1;
      const push = (GRAVITY * dt) / (axis ? cellZ : cellX);
      const lastRow = axis ? rows - 1 : rows;
      const lastCol = axis ? cols : cols - 1;
      for (let r = 0; r < lastRow; r++) {
        for (let i = r * cols, end = i + lastCol; i < end; i++) {
          const j = i + offset;
          const bedI = bed[i];
          const bedJ = bed[j];
          const levelI = bedI + depth[i];
          const levelJ = bedJ + depth[j];
          const water = (levelI > levelJ ? levelI : levelJ) - (bedI > bedJ ? bedI : bedJ);
          if (water < THIN) {
            flow[i] = 0;
            continue;
          }
          // Friction grows with the square of the flow. Solving that exactly for
          // the new flow keeps thin, fast water from overshooting back and forth.
          const pushed = flow[i] - push * water * (levelJ - levelI);
          asFloat[0] = water;
          const k = (asInt[0] >> TABLE_SHIFT) - TABLE_START;
          const drag = dragFactor * rough[i] * RESISTANCE[k];
          const result = (2 * pushed) /
            (1 + Math.sqrt(1 + drag * (pushed < 0 ? -pushed : pushed)));
          const limit = WAVE_FLOW[k]; // no faster than a wave
          flow[i] = result > limit ? limit : result < -limit ? -limit : result;
        }
      }
    }

    // A cell can't give away more water than it holds. The last column of east
    // and the last row of south are always 0, so i - 1 is safe at row starts.
    const perX = dt / cellX;
    const perZ = dt / cellZ;
    for (let i = 0; i < total; i++) {
      const e = east[i];
      const s = south[i];
      const w = i > 0 ? east[i - 1] : 0;
      const n = i >= cols ? south[i - cols] : 0;
      const out = ((e > 0 ? e : 0) - (w < 0 ? w : 0)) * perX
        + ((s > 0 ? s : 0) - (n < 0 ? n : 0)) * perZ;
      share[i] = out > depth[i] ? depth[i] / out : 1;
    }
    for (let i = 0; i < total; i++) {
      const e = east[i];
      if (e !== 0) {
        const moved = (east[i] = e * share[e > 0 ? i : i + 1]) * perX;
        depth[i] -= moved;
        depth[i + 1] += moved;
      }
      const s = south[i];
      if (s !== 0) {
        const moved = (south[i] = s * share[s > 0 ? i : i + cols]) * perZ;
        depth[i] -= moved;
        depth[i + cols] += moved;
      }
    }

    for (let c = 0; c < cols; c++) {
      this.drainEdge(c, c + cols, cellZ, dt);
      this.drainEdge(total - cols + c, total - 2 * cols + c, cellZ, dt);
    }
    for (let r = 0; r < rows; r++) {
      this.drainEdge(r * cols, r * cols + 1, cellX, dt);
      this.drainEdge(r * cols + cols - 1, r * cols + cols - 2, cellX, dt);
    }

    this.channels?.step(dt, depth, (cell, volume) => {
      const rule = this.edges ? this.edges[cell] : -1;
      if (rule >= 0) depth[rule] += volume / (cellX * cellZ);
      else this.left += volume;
    });

    let deepest = 0;
    for (let i = 0; i < total; i++) {
      if (depth[i] < 0) depth[i] = 0; // rounding only
      if (depth[i] > deepest) deepest = depth[i];
      if (depth[i] > peak[i]) peak[i] = depth[i];
    }
    this.deepest = deepest;
    this.time += dt;
  }

  /** Standing and flowing water keeps soaking in, not just rain. */
  soakIn(dt) {
    const { depth, inSoil, soaking } = this;
    const soil = { ...this.soil };
    const { conductivity } = this.soil;
    let sum = 0;
    for (let i = 0; i < depth.length; i++) {
      const water = depth[i];
      if (water <= 0) continue;
      if (soaking) soil.conductivity = conductivity * soaking[i];
      const most = soakedDuring(dt, inSoil[i], soil);
      const taken = most < water ? most : water;
      depth[i] = water - taken;
      inSoil[i] += taken;
      sum += taken;
    }
    this.soaked += sum * this.cellX * this.cellZ;
  }

  /** Let water run off the map, as if the ground kept sloping the same way. */
  drainEdge(edge, inside, size, dt) {
    const h = this.depth[edge];
    if (h < THIN) return;
    const rule = this.edges ? this.edges[edge] : -1;
    if (rule === -2) return;
    const slope = (this.bed[inside] - this.bed[edge]) / size;
    if (slope < 0) return; // the ground rises towards the edge
    const speed = (Math.cbrt(h) ** 2 * Math.sqrt(Math.max(slope, MIN_EDGE_SLOPE))) / this.friction[edge];
    const lost = Math.min(h, (h * speed * dt) / size);
    this.depth[edge] -= lost;
    if (rule >= 0) this.depth[rule] += lost;
    else this.left += lost * this.cellX * this.cellZ;
  }

  /** Water on the map in m3, including channels. */
  volume() {
    let sum = 0;
    for (const h of this.depth) sum += h;
    return sum * this.cellX * this.cellZ + (this.channels?.volume() ?? 0);
  }
}

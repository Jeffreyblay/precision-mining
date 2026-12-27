// Stream channels narrower than a map cell, for the flood simulation. No drawing
// code here, so it can be tested on its own.
//
// Each stream cell gets a channel cut below the ground, joined to the next one
// downstream. Water fills the channel first and only spreads over the ground
// once the channel is full (the idea behind the sub-grid channels of Neal et
// al. 2012). Flow uses the same equations as the ground.

import { downstream } from "./hydrology.js";

const GRAVITY = 9.81;
const FRICTION = 0.04; // Manning's n for a natural stream with some weeds and bends
const STREAM_KM2 = 1; // as in prepare_streams.py
const START_FULL = 1 / 3; // share of the channel depth holding water before the storm
const MIN_EDGE_SLOPE = 0.001;

/** Multiplies the estimated width and depth. */
export const CHANNEL_SIZES = { none: 0, small: 0.5, standard: 1, large: 2 };

/**
 * Width and depth in metres of a full channel, from the land it drains in km2.
 * These are the default estimates of the SWAT watershed model, not measurements.
 */
export const channelSize = (km2) => ({ width: 1.29 * km2 ** 0.6, depth: 0.13 * km2 ** 0.4 });

export class Channels {
  constructor(meta, bed, flow, upstream, scale = 1) {
    const { cols, cellX, cellZ } = meta;
    const cells = [];
    const index = new Map();
    upstream.forEach((km2, i) => {
      if (km2 >= STREAM_KM2) {
        index.set(i, cells.length);
        cells.push(i);
      }
    });
    const count = cells.length;
    this.cells = Int32Array.from(cells);
    this.next = new Int32Array(count).fill(-1); // channel downstream, or -1 at the map edge
    this.length = new Float64Array(count);
    this.width = new Float64Array(count);
    this.bottom = new Float64Array(count); // height of the channel floor
    this.full = new Float64Array(count); // m3 the channel holds
    this.water = new Float64Array(count); // m3 in it now
    this.flow = new Float64Array(count); // m3 per second to the next channel
    this.share = new Float64Array(count);
    this.level = new Float64Array(count);
    this.cellArea = cellX * cellZ;
    this.edgeSlope = new Float64Array(count).fill(MIN_EDGE_SLOPE);
    cells.forEach((i, k) => {
      const at = { col: i % cols, row: Math.floor(i / cols) };
      const to = downstream(meta, flow, at);
      this.length[k] = to
        ? Math.hypot((to.col - at.col) * cellX, (to.row - at.row) * cellZ) : cellX;
      if (to) this.next[k] = index.get(to.row * cols + to.col);
      const size = channelSize(upstream[i]);
      this.width[k] = Math.min(size.width * scale, 0.9 * Math.min(cellX, cellZ));
      const depth = size.depth * scale;
      this.bottom[k] = bed[i] - depth;
      this.full[k] = this.width[k] * this.length[k] * depth;
      this.water[k] = this.full[k] * START_FULL;
    });
    for (let k = 0; k < count; k++) { // keep the last slope where a stream leaves the map
      const j = this.next[k];
      if (j >= 0 && this.next[j] < 0) {
        this.edgeSlope[j] = Math.max(
          this.edgeSlope[j], (this.bottom[k] - this.bottom[j]) / this.length[k],
        );
      }
    }
    this.startVolume = this.volume();
  }

  volume() {
    return this.water.reduce((a, b) => a + b, 0);
  }

  /**
   * Advance dt seconds. depth: water over the ground per cell in metres, changed
   * in place. leave(cell, m3) is called for water running off the map edge.
   */
  step(dt, depth, leave) {
    const { cells, next, length, width, bottom, full, water, flow, share, level, cellArea } = this;
    const count = cells.length;

    for (let k = 0; k < count; k++) {
      // Water over the ground drains into the channel until it is full
      const i = cells[k];
      const room = full[k] - water[k];
      if (room > 0 && depth[i] > 0) {
        const moved = Math.min(room, depth[i] * cellArea);
        water[k] += moved;
        depth[i] -= moved / cellArea;
      }
      level[k] = bottom[k] + water[k] / (width[k] * length[k]) + depth[i];
    }

    share.fill(0); // first used to add up what leaves each channel
    for (let k = 0; k < count; k++) {
      const j = next[k];
      const deep = j >= 0
        ? Math.max(level[k], level[j]) - Math.max(bottom[k], bottom[j]) : level[k] - bottom[k];
      if (deep < 0.001) {
        flow[k] = 0;
        continue;
      }
      const slope = j >= 0 ? (level[k] - level[j]) / length[k] : this.edgeSlope[k];
      const across = j >= 0 ? Math.min(width[k], width[j]) : width[k];
      const section = across * deep;
      const radius = section / (across + 2 * deep); // friction from the floor and both banks
      const pushed = flow[k] + GRAVITY * section * slope * dt;
      const drag = (GRAVITY * dt * FRICTION * FRICTION) / (section * radius ** (4 / 3));
      const result = (2 * pushed) / (1 + Math.sqrt(1 + 4 * drag * Math.abs(pushed)));
      const limit = section * Math.sqrt(GRAVITY * deep); // no faster than a wave
      flow[k] = Math.max(-limit, Math.min(limit, result));
      if (flow[k] > 0) share[k] += flow[k] * dt;
      else if (j >= 0) share[j] -= flow[k] * dt;
    }
    for (let k = 0; k < count; k++) { // can't give away more than is there
      const held = water[k] + depth[cells[k]] * cellArea;
      share[k] = share[k] > held ? held / share[k] : 1;
    }
    for (let k = 0; k < count; k++) {
      const j = next[k];
      flow[k] *= share[flow[k] > 0 || j < 0 ? k : j];
      const moved = flow[k] * dt;
      water[k] -= moved;
      if (j >= 0) water[j] += moved;
      else if (moved > 0) leave(cells[k], moved);
    }

    for (let k = 0; k < count; k++) {
      // A full channel spills over the ground; an overdrawn one takes water back
      const i = cells[k];
      const spare = water[k] > full[k] ? water[k] - full[k] : Math.min(water[k], 0);
      if (spare !== 0) {
        water[k] -= spare;
        depth[i] = Math.max(0, depth[i] + spare / cellArea);
      }
    }
  }
}

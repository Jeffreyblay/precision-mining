// Runs the flood simulation on its own thread, so the 3D view stays smooth.
//
// Receives: init, run, pause, reset (with the next storm), show (current or peak)
// Sends:    ready (ground heights used), frame (water depth, currents, figures)

import { CHANNEL_SIZES, Channels } from "./channels.js";
import { FloodSim, openFlowPaths } from "./flood-sim.js";
import { downstream } from "./hydrology.js";
import { averageSoil, groundFor, landCoverFor } from "./land-cover.js";
import { OutsideWater, edgeRules } from "./outside-water.js";
import { rainBetween, stormLength } from "./rain-and-soil.js";

const FLOODED = 0.3; // metres of water that counts as flooded, about knee height
const DRAIN_HOURS = 12; // how long to keep going after the rain stops
const CHUNK = 60; // milliseconds of calculation between frames

let sim = null;
let meta = null;
let bed = null;
let flow = null; // which way each cell drains
let upstream = null; // km2 draining through each cell
let mapped = null; // land cover of each cell in 2024
let edges = null; // what happens to water at the map edge
let inflow = null; // data from inflow.json
let outside = null; // OutsideWater for this storm
let storm = null; // rain pattern, see rain-and-soil.js
let rate = 0; // mm per hour falling now
let running = false;
let showPeak = false;

function newStorm({ storm: pattern, soil, channels, landCover }) {
  storm = pattern;
  rate = 0;
  const scale = CHANNEL_SIZES[channels];
  sim = new FloodSim(
    meta, bed, soil, edges, scale > 0 ? new Channels(meta, bed, flow, upstream, scale) : null,
    groundFor(landCoverFor(landCover, mapped)),
  );
  outside = new OutsideWater(
    inflow, averageSoil(soil, landCover === "none" ? null : mapped), // what-ifs change the map only
  );
}

const isRaining = () => sim.time < stormLength(storm);
const isFinished = () => sim.time >= stormLength(storm) + DRAIN_HOURS * 3600;

function sendFrame() {
  const { depth, peak, east, south } = sim;
  const { cols } = meta;
  const total = depth.length;
  const water = Float32Array.from(showPeak ? peak : depth);
  const current = new Float32Array(total * 2); // metres per second: east, south
  let flooded = 0;
  let deepest = 0;
  for (let i = 0; i < total; i++) {
    if (water[i] > FLOODED) flooded++;
    if (water[i] > deepest) deepest = water[i];
    if (depth[i] > 0.02) {
      current[2 * i] = (east[i] + (i > 0 ? east[i - 1] : 0)) / (2 * depth[i]);
      current[2 * i + 1] = (south[i] + (i >= cols ? south[i - cols] : 0)) / (2 * depth[i]);
    }
  }
  postMessage({
    type: "frame", water, current, deepest, running,
    time: sim.time,
    rate,
    soakedMm: (sim.soaked / (total * meta.cellX * meta.cellZ)) * 1000,
    enteredM3: sim.entered,
    rainedMm: (sim.rained / (total * meta.cellX * meta.cellZ)) * 1000,
    raining: sim.time > 0 && isRaining(),
    finished: isFinished(),
    floodedKm2: (flooded * meta.cellX * meta.cellZ) / 1e6,
  }, [water.buffer, current.buffer]);
}

function loop() {
  if (!running) return;
  const until = performance.now() + CHUNK;
  while (performance.now() < until && !isFinished()) {
    const dt = sim.stableStep();
    const mm = rainBetween(storm, sim.time, sim.time + dt);
    rate = (mm / dt) * 3600;
    const rain = mm / 1000 / dt; // metres per second
    outside.rainFor(dt, rain);
    sim.addInflow(outside.arriving(sim.time, sim.time + dt));
    sim.step(dt, rain);
  }
  if (isFinished()) running = false;
  sendFrame();
  setTimeout(loop); // lets messages such as pause come in
}

onmessage = ({ data }) => {
  switch (data.type) {
    case "init":
      meta = data.meta;
      ({ flow, upstream, mapped } = data);
      bed = openFlowPaths(meta, data.heights, flow);
      inflow = data.inflow;
      edges = edgeRules(meta, flow, inflow, (cell) =>
        !downstream(meta, flow, { col: cell % meta.cols, row: Math.floor(cell / meta.cols) }));
      newStorm(data);
      postMessage({ type: "ready", bed: Float32Array.from(bed) });
      break;
    case "run":
      if (!running) {
        running = true;
        loop();
      }
      break;
    case "pause":
      running = false;
      sendFrame();
      break;
    case "reset":
      running = false;
      newStorm(data);
      sendFrame();
      break;
    case "show":
      showPeak = data.peak;
      sendFrame();
      break;
  }
};

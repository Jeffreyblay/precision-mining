// Runs the flood simulation on its own thread, so the 3D view stays smooth.
//
// Receives: init, storm (rain settings), run, pause, reset, show (current or peak)
// Sends:    ready (ground heights used), frame (water depth, currents, figures)

import { FloodSim, openFlowPaths } from "./flood-sim.js";

const FLOODED = 0.3; // metres of water that counts as flooded, about knee height
const DRAIN_HOURS = 12; // how long to keep going after the rain stops
const CHUNK = 60; // milliseconds of calculation between frames

let sim = null;
let meta = null;
let bed = null;
let storm = null; // { rate: mm per hour, hours, soak: share that soaks in }
let running = false;
let showPeak = false;

const isRaining = () => sim.time < storm.hours * 3600;
const isFinished = () => sim.time >= (storm.hours + DRAIN_HOURS) * 3600;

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
    raining: sim.time > 0 && isRaining(),
    finished: isFinished(),
    floodedKm2: (flooded * meta.cellX * meta.cellZ) / 1e6,
  }, [water.buffer, current.buffer]);
}

function loop() {
  if (!running) return;
  const until = performance.now() + CHUNK;
  while (performance.now() < until && !isFinished()) {
    let dt = sim.stableStep();
    if (isRaining()) dt = Math.min(dt, storm.hours * 3600 - sim.time + 0.001);
    const runoff = isRaining() ? (storm.rate / 1000 / 3600) * (1 - storm.soak) : 0;
    sim.step(dt, runoff);
  }
  if (isFinished()) running = false;
  sendFrame();
  setTimeout(loop); // lets messages such as pause come in
}

onmessage = ({ data }) => {
  switch (data.type) {
    case "init":
      meta = data.meta;
      bed = openFlowPaths(meta, data.heights, data.flow);
      sim = new FloodSim(meta, bed);
      postMessage({ type: "ready", bed: Float32Array.from(bed) });
      break;
    case "storm":
      storm = data.storm;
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
      sim = new FloodSim(meta, bed);
      sendFrame();
      break;
    case "show":
      showPeak = data.peak;
      sendFrame();
      break;
  }
};

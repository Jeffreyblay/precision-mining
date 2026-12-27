import { createRain, createWater } from "./flood-view.js";

const $ = (id) => document.getElementById(id);

/**
 * The Rainstorm section: controls, simulation and drawing.
 * onStart is called when a new storm begins, onFrame when the water changes.
 */
export function setupStorm({ meta, surfaces, water, mesh, scene, onStart, onFrame }) {
  const view = createWater(mesh.geometry);
  mesh.add(view.mesh);
  const rain = createRain(meta.cols * meta.cellX, meta.rows * meta.cellZ);
  scene.add(rain.lines);

  const storm = { rate: 0, hours: 0, soak: 0 };
  let worker = null;
  let bed = null;
  let latest = null; // last frame from the simulation

  const send = (type, extra) => worker?.postMessage({ type, ...extra });

  function draw() {
    view.mesh.visible = Boolean(latest) && latest.time > 0;
    if (view.mesh.visible) view.update(latest.water, latest.current, bed, meta.min);
  }

  function showStatus() {
    const button = $("stormRun");
    if (!latest || latest.time === 0) {
      const total = storm.rate * storm.hours;
      $("stormStatus").textContent =
        `${total.toFixed(0)} mm of rain, ${(total * (1 - storm.soak)).toFixed(0)} mm runs off.`;
      button.textContent = "Start storm";
      button.disabled = false;
      return;
    }
    const minutes = Math.floor(latest.time / 60);
    const clock = `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
    const state = latest.finished ? "finished" : latest.raining ? "raining" : "rain over, draining";
    $("stormStatus").textContent =
      `${clock}, ${state}. ${latest.floodedKm2.toFixed(1)} km² under more than 0.3 m, ` +
      `deepest ${latest.deepest.toFixed(1)} m.`;
    button.textContent = latest.running ? "Pause" : "Resume";
    button.disabled = latest.finished;
  }

  function onMessage({ data }) {
    if (data.type === "ready") {
      bed = data.bed;
      return;
    }
    latest = data;
    rain.setRate(data.raining && data.running ? storm.rate : 0);
    draw();
    showStatus();
    onFrame();
  }

  function startWorker() {
    worker = new Worker(new URL("./flood-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = onMessage;
    worker.onerror = () => { $("stormStatus").textContent = "The simulation could not start."; };
    send("init", { meta, heights: surfaces.bare, flow: water.flow });
    send("storm", { storm });
    if ($("stormPeak").checked) send("show", { peak: true });
  }

  $("stormRun").addEventListener("click", () => {
    if (latest?.running) {
      send("pause");
      return;
    }
    if (!worker) startWorker();
    if (!latest || latest.time === 0) onStart();
    send("run");
  });
  $("stormReset").addEventListener("click", () => send("reset"));
  $("stormPeak").addEventListener("change", (event) => send("show", { peak: event.target.checked }));

  return {
    /** Change rate (mm per hour), hours or soak (0 to 1), also mid-storm. */
    set(key, value) {
      storm[key] = value;
      send("storm", { storm });
      showStatus();
    },
    redraw: draw,
    depthAt: (cell) => (view.mesh.visible ? latest.water[cell] : null),
    animate(seconds, elapsed) {
      view.animate(seconds);
      return rain.animate(seconds, elapsed);
    },
  };
}

import { createRain, createWater } from "./flood-view.js";
import { designStorm, soilSettings, stormLength, stormPeak, stormTotal } from "./rain-and-soil.js";

const $ = (id) => document.getElementById(id);

/**
 * The Rainstorm section: controls, simulation and drawing.
 * recorded: real storms from prepare_storms.py. onStart is called when a new storm begins, onFrame when the water changes.
 */
export function setupStorm({ meta, surfaces, water, landCover, recorded, mesh, scene, onStart, onFrame }) {
  const view = createWater(mesh.geometry);
  mesh.add(view.mesh);
  const rain = createRain(meta.cols * meta.cellX, meta.rows * meta.cellZ);
  scene.add(rain.lines);

  recorded.forEach(({ label, mm }, i) => {
    const total = mm.reduce((a, b) => a + b, 0);
    $("stormChoice").add(new Option(`${label}, ${total.toFixed(0)} mm`, i));
  });

  function chosenStorm() {
    const choice = $("stormChoice").value;
    if (choice !== "custom") return { mm: recorded[choice].mm, slot: 3600 };
    return designStorm(
      Number($("rainTotal").value), Number($("rainHours").value), "peak",
    );
  }
  const settings = () => ({
    storm: chosenStorm(), soil: soilSettings($("soilType").value, $("wetness").value),
    channels: "standard", landCover: $("landCover").value,
  });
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
    const waiting = !latest || latest.time === 0;
    // Settings belong to one whole storm, so they are fixed until Reset
    $("stormSettings").disabled = !waiting;
    if (waiting) {
      const choice = $("stormChoice").value;
      $("customStorm").hidden = choice !== "custom";
      const storm = chosenStorm();
      $("stormStatus").textContent =
        `${stormTotal(storm).toFixed(0)} mm over ${(stormLength(storm) / 3600).toFixed(0)} h, ` +
        `peaking at ${stormPeak(storm).toFixed(0)} mm/h.` +
        (choice === "custom" ? "" : ` ${recorded[choice].before} mm fell in the two weeks before.`);
      button.textContent = "Start storm";
      button.disabled = false;
      return;
    }
    const minutes = Math.floor(latest.time / 60);
    const clock = `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
    const state = latest.finished ? "finished" : latest.raining ? (latest.rate < 1 ? "very light rain" : `raining ${latest.rate.toFixed(0)} mm/h`) : "rain over, draining";
    $("stormStatus").textContent =
      `${clock}, ${state}. ${latest.floodedKm2.toFixed(1)} km² under more than 0.3 m, ` +
      `deepest ${latest.deepest.toFixed(1)} m. Of ${latest.rainedMm.toFixed(0)} mm rain, ` +
      `${latest.soakedMm.toFixed(0)} mm has soaked in. ` +
      `${(latest.enteredM3 / 1e6).toFixed(2)} million m³ has flowed in from outside.`;
    button.textContent = latest.running ? "Pause" : "Resume";
    button.disabled = latest.finished;
  }

  function onMessage({ data }) {
    if (data.type === "ready") {
      bed = data.bed;
      return;
    }
    latest = data;
    rain.setRate(data.raining && data.running ? data.rate : 0);
    draw();
    showStatus();
    onFrame();
  }

  function startWorker() {
    worker = new Worker(new URL("./flood-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = onMessage;
    worker.onerror = () => { $("stormStatus").textContent = "The simulation could not start."; };
    send("init", { meta, heights: surfaces.bare, flow: water.flow, upstream: water.upstream, inflow: water.inflow, mapped: landCover, ...settings() });
    if ($("stormPeak").checked) send("show", { peak: true });
  }

  $("stormRun").addEventListener("click", () => {
    if (latest?.running) {
      send("pause");
      return;
    }
    if (!latest || latest.time === 0) {
      if (worker) send("reset", settings());
      else startWorker();
      onStart();
    }
    send("run");
  });
  $("stormReset").addEventListener("click", () => send("reset", settings()));
  $("stormPeak").addEventListener("change", (event) => send("show", { peak: event.target.checked }));

  $("stormSettings").addEventListener("input", showStatus);

  return {
    showStatus,
    depthAt: (cell) => (view.mesh.visible ? latest.water[cell] : null),
    animate(seconds, elapsed) {
      view.animate(seconds);
      return rain.animate(seconds, elapsed);
    },
  };
}

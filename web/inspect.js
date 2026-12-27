import * as THREE from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { traceRunoff } from "./hydrology.js";
import { LAND_COVER } from "./land-cover.js";
import { drawProfile } from "./profile-chart.js";
import {
  elevationAt, gridToLonLat, profileBetween, sceneToGrid, slopeAt,
} from "./terrain-math.js";

const $ = (id) => document.getElementById(id);

/** A round marker that stays the same size on screen and is never hidden by hills. */
function makeMarker(color, size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.arc(32, 32, 26, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const marker = new THREE.Points(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]),
    new THREE.PointsMaterial({ map, size, sizeAttenuation: false, transparent: true, depthTest: false }),
  );
  marker.renderOrder = 2;
  marker.frustumCulled = false;
  marker.visible = false;
  return marker;
}

/** A line drawn over the terrain, never hidden by hills. */
function makeLine(color, linewidth) {
  const line = new Line2(
    new LineGeometry(), new LineMaterial({ color, linewidth, depthTest: false, transparent: true }),
  );
  line.renderOrder = 1;
  line.frustumCulled = false;
  line.visible = false;
  return line;
}

const HINTS = {
  point: "Click the terrain to inspect a point.",
  profile: "Click a start point, then an end point.",
  runoff: "Click where the water starts.",
};

/**
 * Click tools. streamArea: km2 that must drain through a cell for it to count as
 * a stream. Returns inspect(point), to show a point's details, and
 * showWater(), to call when the storm water changes.
 */
export function setupInspection({
  meta, surfaces, water, landCover, mesh, camera, canvas, onSurface, streamArea, waterDepth,
}) {
  let picked = null; // inspected point
  let ends = []; // profile start and end
  let samples = null;
  let hovered = null;
  let runoff = null; // cells the water passes through
  let latest = "point"; // phones only have room for the latest result

  // These belong to the mesh, so height exaggeration moves them with the terrain.
  const ratio = Math.min(devicePixelRatio, 2);
  const pointMarker = makeMarker("#1d2b28", 18 * ratio);
  const startMarker = makeMarker("#1d2b28", 16 * ratio);
  const endMarker = makeMarker("#1d2b28", 16 * ratio);
  const hoverMarker = makeMarker("#257de0", 18 * ratio);
  const sourceMarker = makeMarker("#b3126b", 18 * ratio);
  const streamMarker = makeMarker("#1c62c4", 16 * ratio);
  const profileLine = makeLine("#ffffff", 3);
  const runoffLine = makeLine("#e0218a", 4);
  mesh.add(
    profileLine, runoffLine, pointMarker, startMarker, endMarker, hoverMarker,
    sourceMarker, streamMarker,
  );

  const drawLine = (line, points) => {
    line.visible = Boolean(points) && points.length > 1;
    if (!line.visible) return;
    line.geometry.dispose();
    line.geometry = new LineGeometry();
    line.geometry.setPositions(points.flatMap((p) => onSurface(p).toArray()));
  };
  const place = (marker, point) => {
    marker.visible = Boolean(point);
    if (point) marker.position.copy(onSurface(point));
  };

  const mode = () => document.querySelector('input[name="mode"]:checked').value;

  function refresh() {
    place(pointMarker, picked);
    place(startMarker, ends[0]);
    place(endMarker, ends[1]);
    place(hoverMarker, hovered);
    drawLine(profileLine, samples);
    drawLine(runoffLine, runoff);
    place(sourceMarker, runoff?.[0]);
    showRunoff();
  }

  function showRunoff() {
    $("runoffPanel").hidden = !runoff;
    const entry = runoff?.find((cell) => cell.upstream >= streamArea);
    place(streamMarker, entry);
    if (!runoff) return;
    const start = runoff[0];
    const end = runoff.at(-1);
    const km = (m) => `${(m / 1000).toFixed(2)} km`;
    const height = (cell) => elevationAt(meta, surfaces.bare, cell);
    $("runoffStream").textContent =
      !entry ? "none on this map" : entry === start ? "starts in one" : km(entry.distance);
    $("runoffEdge").textContent = km(end.distance);
    $("runoffDrop").textContent = `${(height(start) - height(end)).toFixed(0)} m`;
    $("runoffStart").textContent = `${start.upstream.toFixed(start.upstream < 1 ? 3 : 1)} km²`;
    $("runoffEnd").textContent = `${end.upstream.toFixed(end.upstream < 1 ? 3 : 1)} km²`;
  }

  function showPoint() {
    $("pointPanel").hidden = !picked;
    if (!picked) return;
    const { lat, lon } = gridToLonLat(meta, picked);
    const bare = elevationAt(meta, surfaces.bare, picked);
    const srtm = elevationAt(meta, surfaces.srtm, picked);
    const slope = slopeAt(meta, surfaces.bare, picked);
    $("pointCoordinates").textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    $("pointBare").textContent = `${bare.toFixed(1)} m`;
    $("pointSrtm").textContent = `${srtm.toFixed(1)} m`;
    $("pointDifference").textContent = `${srtm - bare >= 0 ? "+" : "−"}${Math.abs(srtm - bare).toFixed(1)} m`;
    const cell = Math.round(picked.row) * meta.cols + Math.round(picked.col);
    const above = water.above[cell];
    $("pointDistance").textContent = `${water.distance[cell].toFixed(0)} m`;
    showWater();
    $("pointAbove").textContent = Number.isNaN(above) ? "unknown" : `${above.toFixed(1)} m`;
    $("pointSlope").textContent = `${slope.degrees.toFixed(1)}°`;
    $("pointCover").textContent = LAND_COVER[landCover[cell]].label;
    $("pointFacing").textContent =
      slope.degrees < 1 ? "nearly flat" : `${slope.compass} (${slope.bearing.toFixed(0)}°)`;
  }

  function showWater() {
    if (!picked) return;
    const depth = waterDepth(Math.round(picked.row) * meta.cols + Math.round(picked.col));
    $("pointWater").textContent = depth === null ? "no storm" : `${depth.toFixed(2)} m`;
  }

  function showProfile() {
    $("profilePanel").hidden = !samples;
    if (!samples) return;
    const bare = samples.map((s) => s.bare);
    $("profileSummary").textContent =
      `${(samples.at(-1).distance / 1000).toFixed(2)} km, bare ground ` +
      `${Math.min(...bare).toFixed(0)} to ${Math.max(...bare).toFixed(0)} m`;
    drawProfile($("profileChart"), samples, (sample) => {
      hovered = sample;
      place(hoverMarker, hovered);
    });
  }

  function update() {
    const open = { point: picked, runoff, profile: samples };
    if (!open[latest]) latest = Object.keys(open).find((key) => open[key]) ?? latest;
    document.body.dataset.result = latest;
    $("hint").textContent =
      mode() === "profile" && ends.length === 1 ? "Now click the end point." : HINTS[mode()];
    refresh();
    showPoint();
    showProfile();
  }

  function clearProfile() {
    ends = [];
    samples = null;
    hovered = null;
  }

  function pick(point) {
    latest = mode();
    if (mode() === "point") {
      picked = point;
    } else if (mode() === "runoff") {
      runoff = traceRunoff(meta, water.flow, water.upstream, point);
    } else {
      if (ends.length === 2) clearProfile();
      const sameSpot = ends.length === 1 &&
        Math.hypot(point.col - ends[0].col, point.row - ends[0].row) < 1;
      if (sameSpot) return; // too short to be a line
      ends.push(point);
      if (ends.length === 2) samples = profileBetween(meta, surfaces, ...ends);
    }
    update();
  }

  // A click is a press and release in the same place; anything else is a drag.
  const raycaster = new THREE.Raycaster();
  let pressed = null;
  canvas.addEventListener("pointerdown", (event) => {
    pressed = event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  });
  canvas.addEventListener("pointerup", (event) => {
    const slack = event.pointerType === "touch" ? 10 : 4; // fingers wobble
    if (!pressed || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > slack) return;
    pressed = null;
    const pointer = new THREE.Vector2(
      (event.clientX / canvas.clientWidth) * 2 - 1, 1 - (event.clientY / canvas.clientHeight) * 2,
    );
    raycaster.setFromCamera(pointer, camera);
    const [hit] = raycaster.intersectObject(mesh, false);
    if (hit) pick(sceneToGrid(meta, hit.point.x, hit.point.z));
  });

  for (const input of document.querySelectorAll('input[name="mode"]')) {
    input.addEventListener("change", () => {
      if (ends.length === 1) clearProfile();
      update();
    });
  }
  $("closePoint").addEventListener("click", () => { picked = null; update(); });
  $("closeRunoff").addEventListener("click", () => { runoff = null; update(); });
  $("closeProfile").addEventListener("click", () => { clearProfile(); update(); });
  $("downloadProfile").addEventListener("click", () => {
    const rows = samples.map((s) => {
      const { lat, lon } = gridToLonLat(meta, s);
      return [s.distance.toFixed(1), lat.toFixed(6), lon.toFixed(6), s.bare.toFixed(2), s.srtm.toFixed(2)].join(",");
    });
    const csv = ["distance_m,latitude,longitude,bare_ground_m,srtm_m", ...rows].join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "elevation-profile.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  });
  addEventListener("resize", showProfile);

  update();
  return { showWater, inspect: (point) => { picked = point; latest = "point"; update(); } };
}

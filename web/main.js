import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { COVER_COLORS, SLOPE_CLASSES, colorForElevation, elevationGradient, slopeClass } from "./colors.js";
import { setupInspection } from "./inspect.js";
import { LAND_COVER } from "./land-cover.js";
import { findSites } from "./site-finder.js";
import { setupStorm } from "./storm.js";
import { setupStreams } from "./streams.js";
import { createTerrainMaterial } from "./terrain-material.js";
import { elevationAt, gridToLonLat, gridToScene, slopeAt } from "./terrain-math.js";

const SUN_DIRECTION = 315; // degrees clockwise from north
const SUN_HEIGHT = 35; // degrees above the horizon
const STREAM_AREA = 1; // km2 draining through a cell for it to count as a stream, as in prepare_streams.py
const FLOOD_HEIGHT = 3; // metres above the stream that counts as flood-prone
const CONTOUR_INTERVAL = 10; // metres

const FLOOD_COLOR = new THREE.Color("#8ecbf2");
const SITE_COLOR = new THREE.Color("#7a2ff0");

// Scene units are metres: x = east, y = up, z = south.

async function loadTerrain() {
  const [meta, bare, srtm, flow, upstream, above, distance, imagery, recorded, inflow, landCover, change] = await Promise.all([
    fetchOk("data/terrain.json").then((r) => r.json()),
    fetchOk("data/bare.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/srtm.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/flow.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/upstream.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/above.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/distance.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/imagery.json").then((r) => r.json()),
    fetchOk("data/storms.json").then((r) => r.json()),
    fetchOk("data/inflow.json").then((r) => r.json()),
    fetchOk("data/landcover.bin").then((r) => r.arrayBuffer()),
    fetchOk("data/change.json").then((r) => r.json()),
  ]);
  return {
    meta,
    imagery,
    change, // bare ground in the first and last satellite image
    recorded,
    landCover: new Uint8Array(landCover), // numbered as in land-cover.js
    surfaces: { bare: new Float32Array(bare), srtm: new Float32Array(srtm) },
    water: {
      flow: new Uint8Array(flow),
      upstream: new Float32Array(upstream),
      above: new Float32Array(above), // metres above the stream each cell drains into
      distance: new Float32Array(distance), // metres to the nearest stream
      inflow, // where water enters from outside the map
    },
  };
}

async function fetchOk(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} not found. Run the prepare_*.py files in scripts/ first.`);
  return response;
}

function buildTerrain(meta, material) {
  // One vertex per raster cell. After the rotation, vertices run row by row
  // from the north-west corner, the same order as the .bin files.
  const geometry = new THREE.PlaneGeometry(
    (meta.cols - 1) * meta.cellX, (meta.rows - 1) * meta.cellZ,
    meta.cols - 1, meta.rows - 1,
  ).rotateX(-Math.PI / 2);

  geometry.setAttribute(
    "color", new THREE.BufferAttribute(new Float32Array(meta.cols * meta.rows * 3), 3),
  );
  geometry.setAttribute(
    "tint", new THREE.BufferAttribute(new Float32Array(meta.cols * meta.rows * 4), 4),
  );
  return new THREE.Mesh(geometry, material);
}

function showSurface(mesh, meta, heights) {
  const { position } = mesh.geometry.attributes;
  for (let i = 0; i < heights.length; i++) {
    position.setY(i, heights[i] - meta.min);
  }
  position.needsUpdate = true;
  mesh.geometry.computeVertexNormals(); // tells the light which way each slope faces
  mesh.geometry.computeBoundingSphere();
}

/**
 * Colour the terrain by elevation, or by class if classes is given, or
 * leave it white for a satellite image to show through. Ground
 * up to floodHeight metres above its stream is tinted blue, strongest at stream
 * level. Cells marked in sites are tinted purple. Pass null for no tint.
 */
function paintTerrain(mesh, range, heights, { image, classes, above, floodHeight, sites }) {
  const colors = mesh.geometry.attributes.color;
  const tints = mesh.geometry.attributes.tint;
  const color = new THREE.Color();
  for (let i = 0; i < heights.length; i++) {
    // t is 0 at the lowest point and 1 at the highest
    const t = (heights[i] - range.low) / (range.high - range.low);
    if (image) color.set("#ffffff");
    else color.copy(classes ? classes.list[classes.cells[i]].color : colorForElevation(t));
    color.toArray(colors.array, i * 3);

    // Lighter tints over an image, so what is on the ground stays visible
    const strength = image ? 0.6 : 1;
    if (sites?.[i]) {
      SITE_COLOR.toArray(tints.array, i * 4);
      tints.array[i * 4 + 3] = 0.7 * strength;
    } else if (floodHeight !== null && above[i] <= floodHeight) {
      FLOOD_COLOR.toArray(tints.array, i * 4);
      tints.array[i * 4 + 3] = (0.9 - 0.35 * (above[i] / floodHeight)) * strength;
    } else {
      tints.array[i * 4 + 3] = 0;
    }
  }
  tints.needsUpdate = true;
  colors.needsUpdate = true;
}

/** Slope of every cell in degrees. */
function slopeOfCells(meta, heights) {
  return Float32Array.from(heights, (_, i) =>
    slopeAt(meta, heights, { col: i % meta.cols, row: Math.floor(i / meta.cols) }).degrees);
}

function legendRow(label, color, amount) {
  const row = document.createElement("div");
  row.className = "ends";
  const name = document.createElement("span");
  const swatch = document.createElement("i");
  swatch.className = "swatch";
  swatch.style.background = color;
  name.append(swatch, label);
  const value = document.createElement("span");
  value.textContent = amount;
  row.append(name, value);
  return row;
}

/** change: areas from change.json, if that map is on display. */
function showLegend(range, classes, image, change) {
  const legend = document.getElementById("legend");
  legend.replaceChildren();
  if (change) {
    legend.append(...change.classes.map(({ label, color, hectares }) =>
      legendRow(label, color, `${hectares} ha`)));
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = "Bare ground is not proof of mining. It includes roads, building and cleared farmland.";
    legend.append(note);
    return;
  }
  if (image) {
    legend.textContent = "Sentinel-2, 10 m per pixel. White patches are cloud.";
    return;
  }
  if (!classes) {
    const bar = document.createElement("div");
    bar.className = "gradient";
    bar.style.background = elevationGradient();
    const ends = document.createElement("div");
    ends.className = "ends";
    for (const h of [range.low, range.high]) {
      const label = document.createElement("span");
      label.textContent = `${h.toFixed(0)} m`;
      ends.append(label);
    }
    legend.append(bar, ends);
    return;
  }
  const counts = new Array(classes.list.length).fill(0);
  for (const c of classes.cells) counts[c]++;
  classes.list.forEach(({ label, color }, c) => {
    legend.append(legendRow(label, `#${color.getHexString()}`,
      `${((100 * counts[c]) / classes.cells.length).toFixed(1)}% of map`));
  });
}

function bindSlider(id, format, apply) {
  const input = document.getElementById(id);
  const update = () => {
    document.getElementById(`${id}Value`).textContent = format(input.value);
    apply(Number(input.value));
  };
  input.addEventListener("input", update);
  update();
}

async function start() {
  const { meta, surfaces, water, imagery, change, recorded, landCover } = await loadTerrain();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  document.body.append(renderer.domElement);

  const scene = new THREE.Scene();
  const CLEAR_SKY = new THREE.Color("#cfd8d6");
  const STORM_SKY = new THREE.Color("#5d6c74");
  scene.background = CLEAR_SKY.clone();
  const { material, setContourInterval, setImage } = createTerrainMaterial(meta.min);
  const mesh = buildTerrain(meta, material);
  scene.add(mesh);

  const sun = new THREE.DirectionalLight("#fff4e0", 3);
  const direction = THREE.MathUtils.degToRad(SUN_DIRECTION);
  const height = THREE.MathUtils.degToRad(SUN_HEIGHT);
  sun.position.set(
    Math.sin(direction) * Math.cos(height), Math.sin(height), -Math.cos(direction) * Math.cos(height),
  );
  scene.add(sun, new THREE.AmbientLight("#ffffff", 0.7));

  const camera = new THREE.PerspectiveCamera(45, 1, 10, 100000);
  camera.position.set(0, 9000, 15000); // south of the area, looking north
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48; // stay above ground level
  controls.minDistance = 1500;
  controls.maxDistance = 40000;

  bindSlider("exaggeration", (v) => `${v}×`, (v) => { mesh.scale.y = v; });

  const resize = () => {
    // The page's CSS sets the canvas size, so the canvas can never stretch the page.
    const { clientWidth, clientHeight } = renderer.domElement;
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(clientWidth, clientHeight, false);
  };
  addEventListener("resize", resize);
  resize();

  const km = (m) => (m / 1000).toFixed(1);
  showSurface(mesh, meta, surfaces.bare);
  const low = surfaces.bare.reduce((a, b) => Math.min(a, b));
  const high = surfaces.bare.reduce((a, b) => Math.max(a, b));
  document.getElementById("info").textContent =
    `${km(meta.cols * meta.cellX)} × ${km(meta.rows * meta.cellZ)} km, ${low.toFixed(0)} to ${high.toFixed(0)} m`;
  // Position on the ground, in the mesh's own coordinates
  const onSurface = (point) => {
    const { x, z } = gridToScene(meta, point);
    return new THREE.Vector3(x, elevationAt(meta, surfaces.bare, point) - meta.min, z);
  };

  const streamsToggle = document.getElementById("streams");
  const drawStreams = setupStreams({ meta, water, mesh, onSurface });
  const updateStreams = () => drawStreams(streamsToggle.checked, STREAM_AREA);
  streamsToggle.addEventListener("change", updateStreams);
  updateStreams();
  const storm = setupStorm({
    meta, surfaces, water, landCover, recorded, mesh, scene,
    onStart: () => { // the blue stream lines would hide the water
      streamsToggle.checked = false;
      updateStreams();
    },
    onFrame: () => inspection.showWater(),
  });
  const inspection = setupInspection({
    meta, surfaces, water, landCover, mesh, camera, onSurface,
    canvas: renderer.domElement,
    streamArea: STREAM_AREA,
    waterDepth: storm.depthAt,
  });
  const floodToggle = document.getElementById("flood");
  const colorSelect = document.getElementById("colorBy");
  for (const { file, date } of imagery) {
    const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    });
    colorSelect.add(new Option(`Satellite, ${label}`, file));
  }
  colorSelect.add(new Option(
    `Bare ground, ${change.from.slice(0, 4)} to ${change.to.slice(0, 4)}`, change.file,
  ));
  const textures = {}; // satellite images loaded so far
  let image = null; // the one on display
  const slope = slopeOfCells(meta, surfaces.bare); // always the bare ground
  const classesFor = {
    slope: { list: SLOPE_CLASSES, cells: Uint8Array.from(slope, slopeClass) },
    cover: { list: LAND_COVER.map(({ label }, i) => ({ label, color: COVER_COLORS[i] })), cells: landCover },
  };
  const finder = document.getElementById("siteFinder");
  const rules = { maxSlope: 5, minAbove: 10, minDistance: 500 };
  let sites = null;
  const paint = () => {
    const classes = classesFor[colorSelect.value] ?? null;
    paintTerrain(mesh, { low, high }, surfaces.bare, {
      image, classes, above: water.above, floodHeight: floodToggle.checked ? FLOOD_HEIGHT : null,
      sites: finder.open ? sites?.passes : null,
    });
    showLegend(
      { low, high }, classes, image, colorSelect.value === change.file ? change : null,
    );
  };
  const lowCells = water.above.reduce((n, a) => n + (a <= FLOOD_HEIGHT), 0);
  document.getElementById("floodArea").textContent =
    `Within ${FLOOD_HEIGHT} m of stream level: ${((lowCells * meta.cellX * meta.cellZ) / 1e6).toFixed(0)} km², ` +
    `${((100 * lowCells) / water.above.length).toFixed(0)}% of the map`;
  floodToggle.addEventListener("change", paint);
  colorSelect.addEventListener("change", async () => {
    const choice = colorSelect.value;
    let texture = null;
    if (choice === change.file || imagery.some(({ file }) => file === choice)) {
      try {
        textures[choice] ??= await new THREE.TextureLoader().loadAsync(`data/${choice}`);
      } catch {
        document.getElementById("legend").textContent = "Could not load this image.";
        return;
      }
      if (colorSelect.value !== choice) return; // changed again while loading
      texture = textures[choice];
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy(); // sharp at low angles
    }
    image = texture;
    setImage(image);
    paint();
  });

  const hectares = (cells) => (cells * meta.cellX * meta.cellZ) / 10000;
  const goTo = (point) => {
    inspection.inspect(point);
    const target = onSurface(point);
    target.y *= mesh.scale.y;
    controls.target.copy(target);
    camera.position.copy(target).add(new THREE.Vector3(0, 2600, 3600));
  };
  const updateSites = () => {
    sites = findSites(meta, { slope, above: water.above, distance: water.distance }, rules);
    document.getElementById("sitesSummary").textContent = sites.count
      ? `${hectares(sites.count).toFixed(0)} ha pass, ${((100 * sites.count) / slope.length).toFixed(1)}% of the map. Largest areas:`
      : "Nothing passes. Try relaxing a rule.";
    document.getElementById("sitesList").replaceChildren(...sites.areas.slice(0, 5).map((area) => {
      const { lat, lon } = gridToLonLat(meta, area.point);
      const button = document.createElement("button");
      button.textContent = `${hectares(area.count).toFixed(1)} ha at ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
      button.addEventListener("click", () => goTo(area.point));
      return button;
    }));
    if (finder.open) paint();
  };
  finder.addEventListener("toggle", paint); // only highlighted while the section is open
  const menu = document.getElementById("menu"); // only visible on phones
  menu.addEventListener("click", () => {
    const open = document.getElementById("panel").classList.toggle("open");
    menu.textContent = open ? "Close" : "Menu";
    menu.setAttribute("aria-expanded", open);
  });
  document.getElementById("resetView").addEventListener("click", () => controls.reset());

  const contourToggle = document.getElementById("contours");
  const updateContours = () => setContourInterval(contourToggle.checked ? CONTOUR_INTERVAL : 0);
  contourToggle.addEventListener("change", updateContours);
  updateContours();

  paint();
  const bindRule = (id, unit) =>
    bindSlider(id, (v) => `${v}${unit}`, (v) => { rules[id] = v; updateSites(); });
  bindRule("maxSlope", "°");
  bindRule("minAbove", " m");
  bindRule("minDistance", " m");

  bindSlider("rainTotal", (v) => `${v} mm`, storm.showStatus);
  bindSlider("rainHours", (v) => `${v} h`, storm.showStatus);

  let previous = 0;
  renderer.setAnimationLoop((now) => {
    const raining = storm.animate(now / 1000, Math.min((now - previous) / 1000, 0.1));
    previous = now;
    scene.background.lerpColors(CLEAR_SKY, STORM_SKY, raining);
    sun.intensity = 3 - 1.5 * raining;
    controls.update();
    renderer.render(scene, camera);
  });
}

start().catch((error) => {
  document.getElementById("info").textContent = `Could not load the terrain: ${error.message}`;
  console.error(error);
});

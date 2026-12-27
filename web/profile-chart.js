// Draws the elevation profile as an SVG line chart with a hover readout.

const SVG = "http://www.w3.org/2000/svg";
const HEIGHT = 170;
const MARGIN = { top: 12, right: 16, bottom: 34, left: 44 };

function svg(tag, attributes, parent, text) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

/** Round tick values (1, 2 or 5 times a power of ten) covering low to high. */
function ticks(low, high, count) {
  const rough = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const values = [];
  for (let i = Math.ceil(low / step); i * step <= high + step * 1e-6; i++) values.push(i * step);
  return values;
}

/** onHover gets the sample under the pointer, or null when it leaves. */
export function drawProfile(container, samples, onHover) {
  container.replaceChildren();
  const width = container.clientWidth;
  const right = width - MARGIN.right;
  const bottom = HEIGHT - MARGIN.bottom;
  const length = samples.at(-1).distance;

  const all = samples.flatMap((s) => [s.bare, s.srtm]);
  let low = Math.min(...all);
  let high = Math.max(...all);
  const pad = Math.max((high - low) * 0.08, (20 - (high - low)) / 2); // show at least 20 m
  low -= pad;
  high += pad;

  const x = (distance) => MARGIN.left + (distance / length) * (right - MARGIN.left);
  const y = (h) => bottom - ((h - low) / (high - low)) * (bottom - MARGIN.top);

  const root = svg("svg", {
    width, height: HEIGHT, tabindex: 0, role: "img",
    "aria-label": "Elevation profile. Use the left and right arrow keys to read values.",
  }, container);

  for (const h of ticks(low, high, 4)) {
    svg("line", { x1: MARGIN.left, x2: right, y1: y(h), y2: y(h), class: "grid" }, root);
    svg("text", { x: MARGIN.left - 8, y: y(h) + 4, "text-anchor": "end" }, root, `${+h.toFixed(1)} m`);
  }
  const inKm = length >= 2000;
  for (const d of ticks(0, length, Math.min(6, Math.floor(width / 80)))) {
    const label = inKm ? `${+(d / 1000).toFixed(2)} km` : `${+d.toFixed(1)} m`;
    svg("text", { x: x(d), y: bottom + 18, "text-anchor": "middle" }, root, label);
  }

  for (const key of ["srtm", "bare"]) {
    const points = samples.map((s) => `${x(s.distance).toFixed(1)},${y(s[key]).toFixed(1)}`);
    svg("polyline", { points: points.join(" "), class: `line ${key}` }, root);
  }

  const cursor = svg("g", { visibility: "hidden" }, root);
  const hairline = svg("line", { y1: MARGIN.top, y2: bottom, class: "hairline" }, cursor);
  const dots = {
    srtm: svg("circle", { r: 4, class: "dot srtm" }, cursor),
    bare: svg("circle", { r: 4, class: "dot bare" }, cursor),
  };
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  container.append(tip);

  let index = 0;
  const show = (i) => {
    index = Math.min(Math.max(i, 0), samples.length - 1);
    const s = samples[index];
    const px = x(s.distance);
    hairline.setAttribute("x1", px);
    hairline.setAttribute("x2", px);
    for (const key of ["bare", "srtm"]) {
      dots[key].setAttribute("cx", px);
      dots[key].setAttribute("cy", y(s[key]));
    }
    cursor.setAttribute("visibility", "visible");

    tip.replaceChildren();
    const row = (value, label, key) => {
      const line = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = value;
      if (key) {
        const swatch = document.createElement("i");
        swatch.className = `key ${key}`;
        line.append(swatch);
      }
      line.append(strong, ` ${label}`);
      tip.append(line);
    };
    row(`${s.bare.toFixed(1)} m`, "bare ground", "bare");
    row(`${s.srtm.toFixed(1)} m`, "with canopy", "srtm");
    row(`${s.distance.toFixed(0)} m`, "from start");
    tip.hidden = false;
    // Sit beside the hairline, on whichever side has room
    tip.style.left = px + 12 + tip.offsetWidth > width ? `${px - 12 - tip.offsetWidth}px` : `${px + 12}px`;
    onHover(s);
  };
  const hide = () => {
    cursor.setAttribute("visibility", "hidden");
    tip.hidden = true;
    onHover(null);
  };

  root.addEventListener("pointermove", (event) => {
    const px = event.clientX - root.getBoundingClientRect().left;
    show(Math.round(((px - MARGIN.left) / (right - MARGIN.left)) * (samples.length - 1)));
  });
  root.addEventListener("pointerleave", hide);
  root.addEventListener("focus", () => show(index));
  root.addEventListener("blur", hide);
  root.addEventListener("keydown", (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!move) return;
    event.preventDefault();
    show(index + move);
  });
}

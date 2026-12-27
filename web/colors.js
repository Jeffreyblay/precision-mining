import * as THREE from "three";

// Elevation colours, from the lowest ground (0) to the highest (1).
const STOPS = [
  { at: 0.0, color: new THREE.Color("#26544a") }, // valley floors
  { at: 0.25, color: new THREE.Color("#7a945c") },
  { at: 0.5, color: new THREE.Color("#d6be82") },
  { at: 0.75, color: new THREE.Color("#966242") },
  { at: 1.0, color: new THREE.Color("#f5f0e8") }, // ridge tops
];

export function colorForElevation(t) {
  // Find the first stop at or above t, then blend from the stop below it.
  const i = Math.max(1, STOPS.findIndex((stop) => t <= stop.at));
  const lower = STOPS[i - 1];
  const upper = STOPS[i];
  const fraction = (t - lower.at) / (upper.at - lower.at);
  return new THREE.Color().lerpColors(lower.color, upper.color, fraction);
}

// Slope classes in degrees, light (gentle) to dark (steep).
export const SLOPE_CLASSES = [
  { below: 5, label: "0–5°", color: new THREE.Color("#fbf0da") },
  { below: 10, label: "5–10°", color: new THREE.Color("#f3c98f") },
  { below: 15, label: "10–15°", color: new THREE.Color("#e2935a") },
  { below: 25, label: "15–25°", color: new THREE.Color("#b85a30") },
  { below: Infinity, label: "over 25°", color: new THREE.Color("#6f2a17") },
];

// In the order of LAND_COVER in land-cover.js
export const COVER_COLORS = ["#c9a93a", "#1f7a48", "#7a3fc0", "#d23a2e"]
  .map((hex) => new THREE.Color(hex));

export function slopeClass(degrees) {
  return SLOPE_CLASSES.findIndex((c) => degrees < c.below);
}

/** CSS gradient matching the elevation colours, for the legend. */
export function elevationGradient() {
  const stops = STOPS.map((s) => `#${s.color.getHexString()} ${s.at * 100}%`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

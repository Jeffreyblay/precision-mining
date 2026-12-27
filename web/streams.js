import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { streamSegments } from "./hydrology.js";

const LARGE = 10; // km2; streams draining more than this are drawn thicker

/** The stream network. onSurface turns a grid point into a position on the mesh. */
export function setupStreams({ meta, water, mesh, onSurface }) {
  const makeLines = (linewidth) => {
    const lines = new LineSegments2(
      new LineSegmentsGeometry(), new LineMaterial({ color: "#1c62c4", linewidth }),
    );
    lines.frustumCulled = false;
    mesh.add(lines);
    return lines;
  };
  const small = makeLines(1.6);
  const large = makeLines(3.5);

  const LIFT = new THREE.Vector3(0, 5, 0); // metres, keeps lines clear of the ground
  const fill = (lines, segments) => {
    lines.geometry.dispose();
    lines.geometry = new LineSegmentsGeometry();
    lines.visible = segments.length > 0;
    if (!lines.visible) return;
    lines.geometry.setPositions(segments.flatMap(({ from, to }) => [
      ...onSurface(from).add(LIFT).toArray(), ...onSurface(to).add(LIFT).toArray(),
    ]));
  };

  return function draw(visible, minArea) {
    const segments = visible ? streamSegments(meta, water.flow, water.upstream, minArea) : [];
    fill(small, segments.filter((s) => s.area < LARGE));
    fill(large, segments.filter((s) => s.area >= LARGE));
  };
}

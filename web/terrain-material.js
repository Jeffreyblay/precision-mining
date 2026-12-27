// The terrain's surface: elevation or slope colours, or a satellite image, with
// tints (flood-prone ground, sites) and contour lines drawn on top.
//
// Contours are part of the surface itself, so they follow it exactly and
// changing the interval is instant.

import * as THREE from "three";

const HEADER = /* glsl */ `
  varying float vHeight;
  varying vec4 vTint;
  uniform float contourInterval;
  uniform vec3 contourColor;

  // 1 on a contour line, 0 away from it. halfWidth is in screen pixels.
  float contourLine(float interval, float halfWidth) {
    float perPixel = fwidth(vHeight) / interval;
    // The small offset stops flat ground at exactly a contour height from
    // being filled in completely (SRTM heights are whole metres).
    float nearest = abs(fract((vHeight + 0.01) / interval - 0.5) - 0.5);
    float line = 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, nearest / max(perPixel, 1e-6));
    return line * (1.0 - smoothstep(0.2, 0.5, perPixel)); // fade out where lines would merge
  }
`;

/**
 * The geometry needs a "tint" attribute: colour and strength (0 to 1) per vertex.
 * setContourInterval takes metres, or 0 for none. setImage takes a texture, or
 * null to show the vertex colours.
 */
export function createTerrainMaterial(baseHeight) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const interval = { value: 0 };
  const contourColor = { value: new THREE.Color() };
  const DARK = new THREE.Color(0.03, 0.02, 0.01);
  const LIGHT = new THREE.Color(1, 0.95, 0.75); // dark lines vanish on forest
  contourColor.value.copy(DARK);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.contourInterval = interval;
    shader.uniforms.contourColor = contourColor;
    shader.uniforms.baseHeight = { value: baseHeight };
    // position.y is the true height above baseHeight: exaggeration comes later
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vHeight;\nuniform float baseHeight;\nattribute vec4 tint;\nvarying vec4 vTint;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHeight = position.y + baseHeight;\nvTint = tint;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${HEADER}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, vTint.rgb, vTint.a);
        if (contourInterval > 0.0) {
          float line = max(
            0.6 * contourLine(contourInterval, 0.6),
            0.9 * contourLine(contourInterval * 5.0, 1.2)
          );
          diffuseColor.rgb = mix(diffuseColor.rgb, contourColor, line);
        }`);
  };
  return {
    material,
    setContourInterval: (metres) => { interval.value = metres; },
    setImage: (texture) => {
      if (Boolean(material.map) !== Boolean(texture)) material.needsUpdate = true;
      material.map = texture;
      contourColor.value.copy(texture ? LIGHT : DARK);
    },
  };
}

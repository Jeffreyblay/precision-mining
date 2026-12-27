import * as THREE from "three";

// Draws the water from the flood simulation, and the falling rain.

const LIFT = 1; // metres, keeps the water clear of the ground it covers

const WATER_VERTEX = /* glsl */ `
  attribute float depth;
  attribute vec2 current;
  varying float vDepth;
  varying vec2 vCurrent;
  varying vec2 vPlace;
  void main() {
    vDepth = depth;
    vCurrent = current;
    vPlace = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  uniform float time;
  varying float vDepth;
  varying vec2 vCurrent;
  varying vec2 vPlace;

  float random(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(random(i), random(i + vec2(1, 0)), f.x),
               mix(random(i + vec2(0, 1)), random(i + vec2(1, 1)), f.x), f.y);
  }
  // A pattern carried along by the current. phase runs from 0 to 1.
  float ripples(vec2 travel, float phase, float seed) {
    vec2 p = vPlace - travel * (phase - 0.5) + seed;
    return 0.6 * noise(p / 110.0) + 0.4 * noise(p / 45.0);
  }

  void main() {
    float cover = smoothstep(0.08, 0.3, vDepth);
    if (cover <= 0.0) discard;

    // Real currents would be too slow to see across 16 km, so they are drawn
    // faster. Direction is real, and faster water still moves faster.
    float speed = length(vCurrent);
    vec2 travel = vCurrent / max(speed, 1e-4) * 420.0 * smoothstep(0.0, 1.2, speed);
    // Two copies half a cycle apart, cross-faded, hide each one's restart
    float a = fract(time * 0.45), b = fract(time * 0.45 + 0.5);
    float pattern = mix(ripples(travel, a, 0.0), ripples(travel, b, 517.0), abs(1.0 - 2.0 * a));

    vec3 shallow = vec3(0.09, 0.40, 0.75), deep = vec3(0.004, 0.035, 0.19);
    vec3 color = mix(shallow, deep, smoothstep(0.2, 3.0, vDepth));
    float foam = smoothstep(0.52, 0.74, pattern) * smoothstep(0.02, 0.4, speed);
    color = mix(color * (0.65 + 0.7 * pattern), vec3(0.93, 0.98, 1.0), 0.75 * foam);
    gl_FragColor = vec4(color, cover * 0.88);
    #include <colorspace_fragment>
  }
`;

/** The water surface. Add mesh to the terrain mesh so exaggeration applies. */
export function createWater(terrainGeometry) {
  const ground = terrainGeometry.attributes.position;
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(terrainGeometry.index);
  geometry.setAttribute("position", ground.clone());
  geometry.setAttribute("depth", new THREE.BufferAttribute(new Float32Array(ground.count), 1));
  geometry.setAttribute("current", new THREE.BufferAttribute(new Float32Array(ground.count * 2), 2));
  for (const a of Object.values(geometry.attributes)) a.setUsage(THREE.DynamicDrawUsage);

  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    transparent: true,
    depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  return {
    mesh,
    /** bed: heights the simulation used; base: height drawn at y = 0 */
    update(water, current, bed, base) {
      const { position, depth, current: flow } = geometry.attributes;
      for (let i = 0; i < water.length; i++) {
        const surface = Math.max(bed[i] + water[i] - base, ground.getY(i));
        position.array[i * 3 + 1] = surface + LIFT;
      }
      depth.array.set(water);
      flow.array.set(current);
      position.needsUpdate = depth.needsUpdate = flow.needsUpdate = true;
    },
    animate(seconds) { material.uniforms.time.value = seconds; },
  };
}

const RAIN_TOP = 4500; // metres above the lowest ground
const MAX_DROPS = 9000;

/** Falling rain over an area of width x depth metres. */
export function createRain(width, depth) {
  const place = new Float32Array(MAX_DROPS * 6);
  const end = new Float32Array(MAX_DROPS * 2); // 0 = bottom of the streak, 1 = top
  for (let d = 0; d < MAX_DROPS; d++) {
    const x = (Math.random() - 0.5) * width;
    const y = Math.random() * RAIN_TOP;
    const z = (Math.random() - 0.5) * depth;
    place.set([x, y, z, x, y, z], d * 6);
    end[d * 2 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(place, 3));
  geometry.setAttribute("end", new THREE.BufferAttribute(end, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, strength: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float end;
      uniform float time;
      varying float vEnd;
      void main() {
        vEnd = end;
        vec3 p = position;
        p.y = mod(p.y - time * 5200.0, ${RAIN_TOP.toFixed(1)}) + end * 210.0;
        p.x += p.y * 0.08; // slight wind
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float strength;
      varying float vEnd;
      void main() {
        gl_FragColor = vec4(0.88, 0.94, 1.0, strength * 0.6 * (1.0 - vEnd));
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.visible = false;

  let target = 0;
  return {
    lines,
    /** rate in mm per hour, or 0 for no rain */
    setRate(rate) {
      target = rate > 0 ? 1 : 0;
      if (rate > 0) geometry.setDrawRange(0, 2 * Math.round(MAX_DROPS * Math.min(1, 0.15 + rate / 120)));
    },
    /** Returns how far the rain has faded in, from 0 to 1. */
    animate(seconds, elapsed) {
      const { strength, time } = material.uniforms;
      strength.value += (target - strength.value) * Math.min(1, elapsed * 2);
      if (Math.abs(target - strength.value) < 0.005) strength.value = target;
      time.value = seconds;
      lines.visible = strength.value > 0;
      return strength.value;
    },
  };
}

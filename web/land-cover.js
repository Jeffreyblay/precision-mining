// What covers the ground, and how that changes a flood. No drawing code here,
// so it can be tested on its own.
//
// friction: Manning's n, from the middle of the ranges for similar land in the
//   HEC-RAS 2D manual. Farmland keeps the value used where cover is ignored.
// soaking: how fast water soaks in compared with farmland. Trees and town follow
//   a field study in Ghana's Ashanti region (Herzog 2024: about 120-200 mm per
//   hour under cocoa, 20-50 under plantain, 15-40 in built-up areas). No measured
//   value was found for bare or mined ground, so 0.5 is an assumption.
//
// The order matches the numbers in landcover.bin, from prepare_landcover.py.
export const LAND_COVER = [
  { label: "Farm, low growth", friction: 0.06, soaking: 1 },
  { label: "Tall trees", friction: 0.12, soaking: 4 },
  { label: "Town", friction: 0.12, soaking: 0.8 },
  { label: "Bare ground", friction: 0.027, soaking: 0.5 },
];
const [FARMLAND, TREES, , BARE] = LAND_COVER.keys();

/** The land cover for a choice in the Rainstorm menu, or null to ignore it. */
export function landCoverFor(choice, mapped) {
  switch (choice) {
    case "none": return null;
    case "regrown": return mapped.map((c) => (c === BARE ? FARMLAND : c));
    case "cleared": return mapped.map((c) => (c === TREES ? BARE : c));
    default: return mapped;
  }
}

/** Friction and soaking for every cell, as FloodSim uses them. */
export function groundFor(cover) {
  return cover && {
    friction: Float32Array.from(cover, (c) => LAND_COVER[c].friction),
    soaking: Float32Array.from(cover, (c) => LAND_COVER[c].soaking),
  };
}

/** Soil for the land outside the map, assuming the same mix of cover as inside. */
export function averageSoil(soil, cover) {
  if (!cover) return soil;
  const mean = cover.reduce((sum, c) => sum + LAND_COVER[c].soaking, 0) / cover.length;
  return { ...soil, conductivity: soil.conductivity * mean };
}

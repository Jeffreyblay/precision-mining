// Rainfall patterns and soil settings for the flood simulation. No drawing code
// here, so it can be tested on its own.

/**
 * How each soil takes in water, from Rawls, Brakensiek and Miller (1983):
 * conductivity in mm per hour once soaked, suction in metres, and pores as a
 * share of the soil's volume. The global SoilGrids map gives sandy clay loam
 * for this area, with heavier clay below.
 */
export const SOILS = {
  mapped: { conductivity: 1.5, suction: 0.2185, pores: 0.33 }, // sandy clay loam
  loose: { conductivity: 10.9, suction: 0.1101, pores: 0.412 }, // sandy loam
  heavy: { conductivity: 0.6, suction: 0.239, pores: 0.321 }, // sandy clay
};

/** Share of the pores already full of water when the storm starts. Assumed values. */
export const WETNESS = { dry: 0.3, normal: 0.6, wet: 0.9 };

/** Soil settings in the units FloodSim uses: metres and seconds. */
export function soilSettings(soil, wetness) {
  const { conductivity, suction, pores } = SOILS[soil];
  return {
    conductivity: conductivity / 1000 / 3600,
    pull: suction * pores * (1 - WETNESS[wetness]), // suction x room left in the pores
  };
}

/**
 * A made-up storm as { mm: rain in each slot, slot: seconds per slot }.
 * "peak" builds up for the first 40% of the storm, then fades. Its heaviest
 * moment is twice the average.
 */
export function designStorm(total, hours, pattern) {
  if (pattern === "steady") return { mm: [total], slot: hours * 3600 };
  const slots = 60;
  const fallenBy = (t) => (t < 0.4 ? (t * t) / 0.4 : 1 - ((1 - t) * (1 - t)) / 0.6);
  return {
    mm: Array.from({ length: slots }, (_, i) =>
      total * (fallenBy((i + 1) / slots) - fallenBy(i / slots))),
    slot: (hours * 3600) / slots,
  };
}

export const stormLength = (storm) => storm.mm.length * storm.slot; // seconds
export const stormTotal = (storm) => storm.mm.reduce((a, b) => a + b, 0); // mm
export const stormPeak = (storm) => (Math.max(...storm.mm) * 3600) / storm.slot; // mm per hour

/** Rain in mm between two times in seconds. */
export function rainBetween(storm, from, to) {
  let sum = 0;
  const last = Math.min(storm.mm.length - 1, Math.floor(to / storm.slot));
  for (let i = Math.floor(from / storm.slot); i <= last; i++) {
    const overlap = Math.min(to, (i + 1) * storm.slot) - Math.max(from, i * storm.slot);
    if (overlap > 0) sum += (storm.mm[i] * overlap) / storm.slot;
  }
  return sum;
}

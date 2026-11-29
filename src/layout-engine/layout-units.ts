// The engine's layout unit, 1/64 px as Chromium's LayoutUnit, and the roundings to it. Each keeps
// the arithmetic of the place it came from: `ceilUnit` and `floorUnit` forgive 1e-9 for a value
// a sum or product left a hair past a unit, `upToUnit` and `downToUnit` forgive nothing. Making
// them one could move a size by 1/64 px, so they stay apart.

/** Layout units in a CSS pixel. */
export const LAYOUT_UNITS_PER_PX = 64;
const LAYOUT_UNIT = 1 / LAYOUT_UNITS_PER_PX;

/** A length to the nearest layout unit, so every reader rounds the same way. */
export const snap = (value: number) => Math.round(value / LAYOUT_UNIT) * LAYOUT_UNIT;

/**
 * Down to the layout unit, as Chromium truncates a line height, a margin or a minimum width in a
 * font's `ch` (10.667px is 10.656px).
 */
export const floorUnit = (value: number) => Math.floor(value / LAYOUT_UNIT + 1e-9) * LAYOUT_UNIT;

/** Up to the layout unit, as Chromium sizes a flex item's content width from its text's. */
export const ceilUnit = (value: number) => Math.ceil(value / LAYOUT_UNIT - 1e-9) * LAYOUT_UNIT;

/** Up to the layout unit with no tolerance, so a box never draws past its room. */
export const upToUnit = (value: number) =>
  Math.ceil(value * LAYOUT_UNITS_PER_PX) / LAYOUT_UNITS_PER_PX;

/** Down to the layout unit with no tolerance. */
export const downToUnit = (value: number) =>
  Math.floor(value * LAYOUT_UNITS_PER_PX) / LAYOUT_UNITS_PER_PX;

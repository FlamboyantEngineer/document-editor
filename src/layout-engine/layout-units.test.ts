import { describe, expect, it } from 'vitest';
import { ceilUnit, downToUnit, floorUnit, snap, upToUnit } from './layout-units.js';

describe('DOCE-PAGINATION-9.2 layout units', () => {
  it('rounds to 1/64 px, the tolerant roundings forgiving a hair past a unit', () => {
    expect(snap(10.66)).toBe(10.65625);
    expect(floorUnit(16 * 0.6666666)).toBe(10.65625);
    expect(ceilUnit(1 / 64 + 1e-12)).toBe(1 / 64);
    expect(upToUnit(1 / 64 + 1e-12)).toBe(2 / 64);
    expect(downToUnit(2 / 64 - 1e-12)).toBe(1 / 64);
  });

  it('scales by 64 as exactly as by its inverse, so each rounding is what its caller wrote', () => {
    let state = 9;
    for (let round = 0; round < 10_000; round += 1) {
      state = (state * 1_664_525 + 1_013_904_223) >>> 0;
      const value = (state / 4_294_967_296) * 400 - 20;
      // The math layouter's and the code gutter's own formulas, before the module.
      expect(ceilUnit(value)).toBe(Math.ceil(value * 64 - 1e-9) / 64);
      expect(downToUnit(value)).toBe(Math.floor(value * 64) / 64);
    }
  });
});

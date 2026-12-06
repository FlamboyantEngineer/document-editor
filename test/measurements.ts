// Block measurements a test reads by kind: each helper fails the test when the measurement is
// another kind, and gives it back narrowed.

import { assert } from 'vitest';
import type { BlockMeasurement, ContainerMeasurement } from '../src/model/index.js';

/** Fails the test unless `measurement` is a container's, and gives it back. */
export function expectContainer(measurement: BlockMeasurement | undefined): ContainerMeasurement {
  assert(measurement?.kind === 'container', 'not a container measurement');
  return measurement;
}

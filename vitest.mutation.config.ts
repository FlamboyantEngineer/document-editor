import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

// The unit tests Stryker runs against each mutant of the pilot module (stryker.config.mjs,
// DOCE-LABS-11.2): the repository's Vitest set-up, limited to the module's own tests. Not merged
// with mergeConfig, which would add these files to the base config's list instead of replacing it.
export default defineConfig({
  ...base,
  test: { ...base.test, include: ['src/engine/block-type.test.ts'] },
});

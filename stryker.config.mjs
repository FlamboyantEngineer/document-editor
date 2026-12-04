// The mutation pilot (DOCE-LABS-11.2): `npm run test:mutation` mutates one editing command and runs
// its unit tests against each mutant. The Mutation freshness check (scripts/mutation-freshness.mjs)
// hashes this file and vitest.mutation.config.ts into the policy a result is reused under, so a
// change to the scope, the runner or the floor asks for a new run.

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  vitest: { configFile: 'vitest.mutation.config.ts', related: false },
  // Changing a text block's type: the block it changes, and the neighbours it leaves be.
  mutate: ['src/engine/block-type.ts'],
  coverageAnalysis: 'perTest',
  // The floor: a score under `break` fails the run. The pilot scored 73.53 on 2026-12-04 (25 of 34
  // mutants killed, docs/ANTI-SLOP.md); 70 lets one more mutant survive, not two.
  thresholds: { high: 85, low: 75, break: 70 },
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  tempDirName: '.stryker-tmp',
  cleanTempDir: 'always',
  // Only what the unit tests read is copied into Stryker's sandbox.
  ignorePatterns: [
    'dist',
    'labs/build',
    'e2e',
    'reports',
    'coverage',
    'test-results',
    'playwright-report',
    '.github',
  ],
  concurrency: 2,
  timeoutMS: 30_000,
};

import { defineConfig } from 'vitest/config';
import config from './vitest.config.js';

// Keep the functional guard cases and the timing budgets together, without competing test files.
export default defineConfig({
  ...config,
  test: {
    ...config.test,
    include: [
      'src/collab/room-change-guard.test.ts',
      'src/collab/room-change-guard-perf.test.ts',
      'src/collab/sync-perf.test.ts',
      'src/collab/room-reading-perf.test.ts',
      'src/collab/room-change-guard-typing-perf.test.ts',
      'src/engine/edit-lock-perf.test.ts',
      'src/engine/comment-anchors-perf.test.ts',
      'src/engine/search-perf.test.ts',
      'src/engine/element-ids-perf.test.ts',
      'src/session/store-saving-perf.test.ts',
    ],
    exclude: [],
    maxWorkers: 1,
    fileParallelism: false,
  },
});

import { appendFileSync } from 'node:fs';
import { LONG_BLOCK_MIDDLE } from '../labs/src/stress/scale-documents.js';
import { BUDGETS, caretAtText, keystrokeWork, openScale, percentile, SIZE } from './budgets.js';
import { expect, test } from './fixtures.js';

// Typing in the middle of one block of many pages (specs/LABS.md DOCE-LABS-2.3,
// DOCE-PAGINATION-11.17): a list of 1700 items over 34 pages, held within the 40-page typing
// budget, and a table of 1100 rows over 43, recorded against it, not held: on 12 December 2026 the
// same code read p95 11.8 ms on one CI runner and 19.0 ms on a slower one. Each reading is the
// median of three rounds' p95, the caret placed again each round. Before the parts were kept, the
// list read p95 31.9 ms and the table 25.1 ms, with a layout of the pages on every key in the table
// (review 14, R14-PERF-1).

const ROUNDS = 3;

test.describe.configure({ timeout: 300_000 });

for (const [budget, size, held] of [
  [BUDGETS.latencyListMiddle34, SIZE.longList34, true],
  [BUDGETS.latencyTableMiddle43, SIZE.longTable43, false],
] as const) {
  test(`DOCE-LABS-2.3 DOCE-PAGINATION-11.17 ${budget.metric}`, async ({ lab, page }) => {
    await openScale(lab, page, size);
    const rounds: number[] = [];
    for (let round = 0; round < ROUNDS; round += 1) {
      await caretAtText(page, LONG_BLOCK_MIDDLE);
      rounds.push(percentile(await keystrokeWork(page, 40), 0.95));
    }
    const p95 = percentile(rounds, 0.5);
    const reading = `p95 ${p95.toFixed(1)} ms (rounds ${rounds.join(', ')})`;
    test.info().annotations.push({ type: budget.metric, description: reading });
    // On CI, into the file each labs job prints as its last step, where the log's tail shows them.
    const readings = process.env.TIMING_READINGS;
    if (readings) appendFileSync(readings, `DOCE-PAGINATION-11.17 ${budget.metric}: ${reading}\n`);
    if (held) expect(budget.meets(p95), `${reading}, target ${budget.target}`).toBe(true);
    else expect(p95).toBeGreaterThan(0);
  });
}

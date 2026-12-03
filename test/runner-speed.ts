/**
 * How slow this runner is next to the reference runner the timing budgets were set on
 * (DOCE-COLLAB-7.2): the time of a fixed loop of 2e8 steps, the CI job's CPU calibration, divided by
 * the time the faster runners of the CI pool take for it. Inside a function the loop takes about
 * four fifths of the time the job's top-level script reports on CI (609 to 618 ms for its 756 ms,
 * 728 to 731 ms for its 877 ms): 615 ms here for its 750 ms.
 */
const REFERENCE_MS = 615;

/**
 * The factor is never below one, so a fast machine keeps the reference budgets, and at most 2.5, so
 * a broken runner cannot hide a real regression behind a large factor.
 */
const MOST_FACTOR = 2.5;

export interface RunnerSpeed {
  /** The loop's time on this runner, in milliseconds. */
  readonly loopMs: number;
  /** What each reference budget is multiplied by. */
  readonly factor: number;
  /** A reference budget scaled to this runner. */
  scale(budgetMs: number): number;
}

/** Times the loop now, so call it right before the cases it scales. */
export function measureRunnerSpeed(): RunnerSpeed {
  const started = performance.now();
  let x = 0;
  for (let index = 0; index < 2e8; index++) x = (x + index * 7) % 1_000_003;
  const loopMs = performance.now() - started;
  // Reading the result keeps the engine from dropping the loop.
  if (Number.isNaN(x)) throw new Error('The calibration loop failed.');
  const factor = Math.min(MOST_FACTOR, Math.max(1, loopMs / REFERENCE_MS));
  return { loopMs, factor, scale: (budgetMs) => budgetMs * factor };
}

/**
 * How slow this runner is next to the reference runner the timing budgets were set on
 * (DOCE-COLLAB-7.2), as two fixed jobs: a loop of 2e8 integer steps, the CI job's CPU calibration,
 * and a job that builds, indexes, sorts and links 800,000 small objects, which a runner short of
 * memory bandwidth slows as it slows the guard while the loop does not.
 *
 * Inside a function the loop takes about four fifths of the time the job's top-level script reports
 * on CI (609 to 618 ms for its 756 ms, 728 to 731 ms for its 877 ms): 615 ms on the faster runners
 * of the pool, which read 750 ms there. The object job takes about the loop's time on this
 * machine.
 */
const REFERENCE_MS = { steps: 615, objects: 615 } as const;

/**
 * The factor is never below one, so a fast machine keeps the reference budgets, and at most 2.5, so
 * a broken runner cannot hide a real regression behind a large factor.
 */
const MOST_FACTOR = 2.5;

/** The two jobs' times on this runner, in milliseconds. */
export interface Calibration {
  readonly steps: number;
  readonly objects: number;
}

function timeSteps(): number {
  const started = performance.now();
  let x = 0;
  for (let index = 0; index < 2e8; index++) x = (x + index * 7) % 1_000_003;
  const elapsed = performance.now() - started;
  // Reading the result keeps the engine from dropping the loop.
  if (Number.isNaN(x)) throw new Error('The calibration loop failed.');
  return elapsed;
}

interface Entry {
  readonly id: string;
  readonly at: number;
  next: Entry | null;
}

function timeObjects(): number {
  const started = performance.now();
  let kept = 0;
  for (let round = 0; round < 8; round++) {
    const byId = new Map<string, Entry>();
    const entries: Entry[] = [];
    for (let index = 0; index < 100_000; index++) {
      const entry: Entry = { id: `u${String((index * 7919) % 100_003)}`, at: index, next: null };
      byId.set(entry.id, entry);
      entries.push(entry);
    }
    entries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    entries.forEach((entry, index) => {
      const after = entries[index + 1];
      if (after) entry.next = after;
    });
    kept += byId.size + (entries[0]?.at ?? 0);
  }
  const elapsed = performance.now() - started;
  if (kept !== 800_000) throw new Error('The calibration job failed.');
  return elapsed;
}

/** Times both jobs once. */
export function calibrate(): Calibration {
  return { steps: timeSteps(), objects: timeObjects() };
}

/**
 * What a reference budget is multiplied by on this runner: the slowest of the readings taken right
 * before and right after the timed work, by either job, since a shared runner can slow down while
 * it runs and in ways one job alone does not show.
 */
export function runnerFactor(readings: readonly Calibration[]): number {
  const factors = readings.flatMap(({ steps, objects }) => [
    steps / REFERENCE_MS.steps,
    objects / REFERENCE_MS.objects,
  ]);
  return Math.min(MOST_FACTOR, Math.max(1, ...factors));
}

/** The readings rounded for the job log. */
export const roundedReadings = (readings: readonly Calibration[]) =>
  readings.map(({ steps, objects }) => ({
    steps: Math.round(steps),
    objects: Math.round(objects),
  }));

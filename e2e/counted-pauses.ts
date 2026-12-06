// Keeps the editor's pause timers out of a count of React's work (specs/LABS.md DOCE-LABS-2.8).
// After a key the editor waits for the writer to pause before it proofs the text (500 ms), asks for
// a completion (600 ms) or writes the comments' moved targets back (800 ms), and the next key, a
// moment later, cancels each. A key that takes longer to settle, on a loaded machine, would let
// them run inside the count. So a timer of `PAUSE_MS` or longer that falls due while the counter
// counts waits until the count stops: the next key cancels it as before, and one left runs after
// the count. And a count starts once no such timer is pending, so it never starts with the pause
// work of the keys before it still owed. Proofing, completion and the comments still run: before
// and after the count, as they do whenever the writer pauses.

// What a timer passes its callback: any value.
type TimerArguments = readonly (
  string | number | boolean | bigint | symbol | object | null | undefined
)[];

/** The pause timers, on the page's global object. */
export interface CountedPauses {
  /** Pause timers set and not yet run or cleared. */
  readonly pending: number;
  /** Pause timers that fell due during a count, so ran after it. */
  readonly held: number;
}

declare global {
  var countedPauses: CountedPauses | undefined;
}

/**
 * Installs the hold in the page, after the commit counter (`installCommitCounter`), which it wraps.
 * Self-contained, so a browser test can pass it to `addInitScript`.
 */
export function holdPausesWhileCounting(): void {
  // The shortest pause the editor waits for after a key; the layout's own waits are shorter.
  const PAUSE_MS = 500;
  const owner = window;
  const counter = owner.commitCounter;
  if (!counter) throw new Error('Install the commit counter before the pauses it holds.');
  const set = owner.setTimeout.bind(owner);
  const clear = owner.clearTimeout.bind(owner);
  const pending = new Set<number>();
  const held = new Map<number, () => void>();
  let heldCount = 0;
  let counting = false;
  owner.countedPauses = {
    get pending() {
      return pending.size;
    },
    get held() {
      return heldCount;
    },
  };
  const hold = (handler: TimerHandler, delay?: number, ...args: TimerArguments) => {
    if (!(handler instanceof Function) || (delay ?? 0) < PAUSE_MS) {
      return set(handler, delay, ...args);
    }
    const id = set(() => {
      const run = () => {
        held.delete(id);
        pending.delete(id);
        handler.call(undefined, ...args);
      };
      if (!counting) return run();
      heldCount += 1;
      held.set(id, run);
    }, delay);
    pending.add(id);
    return id;
  };
  const release = (id?: number) => {
    if (id !== undefined) {
      held.delete(id);
      pending.delete(id);
    }
    clear(id);
  };
  Object.assign(owner, { setTimeout: hold, clearTimeout: release });
  const { start, stop } = counter;
  owner.commitCounter = {
    start() {
      counting = true;
      start();
    },
    stop() {
      counting = false;
      const counts = stop();
      // Each in a task of its own, in the order they fell due, unless cleared before it runs.
      for (const id of held.keys()) set(() => held.get(id)?.(), 0);
      return counts;
    },
  };
}

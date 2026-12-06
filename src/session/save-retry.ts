// Saves the host could not take, tried again by themselves (DOCE-SESSION-2.2): after a pause that
// grows with each failure, at once when the page shows again, and anew after the writer's next edit.

import type { HostError } from '../host/adapters.js';
import type { LifecycleAdapter } from '../host/session-adapters.js';

/** The pause before the first retry, in milliseconds; each failure after it doubles it. */
const FIRST_RETRY = 2000;
/** The longest pause between retries, in milliseconds. */
const LAST_RETRY = 60_000;

/** Retries of a save whose host was unavailable; `run` saves again. */
export function createSaveRetry(run: () => void, lifecycle: LifecycleAdapter | undefined) {
  let pause = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const now = () => {
    cancel();
    run();
  };
  const stopLifecycle = lifecycle?.subscribe((event) => {
    if (event === 'visible' && timer !== null) now();
  });
  return {
    /** Drops a retry waiting to run, keeping the pause it reached. */
    cancel,
    /**
     * Takes a save's outcome: one refused as `unavailable` is tried again after the next pause;
     * any other outcome ends the retries, a refusal such as `denied` waiting for the writer.
     */
    settle: (error: HostError | null) => {
      cancel();
      if (error?.kind !== 'unavailable') {
        pause = 0;
        return;
      }
      pause = pause ? Math.min(pause * 2, LAST_RETRY) : FIRST_RETRY;
      timer = setTimeout(now, pause);
    },
    /** The writer edited: the next failure starts from the first pause again. */
    reset: () => {
      cancel();
      pause = 0;
    },
    close: () => {
      cancel();
      stopLifecycle?.();
    },
  };
}

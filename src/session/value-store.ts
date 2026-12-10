// A value that changes, with its listeners: the shape of every store a session gives.

/** A value now, and its changes. */
export interface ValueStore<T> {
  get: () => T;
  /** Calls `listener` whenever the value changes, until the returned function is called. */
  subscribe: (listener: (value: T) => void) => () => void;
}

/** A store a session writes: `set` replaces the value and tells the listeners when it changed. */
export interface WritableStore<T> extends ValueStore<T> {
  /** Runs `prepare` with the new value in place before telling subscribers. */
  set(value: T, prepare?: () => void): void;
}

/** A store that starts at `initial`; a listener that throws does not stop the others. */
export function createValueStore<T>(initial: T): WritableStore<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => value,
    set: (next, prepare) => {
      if (Object.is(next, value)) return;
      value = next;
      prepare?.();
      for (const listener of Array.from(listeners)) {
        try {
          listener(value);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

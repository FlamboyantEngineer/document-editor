import type { RoomConnection, RoomState } from '../src/host/session-adapters.js';

/** Resolves once a room connection has synced, as the session waits for it. */
export function roomSynced(connection: RoomConnection): Promise<void> {
  return new Promise<void>((resolve) => {
    let stop: (() => void) | null = null;
    let done = false;
    const settle = (state: RoomState) => {
      if (done || !state.synced) return;
      done = true;
      stop?.();
      resolve();
    };
    settle(connection.getState());
    stop = connection.subscribe(settle);
    if (done) stop();
  });
}

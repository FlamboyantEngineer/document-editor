// A room-mode session's status, read from its room connection's state.

import type { HostError } from '../host/adapters.js';
import type { RoomConnection, RoomState } from '../host/session-adapters.js';
import type { SessionSavePhase } from './status.js';

/**
 * Whether a room's changes are kept, from the connection's state: waiting for a connection while
 * disconnected, being saved while the room has not confirmed a local change or is storing,
 * unsaved while the room holds changes it has not stored, saved once it says so, and idle before it
 * says anything (DOCE-SESSION-3.3).
 */
export function roomSavePhase(state: RoomState | null): SessionSavePhase {
  if (!state) return 'idle';
  if (state.status === 'disconnected') return 'offline';
  if (state.hasUnconfirmedChanges) return 'saving';
  if (state.saveStatus === 'saving' || state.saveStatus === 'retrying') return 'saving';
  if (state.saveStatus === 'unsaved') return 'dirty';
  if (state.saveStatus === 'saved') return 'saved';
  return 'idle';
}

/** Why the room refused the connection, or null while it has not. */
export function roomRefusal(state: RoomState): HostError | null {
  if (state.refusal === null) return null;
  const kind = state.roomGeneration === null ? 'denied' : 'conflict';
  return { kind, message: state.refusal };
}

// What a call does until it is given its work.
const nothing = (): void => undefined;

/**
 * Waits for a room connection's first sync, which the connection may report while it subscribes:
 * null once it synced, the room's refusal, or `aborted` once the signal aborts. Its subscription
 * ends once it settles (DOCE-SESSION-3.7).
 */
export async function firstSync(
  connection: Pick<RoomConnection, 'getState' | 'subscribe'>,
  signal: AbortSignal,
  aborted: HostError,
): Promise<HostError | null> {
  if (signal.aborted) return aborted;
  let abort = nothing;
  let stop = nothing;
  const synced = new Promise<HostError | null>((resolve) => {
    abort = () => resolve(aborted);
    signal.addEventListener('abort', abort, { once: true });
    // The connection may give its current state before `subscribe` returns.
    const settle = (state: RoomState) => {
      const refused = roomRefusal(state);
      if (state.synced) resolve(null);
      else if (refused) resolve(refused);
    };
    settle(connection.getState());
    stop = connection.subscribe(settle);
  });
  try {
    return await synced;
  } finally {
    stop();
    signal.removeEventListener('abort', abort);
  }
}

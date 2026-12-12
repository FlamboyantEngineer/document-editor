import type { DocumentSession, SessionConnection } from './document-session.js';
import { type OpenedRoom, roomFailure } from './room-open.js';
import type { RoomRun } from './room-session.js';

// Where a room session's connection is before it connects.
export const CONNECTING: SessionConnection = {
  phase: 'connecting',
  gate: { editable: false, locked: false },
};

const doNothing = (): void => undefined;

/** Publishes the opening before its adapter can synchronously call a session listener. */
export function trackRoomOpening(run: RoomRun, open: () => Promise<boolean>): Promise<boolean> {
  const { current } = run;
  let resolve: (result: Promise<boolean> | boolean) => void = doNothing;
  const promise = new Promise<boolean>((complete) => {
    resolve = complete;
  });
  const opening = promise.finally(() => {
    if (current.opening === opening) {
      current.opening = null;
      current.replaceOpening = undefined;
    }
  });
  // Forward all earlier waiters immediately, even if a superseded draft write is still slow.
  current.replaceOpening?.(opening);
  current.opening = opening;
  current.replaceOpening = resolve;
  void open().then(resolve, () => resolve(false));
  return opening;
}

// Joins the room again: false when joining failed, which leaves the room and says why.
async function rejoin(
  run: RoomRun,
  { join, leave }: { join: (run: RoomRun) => Promise<boolean>; leave: (run: RoomRun) => void },
): Promise<boolean> {
  try {
    return await join(run);
  } catch (error) {
    if (!run.signal.aborted) {
      leave(run);
      const { status } = run.stores;
      status.set({ ...status.get(), load: 'failed', error: roomFailure(error) });
    }
    return false;
  }
}

function leaveForHistory(run: RoomRun, room: OpenedRoom, leave: (run: RoomRun) => void) {
  const allowed = room.access !== 'read-only' && room.connection.getState().refusal === null;
  leave(run);
  run.stores.connection.set(CONNECTING);
  // History uses the underlying edit grant for Restore. The live editor remains read-only
  // until a new connection grants editing and restoreVersion checks it again.
  const shown = run.stores.document.get();
  if (shown && allowed && run.follow.granted(room.capabilities).edit)
    run.stores.document.set({ ...shown, capabilities: { ...shown.capabilities, edit: true } });
}

// Leaving the room while a historical version shows, and joining it again after (DOCE-SESSION-3.10).
export function createRoomPause(
  run: RoomRun,
  flush: (pause: boolean) => Promise<boolean>,
  { join, leave }: { join: (run: RoomRun) => Promise<boolean>; leave: (run: RoomRun) => void },
): Pick<DocumentSession, 'suspend' | 'resume'> {
  const { signal } = run;
  let suspended = false;
  let request = 0;
  let joining: Promise<boolean> | null = null;
  let leaving: Promise<void> = Promise.resolve();
  const suspend = async (asked: number) => {
    while (run.current.opening && asked === request && !signal.aborted) {
      await run.current.opening;
    }
    if (asked !== request || signal.aborted) return;
    const room = run.current.room;
    const kept = await flush(true);
    if (asked !== request || signal.aborted) return;
    if (
      !kept ||
      !room ||
      room !== run.current.room ||
      room.connection.getState().hasUnconfirmedChanges
    ) {
      suspended = false;
      room?.pausing.set(false);
      throw new Error('The room could not keep pending changes.');
    }
    leaveForHistory(run, room, leave);
  };
  return {
    suspend: () => {
      if (!suspended && !signal.aborted) {
        suspended = true;
        leaving = suspend(++request);
      }
      return leaving;
    },
    resume: () => {
      if (signal.aborted) return Promise.resolve(false);
      if (!suspended) return joining ?? Promise.resolve(true);
      suspended = false;
      ++request;
      run.current.room?.pausing.set(false);
      if (joining) return joining;
      const { opening, room } = run.current;
      if (!opening && room) return Promise.resolve(true);
      joining = (opening ?? rejoin(run, { join, leave }))
        .then((ready) => {
          if (!ready) suspended = true;
          return ready;
        })
        .finally(() => {
          joining = null;
        });
      return joining;
    },
  };
}

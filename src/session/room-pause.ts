import type { DocumentSession, SessionConnection } from './document-session.js';
import { roomFailure } from './room-open.js';
import type { RoomRun } from './room-session.js';

// Where a room session's connection is before it connects.
export const CONNECTING: SessionConnection = {
  phase: 'connecting',
  gate: { editable: false, locked: false },
};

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

// Leaving the room while a historical version shows, and joining it again after (DOCE-SESSION-3.10).
export function createRoomPause(
  run: RoomRun,
  flush: () => Promise<boolean>,
  { join, leave }: { join: (run: RoomRun) => Promise<boolean>; leave: (run: RoomRun) => void },
): Pick<DocumentSession, 'suspend' | 'resume'> {
  const { signal, stores } = run;
  let suspended = false;
  let request = 0;
  let joining: Promise<boolean> | null = null;
  let leaving: Promise<void> = Promise.resolve();
  const suspend = async (asked: number) => {
    if (joining) await joining;
    if (asked !== request || signal.aborted) return;
    const kept = await flush();
    if (asked !== request || signal.aborted) return;
    if (!kept) {
      suspended = false;
      throw new Error('The room could not keep pending changes.');
    }
    leave(run);
    stores.connection.set(CONNECTING);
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
      if (joining) return joining;
      if (run.current.room) return Promise.resolve(true);
      joining = rejoin(run, { join, leave })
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

// A stored document has no live connection to leave: stepping away keeps what is unsaved
// (DOCE-SESSION-3.10).
export const storePause = (
  session: () => DocumentSession,
  signal: AbortSignal,
): Pick<DocumentSession, 'suspend' | 'resume'> => ({
  suspend: () =>
    session()
      .flush()
      .then(() => undefined),
  resume: () => Promise.resolve(!signal.aborted),
});

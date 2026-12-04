import type { DocumentSession, SessionConnection } from './document-session.js';
import { roomFailure } from './room-open.js';
import type { RoomRun } from './room-session.js';

// Where a room session's connection is before it connects.
export const CONNECTING: SessionConnection = {
  phase: 'connecting',
  gate: { editable: false, locked: false },
};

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
      joining = join(run)
        .catch((error: unknown) => {
          if (!signal.aborted) {
            leave(run);
            stores.status.set({
              ...stores.status.get(),
              load: 'failed',
              error: roomFailure(error),
            });
          }
          return false;
        })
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

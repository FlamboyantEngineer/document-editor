import type { HostResult } from '../host/adapters.js';
import { type HostCall, hostResult } from '../host/host-result.js';
import type { DocumentDraft, DraftsAdapter } from '../host/session-adapters.js';

// The same adapter may keep a closing session's draft while a new session is opening.
const pendingWrites = new WeakMap<DraftsAdapter, Map<string, Promise<void>>>();
const doNothing = (): void => undefined;

/**
 * Reads a document's drafts after pending writes and keeps its puts and clears in order. Every
 * call answers the adapter's result, a rejection read as `unavailable`; none rejects.
 */
export function accessDrafts(adapter: DraftsAdapter, documentId: string) {
  let found = pendingWrites.get(adapter);
  if (!found) {
    found = new Map();
    pendingWrites.set(adapter, found);
  }
  const pending = found;
  const write = (operation: HostCall<null>): Promise<HostResult<null>> => {
    const previous = pending.get(documentId);
    let finish = doNothing;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    // An adapter may synchronously cause another draft write through a session listener.
    pending.set(documentId, done);
    const result = previous ? previous.then(() => hostResult(operation)) : hostResult(operation);
    void result.then(() => {
      if (pending.get(documentId) === done) pending.delete(documentId);
      finish();
    });
    return result;
  };
  return {
    get: async (mode: DocumentDraft['mode']) => {
      let outstanding = pending.get(documentId);
      while (outstanding) {
        await outstanding;
        outstanding = pending.get(documentId);
      }
      return hostResult(() => adapter.get(documentId, mode));
    },
    put: (draft: DocumentDraft) => write(() => adapter.put(documentId, draft)),
    clear: (mode: DocumentDraft['mode']) => write(() => adapter.clear(documentId, mode)),
  };
}

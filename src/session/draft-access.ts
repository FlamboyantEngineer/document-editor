import type { HostResult } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentDraft, DraftsAdapter } from '../host/session-adapters.js';

// The same adapter may keep a closing session's draft while a new session is opening.
const pendingWrites = new WeakMap<DraftsAdapter, Map<string, Promise<void>>>();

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
  const write = (operation: () => Promise<HostResult<null>>): Promise<HostResult<null>> => {
    const previous = pending.get(documentId);
    const result = previous ? previous.then(() => hostResult(operation)) : hostResult(operation);
    const done = result.then(() => undefined);
    pending.set(documentId, done);
    void done.then(() => {
      if (pending.get(documentId) === done) pending.delete(documentId);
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

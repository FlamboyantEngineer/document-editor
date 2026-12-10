// A list or activity update may finish after the editor switches documents. Its writer keeps the
// old document's state, even if the reader later reopens that document id.

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { CommentStoreAdapter } from '../../host/index.js';
import { createValueStore } from '../../session/value-store.js';

export function useCommentDocumentState<T>(
  documentId: string,
  initial: (id: string, source?: CommentStoreAdapter) => T,
  source?: CommentStoreAdapter,
) {
  const store = useMemo(
    () => createValueStore(initial(documentId, source)),
    [documentId, initial, source],
  );
  const value = useSyncExternalStore(store.subscribe, store.get, store.get);
  const update = useCallback(
    (change: (current: T) => T) => store.set(change(store.get())),
    [store],
  );
  return [value, update] as const;
}

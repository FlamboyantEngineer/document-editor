// A list or activity update may finish after the editor switches documents. Its writer keeps the
// old document's store, even if the reader later reopens that document id.

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { createValueStore } from '../../session/value-store.js';

export function useCommentDocumentState<T>(documentId: string, initial: (id: string) => T) {
  const store = useMemo(() => createValueStore(initial(documentId)), [documentId, initial]);
  const value = useSyncExternalStore(store.subscribe, store.get, store.get);
  const update = useCallback(
    (change: (current: T) => T) => store.set(change(store.get())),
    [store],
  );
  return [value, update] as const;
}

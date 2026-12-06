import { useEffect, useState } from 'react';
import type { TemplateStoreAdapter, TemplateSummary } from '../../host/adapters.js';
import { hostResult } from '../../host/host-result.js';

// The stored templates, listed again after each change to them.
function useTemplateList(store: TemplateStoreAdapter | null, revision: number) {
  const [list, setList] = useState<{
    store: TemplateStoreAdapter;
    templates: readonly TemplateSummary[];
  }>();
  useEffect(() => {
    if (!store) return;
    let current = true;
    void hostResult(() => store.list()).then((result) => {
      if (current && result.ok) setList({ store, templates: result.value });
    });
    return () => {
      current = false;
    };
  }, [store, revision]);
  return list?.store === store ? list.templates : [];
}

// The Open picker follows the host's store immediately. A retained draft still inherits from
// its own store until another template opens, even if a load fails or the writer stays.
export function useTemplateCatalog(
  store: TemplateStoreAdapter,
  editingStore: TemplateStoreAdapter,
) {
  const [revision, setRevision] = useState(0);
  const templates = useTemplateList(store, revision);
  const previous = useTemplateList(editingStore === store ? null : editingStore, revision);
  return {
    templates,
    parents: editingStore === store ? templates : previous,
    relist: () => setRevision((count) => count + 1),
  };
}

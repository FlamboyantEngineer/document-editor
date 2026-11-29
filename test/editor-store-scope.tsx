// A part of the editor drawn on its own in a test, reading the given context from an editor store
// as it would inside the editor.

import type { ReactNode } from 'react';
import type { EditorContext } from '../src/components/document-editor/editor-context.js';
import {
  DocumentEditorStoreContext,
  useEditorStore,
} from '../src/components/document-editor/editor-store.js';

/** The editor's store at `context`, for the parts inside it. */
export function EditorStoreScope({
  context,
  children,
}: {
  readonly context: EditorContext;
  readonly children: ReactNode;
}) {
  const store = useEditorStore(context);
  return <DocumentEditorStoreContext value={store}>{children}</DocumentEditorStoreContext>;
}

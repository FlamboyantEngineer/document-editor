// A pane a host places beside the editor with the editor's context reads that editor as it would
// the one it sits in.

import type { ReactNode } from 'react';
import { type EditorContext, EditorContextScope } from '../document-editor/document-editor.js';

/** `children` reading the editor of `context` when it is given, else the editor holding them. */
export function GivenEditor({
  context,
  children,
}: {
  readonly context: EditorContext | null | undefined;
  readonly children: ReactNode;
}): ReactNode {
  return context ? <EditorContextScope context={context}>{children}</EditorContextScope> : children;
}

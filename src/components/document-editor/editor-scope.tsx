// What every part inside the editor shares: the editor context's store, its side panels and, when the
// editor shows comments, one state of the document's threads, which records the decisions the
// editor's transactions make.

import type { ComponentProps, ReactNode } from 'react';
import {
  type DocumentCommentsOptions,
  EditorCommentThreads,
} from '../document-comments/document-comments.js';
import { type EditorPanes, EditorPanesContext } from '../document-panels/document-panels.js';
import type { EditorContext } from './editor-context.js';
import {
  DocumentEditorStoreContext,
  EditorPagesStoreContext,
  useShownStore,
} from './editor-store.js';
import type { TransactionFeed } from './use-editor-engine.js';

/** The editor context's store, side panels and comment threads for the parts inside the editor. */
export function EditorScope({
  context,
  pages,
  comments,
  panes,
  transactions,
  children,
}: {
  readonly context: EditorContext;
  /** The store of the pages' state, for the chrome that follows the pages (`useEditorPages`). */
  readonly pages: ComponentProps<typeof EditorPagesStoreContext>['value'];
  readonly comments: DocumentCommentsOptions | undefined;
  readonly panes: EditorPanes;
  readonly transactions: TransactionFeed;
  readonly children: ReactNode;
}) {
  const store = useShownStore(context);
  return (
    <DocumentEditorStoreContext value={store}>
      <EditorPagesStoreContext value={pages}>
        <EditorPanesContext value={panes}>
          <EditorCommentThreads comments={comments} transactions={transactions}>
            {children}
          </EditorCommentThreads>
        </EditorPanesContext>
      </EditorPagesStoreContext>
    </DocumentEditorStoreContext>
  );
}

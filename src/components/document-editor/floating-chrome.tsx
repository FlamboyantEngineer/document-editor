// The chrome floating over the text: the toolbar over selected text, and the card under a link.

import type { EditorView } from 'prosemirror-view';
import type { RefObject } from 'react';
import type { DocumentEditorProps } from './document-editor.js';
import { DocumentLinkCard } from './link-card.js';
import { DocumentSelectionToolbar, type SelectionToolbarOptions } from './selection-toolbar.js';
import type { HostProps } from './use-host-events.js';

const NO_SELECTION_OPTIONS: SelectionToolbarOptions = {};

/** What the floating chrome reads. */
interface FloatingChromeProps {
  props: HostProps<DocumentEditorProps>;
  view: EditorView | null;
  startCommentRef: RefObject<(() => void) | null>;
}

/**
 * The toolbar over selected text, with `selectionToolbar` (DOCE-EDITOR-4.21), and the card under a
 * link in an edited document, unless `linkCard` is false (DOCE-EDITOR-4.33).
 */
export function FloatingChrome({ props, view, startCommentRef }: FloatingChromeProps) {
  const { isEditable = true, showLinkCard = true, selectionToolbar } = props;
  return (
    <>
      {selectionToolbar ? (
        <DocumentSelectionToolbar
          view={view}
          startCommentRef={startCommentRef}
          options={selectionToolbar === true ? NO_SELECTION_OPTIONS : selectionToolbar}
        />
      ) : null}
      {isEditable && showLinkCard ? (
        <DocumentLinkCard view={view} links={props.host?.links} />
      ) : null}
    </>
  );
}

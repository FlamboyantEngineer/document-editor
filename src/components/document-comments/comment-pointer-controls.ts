// What the comments do with the reader's pointer in the document: a primary mouse click back into
// the page puts the thread being started away (Escape and Cancel do too; scrolling, other buttons,
// touch and presses outside the page keep it), and a click on commented or suggested text goes to
// its thread.

import type { Command } from 'prosemirror-state';
import { type RefObject, useEffect, useRef } from 'react';
import { commentDraft } from '../../engine/comment-draft.js';
import { clearCommentDraft } from '../../engine/index.js';
import { useEditorReader } from '../document-editor/document-editor.js';
import {
  type ClickedAnchor,
  clickedAnchor,
  type CommentPointer,
  isPrimaryDocumentPress,
} from './document-pointer.js';

/** What the comments hear of the pointer through. */
interface PointerProps {
  readonly pointerRef?: RefObject<CommentPointer | null> | undefined;
}

/** Fills the pointer ref with what the comments do with presses and clicks in the document. */
export function useCommentPointer(
  props: PointerProps,
  actions: { run: (command: Command) => void; open: (anchor: ClickedAnchor) => void },
) {
  // The document as the editor shows it when the reader presses, rather than as it was drawn.
  const editor = useEditorReader();
  const latest = useRef({ editor, ...actions });
  useEffect(() => {
    latest.current = { editor, ...actions };
  }, [editor, actions]);
  const { pointerRef } = props;
  useEffect(() => {
    if (!pointerRef) return;
    pointerRef.current = {
      down(event) {
        const { editor, run } = latest.current;
        const state = editor()?.state;
        if (isPrimaryDocumentPress(event) && state && commentDraft(state)) run(clearCommentDraft);
      },
      click(event) {
        const anchor = clickedAnchor(event.target);
        if (anchor) latest.current.open(anchor);
      },
    };
    return () => {
      pointerRef.current = null;
    };
  }, [pointerRef]);
}

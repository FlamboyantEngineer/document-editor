// What the editor body gives its comments: the same values from one state to the next, and the
// document drawn into the element the margin gives it, so the comments draw nothing for a key that
// changes no card (DOCE-COMMENTS-3.7).

import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorPanesContext } from '../document-panels/document-panels.js';
import type { DocumentEditorProps } from './document-editor.js';
import { editorSuggestionPolicy } from './suggestion-policy.js';

// Saves the session now, as when a suggestion names its new thread, so a reload keeps both; a
// failure shows in the session's status.
const saveNow = (session: DocumentEditorProps['session']) =>
  session ? () => void session.save() : undefined;

// What the comments take from the editor besides the host's options: the same values from one
// state to the next, so the comments draw nothing for a key (DOCE-COMMENTS-3.7).
export function useCommentsProps(props: DocumentEditorProps) {
  const { isEditable = true, isSuggesting = false, capabilities, author, session } = props;
  // The options' parts the policy reads, as a host may hand in equal options as a new object.
  const identity = props.host?.identity;
  const decide = props.comments?.decide;
  const suggestionPolicy = useMemo(() => {
    const host = { identity };
    return editorSuggestionPolicy({
      isEditable,
      isSuggesting,
      capabilities,
      author,
      host,
      comments: { decide },
    });
  }, [isEditable, isSuggesting, capabilities, author, identity, decide]);
  // With the comments in a pane, a thread started or opened shows that pane; focus stays put.
  const panes = useEditorPanesContext();
  const onReveal = useCallback(() => panes?.reveal('comments', { focus: false }), [panes]);
  const onSuggestionLinked = useMemo(() => saveNow(session), [session]);
  return { suggestionPolicy, onReveal, onSuggestionLinked };
}

// With the margin the document goes into the element the comments give it beside their cards,
// drawn there from the body, so the margin and its cards take nothing from it as the reader types;
// it shows once that element is there.
export function useCommentedDocument(comments: DocumentEditorProps['comments']) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const inMargin = comments !== undefined && comments.placement !== 'pane';
  return {
    documentRef: inMargin ? setElement : undefined,
    place: (content: ReactNode) =>
      !inMargin ? content : element ? createPortal(content, element) : null,
  };
}

// The text a completion offers, drawn after the caret (`de-inline-completion`) for the person
// working in the editor only.

import type { EditorState } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { createViewOnlyWidget } from '../utils/view-only-decorations.js';

// The words of the offer, each with the white space after it, the first with any space before it.
function wordsOf(text: string): string[] {
  const words = text.match(/\s*\S+\s*/gu) ?? [];
  return words.length ? words : [text];
}

/**
 * The offer drawn after the caret, word by word: each word a view-only widget whose spec names it
 * (`insertedText`, in the `completion` group), so the pages' text layout lays the offer out on the
 * caret's line with the text after it, which moves along rather than lying under the offer, and a
 * line can break between two of its words (DOCE-PAGINATION-11.8, DOCE-PAGINATION-11.11).
 */
export function completionGhost(
  state: EditorState,
  offered: { readonly pos: number; readonly text: string },
): DecorationSet {
  const at = `completion-${String(offered.pos)}-${offered.text}`;
  const widgets = wordsOf(offered.text).map((word, index) =>
    createViewOnlyWidget(
      offered.pos,
      (view) => {
        const text = view.dom.ownerDocument.createElement('span');
        text.className = 'de-inline-completion';
        text.textContent = word;
        text.setAttribute('aria-hidden', 'true');
        return text;
      },
      {
        insertedText: word,
        insertedGroup: 'completion',
        side: 1 + 2 * index,
        key: `${at}#${String(index)}`,
      },
    ),
  );
  return DecorationSet.create(state.doc, widgets);
}

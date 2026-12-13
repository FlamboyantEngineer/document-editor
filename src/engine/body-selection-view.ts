// The native selection joins the ends of a body selection across page chrome. The editor hides
// that selection and draws the selected bodies themselves, both in Web layout and on the pages.

import {
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { DecorationSet, type EditorProps } from 'prosemirror-view';
import { createViewOnlyNode } from '../utils/view-only-decorations.js';
import { backFromSelection } from './body-arrows.js';
import { bodyAtomAfterRedo } from './body-atom-caret.js';
import { isBodySelection, replaceBodyWithBreak } from './body-selection.js';
import { createSectionTextSelection, isSectionTextSelection } from './section-text-selection.js';

const hasBodyRanges = (selection: Selection) =>
  isBodySelection(selection) || isSectionTextSelection(selection);

export const bodySelectionViewKey = new PluginKey('body-selection-view');

// A mobile or accessibility input that edits selected text without a keyboard event.
function replaceFromInput(tr: Transaction, event: InputEvent): Transaction | null {
  switch (event.inputType) {
    case 'deleteContentBackward':
    case 'deleteContentForward':
      return tr.deleteSelection();
    case 'insertText':
    case 'insertReplacementText':
      return event.data !== null && !event.isComposing ? tr.insertText(event.data) : null;
    default:
      return null;
  }
}

// Keyboard extensions and host commands can also set a regular TextSelection directly.
function normalizedSectionText(transactions: readonly Transaction[], state: EditorState) {
  const current = state.selection;
  if (
    !(current instanceof TextSelection) ||
    isSectionTextSelection(current) ||
    !transactions.some((tr) => tr.selectionSet)
  )
    return null;
  const selection = createSectionTextSelection(current.$anchor, current.$head);
  return selection ? state.tr.setSelection(selection) : null;
}

// Table editing targets the head cell alone. A selection across sections always
// replaces its body ranges in document order, whichever end holds the head.
const pasteAcrossSections: NonNullable<EditorProps['handlePaste']> = (view, _event, slice) => {
  if (!isSectionTextSelection(view.state.selection)) return false;
  if (slice.size) {
    const tr = view.state.tr.replaceSelection(slice);
    view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
  }
  return true;
};

/** Draws every selected page body and keeps normal browser input inside those bodies. */
export function bodySelectionView(): Plugin {
  return new Plugin({
    key: bodySelectionViewKey,
    appendTransaction(transactions, previous, state) {
      const caret =
        hasBodyRanges(previous.selection) && bodyAtomAfterRedo(transactions, previous, state);
      return caret ? state.tr.setSelection(caret) : normalizedSectionText(transactions, state);
    },
    props: {
      attributes: (state): Record<string, string> =>
        isSectionTextSelection(state.selection) ? { 'data-section-text-selection': 'true' } : {},
      decorations(state) {
        const { selection } = state;
        if (!isBodySelection(selection)) return null;
        const bodies = selection.ranges.map(({ $from, $to }) =>
          createViewOnlyNode(
            { from: $from.pos - 1, to: $to.pos + 1 },
            { 'data-body-selected': 'true' },
          ),
        );
        return DecorationSet.create(state.doc, bodies);
      },
      createSelectionBetween(view, $anchor, $head) {
        const { selection } = view.state;
        // A focus or selectionchange can report the contiguous DOM range the editor wrote.
        // A click or drag to other endpoints takes its normal selection.
        return hasBodyRanges(selection) &&
          $anchor.pos === selection.anchor &&
          $head.pos === selection.head
          ? selection
          : createSectionTextSelection($anchor, $head);
      },
      handleKeyDown(view, event) {
        const { selection } = view.state;
        if (!isBodySelection(selection) || event.shiftKey || event.isComposing) return false;
        const back = backFromSelection(view.dom, event.key);
        if (back === null) return false;
        // ProseMirror's `to` is the end of the first range. Forward goes to the last body.
        const edge = back ? selection.$anchor : selection.$head;
        view.dispatch(
          view.state.tr.setSelection(Selection.near(edge, back ? 1 : -1)).scrollIntoView(),
        );
        return true;
      },
      handleDOMEvents: {
        compositionstart(view) {
          if (view.editable && isSectionTextSelection(view.state.selection))
            view.dispatch(view.state.tr.deleteSelection());
          return false;
        },
        beforeinput(view, event) {
          if (
            !view.editable ||
            !event.cancelable ||
            event.target !== view.dom ||
            !hasBodyRanges(view.state.selection)
          )
            return false;
          // A software keyboard can send input directly without a preceding key press.
          if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
            const handled = replaceBodyWithBreak(event.inputType === 'insertLineBreak')(
              view.state,
              view.dispatch,
            );
            if (handled) event.preventDefault();
            return handled;
          }
          const tr = replaceFromInput(view.state.tr, event);
          if (!tr) return false;
          event.preventDefault();
          view.dispatch(tr.scrollIntoView());
          return true;
        },
      },
      handleTextInput(view, ...[, , text]) {
        if (!view.editable || !hasBodyRanges(view.state.selection)) return false;
        view.dispatch(view.state.tr.insertText(text).scrollIntoView());
        return true;
      },
      handlePaste: pasteAcrossSections,
    },
  });
}

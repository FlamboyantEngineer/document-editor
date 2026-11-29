// Commands that work on text can still operate when Select All covers exactly one paragraph.
// A larger body selection has no single inline context, so each command's normal checks stand.
import {
  type EditorState,
  type Selection,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import { isBodySelection } from './body-selection.js';

/** The paragraph text a single-body selection replaces, or the selection as it stands. */
export function inlineCommandSelection(selection: Selection): Selection {
  if (!isBodySelection(selection) || selection.ranges.length !== 1) return selection;
  const body = selection.$from.parent;
  if (body.childCount !== 1 || body.firstChild?.type.name !== 'paragraph') return selection;
  return TextSelection.create(selection.$from.doc, selection.from + 1, selection.to - 1);
}

/** The transaction an inline command starts from, retaining the caret's marks on ordinary input. */
export function inlineCommandTransaction(state: EditorState, selection: Selection): Transaction {
  return state.selection === selection ? state.tr : state.tr.setSelection(selection);
}

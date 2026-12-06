// The text a typing shortcut typed, kept on its transaction, and the transaction that types it as
// written instead of the shortcut's change.

import type { EditorState, Transaction } from 'prosemirror-state';
import { isFields, isNumber, isString } from '../utils/value-guards.js';

/** What a typing shortcut replaced with its change: the range typed over and the text typed. */
export interface TypedText {
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

/** What a typing shortcut records on its transaction: the text typed and where. */
export const isTypedText = (value: unknown): value is TypedText =>
  isFields(value) && isNumber(value.from) && isNumber(value.to) && isString(value.text);

/** The meta a typing shortcut outside the input rules, such as a closed token, keeps its typed text in. */
export const TYPED_TEXT = 'typedText';

/**
 * For a transaction a typing shortcut made, the transaction that types its text as written, on
 * the state it was made on; null for any other transaction. A writer whose shortcut cannot be
 * kept, such as one a suggestion cannot record, keeps what they typed.
 */
export function createTypedAsWritten(tr: Transaction, state: EditorState): Transaction | null {
  const shortcut: unknown = tr.getMeta(TYPED_TEXT);
  if (isTypedText(shortcut)) return state.tr.insertText(shortcut.text, shortcut.from, shortcut.to);
  for (const plugin of state.plugins) {
    const rules: unknown = plugin.spec.isInputRules;
    if (!rules) continue;
    const typed: unknown = tr.getMeta(plugin);
    if (!isTypedText(typed)) continue;
    // A shortcut a key made, typing nothing, such as Enter after a code fence, has no text to keep.
    if (!typed.text && typed.from === typed.to) return null;
    return state.tr.insertText(typed.text, typed.from, typed.to);
  }
  return null;
}

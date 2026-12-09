import type { Mark } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';

/**
 * Replaces a range with text in the first replaced character's marks (the range's `marks`, when the
 * caller read them already), including non-inclusive ones.
 */
export function replaceMarkedText(
  tr: Transaction,
  range: { readonly from: number; readonly to: number; readonly marks?: readonly Mark[] },
  replacement: string,
): Transaction {
  const { from, to } = range;
  if (replacement === '') return tr.delete(from, to);
  const marks = range.marks ?? tr.doc.nodeAt(from)?.marks;
  return tr.replaceWith(from, to, tr.doc.type.schema.text(replacement, marks));
}

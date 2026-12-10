// Content inserted at the edge of another writer's pending format change, as a paste, an equation
// or a footnote mark there is: it takes the marks a letter typed at the same caret takes, the
// format change and the formatting it suggests, so the format change goes on covering what
// follows it, as typing extends it (DOCE-SUGGESTIONS-1.19).

import type { Fragment, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { addMarkInOrder } from '../model/schema/mark-order.js';

const SUGGESTED_TEXT: ReadonlySet<string> = new Set(['insertion', 'deletion']);

/**
 * The marks a letter typed at a position would take when they hold another writer's pending format
 * change, less the insertion and deletion marks; none when they hold no format change of another
 * writer.
 */
function formatChangeTyping(
  doc: ProseMirrorNode,
  pos: number,
  author: string | null,
): readonly Mark[] {
  const marks = doc.resolve(pos).marks();
  const others = marks.some(
    (mark) =>
      mark.type.name === 'format_change' && (author === null || mark.attrs.dataAuthor !== author),
  );
  return others ? marks.filter((mark) => !SUGGESTED_TEXT.has(mark.type.name)) : [];
}

/**
 * Inserts inline content at a position with the marks `formatChangeTyping` reads there, so it
 * goes on in another writer's pending format change as typed text does.
 */
export function insertAsTyped(
  tr: Transaction,
  at: number,
  { inline, author }: { readonly inline: Fragment; readonly author: string | null },
): void {
  const marks = formatChangeTyping(tr.doc, at, author);
  tr.insert(at, inline);
  for (const mark of marks) addMarkInOrder(tr, { from: at, to: at + inline.size }, mark);
}

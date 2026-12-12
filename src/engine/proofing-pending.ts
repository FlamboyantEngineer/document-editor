// Pending counts belong to a single set of results and its language. Keep the counts only while
// the corresponding result set and immutable nodes are alive.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { createPreviousDocument } from '../utils/changed-children.js';
import { countUnchecked } from './proofing-text.js';

interface UncheckedMemo {
  readonly counts: WeakMap<ProseMirrorNode, number>;
  readonly previous: (doc: ProseMirrorNode) => ProseMirrorNode | null;
}

const memos = new WeakMap<ReadonlyMap<string, unknown>, UncheckedMemo>();

/** Whether some of a document's prose blocks have no result among `results` yet. */
export function hasUncheckedText(
  doc: ProseMirrorNode,
  results: ReadonlyMap<string, unknown>,
  language: string | null,
): boolean {
  const memo = memos.get(results) ?? { counts: new WeakMap(), previous: createPreviousDocument() };
  memos.set(results, memo);
  const unchecked = countUnchecked(doc, {
    language,
    memo: memo.counts,
    previous: memo.previous(doc),
    checked: (key) => results.has(key),
  });
  return unchecked > 0;
}

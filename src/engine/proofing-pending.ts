// Whether a document has text still to be checked, read on every key by the proofing status: each
// set of results keeps its unchecked counts by node and by each container's children, and the
// documents read lately, so a key's document is read again only where it changed and compared
// with the document before elsewhere. A set of results belongs to one language: a new language
// starts a new set.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type ChildCounts, previousVersion } from './child-sums.js';
import { countUnchecked } from './proofing-text.js';

interface UncheckedMemo {
  readonly counts: WeakMap<ProseMirrorNode, number>;
  readonly children: ChildCounts;
  readonly recent: ProseMirrorNode[];
}

const memos = new WeakMap<ReadonlyMap<string, unknown>, UncheckedMemo>();

/** Whether some of a document's prose blocks have no result among `results` yet. */
export function hasUncheckedText(
  doc: ProseMirrorNode,
  results: ReadonlyMap<string, unknown>,
  language: string | null,
): boolean {
  const memo = memos.get(results) ?? { counts: new WeakMap(), children: new WeakMap(), recent: [] };
  memos.set(results, memo);
  const unchecked = countUnchecked(doc, {
    language,
    memo: memo.counts,
    children: memo.children,
    previous: previousVersion(memo.recent, doc),
    checked: (key) => results.has(key),
  });
  return unchecked > 0;
}

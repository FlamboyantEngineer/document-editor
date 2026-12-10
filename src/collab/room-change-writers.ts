// Who wrote the suggestions a change of a room's content touches, as the walk reads them
// (`room-change-walk.ts`): a block's or mark's writer, and the writers of suggested deletions.

import type { Attrs, Node } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import { readOncePerNode } from './node-readings.js';

/** The writer named by a node's or mark's attributes, or null. */
export const authorOf = (attrs: Attrs): string | null =>
  isString(attrs.dataAuthor) ? attrs.dataAuthor : null;

/**
 * The writer of a block's suggestion: the block's own author for a suggested insertion; for a
 * block suggested for deletion, which keeps its original author, the writer of its deletion marks,
 * or, for a block with none, as an equation or an empty paragraph deleted with others, the writer
 * of its suggestion's deletion marks elsewhere (DOCE-SUGGESTIONS-1.14).
 */
export function suggestionAuthor(
  writers: ReadonlyMap<string, string | null>,
  node: Node,
): string | null {
  if (node.attrs.suggestionSplitKind !== 'deletion') return authorOf(node.attrs);
  let author: string | null = null;
  node.descendants((child) => {
    const mark = child.marks.find((each) => each.type.name === 'deletion');
    if (mark && author === null) author = authorOf(mark.attrs);
    return author === null;
  });
  return author ?? writers.get(String(node.attrs.suggestionSplitId)) ?? null;
}

/**
 * The writers of the suggested deletions in a document, by suggestion id: null for an id two
 * writers' marks share, which names no one.
 */
export const deletionWriters = readOncePerNode((doc: Node): ReadonlyMap<string, string | null> => {
  const writers = new Map<string, string | null>();
  doc.descendants((node) => {
    for (const mark of node.marks) {
      if (mark.type.name !== 'deletion' || !isString(mark.attrs.dataId)) continue;
      const author = authorOf(mark.attrs);
      const known = writers.get(mark.attrs.dataId);
      writers.set(mark.attrs.dataId, known === undefined || known === author ? author : null);
    }
    return true;
  });
  return writers;
});

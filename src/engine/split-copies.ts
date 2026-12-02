// Text a pending suggested split or join copied into the blocks it inserts (DOCE-SUGGESTIONS-1.4):
// while the split is pending, what the struck block holds is read there, as rejecting the split
// would leave it, and its copies in the inserted blocks are not read again.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { CommentRange } from './comments.js';

// The pending split or join a position's text block belongs to, and how: struck or inserted.
function splitAt(doc: ProseMirrorNode, pos: number): { id: string; struck: boolean } | null {
  const block = doc.resolve(pos).parent;
  const id: unknown = block.attrs.suggestionSplitId;
  const kind: unknown = block.attrs.suggestionSplitKind;
  if (typeof id !== 'string' || !id || (kind !== 'deletion' && kind !== 'insertion')) return null;
  return { id, struck: kind === 'deletion' };
}

/**
 * The ranges of one thing, such as a comment's anchor, without those a pending split copied: a
 * range in a block the split inserts, when another range of the same thing lies in the split's
 * struck block. The same ranges when there are none.
 */
export function withoutSplitCopies(
  doc: ProseMirrorNode,
  ranges: readonly CommentRange[],
): readonly CommentRange[] {
  const splits = ranges.map((range) => splitAt(doc, range.from));
  const struck = new Set(splits.flatMap((split) => (split?.struck ? [split.id] : [])));
  if (!struck.size) return ranges;
  return ranges.filter((_, index) => {
    const split = splits[index];
    return !split || split.struck || !struck.has(split.id);
  });
}

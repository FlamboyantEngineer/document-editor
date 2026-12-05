// Where a suggestion's end may stand other than on the place its anchor names, in a guarded room:
// at the end of the textblock its end was held in, or right before a break put after a format
// change (DOCE-COLLAB-6.10, DOCE-COLLAB-7.2).

import type { Node } from 'prosemirror-model';
import type { RelativeJSON } from './guard-items.js';
import type { GuardPositions } from './guard-positions.js';

// The content of the textblock that ends right before a position between blocks, if any.
function textblockBefore(content: Node, pos: number): { from: number; to: number } | null {
  const $pos = content.resolve(pos);
  if ($pos.parent.inlineContent) return null;
  let node = $pos.nodeBefore;
  let end = pos;
  while (node && !node.isTextblock && node.lastChild) {
    end -= 1;
    node = node.lastChild;
  }
  return node?.isTextblock ? { from: end - node.nodeSize + 1, to: end - 1 } : null;
}

/**
 * Whether a whole-block suggestion's end, held on the last unit of its last textblock, is still in
 * that textblock, now ending where the suggestion does: in the flowing layout no unit stands for a
 * block's end, so text typed at the end of another writer's suggested block, which joins it, moves
 * the unit the end was held on (DOCE-COLLAB-6.10).
 */
export function endsInSameBlock(
  content: Node,
  positions: GuardPositions,
  end: { value: RelativeJSON | null; pos: number },
): boolean {
  const block = textblockBefore(content, end.pos);
  return block !== null && positions.isBetween(end.value, block);
}

// The content of the textblock that starts right after a position between blocks, if any.
function textblockAfter(content: Node, pos: number): { from: number; to: number } | null {
  let node = content.resolve(pos).nodeAfter;
  let start = pos;
  while (node && !node.isTextblock && node.firstChild) {
    start += 1;
    node = node.firstChild;
  }
  return node?.isTextblock ? { from: start + 1, to: start + 1 + node.content.size } : null;
}

/**
 * Whether a format change's end, which sticks to what follows it, is held on the first unit of the
 * textblock right after the suggestion's own, which ends where the suggestion does: a break put
 * right after the format change moved what followed it into a block of its own (DOCE-COLLAB-7.2).
 */
export function endsBeforeBreak(
  content: Node,
  positions: GuardPositions,
  end: { value: RelativeJSON | null; pos: number },
): boolean {
  const $end = content.resolve(end.pos);
  if (!$end.parent.isTextblock || $end.parentOffset !== $end.parent.content.size) return false;
  const next = textblockAfter(content, $end.after());
  return next !== null && positions.isAt(end.value, next.from);
}

// A document's textblocks, from one walk, for finding the one that holds a stretch of it
// (DOCE-COLLAB-7.2).

import type { Node } from 'prosemirror-model';
import { requireDefined } from '../utils/value-guards.js';

// A document's textblocks, and the one that holds the whole of a stretch, if one does.
interface Textblocks {
  readonly blocks: readonly Node[];
  readonly holder: (stretch: { from: number; to: number }) => Node | null;
}

// The textblock that holds the whole of a stretch of a document, if one does, found by search over
// one walk of the document's textblocks.
export function textblocksOf(content: Node): Textblocks {
  const starts: number[] = [];
  const blocks: Node[] = [];
  content.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    starts.push(pos + 1);
    blocks.push(node);
    return false;
  });
  const holder = ({ from, to }: { from: number; to: number }) => {
    let [low, high] = [0, starts.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (requireDefined(starts[middle], 'starts[middle]') <= from) low = middle + 1;
      else high = middle;
    }
    const block = blocks[low - 1];
    return block && to <= requireDefined(starts[low - 1], 'starts[low - 1]') + block.content.size
      ? block
      : null;
  };
  return { blocks, holder };
}

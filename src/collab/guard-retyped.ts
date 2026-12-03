// A block whose type a change made other (DOCE-SUGGESTIONS-4.2, DOCE-COLLAB-7.2).

import type { Node } from 'prosemirror-model';

// On the tree layout a change of a block's type writes the block's text anew in a block of the new
// type, keeping its element id: a suggestion in such blocks, or one whose suggested break starts
// one, stays when its blocks keep their element ids and it reads the same, the text other writers
// insert beside it, as typing rules do, left out.
export function isRetyped(
  { before, after }: { before: Node; after: Node },
  held: { from: number; to: number; author: string | null },
  now: { from: number; to: number; author: string | null },
): boolean {
  const [was, is] = [blocksIn(before, held), blocksIn(after, now)];
  if (was.length !== is.length || !was.some((block, index) => block.type !== is[index]?.type))
    return false;
  const kept = was.every(
    (block, index) => block.attrs.dataId && block.attrs.dataId === is[index]?.attrs.dataId,
  );
  return kept && ownText(before, held) === ownText(after, now);
}

// The textblocks a range reaches into, or that start right after its start.
function blocksIn(content: Node, { from, to }: { from: number; to: number }): Node[] {
  const blocks: Node[] = [];
  content.nodesBetween(from, Math.max(to, from + 1), (node) => {
    if (node.isTextblock) blocks.push(node);
    return !node.isTextblock;
  });
  return blocks;
}

// A suggestion's text, a line feed before each block after its first and an object replacement
// character for each inline object, without what other writers' insertions hold.
function ownText(
  content: Node,
  { from, to, author }: { from: number; to: number; author: string | null },
) {
  let text = '';
  let blocks = 0;
  content.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock && pos >= from && (blocks += 1) > 1) text += '\n';
    if (!node.isInline) return true;
    const insertion = node.marks.find((mark) => mark.type.name === 'insertion');
    if (insertion && insertion.attrs.dataAuthor !== author) return false;
    text += node.isText ? (node.text ?? '').slice(Math.max(0, from - pos), to - pos) : '\ufffc';
    return false;
  });
  return text;
}

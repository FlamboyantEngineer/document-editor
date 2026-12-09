// Pairing the blocks one version holds under a key the other does not: a block whose id was made
// again, as an import of the same file twice makes, reads as the same block when its kind and text
// are the same and it is in the same container, in order. Every version an open document saves has
// ids (DOCE-SESSION-1.7), so nothing else is paired: a block whose id and text both changed is one
// deleted and another inserted.

/** A block as pairing reads it: its key, its kind, text and container. */
interface PairedBlock {
  key: string;
  readonly type: string;
  readonly authored: string;
  /** The element id of the container it is in, or null directly in a section. */
  readonly parent: string | null;
}

/**
 * Gives each newer block whose key the older version does not hold the key of an older block the
 * newer version does not hold, of the same kind and text in the same container, so the two compare
 * as one block; repeated text pairs in order, each older block pairs once, and a container paired
 * so is the same container for the blocks in it.
 */
export function pairUnmatchedBlocks(
  older: readonly PairedBlock[],
  newer: readonly PairedBlock[],
): void {
  const newerKeys = new Set(newer.map((block) => block.key));
  const olderKeys = new Set(older.map((block) => block.key));
  const byText = new Map<string, PairedBlock[]>();
  for (const block of older) {
    if (newerKeys.has(block.key)) continue;
    const text = textKey(block);
    const same = byText.get(text);
    if (same) same.push(block);
    else byText.set(text, [block]);
  }
  // A container paired before the blocks in it, as document order has it, is their same container.
  const paired = new Map<string, string>();
  for (const block of newer) {
    if (olderKeys.has(block.key)) continue;
    const parent = block.parent === null ? null : (paired.get(block.parent) ?? block.parent);
    const same = byText.get(textKey({ ...block, parent }))?.shift();
    if (!same) continue;
    paired.set(block.key, same.key);
    block.key = same.key;
  }
}

// What a block pairs by: its container, kind and text.
const textKey = ({ parent, type, authored }: Omit<PairedBlock, 'key'>) =>
  `${parent ?? ''}\u0000${type}\u0000${authored}`;

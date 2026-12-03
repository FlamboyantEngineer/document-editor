// Lists and quotes a decision empties: when a decision removes every text block of a list, a list
// item or a quote, it removes the list, item or quote with them, as deleting them would, rather
// than leave an empty shell (DOCE-SUGGESTIONS-1.13).

import type { Node as ProseMirrorNode } from 'prosemirror-model';

// The blocks that only hold other blocks, and go when what they hold goes.
const CONTAINERS = new Set(['blockquote', 'bullet_list', 'ordered_list', 'list_item']);

/** Whether a block only holds other blocks, as a list, a list item or a quote does. */
export const isContainer = (node: ProseMirrorNode) => CONTAINERS.has(node.type.name);

interface Tally {
  /** Whether every block in it goes, an empty text block going with the others. */
  readonly all: boolean;
  /** Whether the decision removes at least one of its text blocks, alone or in a block it holds. */
  readonly some: boolean;
}

function tally(node: ProseMirrorNode, goes: (block: ProseMirrorNode) => boolean): Tally {
  let [all, some] = [true, false];
  node.forEach((child) => {
    if (!all) return;
    // An object the decision removes, as a table, leaves the text blocks as they were.
    if (goes(child)) some ||= child.isTextblock || isContainer(child);
    else if (isContainer(child)) {
      const inner = tally(child, goes);
      all = inner.all;
      some ||= inner.some;
    } else all = child.isTextblock && child.content.size === 0;
  });
  return { all, some };
}

/**
 * Whether a list, a list item or a quote goes with the blocks a decision removes: the decision
 * removes at least one of its text blocks, and every other one is empty.
 */
export function goesWithBlocks(
  node: ProseMirrorNode,
  goes: (block: ProseMirrorNode) => boolean,
): boolean {
  if (!isContainer(node)) return false;
  const { all, some } = tally(node, goes);
  return all && some;
}

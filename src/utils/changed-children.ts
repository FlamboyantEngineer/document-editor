// A previous version is only a hint. If it is gone, the same result follows from the current
// children alone. Keep separate hints for the whole document and its projection without keeping
// either document alive after the editor closes.
import type { Node } from 'prosemirror-model';

export function createPreviousDocument(): (doc: Node) => Node | null {
  const recent: WeakRef<Node>[] = [];
  return (doc) => {
    let previous: Node | undefined;
    for (const ref of recent) {
      const other = ref.deref();
      if (
        other?.type === doc.type &&
        other.childCount === doc.childCount &&
        other.firstChild?.childCount === doc.firstChild?.childCount
      ) {
        previous = other;
        break;
      }
    }
    if (recent[0]?.deref() !== doc) {
      recent.unshift(new WeakRef(doc));
      if (recent.length > 3) recent.pop();
    }
    return previous ?? null;
  };
}

/** Where a node's children differ from its version before: the children between `start` and `end`
 * now, and between `start` and `endBefore` before; the children outside are the same nodes. */
interface ChangedChildren {
  readonly start: number;
  readonly end: number;
  readonly endBefore: number;
  /** The old child in a one-for-one substitution, to compare again at the next depth. */
  readonly replaced: Node | null;
}

/**
 * Which of a node's children differ from those of its version before, found by comparing them
 * from each end, so the children it shares with that version are not read.
 */
export function changedChildren(node: Node, previous: Node): ChangedChildren {
  const now = node.content.content;
  const then = previous.content.content;
  let start = 0;
  let end = now.length;
  let endBefore = then.length;
  const shared = Math.min(end, endBefore);
  while (start < shared && now[start] === then[start]) start += 1;
  while (end > start && endBefore > start && now[end - 1] === then[endBefore - 1]) {
    end -= 1;
    endBefore -= 1;
  }
  const replaced = end === start + 1 && endBefore === end ? then[start] : null;
  return { start, end, endBefore, replaced: replaced ?? null };
}

/**
 * Update a cached total by subtracting removed children and adding their replacements. Unchanged
 * children on either side need no cache lookup, and each container stores just its total.
 */
export function visitChildChanges(
  node: Node,
  previous: Node | null,
  visit: (child: Node, replaced: Node | null, sign: 1 | -1) => void,
) {
  if (!previous) {
    node.forEach((child) => visit(child, null, 1));
    return;
  }
  const { start, end, endBefore, replaced } = changedChildren(node, previous);
  for (let i = start; i < endBefore; i++) visit(previous.child(i), null, -1);
  for (let i = start; i < end; i++) visit(node.child(i), replaced, 1);
}

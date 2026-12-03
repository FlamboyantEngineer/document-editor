// Where blocks a local step inserted whole go when the shared steps left no place for them
// (DOCE-COLLAB-4.13).

import type { Node } from 'prosemirror-model';
import type { ReplaceStep } from 'prosemirror-transform';
import { idOf, nodeWithId } from './rebase-flow.js';
import { isFlowContainer, isWrapper } from './room-layout.js';

/**
 * Where blocks a local step inserted whole into a block that holds no flow, as a row into a table,
 * go when their place no longer takes them: after the sibling they followed, or else before the one
 * they preceded, each found by its element id. Fitted where they mapped, they would split the
 * structure there, and the rest of it would be written again, as a copy. Null for any other step,
 * 'none' when neither sibling stands where it can take them.
 */
export function besideById(origin: Node, step: ReplaceStep, doc: Node): number | 'none' | null {
  const { slice } = step;
  const $at = origin.resolve(step.from);
  const whole = step.from === step.to && slice.openStart === 0 && slice.openEnd === 0;
  const { type, inlineContent } = $at.parent;
  if (!whole || inlineContent || isFlowContainer(type) || isWrapper(type)) return null;
  const sides = [
    { node: $at.nodeBefore, after: true },
    { node: $at.nodeAfter, after: false },
  ];
  for (const { node, after } of sides) {
    const id = node && idOf(node);
    const held = id ? nodeWithId(doc, id) : null;
    if (!held) continue;
    const $pos = doc.resolve(after ? held.pos + held.node.nodeSize : held.pos);
    if ($pos.parent.canReplace($pos.index(), $pos.index(), slice.content)) return $pos.pos;
  }
  return 'none';
}

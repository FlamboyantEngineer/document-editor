// Whether a command can run, kept from a state whose document has the same shape: the same nodes,
// in the same places, as far down as the block holding the selection, whose text alone changed. A
// letter typed then asks again in a few comparisons rather than through the whole document, as a
// list command's check of the content around a range does (`canReplaceWith`, `canReplace`).

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';

// Whether two versions of a node hold the same children but at `index`, compared by identity.
function sameBut(now: ProseMirrorNode, then: ProseMirrorNode, index: number): boolean {
  const a = now.content.content;
  const b = then.content.content;
  if (a.length !== b.length) return false;
  for (let at = 0; at < a.length; at += 1) if (at !== index && a[at] !== b[at]) return false;
  return true;
}

// Whether two positions lie in textblocks at the same place, among the same nodes all the way down.
function samePlace($now: ResolvedPos, $then: ResolvedPos): boolean {
  if ($now.depth !== $then.depth || !$now.parent.isTextblock) return false;
  if (!$now.parent.sameMarkup($then.parent)) return false;
  for (let depth = 0; depth < $now.depth; depth += 1) {
    const now = $now.node(depth);
    const then = $then.node(depth);
    const index = $now.index(depth);
    if (index !== $then.index(depth) || !now.sameMarkup(then)) return false;
    if (now !== then && !sameBut(now, then, index)) return false;
  }
  return true;
}

// Whether a command that reads only the document's nodes and where the selection is among them, not
// their text, gives the same answer in `now` as in `then`: the selection of the same kind, in one
// textblock in each, at the same place among the same nodes.
function sameShape(now: EditorState, then: EditorState): boolean {
  if (now === then) return true;
  const { selection } = now;
  const before = then.selection;
  if (selection.constructor !== before.constructor) return false;
  if (!selection.$from.sameParent(selection.$to) || !before.$from.sameParent(before.$to)) {
    return false;
  }
  return samePlace(selection.$from, before.$from);
}

/**
 * `command`, its answer to whether it can run (no `dispatch`) kept for the last few states asked
 * and given again for a state of the same shape (`sameShape`). Only for a command whose answer
 * depends on the document's nodes and the selection's place among them, not on their text.
 */
export function keptByShape(command: Command): Command {
  const recent: { readonly state: EditorState; readonly result: boolean }[] = [];
  return (state, dispatch, view) => {
    if (dispatch) return command(state, dispatch, view);
    const known = recent.find((entry) => sameShape(state, entry.state));
    if (known) return known.result;
    const result = command(state, undefined, view);
    recent.unshift({ state, result });
    if (recent.length > 3) recent.pop();
    return result;
  };
}

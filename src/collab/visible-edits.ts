// A change of the room's stored order carried to its visible reading without laying every move over
// it again (DOCE-COLLAB-4.9). Moves place blocks, tables, rows and sections by their ids and never
// look inside a textblock, so a change that only rewrote textblocks, as typing does, gives the
// visible reading the same textblocks in place of the old ones, wherever the moves put them.

import type { Node } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import {
  findElement,
  identity,
  keepElementIndex,
  keepElementIndexesAround,
} from './element-index.js';

interface TextblockEdit {
  readonly id: string;
  readonly from: Node;
  readonly to: Node;
}

// Whether a textblock holds no element of its own that a move could name.
function holdsNoElement(block: Node): boolean {
  let found = false;
  block.descendants((node) => {
    if (!node.isText && identity(node)) found = true;
    return !found;
  });
  return !found;
}

function textblockEdit(from: Node, to: Node): TextblockEdit | null {
  const id = identity(from);
  if (!id || identity(to) !== id || from.type !== to.type) return null;
  return holdsNoElement(from) && holdsNoElement(to) ? { id, from, to } : null;
}

// The textblocks a change rewrote, walking down only where the two readings part; null where it
// changed anything else: a block added, taken away or moved, or attributes outside a textblock.
function textblockEdits(from: Node, to: Node, edits: TextblockEdit[]): boolean {
  if (from === to) return true;
  if (from.isTextblock) {
    const edit = textblockEdit(from, to);
    if (edit) edits.push(edit);
    return edit !== null;
  }
  if (from.type !== to.type || !from.sameMarkup(to) || from.childCount !== to.childCount)
    return false;
  for (let index = 0; index < from.childCount; index += 1)
    if (!textblockEdits(from.child(index), to.child(index), edits)) return false;
  keepElementIndex(from, to);
  return true;
}

/** Where the textblocks edits were carried into stand in a visible reading, by their ids. */
export type CarriedPlaces = ReadonlyMap<string, number>;

// How many carried textblocks a reading remembers: typing goes on in the same few blocks.
const CARRIED_KEPT = 32;

// Where the visible reading shows a textblock: where the last edit carried it, when the very node
// is still there, or else where its id finds it. An edit keeps every id, so the one block an id
// named stays the one it names.
function shownAt(tr: Transform, carried: CarriedPlaces, { id, from }: TextblockEdit) {
  const last = carried.get(id);
  const pos = last === undefined ? -1 : tr.mapping.map(last, -1);
  if (pos >= 0 && tr.doc.nodeAt(pos) === from) return { node: from, pos };
  const found = findElement(tr.doc, id);
  return found?.node.eq(from) ? found : null;
}

/**
 * The visible reading after a change of the stored order from `before` to `after`, made from the
 * visible reading before it where the change only rewrote textblocks the visible reading holds as
 * the stored order did, with where it put them; null where the moves must be laid over the stored
 * order again.
 */
export function carryTextblockEdits(
  stored: { before: Node; after: Node },
  visible: { doc: Node; carried: CarriedPlaces },
): { doc: Node; carried: CarriedPlaces } | null {
  const edits: TextblockEdit[] = [];
  if (!textblockEdits(stored.before, stored.after, edits)) return null;
  const tr = new Transform(visible.doc);
  const placed: { id: string; pos: number; steps: number }[] = [];
  for (const edit of edits) {
    const shown = shownAt(tr, visible.carried, edit);
    if (!shown) return null;
    const was = tr.doc;
    tr.replaceWith(shown.pos, shown.pos + shown.node.nodeSize, edit.to);
    keepElementIndexesAround(was, tr.doc, shown.pos);
    placed.push({ id: edit.id, pos: shown.pos, steps: tr.steps.length });
  }
  const carried = new Map<string, number>();
  for (const [id, pos] of visible.carried) carried.set(id, tr.mapping.map(pos, -1));
  for (const { id, pos, steps } of placed) {
    carried.delete(id);
    carried.set(id, tr.mapping.slice(steps).map(pos, -1));
  }
  for (const id of [...carried.keys()].slice(0, Math.max(0, carried.size - CARRIED_KEPT)))
    carried.delete(id);
  return { doc: tr.doc, carried };
}

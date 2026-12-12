// An anchor is stored against the original text. Translate only between the original
// block and that very same block under its current section, layout or row.
import type { Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import { TextSelection, type Transaction } from 'prosemirror-state';
import type { Transform } from 'prosemirror-transform';
import { readPhysical } from './delta.js';
import { planOf } from './placement-plan.js';
import { elementPositions, identity } from './placement-read.js';
import type { ChangedRange } from './step-ranges.js';

/** A coordinate map for one reading, with no walk when both orders coincide. */
export function translate(from: Node, to: Node) {
  if (from === to) return (pos: number) => pos;
  const targets = elementPositions(to);
  return (pos: number): number | null => {
    if (!Number.isInteger(pos) || pos < 0 || pos > from.content.size) return null;
    const here = from.resolve(pos);
    for (let depth = here.depth; depth > 0; depth--) {
      const parent = here.node(depth);
      const id = identity(parent);
      const target = id && targets.get(id);
      if (target && parent.content.eq(target.node.content))
        return target.pos + pos - here.before(depth);
    }
    for (const child of [here.nodeAfter, here.nodeBefore]) {
      const id = child && identity(child);
      const target = id && targets.get(id);
      if (target) return target.pos + (child === here.nodeAfter ? 0 : target.node.nodeSize);
    }
    if (pos === 0) return 0;
    if (pos === from.content.size) return to.content.size;
    return null;
  };
}

/** The unplaced reading for a document whose visible blocks may have moved. */
export function sharedOrder(root: Type, doc: Node): Node {
  return planOf(root) ? (readPhysical(doc.type.schema, root) ?? doc) : doc;
}

/** A replay which restores the room after a local placement could not be represented. */
export const declinedMoves = new WeakSet<Transform>();

/** Replays which changed placement, including an Undo that removed the last key. */
export const movedContent = new WeakSet<Transform>();

/** Follows a selection inside a relocated paragraph, including on shared Undo. */
export function followMove(tr: Transaction, selection: TextSelection): void {
  const map = translate(tr.before, tr.doc);
  const anchor = map(selection.anchor);
  const head = map(selection.head);
  if (
    anchor !== null &&
    head !== null &&
    tr.doc.resolve(anchor).parent.inlineContent &&
    tr.doc.resolve(head).parent.inlineContent
  ) {
    tr.setSelection(TextSelection.create(tr.doc, anchor, head));
  }
}

/** Keep the editor's exact character offsets even inside runs of identical letters. */
export function sharedPlaces(
  before: { a: Node; b: Node },
  after: { a: Node; b: Node },
  places: { ranges: readonly ChangedRange[]; a: number; b: number } | undefined,
) {
  if (!places) return undefined;
  const toA = translate(before.a, after.a);
  const toB = translate(before.b, after.b);
  const ranges: ChangedRange[] = [];
  for (const range of places.ranges) {
    const fromA = toA(range.fromA);
    const toEndA = toA(range.toA);
    const fromB = toB(range.fromB);
    const toEndB = toB(range.toB);
    if (fromA === null || fromB === null || toEndA === null || toEndB === null) return undefined;
    if (toEndA < fromA || toEndB < fromB) return undefined;
    ranges.push({ fromA, fromB, toA: toEndA, toB: toEndB });
  }
  ranges.sort((left, right) => left.fromA - right.fromA);
  if (ranges.some((range, i) => range.fromB < (ranges[i - 1]?.toB ?? 0))) return undefined;
  return { ...places, ranges };
}

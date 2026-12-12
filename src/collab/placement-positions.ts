// An anchor is stored against the original text. Translate only between the original
// block and that very same block under its current section, layout or row.
import type { Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import { TextSelection, type Transaction } from 'prosemirror-state';
import type { Transform } from 'prosemirror-transform';
import { type ElementAt, findElement, identity } from './element-index.js';
import { planOf } from './placement-plan.js';
import { readRoomReading } from './room-reading.js';
import type { ChangedRange } from './step-ranges.js';

// Where a node starts in the other reading: by its own ID, or for a wrapper without one (a
// table's figure) by its first identified descendant at the same offset in the same wrapper.
type Targets = (id: string) => ElementAt | undefined;

function startOf(node: Node, targets: Targets) {
  const id = identity(node);
  if (id) return targets(id)?.pos ?? null;
  const inner = firstIdentified(node);
  const target = inner && targets(inner.id);
  return target ? target.pos - inner.offset : null;
}

function firstIdentified(node: Node): { id: string; offset: number } | null {
  const found: { id: string; offset: number }[] = [];
  node.descendants((child, offset) => {
    if (found.length || child.isText) return false;
    const id = identity(child);
    if (id) found.push({ id, offset: offset + 1 });
    return !found.length;
  });
  return found[0] ?? null;
}

// The same node's edges in the other reading, when it is the same kind of node there.
function boundary(to: Node, node: Node, targets: Targets) {
  const start = startOf(node, targets);
  const placed = start !== null && start >= 0 ? to.nodeAt(start) : null;
  if (start === null || placed?.type !== node.type) return null;
  return { start, end: start + placed.nodeSize };
}

/** A coordinate map for one reading, finding each element by the reading's index. */
export function translate(from: Node, to: Node) {
  if (from === to) return (pos: number) => pos;
  const targets = (id: string) => findElement(to, id);
  return (pos: number): number | null => {
    if (!Number.isInteger(pos) || pos < 0 || pos > from.content.size) return null;
    const here = from.resolve(pos);
    for (let depth = here.depth; depth > 0; depth--) {
      const parent = here.node(depth);
      const id = identity(parent);
      const target = id && targets(id);
      if (target && parent.content.eq(target.node.content))
        return target.pos + pos - here.before(depth);
    }
    const after = here.nodeAfter && boundary(to, here.nodeAfter, targets);
    if (after) return after.start;
    const before = here.nodeBefore && boundary(to, here.nodeBefore, targets);
    if (before) return before.end;
    if (pos === 0) return 0;
    if (pos === from.content.size) return to.content.size;
    return null;
  };
}

/** The unplaced reading for a document whose visible blocks may have moved. */
export function sharedOrder(root: Type, doc: Node): Node {
  return planOf(root) ? (readRoomReading(doc.type.schema, root)?.physical ?? doc) : doc;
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

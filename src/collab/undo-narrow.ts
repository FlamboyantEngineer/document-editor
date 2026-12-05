// The step that takes back a step the undo manager made by reverting shared items, narrowed to what
// it changed (DOCE-COLLAB-6.11). Such a step can replace whole blocks with the same blocks written
// again, and taking all of them back would write back what stood there then, even text another
// writer has deleted since, as a redo of an undo another writer has deleted in since.

import { Mark, type Node } from 'prosemirror-model';
import { ReplaceStep, replaceStep, type Step } from 'prosemirror-transform';
import { clearIdentityAttrs } from '../model/schema/element-attributes.js';
import { isObject } from '../utils/value-guards.js';

/** A position in each of two documents: the one before the step, and the one after it. */
type Pair = readonly [number, number];

/** Where two documents differ, from and to, as positions in each. */
interface Span {
  readonly from: Pair;
  readonly to: Pair;
}

export interface Docs {
  readonly before: Node;
  readonly after: Node;
}

type Side = -1 | 1;

// The node beside a position, before it (-1) or after it (1).
function beside(doc: Node, pos: number, side: Side): Node | null {
  const $pos = doc.resolve(pos);
  return side < 0 ? $pos.nodeBefore : $pos.nodeAfter;
}

// Whether the characters beside a pair of positions are the same, with the same marks.
function sameCharacter({ before, after }: Docs, [at, by]: Pair, side: Side): boolean {
  const [one, two] = [beside(before, at, side), beside(after, by, side)];
  const text = (doc: Node, pos: number) =>
    side < 0 ? doc.textBetween(pos - 1, pos) : doc.textBetween(pos, pos + 1);
  return (
    !!one?.isText &&
    !!two?.isText &&
    Mark.sameSet(one.marks, two.marks) &&
    text(before, at) === text(after, by)
  );
}

// A pair of positions moved past the same text inside text blocks that differ only in their
// attributes, where `findDiffStart` and `findDiffEnd` stop, as the paragraph a join kept and the
// one whose text it took, but not past `stop`.
function intoText(docs: Docs, at: Pair, { side, stop }: { side: Side; stop: Pair }): Pair {
  const edge = (doc: Node, pos: number) => beside(doc, pos, side)?.isTextblock ?? false;
  if (!edge(docs.before, at[0]) || !edge(docs.after, at[1])) return at;
  let pair: Pair = [at[0] + side, at[1] + side];
  const inside = ([x, y]: Pair) =>
    side < 0 ? x > stop[0] && y > stop[1] : x < stop[0] && y < stop[1];
  while (inside(pair) && sameCharacter(docs, pair, side)) pair = [pair[0] + side, pair[1] + side];
  return pair;
}

/** Where two documents differ. */
export function diffSpan({ before, after }: Docs): Span | null {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return null;
  // Where the content either side repeats, the end found runs back past the start.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  return { from: [start, start], to: [end.a + overlap, end.b + overlap] };
}

/** Whether two attribute values are the same. */
export const sameValue = <V>(a: V, b: V) =>
  a === b || (isObject(a) && JSON.stringify(a) === JSON.stringify(b));

// Whether two nodes are the same but for which element each block is and who wrote it, which an
// undo leaves as it is.
function sameButIdentity(a: Node, b: Node): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.text !== b.text || a.childCount !== b.childCount) return false;
  if (!Mark.sameSet(a.marks, b.marks)) return false;
  const [one, two] = [clearIdentityAttrs(a.type, a.attrs), clearIdentityAttrs(b.type, b.attrs)];
  if (!Object.keys(one).every((key) => sameValue(one[key], two[key]))) return false;
  for (let index = 0; index < a.childCount; index += 1)
    if (!sameButIdentity(a.child(index), b.child(index))) return false;
  return true;
}

// The step that turns the document after back into the one before across a span, if one does;
// with `loose`, but for which element a block is and who wrote it.
function spanStep({ before, after }: Docs, { from, to }: Span, loose = false): Step | null {
  if (to[0] < from[0] || to[1] < from[1]) return null;
  const step = replaceStep(after, from[1], to[1], before.slice(from[0], to[0]));
  const doc = step?.apply(after).doc;
  return doc && (loose ? sameButIdentity(doc, before) : doc.eq(before)) ? step : null;
}

/**
 * The step that takes back `step`, which turned `before` into `after`, over only what it changed:
 * the same text either side, even in a text block that is now another, stays out of it, and which
 * element a block is and who wrote it, which the editor gives a block, is left as it is.
 */
export function narrowInverse(step: Step, before: Node, after: Node): Step {
  const inverse = step.invert(before);
  const docs = { before, after };
  const wide = step instanceof ReplaceStep ? diffSpan(docs) : null;
  if (!wide) return inverse;
  const from = intoText(docs, wide.from, { side: 1, stop: wide.to });
  const to = intoText(docs, wide.to, { side: -1, stop: from });
  return spanStep(docs, { from, to }, true) ?? spanStep(docs, wide) ?? inverse;
}

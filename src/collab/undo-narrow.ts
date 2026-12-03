// The step that takes back a step the undo manager made by reverting shared items, narrowed to what
// it changed (DOCE-COLLAB-6.11). Such a step can replace whole blocks with the same blocks written
// again, and taking all of them back would write back what stood there then, even text another
// writer has deleted since, as a redo of an undo another writer has deleted in since.

import { Mark, type Node } from 'prosemirror-model';
import { ReplaceStep, replaceStep, type Step } from 'prosemirror-transform';

/** A position in each of two documents: the one before the step, and the one after it. */
type Pair = readonly [number, number];

/** Where two documents differ, from and to, as positions in each. */
interface Span {
  readonly from: Pair;
  readonly to: Pair;
}

interface Docs {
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

// Where two documents differ.
function diffSpan({ before, after }: Docs): Span | null {
  const start = before.content.findDiffStart(after.content);
  const end = before.content.findDiffEnd(after.content);
  if (start === null || !end) return null;
  // Where the content either side repeats, the end found runs back past the start.
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  return { from: [start, start], to: [end.a + overlap, end.b + overlap] };
}

// The step that turns the document after back into the one before across a span, if one does.
function spanStep({ before, after }: Docs, { from, to }: Span): Step | null {
  if (to[0] < from[0] || to[1] < from[1]) return null;
  const step = replaceStep(after, from[1], to[1], before.slice(from[0], to[0]));
  return step?.apply(after).doc?.eq(before) ? step : null;
}

/**
 * The step that takes back `step`, which turned `before` into `after`, over only what it changed:
 * the same text either side, even in a text block that is now another, stays out of it.
 */
export function narrowInverse(step: Step, before: Node, after: Node): Step {
  const inverse = step.invert(before);
  const docs = { before, after };
  const wide = step instanceof ReplaceStep ? diffSpan(docs) : null;
  if (!wide) return inverse;
  const from = intoText(docs, wide.from, { side: 1, stop: wide.to });
  const to = intoText(docs, wide.to, { side: -1, stop: from });
  return spanStep(docs, { from, to }) ?? spanStep(docs, wide) ?? inverse;
}

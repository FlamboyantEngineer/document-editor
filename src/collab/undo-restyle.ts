// The steps that take back a step the undo manager made by reverting shared items where it changed
// only marks and block attributes, as an undo of a suggested deletion or a suggested join does
// (DOCE-COLLAB-6.11). Taken back as one replacement, such a step would write the text back as it
// stood, even words another writer has deleted since, and drop the marks they put there since; as
// mark and attribute steps it changes only the marks and attributes it changed.

import type { Mark, Node } from 'prosemirror-model';
import {
  AddMarkStep,
  AttrStep,
  RemoveMarkStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { diffSpan, type Docs, sameValue } from './undo-narrow.js';

/** A mark one step adds or removes across a run of positions. */
interface MarkRun {
  readonly mark: Mark;
  readonly add: boolean;
  readonly from: number;
  to: number;
}

// The attribute steps that give the blocks of `after` between two positions their attributes in
// `before`.
function attrSteps({ before, after }: Docs, from: number, to: number): Step[] {
  const steps: Step[] = [];
  after.nodesBetween(from, to, (node, pos) => {
    if (node.isInline) return false;
    const was = before.nodeAt(pos);
    if (was?.type !== node.type) return true;
    for (const [name, value] of Object.entries(was.attrs))
      if (!sameValue(value, node.attrs[name])) steps.push(new AttrStep(pos, name, value));
    return true;
  });
  return steps;
}

// Adds a position to the run of a mark that ends there, or starts one.
function extend(runs: MarkRun[], { mark, add, at }: { mark: Mark; add: boolean; at: number }) {
  const run = runs.find((each) => each.add === add && each.to === at && each.mark.eq(mark));
  if (run) run.to = at + 1;
  else runs.push({ mark, add, from: at, to: at + 1 });
}

// The mark steps that give the inline content of `after` between two positions its marks in
// `before`.
function markSteps({ before, after }: Docs, from: number, to: number): Step[] {
  const runs: MarkRun[] = [];
  after.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    const end = Math.min(to, pos + node.nodeSize);
    for (let at = Math.max(from, pos); at < end; at += 1) {
      const was = before.nodeAt(at)?.marks ?? [];
      for (const mark of was) if (!mark.isInSet(node.marks)) extend(runs, { mark, add: true, at });
      for (const mark of node.marks) if (!mark.isInSet(was)) extend(runs, { mark, add: false, at });
    }
    return false;
  });
  return runs.map(({ mark, add, from: start, to: stop }) =>
    add ? new AddMarkStep(start, stop, mark) : new RemoveMarkStep(start, stop, mark),
  );
}

/**
 * The mark and attribute steps that turn `after` back into `before`, which a step turned into
 * `after`; null when the step changed more than marks and block attributes.
 */
export function restyleInverse(before: Node, after: Node): readonly Step[] | null {
  const docs = { before, after };
  const span = diffSpan(docs);
  if (!span || span.from[0] !== span.from[1] || span.to[0] !== span.to[1]) return null;
  const [from, to] = [span.from[0], span.to[0]];
  const steps = [...attrSteps(docs, from, to), ...markSteps(docs, from, to)];
  let doc: Node | null | undefined = after;
  for (const step of steps) doc = doc && step.apply(doc).doc;
  return steps.length > 0 && doc?.eq(before) ? steps : null;
}

/**
 * Where a step changed only marks and block attributes, as another writer's suggested deletion
 * does, in the document after it; null for any other step. Text an undo manager puts back there by
 * its items takes those marks on, so such a step makes an undo or a redo there go as steps.
 */
export function restyledRange(
  step: Step,
  before: Node,
  after: Node,
): readonly [number, number] | null {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) return [step.from, step.to];
  if (!(step instanceof ReplaceStep) || step.slice.size !== step.to - step.from) return null;
  if (step.from === step.to || !restyleInverse(before, after)) return null;
  return [step.from, step.to];
}

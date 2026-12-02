// Local changes the shared document has not taken yet, moved after changes that reached it first.
// The local steps are undone, the shared document's steps applied, and the local steps applied
// again through the mapping, mirrored against their inverses so positions inside text the local
// steps inserted map exactly (DOCE-COLLAB-4.9). Text the shared steps inserted inside a range a
// local step deletes or replaces stays, as it would had both reached the shared document at once;
// text a local step inserted where the shared steps deleted the text around it goes in where that
// text was, while a textblock holds the place, and goes with a block deleted whole.

import { type Node, Slice } from 'prosemirror-model';
import { Mapping, ReplaceStep, type Step, Transform } from 'prosemirror-transform';
import { changedRanges } from './step-ranges.js';

/** Local steps from a document both sides held, and the shared document's steps since it. */
interface Rebase {
  /** The document both sides held. */
  readonly base: Node;
  /** The local steps from `base` that the shared document has not taken. */
  readonly local: readonly Step[];
  /** The shared document's steps from `base`. */
  readonly shared: readonly Step[];
}

/** Local steps applied again after the shared document's. */
interface Rebased {
  /** The mapping from the document the transform started on, each local step mirrored. */
  readonly mapping: Mapping;
  /** The local steps as applied again, from the document the shared steps lead to. */
  readonly steps: readonly Step[];
  /** Whether a local step could not be applied again, beyond text deleted with its block. */
  readonly lost: boolean;
}

type Span = { readonly from: number; readonly to: number };

// The parts of a range outside the spans the shared steps inserted.
function outside(range: Span, spans: readonly Span[]): Span[] {
  const parts: Span[] = [];
  let from = range.from;
  for (const span of spans) {
    if (span.to <= from || span.from >= range.to) continue;
    if (span.from > from) parts.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  if (from < range.to) parts.push({ from, to: range.to });
  return parts;
}

// A mapped replacement inside one textblock as steps that delete only what was there before the
// shared steps, then insert its content; the step itself elsewhere.
function placedSteps(tr: Transform, step: Step, spans: readonly Span[]): Step[] {
  if (!(step instanceof ReplaceStep) || step.from === step.to) return [step];
  const $from = tr.doc.resolve(step.from);
  if (!$from.parent.inlineContent || !$from.sameParent(tr.doc.resolve(step.to))) return [step];
  const parts = outside(step, spans);
  if (parts.length === 1 && parts[0]?.from === step.from && parts[0].to === step.to) return [step];
  const steps: Step[] = parts
    .reverse()
    .map((part) => new ReplaceStep(part.from, part.to, Slice.empty));
  if (step.slice.size > 0) steps.push(new ReplaceStep(step.from, step.from, step.slice));
  return steps;
}

// A local insertion whose place the shared steps deleted with the text around it, put where that
// text was; null when there is nothing to put back.
function replaced(step: Step, through: Mapping): Step | null {
  if (!(step instanceof ReplaceStep) || step.slice.size === 0) return null;
  const pos = through.map(step.from, 1);
  return new ReplaceStep(pos, pos, step.slice);
}

/**
 * Turns `tr`, on a document that is `base` with the local steps, into one that is `base` with the
 * shared steps and then the local steps rebased. Gives the local steps as applied again, with the
 * mapping from the document `tr` started on, or `null` when the steps do not apply as recorded,
 * which leaves `tr` to be dropped.
 */
export function rebaseSteps(tr: Transform, { base, local, shared }: Rebase): Rebased | null {
  const docs: Node[] = [];
  let doc = base;
  for (const step of local) {
    docs.push(doc);
    const applied = step.apply(doc);
    if (!applied.doc) return null;
    doc = applied.doc;
  }
  const mapping = new Mapping();
  for (let index = local.length - 1; index >= 0; index -= 1) {
    const inverted = (local[index] as Step).invert(docs[index] as Node);
    if (tr.maybeStep(inverted).failed) return null;
    mapping.appendMap(inverted.getMap());
  }
  for (const step of shared) {
    if (tr.maybeStep(step).failed) return null;
    mapping.appendMap(step.getMap());
  }
  let spans: Span[] = changedRanges(shared).map((range) => ({ from: range.fromB, to: range.toB }));
  const steps: Step[] = [];
  let lost = false;
  local.forEach((step, index) => {
    const mirror = local.length - 1 - index;
    const through = mapping.slice(mirror + 1);
    const mapped = step.map(through);
    const placed = mapped ? placedSteps(tr, mapped, spans) : [replaced(step, through)];
    placed.forEach((each, at) => {
      if (!each || tr.maybeStep(each).failed) {
        // A step a shared deletion swallowed whole goes with it, as text typed in a block another
        // writer deleted does; any other step that no longer applies is told to the writer.
        lost ||= mapped !== null;
        return;
      }
      steps.push(each);
      const map = each.getMap();
      mapping.appendMap(map, at === placed.length - 1 ? mirror : undefined);
      spans = spans
        .map((span) => ({ from: map.map(span.from, 1), to: map.map(span.to, -1) }))
        .filter((span) => span.to > span.from);
    });
  });
  return { mapping, steps, lost };
}

/**
 * The document the shared steps lead to with only the local steps `keeps` picks, rebased after
 * them, with those steps as applied again; null when they do not apply. Leaving out steps that
 * move no position, such as mark steps, leaves the positions of the others as they are.
 */
export function rebasedPart(
  { base, local, shared }: Rebase,
  keeps: (index: number) => boolean,
): { doc: Node; steps: readonly Step[] } | null {
  const picked = local.filter((_, index) => keeps(index));
  let doc = base;
  for (const step of picked) {
    const applied = step.apply(doc);
    if (!applied.doc) return null;
    doc = applied.doc;
  }
  const tr = new Transform(doc);
  const rebased = rebaseSteps(tr, { base, local: picked, shared });
  return rebased ? { doc: tr.doc, steps: rebased.steps } : null;
}

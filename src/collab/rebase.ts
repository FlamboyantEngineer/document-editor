// Local changes the shared document has not taken yet, moved after changes that reached it first.
// The local steps are undone, the shared document's steps applied, and the local steps applied
// again through the mapping, mirrored against their inverses so positions inside text the local
// steps inserted map exactly (DOCE-COLLAB-4.13). Text the shared steps inserted inside a range a
// local step deletes or replaces stays, as it would had both reached the shared document at once;
// text a local step inserted where the shared steps deleted the text around it goes in where that
// text was, while a textblock holds the place, and goes with a block deleted whole.

import { type Node, Slice } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  Mapping,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  type StepMap,
  Transform,
} from 'prosemirror-transform';
import { assignElementIds } from '../engine/element-ids.js';
import { addMarkInOrder, isSelfOverlapping } from '../model/schema/mark-order.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import { besideById } from './rebase-beside.js';
import {
  deletesMore,
  grown,
  keptAcross,
  keptAround,
  leftBehind,
  placedOnFlow,
  refitRange,
  takesAfterGap,
  textDeletedBy,
} from './rebase-flow.js';
import {
  entriesAsShared,
  entriesDeletedAgain,
  entryFixes,
  writesEntries,
} from './rebase-footnotes.js';
import { appendRefitted } from './refit-maps.js';
import { writtenSpans } from './step-ranges.js';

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

/** What making a local step again reads: the mapping, the step's mirror in it, and its document. */
type Remaking = { mapping: Mapping; mirror: number; origin: Node };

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

// A step as applied to `doc`: a mark of a type that overlaps itself added in canonical order
// (DOCE-SCHEMA-5.1), as the shared document's reader orders it, and any other step as it is.
function inOrder(doc: Node, step: Step): Step[] {
  if (!(step instanceof AddMarkStep) || !isSelfOverlapping(step.mark.type)) return [step];
  return addMarkInOrder(new Transform(doc), step, step.mark).steps;
}

// A mapped replacement inside one textblock as steps that delete only what was there before the
// shared steps, then insert its content; the step itself elsewhere.
function placedSteps(tr: Transform, step: Step, spans: readonly Span[]): Step[] {
  const around = step instanceof ReplaceAroundStep && keptAround(tr.doc, step, spans);
  if (around) return around;
  if (!(step instanceof ReplaceStep) || step.from === step.to) return inOrder(tr.doc, step);
  const $from = tr.doc.resolve(step.from);
  if (!$from.parent.inlineContent || !$from.sameParent(tr.doc.resolve(step.to)))
    return keptAcross(tr.doc, step, spans) || [step];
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
  for (const [index, step] of [...local.entries()].reverse()) {
    const inverted = step.invert(requireDefined(docs[index], 'docs[index]'));
    // One map for each local step, as the mirrors below count them; a mark's steps map nothing.
    for (const each of inOrder(tr.doc, inverted)) if (tr.maybeStep(each).failed) return null;
    mapping.appendMap(inverted.getMap());
  }
  for (const step of shared) {
    if (tr.maybeStep(step).failed) return null;
    mapping.appendMap(step.getMap());
  }
  // Text the shared steps deleted and wrote again, as an undo of a deletion does, is not theirs.
  let spans: Span[] = writtenSpans(base, tr.doc, shared);
  let own: Span[] = [];
  const steps: Step[] = [];
  let lost = false;
  local.forEach((step, index) => {
    const mirror = local.length - 1 - index;
    const through = mapping.slice(mirror + 1);
    const mapped = step.map(through);
    const origin = requireDefined(docs[index], 'docs[index]');
    const placed = placing(tr, step, { mapped, origin, through, spans, own });
    if (placed === 'gone') return;
    let applied = 0;
    const record = (each: Step, last: boolean) => {
      steps.push(each);
      mapping.appendMap(each.getMap(), last ? mirror : undefined);
      spans = moved(spans, each.getMap());
      own = grown(own, each.getMap());
    };
    const list = placed ?? [];
    const prior = tr.doc;
    for (const [at, each] of list.entries()) {
      if (!each || tr.maybeStep(each).failed) break;
      record(each, at === list.length - 1);
      applied += 1;
    }
    if (placed && applied === placed.length) {
      for (const fix of textBack(tr, { prior, origin, step: mapped })) record(fix, false);
      return;
    }
    // A step that no longer fits the shared document's structure is made again with its range
    // fitted, and the text it deleted that still stands deleted again; one a shared deletion
    // swallowed whole goes with it, as text typed in a block another writer deleted does, and any
    // other that no longer applies is told to the writer. One made only in part, as the replacement
    // of a table whose range now ends inside it, has the rest of its text deleted again.
    const at = { mapping, mirror, origin };
    const again = applied === 0 ? unplaced(tr, step, at) : deletedAgain(tr, step, at);
    if (again) {
      steps.push(...again);
      for (const each of again) {
        spans = moved(spans, each.getMap());
        own = grown(own, each.getMap());
      }
    } else lost ||= mapped !== null;
  });
  return { mapping, steps, lost };
}

// After a step that wrote footnote entries again, made as recorded, the steps that gave each entry
// back the text it held, then the entries the shared steps added or deleted as they left them.
function textBack(tr: Transform, at: { prior: Node; origin: Node; step: Step | null }): Step[] {
  if (!writesEntries(at.step)) return [];
  const fixes = entryFixes(at.prior, tr.doc, at.step).filter((fix) => !tr.maybeStep(fix).failed);
  return [...fixes, ...entriesAsShared(tr, { prior: at.prior, origin: at.origin, step: at.step })];
}

// The steps that make a local step again after the shared steps: as mapped, or for one the shared
// steps deleted the place of, where its text goes; 'gone' when it went with what they deleted, and
// null when its ends mapped apart, to be made again from its text alone.
function placing(
  tr: Transform,
  step: Step,
  at: {
    mapped: Step | null;
    origin: Node;
    through: Mapping;
    spans: readonly Span[];
    own: readonly Span[];
  },
): (Step | null)[] | 'gone' | null {
  const { mapped, origin, through, spans, own } = at;
  const within = mapped instanceof ReplaceStep ? mapped : null;
  const entries = entriesDeletedAgain(origin, step, { doc: tr.doc, within });
  if (entries) return entries;
  if (!mapped) {
    const onFlow =
      step instanceof ReplaceStep
        ? placedOnFlow(origin, step, { through, doc: tr.doc, own })
        : null;
    return onFlow === 'gone' ? 'gone' : [onFlow ?? replaced(step, through)];
  }
  // Footnote entries written again are made as recorded, their text given back after.
  if (writesEntries(mapped)) return [mapped];
  if (deletesMore({ step, doc: origin }, { step: mapped, doc: tr.doc }, spans)) return null;
  if (takesAfterGap(tr.doc, mapped, spans)) return null;
  const placed = placedSteps(tr, mapped, spans);
  const left = leftBehind(origin, step, { mapped, through, doc: tr.doc });
  if (!left) return placed;
  // The text left behind after the range goes first, then before it, which moves the range.
  const moves = new Mapping(left.before.map((each) => each.getMap()));
  return [...left.after, ...left.before, ...placed.map((each) => each.map(moves))];
}

// Spans of the shared steps' text, moved through a local step's map, less what that step inserted
// inside them, which is the writer's own text.
function moved(spans: readonly Span[], map: StepMap): Span[] {
  const inserted: Span[] = [];
  map.forEach((...[, , from = 0, to = 0]: number[]) => {
    if (to > from) inserted.push({ from, to });
  });
  return spans.flatMap((span) => {
    const parts: Span[] = [];
    let from = map.map(span.from, 1);
    const to = map.map(span.to, -1);
    for (const cut of inserted) {
      if (cut.to <= from || cut.from >= to) continue;
      if (cut.from > from) parts.push({ from, to: cut.from });
      from = Math.max(from, cut.to);
    }
    if (to > from) parts.push({ from, to });
    return parts;
  });
}

// A local step that did not apply where it mapped, made again with its range fitted, then the text
// it deleted that still stands, as the writer's own typing put back after the fitted range,
// deleted again where it now stands (DOCE-COLLAB-4.13); null when neither applies.
function unplaced(tr: Transform, step: Step, at: Remaking): Step[] | null {
  const made = [...(refit(tr, step, at) ?? []), ...(deletedAgain(tr, step, at) ?? [])];
  return made.length > 0 ? made : null;
}

// The text a local step deleted, deleted again where it now stands; null when none of it stands.
function deletedAgain(tr: Transform, step: Step, at: Remaking): Step[] | null {
  const through = at.mapping.slice(at.mirror + 1);
  const deleted = textDeletedBy(at.origin, step, { through, doc: tr.doc }).filter(
    (each) => !tr.maybeStep(each).failed,
  );
  for (const each of deleted) at.mapping.appendMap(each.getMap());
  return deleted.length > 0 ? deleted : null;
}

// Whether a replacement carries text of the document along, as one that joins a block into a
// list item carries the rest of the block: made again elsewhere, it would copy that text.
const carriesText = ({ slice }: ReplaceStep): boolean =>
  slice.openStart + slice.openEnd > 0 &&
  slice.content.textBetween(0, slice.content.size).length > 0;
// Nor where the fitted range holds more text than the step deleted, as a join whose two ends
// other text now stands between: the step never deleted that text.
const text = (doc: Node, range: { from: number; to: number }) =>
  doc.textBetween(range.from, range.to, '', '').length;

// A replacement whose mapped range no longer fits the shared document's structure, such as a
// deletion from one paragraph into one a list now wraps, is made again with the range fitted. When
// that takes one step, it mirrors the local one, so later local steps inside what it inserted
// still find their places.
function refit(
  tr: Transform,
  step: Step,
  { mapping, mirror, origin }: { mapping: Mapping; mirror: number; origin: Node },
): Step[] | null {
  if (step instanceof ReplaceAroundStep) return remarkup(tr, step, { mapping, mirror });
  if (!(step instanceof ReplaceStep) || carriesText(step)) return null;
  const beside = besideById(origin, step, tr.doc);
  if (beside !== null) return madeBeside(tr, step, { pos: beside, mapping, mirror });
  const after = mapping.slice(mirror + 1);
  const from = after.mapResult(step.from, 1);
  const to = after.mapResult(step.to, -1);
  if (from.deleted && to.deleted && step.slice.size === 0) return null;
  if (text(tr.doc, { from: from.pos, to: Math.max(from.pos, to.pos) }) > text(origin, step))
    return null;
  const range = refitRange(tr.doc, step, { from: from.pos, to: Math.max(from.pos, to.pos) });
  if (!range) return null;
  const at = tr.steps.length;
  try {
    tr.replace(range.from, range.to, step.slice);
  } catch {
    return null;
  }
  const added = tr.steps.slice(at);
  const [made] = added;
  if (made && added.length === 1) appendRefitted(mapping, { made, slice: step.slice, mirror });
  else for (const each of added) mapping.appendMap(each.getMap());
  return added.length > 0 ? added : null;
}

// A local insertion of whole blocks made again at the place found beside its siblings, mirroring
// the local step; null when there is no such place or the blocks do not fit there.
function madeBeside(
  tr: Transform,
  step: ReplaceStep,
  at: { pos: number | 'none'; mapping: Mapping; mirror: number },
): Step[] | null {
  const made = at.pos === 'none' ? null : new ReplaceStep(at.pos, at.pos, step.slice);
  if (!made || tr.maybeStep(made).failed) return null;
  appendRefitted(at.mapping, { made, slice: step.slice, mirror: at.mirror });
  return [made];
}

// A change of one node's type or attributes, such as the new id the editor gives a block a split
// made, whose mapped range no longer spans that node: made again on the node it maps to, when that
// node's content and place can take the new type, and dropped otherwise.
function remarkup(
  tr: Transform,
  step: ReplaceAroundStep,
  { mapping, mirror }: { mapping: Mapping; mirror: number },
): Step[] | null {
  const node = step.slice.content.firstChild;
  const whole = step.gapFrom === step.from + 1 && step.gapTo === step.to - 1 && step.insert === 1;
  if (!node || !whole || step.slice.content.childCount !== 1) return null;
  const at = mapping.slice(mirror + 1).mapResult(step.from, 1);
  const target = at.deleted ? null : tr.doc.nodeAt(at.pos);
  if (!target || target.isText || !node.type.validContent(target.content)) return null;
  // Nor where its new place cannot hold its type, as a list item's first block a heading.
  const $at = tr.doc.resolve(at.pos);
  if (!$at.parent.canReplaceWith($at.index(), $at.index() + 1, node.type)) return null;
  const count = tr.steps.length;
  tr.setNodeMarkup(at.pos, node.type, node.attrs, node.marks);
  const added = tr.steps.slice(count);
  for (const each of added)
    mapping.appendMap(each.getMap(), added.length === 1 ? mirror : undefined);
  return added;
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

// The element ids more than one block of a document holds.
function repeatedIds(doc: Node): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  doc.descendants((node) => {
    const id = node.attrs.dataId as unknown;
    if (isString(id)) (seen.has(id) ? repeated : seen).add(id);
    return !node.isTextblock;
  });
  return repeated;
}

/**
 * Gives fresh ids to the blocks a change brought from the shared document left with an id another
 * block holds, where `before` held no such pair: local steps rebased after another writer's change,
 * such as a split moved onto text that writer joined, whose block took its own id in a step that no
 * longer lands on it, or the reader's own undo bringing back a block whose text another change
 * copied on. Ids `before` already repeats are left to the writer who made them.
 */
export function freshRepeatedIds(tr: Transaction, before: Node): void {
  const was = repeatedIds(before);
  if ([...repeatedIds(tr.doc)].some((id) => !was.has(id))) assignElementIds(tr, {});
}

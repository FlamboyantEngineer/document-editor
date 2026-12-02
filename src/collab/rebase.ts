// Local changes the shared document has not taken yet, moved after changes that reached it first.
// The local steps are undone, the shared document's steps applied, and the local steps applied
// again through the mapping, mirrored against their inverses so positions inside text the local
// steps inserted map exactly. A local step that no longer applies is dropped.

import type { Node } from 'prosemirror-model';
import {
  Mapping,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
  Transform,
} from 'prosemirror-transform';

/** Local steps from a document both sides held, and the shared document's steps since it. */
interface Rebase {
  /** The document both sides held. */
  readonly base: Node;
  /** The local steps from `base` that the shared document has not taken. */
  readonly local: readonly Step[];
  /** The shared document's steps from `base`. */
  readonly shared: readonly Step[];
}

/**
 * Turns `tr`, on a document that is `base` with the local steps, into one that is `base` with the
 * shared steps and then the local steps rebased. Gives the mapping from the document `tr` started
 * on, with each local step mirrored by its inverse, or `null` when the steps do not apply as
 * recorded, which leaves `tr` to be dropped.
 */
export function rebaseSteps(tr: Transform, { base, local, shared }: Rebase): Mapping | null {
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
  local.forEach((step, index) => {
    const mirror = local.length - 1 - index;
    const mapped = step.map(mapping.slice(mirror + 1));
    if (mapped && !tr.maybeStep(mapped).failed) mapping.appendMap(mapped.getMap(), mirror);
    else refit(tr, step, { mapping, mirror });
  });
  return mapping;
}

// Whether a replacement carries text of the document along, as one that joins a block into a
// list item carries the rest of the block: made again elsewhere, it would copy that text.
const carriesText = ({ slice }: ReplaceStep): boolean =>
  slice.openStart + slice.openEnd > 0 &&
  slice.content.textBetween(0, slice.content.size).length > 0;

// A replacement whose mapped range no longer fits the shared document's structure, such as a
// deletion from one paragraph into one a list now wraps, is made again with the range fitted. When
// that takes one step, it mirrors the local one, so later local steps inside what it inserted
// still find their places.
function refit(
  tr: Transform,
  step: Step,
  { mapping, mirror }: { mapping: Mapping; mirror: number },
) {
  if (step instanceof ReplaceAroundStep) return remarkup(tr, step, { mapping, mirror });
  if (!(step instanceof ReplaceStep) || carriesText(step)) return;
  const after = mapping.slice(mirror + 1);
  const from = after.mapResult(step.from, 1);
  const to = after.mapResult(step.to, -1);
  if (from.deleted && to.deleted && step.slice.size === 0) return;
  const at = tr.steps.length;
  try {
    tr.replace(from.pos, Math.max(from.pos, to.pos), step.slice);
  } catch {
    return;
  }
  const added = tr.steps.slice(at);
  for (const each of added)
    mapping.appendMap(each.getMap(), added.length === 1 ? mirror : undefined);
}

// A change of one node's type or attributes, such as the new id the editor gives a block a split
// made, whose mapped range no longer spans that node: made again on the node it maps to.
function remarkup(
  tr: Transform,
  step: ReplaceAroundStep,
  { mapping, mirror }: { mapping: Mapping; mirror: number },
): void {
  const node = step.slice.content.firstChild;
  const whole = step.gapFrom === step.from + 1 && step.gapTo === step.to - 1 && step.insert === 1;
  if (!node || !whole || step.slice.content.childCount !== 1) return;
  const at = mapping.slice(mirror + 1).mapResult(step.from, 1);
  const target = at.deleted ? null : tr.doc.nodeAt(at.pos);
  if (!target || target.isText || !node.type.validContent(target.content)) return;
  const count = tr.steps.length;
  tr.setNodeMarkup(at.pos, node.type, node.attrs, node.marks);
  const added = tr.steps.slice(count);
  for (const each of added)
    mapping.appendMap(each.getMap(), added.length === 1 ? mirror : undefined);
}

/**
 * The document the shared steps lead to with only the local steps `keeps` picks, rebased after
 * them; null when they do not apply. Leaving out steps that move no position, such as mark steps,
 * leaves the positions of the others as they are.
 */
export function rebasedPart(
  { base, local, shared }: Rebase,
  keeps: (index: number) => boolean,
): Node | null {
  const picked = local.filter((_, index) => keeps(index));
  let doc = base;
  for (const step of picked) {
    const applied = step.apply(doc);
    if (!applied.doc) return null;
    doc = applied.doc;
  }
  const tr = new Transform(doc);
  return rebaseSteps(tr, { base, local: picked, shared }) ? tr.doc : null;
}

// A queued structural command must read the peer's latest text. Mapping the original
// ReplaceStep would write its old slice verbatim over an edit delivered during the gesture.
import type { Node } from 'prosemirror-model';
import { Mapping, type Step, Transform } from 'prosemirror-transform';
import { placementOf, reapplyPlacement } from '../engine/placement.js';
import { requireDefined } from '../utils/value-guards.js';
import { entry } from './placement-plan.js';
import { elementPositions, project } from './placement-read.js';
import { withTextEdits } from './placement-write.js';

/** Apply a local move after the shared steps, or decline it if its target disappeared. */
export function rebasePlacement(
  tr: Transform,
  { base, local, after }: { base: Node; local: readonly Step[]; after: Node },
  mapping: Mapping,
) {
  const move = local.map(placementOf).find((held) => held !== undefined);
  if (!move) return null;
  const plan = [entry(move, 1)];
  const placed = project(tr.doc, plan);
  if (!placed.complete) return { mapping, steps: [], lost: true };
  let steps = placed.steps;
  if (!project(base, plan).doc.eq(after)) {
    // The editing plugins may also set template chrome or give new slots fresh IDs.
    // Carry these changes along only when the peer changed text and the move did not.
    if (!withTextEdits(base, tr.doc).eq(tr.doc) || !withTextEdits(after, base).eq(after))
      return { mapping, steps: [], lost: true };
    const fresh = withTextEdits(after, tr.doc);
    steps = new Transform(tr.doc).replaceWith(0, tr.doc.content.size, fresh.content).steps;
  }
  reapplyPlacement(steps[0], move);
  for (const step of steps) {
    tr.step(step);
    mapping.appendMap(step.getMap(), local.length === 1 ? 0 : undefined);
  }
  return { mapping, steps, lost: false };
}

// The ids of the textblocks a change edited in place, when it changed nothing else; else null.
function editedTextblocks(base: Node, after: Node): string[] | null {
  if (!withTextEdits(base, after).eq(after)) return null;
  const was = elementPositions(base);
  const edited: string[] = [];
  for (const [id, { node }] of elementPositions(after))
    if (node.isTextblock && !was.get(id)?.node.eq(node)) edited.push(id);
  return edited;
}

/**
 * Moves local edits made inside textblocks after another writer's move, by the blocks' ids: a
 * move rewrites the blocks it moves, so the steps of an edit made while it was held back would lose
 * a deletion in them (DOCE-COLLAB-4.9). Null when the local steps changed anything but the text of
 * blocks, or the shared steps changed one of the blocks they edited, which the steps then merge.
 */
export function rebaseTextOverMove(
  doc: Node,
  { base, local, shared }: { base: Node; local: readonly Step[]; shared: readonly Step[] },
) {
  if (local.some((step) => placementOf(step) !== undefined)) return null;
  const docs: Node[] = [];
  let after = base;
  for (const step of local) {
    docs.push(after);
    const applied = step.apply(after).doc;
    if (!applied) return null;
    after = applied;
  }
  const edited = editedTextblocks(base, after);
  if (!edited?.length) return null;
  const tr = new Transform(doc);
  const mapping = new Mapping();
  for (const [index, step] of [...local.entries()].reverse()) {
    const inverted = step.invert(requireDefined(docs[index], 'docs[index]'));
    if (tr.maybeStep(inverted).failed) return null;
    mapping.appendMap(inverted.getMap());
  }
  for (const step of shared) {
    if (tr.maybeStep(step).failed) return null;
    mapping.appendMap(step.getMap());
  }
  const was = elementPositions(base);
  const now = elementPositions(tr.doc);
  const made = elementPositions(after);
  const places = edited.flatMap((id) => {
    const at = now.get(id);
    const block = made.get(id)?.node;
    return at && block && was.get(id)?.node.eq(at.node) ? [{ ...at, block }] : [];
  });
  if (places.length !== edited.length) return null;
  const count = tr.steps.length;
  for (const { pos, node, block } of places.sort((x, y) => y.pos - x.pos))
    tr.replaceWith(pos, pos + node.nodeSize, block);
  const steps = tr.steps.slice(count);
  for (const step of steps) mapping.appendMap(step.getMap());
  return { tr, rebased: { mapping, steps, lost: false } };
}

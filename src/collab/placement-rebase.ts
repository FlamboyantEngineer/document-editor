// A queued structural command must read the peer's latest text. Mapping the original
// ReplaceStep would write its old slice verbatim over an edit delivered during the gesture.
import type { Node } from 'prosemirror-model';
import { type Mapping, type Step, Transform } from 'prosemirror-transform';
import { placementOf, reapplyPlacement } from '../engine/placement.js';
import { entry } from './placement-plan.js';
import { project } from './placement-read.js';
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

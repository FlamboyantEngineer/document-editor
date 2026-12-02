// Where local steps rebased after the shared document's keep another writer's text on the flowing
// layout (DOCE-COLLAB-4.13, DOCE-COLLAB-6.10). A flow holds a container's text as one shared text,
// so text one writer types inside blocks another writer deletes at the same moment stays in the
// room, whichever reaches it first, unless the deletion took the container itself, as a table
// deleted whole takes its cells. An editor that holds one of the two changes keeps the same.

import { type Node, type ResolvedPos, Slice } from 'prosemirror-model';
import { ReplaceStep, type Step, Transform } from 'prosemirror-transform';
import { isFlowContainer } from './room-layout.js';

type Span = { readonly from: number; readonly to: number };

// The depth of the flow container nearest a position; 0 for the document.
function containerDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if (isFlowContainer($pos.node(depth).type)) return depth;
  return 0;
}

/**
 * Whether a local insertion whose place the shared steps deleted went with its flow container, as
 * typing in a table another writer deleted whole goes with it; `origin` is the document the step
 * was made on and `through` maps from it.
 */
export function goneWithContainer(
  origin: Node,
  step: ReplaceStep,
  through: { map(pos: number, assoc?: number): number },
): boolean {
  const $at = origin.resolve(step.from);
  const depth = containerDepth($at);
  if (depth === 0) return false;
  return through.map($at.end(depth), -1) <= through.map($at.start(depth), 1);
}

/**
 * A local deletion across blocks as steps that keep the text the shared steps inserted inside it,
 * where the deletion leaves that text's flow container; null when it keeps none.
 */
export function keptAcross(doc: Node, step: ReplaceStep, spans: readonly Span[]): Step[] | null {
  const kept = spans.filter((span) => {
    if (span.to <= step.from || span.from >= step.to) return false;
    const $span = doc.resolve(span.from);
    if (!$span.parent.inlineContent) return false;
    const depth = containerDepth($span);
    return depth === 0 || step.from > $span.before(depth) || step.to < $span.after(depth);
  });
  if (kept.length === 0) return null;
  const parts: Span[] = [];
  let from = step.from;
  for (const span of kept) {
    if (span.from > from) parts.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  if (from < step.to) parts.push({ from, to: step.to });
  const tr = new Transform(doc);
  for (const part of parts.reverse()) tr.delete(part.from, part.to);
  if (step.slice.size > 0) tr.replace(step.from, step.from, step.slice);
  return tr.steps.length > 0 ? tr.steps : [new ReplaceStep(step.from, step.from, Slice.empty)];
}

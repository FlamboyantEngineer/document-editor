// A local send planned before another peer update arrived, as when a replay dispatch delivers
// one or a provider delivers one between the typing and review sends of the same replay.

import type { Node } from 'prosemirror-model';
import { type Step, Transform } from 'prosemirror-transform';
import { diffFragments } from '../utils/fragment-diff.js';
import { diffNodes } from './diff.js';
import { rebaseSteps } from './rebase.js';
import { replayChange } from './replay.js';
import type { Waiting } from './sync-bring.js';

/**
 * Recovers steps between snapshots where the binding did not record them, as between the own and
 * derived sends of a replay. Uses inline mark steps so review work leaves shared text in place.
 */
export function between(from: Node, to: Node): Transform {
  const tr = new Transform(from);
  if (from.eq(to)) return tr;
  replayChange({ tr, schema: from.type.schema, at: -1, wide: true }, diffNodes(from, to));
  // The room representation omits some presentation details that the local model still holds.
  const remaining = diffFragments(tr.doc.content, to.content);
  if (remaining)
    tr.replace(remaining.start, remaining.endA, to.slice(remaining.start, remaining.endB));
  if (!tr.doc.sameMarkup(to))
    for (const [key, value] of Object.entries(to.attrs)) tr.setDocAttribute(key, value);
  return tr;
}

/** Moves a planned write past the newly queued shared changes without writing those changes back. */
export function rebaseSend(next: Node, steps: readonly Step[] | undefined, waiting: Waiting) {
  const { before: base, doc: shared } = waiting.tr;
  if (base.eq(next)) return { to: shared, steps: undefined, waiting };
  const local = steps ?? between(base, next).steps;
  const merged = new Transform(next);
  const rebased = rebaseSteps(merged, { base, local, shared: waiting.tr.steps });
  const to = rebased ? merged.doc : shared;
  return {
    to,
    steps: rebased?.steps,
    waiting: { ...waiting, tr: between(next, to), lost: waiting.lost || !rebased || rebased.lost },
  };
}

/** Moves an unbound session's change past content received while its updater ran. */
export function rebaseUnboundSend(base: Node, next: Node, shared: Node): Node {
  if (base.eq(shared)) return next;
  return rebaseSend(next, undefined, {
    tr: between(base, shared),
    origins: [],
    kind: 'remote',
  }).to;
}

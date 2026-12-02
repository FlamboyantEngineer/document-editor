// What a room guard remembers of the suggestions each writer's admitted changes took away, by
// deciding them or deleting their text, so the writer can bring one back as undo does
// (DOCE-COLLAB-7.7): the guard lets them restore it only as it was when it went, and only when
// taking it away again is a change they may make.

import type { Node } from 'prosemirror-model';
import { readGuardProposals } from './guard-proposals.js';

// How many taken suggestions the guard keeps for each writer; the oldest go first, as undo steps
// that far back are rare and a writer's memory stays small.
const KEPT = 500;

/** The suggestions each writer took away and may bring back, by writer and suggestion id. */
interface GuardDecisions {
  /** The writer's taken suggestions: each id with its signature when it went. */
  takenBy(actor: string): ReadonlyMap<string, string>;
  /** Records an admitted change of a writer's: what it took away, and what it brought back. */
  record(actor: string, change: { readonly before: Node; readonly after: Node }): void;
}

export function createGuardDecisions(): GuardDecisions {
  const taken = new Map<string, Map<string, string>>();
  return {
    takenBy: (actor) => taken.get(actor) ?? new Map<string, string>(),
    record(actor, { before, after }) {
      const previous = readGuardProposals(before);
      const next = readGuardProposals(after);
      const own = taken.get(actor) ?? new Map<string, string>();
      for (const [id, { signature }] of previous.byId) {
        if (!next.byId.has(id)) own.set(id, signature);
      }
      for (const id of next.byId.keys()) if (!previous.byId.has(id)) own.delete(id);
      for (const id of [...own.keys()].slice(0, Math.max(0, own.size - KEPT))) own.delete(id);
      if (own.size > 0) taken.set(actor, own);
      else taken.delete(actor);
    },
  };
}

/**
 * The suggestions a change brings back that the writer took away, each as it was when it went;
 * null when it brings back none, or brings any other suggestion in, or any suggestion changed.
 */
export function restoredSuggestions(
  before: Node,
  after: Node,
  taken: ReadonlyMap<string, string>,
): readonly string[] | null {
  if (taken.size === 0) return null;
  const previous = readGuardProposals(before);
  const next = readGuardProposals(after);
  const changed = [...next.byId].filter(([, { signature }]) => !previous.signatures.has(signature));
  const restored = changed.filter(
    ([id, { signature }]) => !previous.byId.has(id) && taken.get(id) === signature,
  );
  return restored.length > 0 && restored.length === changed.length
    ? restored.map(([id]) => id)
    : null;
}

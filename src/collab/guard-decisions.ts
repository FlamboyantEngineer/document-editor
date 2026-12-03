// What a room guard remembers of the suggestions each writer's admitted changes took away, by
// deciding them or deleting their text, so the writer can bring one back as undo does
// (DOCE-COLLAB-7.7): the guard lets them restore it only as it was when it went, and only when
// taking it away again is a change they may make. A change that took away part of another writer's
// suggestion, as deleting some of the text it strikes does, is remembered the same way: the
// suggestion as it was before, which an undo brings back whole.

import type { Node } from 'prosemirror-model';
import { readGuardProposals } from './guard-proposals.js';

// How many taken suggestions the guard keeps for each writer, and how many earlier forms of one
// suggestion; the oldest go first, as undo steps that far back are rare and a writer's memory stays
// small.
const KEPT = 500;
const FORMS = 8;

/** Each taken suggestion's id with the signatures it had before the writer's changes took it. */
export type TakenSuggestions = ReadonlyMap<string, readonly string[]>;

/** The suggestions each writer took away and may bring back, by writer and suggestion id. */
interface GuardDecisions {
  /** The writer's taken suggestions: each id with its signatures before they went. */
  takenBy(actor: string): TakenSuggestions;
  /**
   * Records an admitted change of a writer's, who suggests as `author`: what it took away, and
   * what it brought back.
   */
  record(
    actor: string,
    change: { readonly before: Node; readonly after: Node; readonly author: string | null },
  ): void;
}

// Adds an earlier form of a suggestion to what a writer took away.
function remember(own: Map<string, string[]>, id: string, signature: string): void {
  const forms = (own.get(id) ?? []).filter((each) => each !== signature);
  own.delete(id);
  own.set(id, [...forms, signature].slice(-FORMS));
}

type ProposalIndex = ReturnType<typeof readGuardProposals>;

// Forgets, for every writer but the one whose change it is, the suggestions the change adds, takes
// away or changes: an undo of theirs no longer brings one back as it was, and an earlier form sent
// alone would put back in its writer's name what that writer, or another, has changed since.
function forgetChanged(
  taken: Map<string, Map<string, string[]>>,
  change: { actor: string; previous: ProposalIndex; next: ProposalIndex },
): void {
  const { actor, previous, next } = change;
  const changed = new Set<string>();
  for (const [id, { signature }] of previous.byId)
    if (next.byId.get(id)?.signature !== signature) changed.add(id);
  for (const id of next.byId.keys()) if (!previous.byId.has(id)) changed.add(id);
  if (changed.size === 0) return;
  for (const [writer, own] of taken) {
    if (writer === actor) continue;
    for (const id of changed) own.delete(id);
    if (own.size === 0) taken.delete(writer);
  }
}

export function createGuardDecisions(): GuardDecisions {
  const taken = new Map<string, Map<string, string[]>>();
  return {
    takenBy: (actor) => taken.get(actor) ?? new Map<string, string[]>(),
    record(actor, { before, after, author }) {
      const previous = readGuardProposals(before);
      const next = readGuardProposals(after);
      forgetChanged(taken, { actor, previous, next });
      const own = taken.get(actor) ?? new Map<string, string[]>();
      for (const [id, { suggestion, signature }] of previous.byId) {
        const kept = next.byId.get(id);
        // Another writer's suggestion the change took part of, as an undo brings it back whole.
        const trimmed = kept && kept.signature !== signature && suggestion.author !== author;
        if (!kept || trimmed) remember(own, id, signature);
      }
      for (const id of next.byId.keys()) if (!previous.byId.has(id)) own.delete(id);
      for (const id of [...own.keys()].slice(0, Math.max(0, own.size - KEPT))) own.delete(id);
      if (own.size > 0) taken.set(actor, own);
      else taken.delete(actor);
    },
  };
}

/**
 * The suggestions a change brings back that the writer took away, each as it was before it went or
 * before the writer took part of it; null when it brings back none, or brings any other suggestion
 * in, or any other suggestion changed.
 */
export function restoredSuggestions(
  before: Node,
  after: Node,
  taken: TakenSuggestions,
): readonly string[] | null {
  if (taken.size === 0) return null;
  const previous = readGuardProposals(before);
  const next = readGuardProposals(after);
  const changed = [...next.byId].filter(([, { signature }]) => !previous.signatures.has(signature));
  const restored = changed.filter(([id, { signature }]) => taken.get(id)?.includes(signature));
  return restored.length > 0 && restored.length === changed.length
    ? restored.map(([id]) => id)
    : null;
}

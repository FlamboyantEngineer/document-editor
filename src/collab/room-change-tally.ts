// What a change of a room's content records as it is read (DOCE-COLLAB-6.6): the permissions it
// needs and the writers of the suggestions it adds and withdraws (`room-change-walk.ts`).

import type { Mark, Node } from 'prosemirror-model';
import type { FootnoteSuggestions } from './room-change-footnotes.js';

/** A permission a change of a room may need. */
type RoomChangePermission = 'edit' | 'suggest' | 'decide' | 'comment';

/**
 * What a change of the content did, before knowing its writer: the permissions it needs from
 * anyone, the writers of the suggestions it adds, which only they may add (`suggest`, `edit` for
 * anyone else), and the writers of the suggestions it withdraws, which they withdraw with `suggest`
 * and anyone else rejects with `decide`.
 */
export interface ContentChange {
  readonly needs: ReadonlySet<RoomChangePermission>;
  readonly proposed: ReadonlySet<string | null>;
  readonly withdrawn: ReadonlySet<string | null>;
}

export interface ContentInspection {
  marks?: (before: readonly Mark[], after: readonly Mark[]) => void;
  nodes?: (before: Node, after: Node) => void;
  inserted?: (node: Node) => void;
}

interface Writers {
  readonly before: ReadonlyMap<string, string | null>;
  readonly after: ReadonlyMap<string, string | null>;
}

const NO_FOOTNOTES: FootnoteSuggestions = { come: new Map(), gone: new Map() };

// What a change records as it is read. `writers` names the writer of each suggested deletion by its
// id, from its marks, for a block deleted whole that holds none of its own: a suggestion that goes
// by the marks before the change, one that comes by the marks after it, so a change cannot claim
// another writer's suggestion by adding marks with its id.
export function createTally(
  inspection: ContentInspection = {},
  footnotes?: FootnoteSuggestions,
  writers: Writers = { before: new Map(), after: new Map() },
) {
  const needs = new Set<RoomChangePermission>();
  const proposed = new Set<string | null>();
  const withdrawn = new Set<string | null>();
  return {
    inspectMarks: inspection.marks ?? (() => undefined),
    inspectNode: inspection.nodes ?? (() => undefined),
    inspectInserted: inspection.inserted ?? (() => undefined),
    footnotes: footnotes ?? NO_FOOTNOTES,
    writers,
    need(permission: RoomChangePermission | null) {
      if (permission) needs.add(permission);
    },
    proposed(author: string | null) {
      proposed.add(author);
    },
    withdrawn(author: string | null) {
      withdrawn.add(author);
    },
    result: (): ContentChange => ({ needs, proposed, withdrawn }),
  };
}

export type Tally = ReturnType<typeof createTally>;

// An alignment costs most for an edit, and a decision more than a suggestion, so units are read
// the way that needs the least: a suggestion copied into the halves of a suggested split reads as
// kept, not as deleted text accepted and suggested again.
export const COSTS = { comment: 1, suggest: 100, decide: 150, edit: 10_000 } as const;

// What a unit needs as an alignment reads it, to cost it; the writer is not known yet.
export function costOfReading(
  read: (tally: Tally) => void,
  footnotes: FootnoteSuggestions,
): number {
  const tally = createTally({}, footnotes);
  read(tally);
  const { needs, proposed, withdrawn } = tally.result();
  if (needs.has('edit')) return COSTS.edit;
  if (needs.has('decide')) return COSTS.decide;
  // Of two readings that suggest alike, the one that keeps each writer's text theirs: a unit read
  // as kept under another writer's insertion than the one it had costs a little more.
  const writers = new Set([...proposed, ...withdrawn]).size;
  if (needs.has('suggest') || writers > 0) return COSTS.suggest + Math.max(0, writers - 1);
  return needs.has('comment') ? COSTS.comment : 0;
}

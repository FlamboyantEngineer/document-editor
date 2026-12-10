// The guard's reading of the restore markers a merge left stale (DOCE-COLLAB-7.8). A writer whose
// change raced another's removal of a run is judged on what the change meant: the run as the
// writers' editors repair it, not spread over text neither gave it. The repair, once it reaches the
// room, then reads as no change, whoever's editor sends it.

import type { Transaction } from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { readRepaired, restoreRuns } from './restore-readings.js';
import type { RoomScope } from './room-scope.js';
import { type Item, runOf, type StaleRestore, staleRestores } from './stale-restores.js';

/** The stale restores a scope's content holds, and its readings with them repaired. */
export function watchStaleRestores(scope: RoomScope, schema: Schema) {
  const held = new Map<Item, StaleRestore>();
  return {
    /** Notes the restores a transaction left stale, while its deleted markers hold their content. */
    note(transaction: Transaction): void {
      for (const restore of staleRestores(transaction, scope.content))
        held.set(restore.marker, restore);
    },
    /** A reading of the scope's content with each stale restore's run as its repair leaves it. */
    read(reading: Node | null | undefined): Node | null | undefined {
      if (!reading || held.size === 0) return reading;
      const now: StaleRestore[] = [];
      for (const [marker, restore] of held) {
        // A restore its repair took away, or that no longer governs a run, reads as it is.
        const run = runOf(marker);
        if (run) now.push({ ...restore, ...run });
        else held.delete(marker);
      }
      const tr = new Transform(reading);
      readRepaired(tr, schema, restoreRuns(now, scope.content));
      return tr.docChanged ? tr.doc : reading;
    },
  };
}

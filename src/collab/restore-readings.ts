// A reading of shared content with the runs of stale restores as their repair leaves them
// (DOCE-COLLAB-4.14): the editor replays a change that left one stale as what it meant, before the
// repair reaches the shared document, and a guard judges it so (DOCE-COLLAB-7.8).

import type * as Y from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { toFlowPosition } from './relative-positions.js';
import { positionOfUnit, replayFormat } from './replay-steps.js';
import { ROOM_LAYOUT, type RoomLayout } from './room-layout.js';
import { isVisible, nodeAtPath, pathOf } from './shared-units.js';
import type { StaleRestore } from './stale-restores.js';

/**
 * A stale restore's run: on the tree, placed by the path of its textblock under the content's
 * root; on the flowing layout, by its flow, whose units cross blocks (DOCE-COLLAB-6.10).
 */
type RestoreRun = {
  readonly from: number;
  readonly to: number;
  readonly key: string;
  readonly value: unknown;
} & ({ readonly path: readonly number[] } | { readonly flow: Y.Type; readonly root: Y.Type });

/** The runs of the stale restores under `root`, placed in its content as the shared types hold it. */
export function restoreRuns(
  restores: readonly StaleRestore[],
  root: Y.Type,
  layout: RoomLayout = ROOM_LAYOUT,
): RestoreRun[] {
  return restores.flatMap(({ type, from, to, key, value }): RestoreRun[] => {
    if (to <= from) return [];
    if (layout === 'flow') return [{ flow: type, root, from, to, key, value }];
    const path = pathOf(type, root, isVisible);
    return path ? [{ path, from, to, key, value }] : [];
  });
}

// Where a run stands in `doc`; null when the document does not hold it.
function rangeOf(doc: Node, run: RestoreRun): { from: number; to: number } | null {
  if ('flow' in run) {
    const at = { type: run.flow };
    const from = toFlowPosition(run.root, doc, { ...at, index: run.from, assoc: 0 });
    const to = toFlowPosition(run.root, doc, { ...at, index: run.to, assoc: -1 });
    return from === null || to === null || to <= from ? null : { from, to };
  }
  const located = nodeAtPath(doc, run.path);
  if (!located?.node.inlineContent) return null;
  const start = located.pos + 1;
  return {
    from: start + positionOfUnit(located.node, run.from),
    to: start + positionOfUnit(located.node, run.to),
  };
}

/** Gives each run in `tr`'s document the format its repair gives it. */
export function readRepaired(tr: Transform, schema: Schema, runs: readonly RestoreRun[]): void {
  for (const run of runs) {
    const range = rangeOf(tr.doc, run);
    if (range) replayFormat({ tr, schema }, range, { [run.key]: run.value });
  }
}

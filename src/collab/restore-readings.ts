// A reading of shared content with the runs of stale restores as their repair leaves them
// (DOCE-COLLAB-4.14): the editor replays a change that left one stale as what it meant, before the
// repair reaches the shared document, and a guard judges it so (DOCE-COLLAB-7.8).

import type * as Y from '@y/y';
import type { Schema } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { positionOfUnit, replayFormat } from './replay-steps.js';
import { isVisible, nodeAtPath, pathOf } from './shared-units.js';
import type { StaleRestore } from './stale-restores.js';

/** A stale restore's run, placed by the path of its textblock under the content's root. */
interface RestoreRun {
  readonly path: readonly number[];
  readonly from: number;
  readonly to: number;
  readonly key: string;
  readonly value: unknown;
}

/** The runs of the stale restores under `root`, placed in its content as the shared types hold it. */
export function restoreRuns(restores: readonly StaleRestore[], root: Y.Type): RestoreRun[] {
  return restores.flatMap(({ type, from, to, key, value }) => {
    const path = to > from ? pathOf(type, root, isVisible) : null;
    return path ? [{ path, from, to, key, value }] : [];
  });
}

/** Gives each run in `tr`'s document the format its repair gives it. */
export function readRepaired(tr: Transform, schema: Schema, runs: readonly RestoreRun[]): void {
  for (const { path, from, to, key, value } of runs) {
    const located = nodeAtPath(tr.doc, path);
    if (!located?.node.inlineContent) continue;
    const start = located.pos + 1;
    const range = {
      from: start + positionOfUnit(located.node, from),
      to: start + positionOfUnit(located.node, to),
    };
    replayFormat({ tr, schema }, range, { [key]: value });
  }
}

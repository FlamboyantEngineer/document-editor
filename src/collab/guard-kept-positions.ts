// One positions index for a reading, kept while the shared content stays as it was
// (DOCE-COLLAB-7.2).

import type { Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import { createGuardPositions, type GuardPositions } from './guard-positions.js';

/** Positions kept for one reading, while the shared content stays as it was. */
export type KeptGuardPositions = { readonly content: Node; readonly index: GuardPositions } | null;

/**
 * The positions of a reading in the shared content, built once for it while the shared content is
 * unchanged: a guard's check builds them for the content after a change, and the capture before
 * the next change places anchors in that same content. Whoever changes the shared content clears
 * what `kept` holds.
 */
export function guardPositionsOf(
  root: Type,
  content: Node,
  kept: { positions: KeptGuardPositions },
): GuardPositions {
  if (kept.positions?.content === content) return kept.positions.index;
  const index = createGuardPositions(root, content);
  kept.positions = { content, index };
  return index;
}

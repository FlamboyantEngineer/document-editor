// The steps of a move alone cannot distinguish it from a deletion followed by a paste.
// Keep the command's intent beside its step until the room writes the transaction.
import type { Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import type { Step } from 'prosemirror-transform';
import { validId } from './element-id-counts.js';

export type Placement =
  | { kind: 'rows'; id: string; order: string[] }
  | { kind: 'swap'; id: string; other: string }
  | { kind: 'split'; id: string; name: string | null }
  | { kind: 'join'; id: string }
  | { kind: 'columns'; id: string; preset: string };

const placements = new WeakMap<Step | Node, Placement>();

/** The intended move of a step, when the command named all its elements. */
export const placementOf = (step: Step | Node) => placements.get(step);

/** Carry the move onto the step rebuilt after queued peer changes. */
export function reapplyPlacement(first: Step | undefined, move: Placement): void {
  if (first) placements.set(first, move);
}

/** Records the move without adding a step or changing local editing history. */
export function notePlacement(
  tr: Transaction,
  node: Node | null | undefined,
  move: (id: string) => Placement,
): void {
  const first = tr.steps[0];
  const id = node && validId(node);
  if (first && id) {
    const intent = move(id);
    placements.set(first, intent);
    placements.set(tr.doc, intent);
  }
}

// How an undo or a redo the undo plugin makes as a change of the editor's own reaches the shared
// document: as the undo manager's own undo or redo, so the manager records it on the other stack
// and the editor receives it as an undo, never back as another writer's change (DOCE-COLLAB-6.10).

import type { Transaction } from 'prosemirror-state';
import type { HistoryDirection } from '../engine/edit-lock.js';

/**
 * Runs `send` under the origin and in the phase of the undo manager that tracks a sync plugin's
 * changes, for an undo or a redo.
 */
type HistorySend = (direction: HistoryDirection, send: (origin: object) => void) => void;

const HISTORY_META = 'collab-history';

const sends = new WeakMap<object, HistorySend>();

/** Marks a transaction as the undo plugin's own undo or redo. */
export const markHistoryChange = (tr: Transaction, direction: HistoryDirection): Transaction =>
  tr.setMeta(HISTORY_META, direction);

/** The direction of the undo plugin's own undo or redo a transaction is; null for another. */
export const readHistoryChange = (tr: Transaction): HistoryDirection | null =>
  (tr.getMeta(HISTORY_META) as HistoryDirection | undefined) ?? null;

/** Gives the sends of the undo manager tracking the sync plugin's `origin`; null takes them back. */
export function provideHistorySend(origin: object, send: HistorySend | null): void {
  if (send) sends.set(origin, send);
  else sends.delete(origin);
}

/** The sends of the undo manager that tracks a sync plugin's `origin`, if one gave them. */
export const historySendOf = (origin: object): HistorySend | null => sends.get(origin) ?? null;

// Which of the logged steps each of the undo manager's stack items made, kept in the item's `meta`
// as the manager captures it, so an undo can take an item back as steps (DOCE-COLLAB-6.11). The
// undo plugin's own undo or redo goes out through the binding as the manager's (`HistorySend`), so
// the manager records it on the other stack with its steps, as it records its own.

import type { Transaction, UndoManager } from '@y/y';
import type { EditorState } from 'prosemirror-state';
import { provideHistorySend } from './history-sends.js';
import { placementKey, validPlacement } from './placement-plan.js';
import type { RoomSync } from './sync.js';
import { createStepLog, type LogLink, type StepLog } from './undo-log.js';

/** One of the undo manager's stack items. */
type StackItem = UndoManager['undoStack'][number];

/** The steps of the manager's stack items. */
export interface UndoRecords {
  readonly log: StepLog;
  /** Takes in the steps the state has reached. */
  reach(state: EditorState): void;
  /** The log numbers of the own steps a stack item made, in order; null when they are not held. */
  of(item: StackItem): readonly number[] | null;
  /** Records the steps of each stack item the manager captures, and gives it the plugin's sends. */
  watch(options: { manager: UndoManager; sync: RoomSync; state: () => EditorState }): () => void;
}

interface UndoRecord {
  readonly generation: number;
  readonly own: number[];
}

// A stack item without its map through peer edits cannot safely be undone. Retire the
// expired prefix alongside its records, so a new edit cannot merge into an expired item.
const KEPT_ITEMS = 100;
const KEPT_STEPS = 10_000;

// Each stack item's record, kept beside the item rather than in its untyped metadata.
const records = new WeakMap<StackItem, UndoRecord>();

const recordOf = (item: StackItem) => records.get(item);

// Forgets the records past the last kept items and the steps no record needs.
function prune(log: StepLog, manager: UndoManager | null): void {
  const items = manager ? [...manager.undoStack, ...manager.redoStack] : [];
  const oldest = log.end - KEPT_STEPS;
  // A view can reach a fresh edit just before the manager attaches its record.
  let needed = log.pending !== undefined && log.pending >= oldest ? log.pending : log.end;
  const expired = new Set<StackItem>();
  items.forEach((item, index) => {
    const first = recordOf(item)?.own[0];
    if (first === undefined) return;
    if (index < items.length - KEPT_ITEMS || first < oldest) expired.add(item);
    else needed = Math.min(needed, first);
  });
  if (manager) {
    for (const stack of [manager.undoStack, manager.redoStack]) {
      const last = stack.findLastIndex((item) => expired.has(item));
      if (last >= 0) stack.splice(0, last + 1);
    }
  }
  log.forget(needed);
}

// Keep a move separate from adjacent typing. A placement-only undo can then
// revert its metadata even after another writer edits the original text.
function movesIn(sync: RoomSync, manager: UndoManager, sections: Set<string>) {
  return (transaction: Transaction) => {
    const keys = transaction.changed.get(sync.type);
    if (transaction.changed.size !== 1 || !keys?.size) return false;
    if (!keys.has(null)) return [...keys].every(placementKey);
    // A named split can insert a section shell to carry different template regions.
    // A root replacement that merely clears old placement keys is a content edit.
    const key = [...keys].find(placementKey);
    if (keys.size !== 2 || !key) return false;
    const value: unknown = sync.type.getAttr(key);
    if (value === undefined) return transaction.origin === manager && sections.has(key);
    if (!validPlacement(key, value) || value.kind !== 'section') return false;
    sections.add(key);
    return true;
  };
}

/** The records of an undo plugin whose state gives its log's link through `linkOf`. */
export function createUndoRecords(
  linkOf: (state: EditorState) => LogLink | undefined,
): UndoRecords {
  const log = createStepLog();
  const sections = new Set<string>();
  let watched: UndoManager | null = null;
  const reach = (state: EditorState) => {
    const link = linkOf(state);
    if (link) log.reach(link);
    if (log.end - log.start > KEPT_STEPS + KEPT_ITEMS) prune(log, watched);
  };
  const attach = (item: StackItem, own: number[]) => {
    const record = recordOf(item);
    if (!record) records.set(item, { generation: log.generation, own });
    else if (record.generation === log.generation) record.own.push(...own);
  };
  return {
    log,
    reach,
    of(item) {
      const record = recordOf(item);
      if (!record || record.generation !== log.generation) return null;
      const [first] = record.own;
      return first !== undefined && first >= log.start ? record.own : null;
    },
    watch({ manager, sync, state }) {
      watched = manager;
      const placementOnly = movesIn(sync, manager, sections);
      let touched: StackItem | null = null;
      const note = ({ stackItem }: { stackItem: StackItem }) => {
        touched = stackItem;
      };
      const separate = (transaction: Transaction) => {
        if (transaction.origin === sync.origin && placementOnly(transaction))
          manager.stopCapturing();
      };
      // Runs after the manager's own handler, which captured the transaction's change.
      const capture = (transaction: Transaction) => {
        const item = touched;
        touched = null;
        if (transaction.origin !== sync.origin && transaction.origin !== manager) return;
        reach(state());
        const own = log.takeOwn();
        if (placementOnly(transaction)) {
          manager.stopCapturing();
          for (const index of own) {
            const step = log.at(index);
            if (step) step.placement = true;
          }
        }
        if (item && own.length > 0) attach(item, own);
      };
      manager.on('stack-item-added', note);
      manager.on('stack-item-updated', note);
      sync.doc.on('beforeObserverCalls', separate);
      sync.doc.on('afterTransaction', capture);
      provideHistorySend(sync.origin, (direction, send) => {
        const phase = direction === 'undo' ? 'undoing' : 'redoing';
        manager[phase] = true;
        try {
          send(manager);
        } finally {
          manager[phase] = false;
        }
      });
      return () => {
        manager.off('stack-item-added', note);
        manager.off('stack-item-updated', note);
        sync.doc.off('beforeObserverCalls', separate);
        sync.doc.off('afterTransaction', capture);
      };
    },
  };
}

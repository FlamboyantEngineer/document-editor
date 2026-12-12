// Each person's own undo in a shared document (RT-10): a Yjs undo manager that tracks only the
// changes the editor's sync plugin sends as the editor's own, so undo and redo touch only that
// person's changes, never another person's, a derived write or a system change. The editor's keys,
// toolbar and menus run it through `undoCommand` and `redoCommand` when the state's history is off.
// The manager reverts the shared items a change made; where another writer has since changed the
// blocks it changed, the change is taken back as steps on the document as it now is instead
// (DOCE-COLLAB-6.11).

import { UndoManager } from '@y/y';
import type { Node } from 'prosemirror-model';
import { type Command, Plugin, Selection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { HistoryDirection } from '../engine/edit-lock.js';
import { ROOM_HISTORY_META } from '../engine/transaction-kind.js';
import { provideUndoCommands } from '../engine/undo-commands.js';
import { markHistoryChange, provideHistorySend } from './history-sends.js';
import { getRoomSync } from './sync.js';
import { buildInverse, needsInverse } from './undo-inverse.js';
import { collabUndoKey, type UndoState } from './undo-kept.js';
import { linkTransaction, markMirrors } from './undo-log.js';
import { createUndoRecords, type UndoRecords } from './undo-records.js';

type Unavailable = 'unbound' | 'history' | 'conflict' | 'read-only';

/** How a shared document's undo groups changes and reports refusals. */
export interface RoomUndoOptions {
  /**
   * Changes the editor sends within this many milliseconds of each other undo as one. Defaults to
   * 500, as the editing history groups typing.
   */
  captureTimeout?: number | undefined;
  /** Check the live room grant before applying history, including manager-only changes. */
  canWrite?: (() => boolean) | undefined;
  /** Called on execution only. A query for availability has no side effects. */
  onUnavailable?: ((direction: HistoryDirection, reason: Unavailable) => void) | undefined;
}

// Marks an undo or a redo that kept a block for another writer's text.
const KEPT_META = 'collab-undo-kept';

// The caret put at the end of what an undo or a redo changed in the view's document, which was
// `before`, so the change comes into view (DOCE-EDITING-2.11); the sync plugin keeps the caret
// where it was.
function caretAtChange(view: EditorView, before: Node, dispatch: (tr: Transaction) => void) {
  const { state } = view;
  const start = before.content.findDiffStart(state.doc.content);
  const end = before.content.findDiffEnd(state.doc.content);
  if (start === null || !end) return;
  // Where the text either side repeats, the end found runs back past the start; it is moved on.
  const at = end.b + Math.max(0, start - Math.min(end.a, end.b));
  dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(at), -1)));
}

// The manager's undo or redo of the top stack item alone, as it reverts items; whether it changed
// anything.
function revertTop(manager: UndoManager, direction: HistoryDirection): boolean {
  const key = direction === 'undo' ? 'undoStack' : 'redoStack';
  const rest = manager[key].slice(0, -1);
  manager[key] = manager[key].slice(-1);
  try {
    return manager[direction]() !== null;
  } finally {
    manager[key] = [...rest, ...manager[key]];
  }
}

// Takes back the top stack item, as steps where its items no longer stand for it, else as the
// manager reverts them, going on to the item before while one changes nothing.
function stepBack(
  view: EditorView,
  {
    manager,
    records,
    direction,
  }: { manager: UndoManager; records: UndoRecords; direction: HistoryDirection },
): boolean {
  // The manager's stack, read again each time: a revert replaces it.
  const stack = () => (direction === 'undo' ? manager.undoStack : manager.redoStack);
  records.reach(view.state);
  for (let item = stack().at(-1); item; item = stack().at(-1)) {
    const own = records.of(item);
    if (!own) return false;
    const placement = own.every((index) => records.log.at(index)?.placement);
    if (placement || !needsInverse(records.log, own)) {
      if (revertTop(manager, direction)) return true;
      // A peer may have superseded this placement. Stop here or a single Undo would
      // silently remove the writer's preceding edit.
      if (placement) {
        view.dispatch(view.state.tr.setMeta(KEPT_META, true));
        return true;
      }
      continue;
    }
    // A failed inverse must never fall back to reverting shared content under a peer's edit.
    const change = buildInverse(records.log, { own, state: view.state });
    if (!change) return false;
    // A change that only kept blocks for other writers still uses the step, and says why.
    stack().pop();
    const tr = markHistoryChange(markMirrors(change.tr, change.mirrors), direction)
      .setMeta(ROOM_HISTORY_META, true)
      .setMeta('addToHistory', false);
    view.dispatch(change.kept || !tr.docChanged ? tr.setMeta(KEPT_META, true) : tr);
    return true;
  }
  return false;
}

// The manager's undo or redo, with the caret at what it changed.
function stepping(
  undo: () => { manager: UndoManager; records: UndoRecords; view: EditorView } | null,
  direction: HistoryDirection,
  { canWrite = () => true, onUnavailable }: RoomUndoOptions,
): Command {
  return (state, dispatch, caller) => {
    const unavailable = (reason: Unavailable) => {
      if (dispatch) onUnavailable?.(direction, reason);
      return false;
    };
    const own = undo();
    if (!own || getRoomSync(own.view.state) !== getRoomSync(state)) return unavailable('unbound');
    if (!canWrite()) return unavailable('read-only');
    const { view, manager, records } = own;
    const item = (direction === 'undo' ? manager.undoStack : manager.redoStack).at(-1);
    if (!item || !records.of(item)) return unavailable('history');
    if (!dispatch) return true;
    // Changes from the shared document that wait come first, so the undo maps through them.
    getRoomSync(state)?.flush();
    if (undo()?.view !== view) return unavailable('unbound');
    if (!canWrite()) return unavailable('read-only');
    const before = view.state.doc;
    if (!stepBack(view, { ...own, direction })) return unavailable('conflict');
    if (caller) caretAtChange(view, before, dispatch);
    return true;
  };
}

/**
 * The undo and redo of the editor's own changes in the shared document that the state's sync
 * plugin (`createRoomSync`) keeps. Run it after the sync plugin, with the editing history off
 * (`createDocumentEditing({ history: false })`).
 */
export function createRoomUndo(options: RoomUndoOptions = {}): Plugin {
  const { captureTimeout = 500 } = options;
  let manager: UndoManager | null = null;
  // The shared type the manager tracks, and whether a view keeps it.
  let tracked: ReturnType<typeof getRoomSync> = null;
  let bound: EditorView | null = null;
  const records = createUndoRecords((state) => collabUndoKey.getState(state)?.link);
  const plugin = new Plugin<UndoState>({
    key: collabUndoKey,
    // Kept out of the state the paged layout lays out from, which runs no sync plugin
    // (DOCE-COLLAB-4.1).
    measured: false,
    state: {
      init: () => ({ link: { parent: null, steps: [] }, kept: 0 }),
      apply(tr, current) {
        const link = linkTransaction(tr, current.link);
        const kept = current.kept + (tr.getMeta(KEPT_META) === true ? 1 : 0);
        return link === current.link && kept === current.kept ? current : { link, kept };
      },
    },
    view(view) {
      // One view at a time keeps the undo manager, as the sync plugin binds one view at a time.
      if (bound) return {};
      const sync = getRoomSync(view.state);
      if (!sync) throw new Error('createRoomUndo runs only with a sync plugin (createRoomSync).');
      // A state that takes other plugins, as when the paged layout starts or stops, starts every
      // plugin view again: this view takes over the manager the last one left, so what the reader
      // may undo outlives the change of layout.
      const left = tracked?.type === sync.type ? manager : null;
      if (left && tracked && sync.origin !== tracked.origin) {
        left.removeTrackedOrigin(tracked.origin);
        left.addTrackedOrigin(sync.origin);
        provideHistorySend(tracked.origin, null);
      }
      if (!left) manager?.destroy();
      const own =
        left ??
        new UndoManager(sync.type, { trackedOrigins: new Set([sync.origin]), captureTimeout });
      manager = own;
      tracked = sync;
      bound = view;
      const stop = records.watch({ manager: own, sync, state: () => view.state });
      return {
        update: () => records.reach(view.state),
        destroy() {
          bound = null;
          stop();
          // The manager goes once no view has taken it over by the end of this change.
          queueMicrotask(() => {
            if (bound || manager !== own) return;
            own.destroy();
            provideHistorySend(sync.origin, null);
            manager = null;
            tracked = null;
          });
        },
      };
    },
  });
  const current = () => (manager && bound ? { manager, records, view: bound } : null);
  return provideUndoCommands(plugin, {
    undo: stepping(current, 'undo', options),
    redo: stepping(current, 'redo', options),
  });
}

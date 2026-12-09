// One editor view bound to a shared document's content type. Local changes go to the shared
// document as one delta each time the view updates. Changes from the shared document are replayed
// as steps at once, but reach the editor together in one transaction when the scheduler runs, so a
// burst of updates renders once; local changes made in between are moved after them. Changes
// from the binding's own undo manager reach the editor at once.

import type { Doc, Transaction as YTransaction, Type, YEvent } from '@y/y';
import type { DeltaConf } from 'lib0/delta';
import type { Node, Schema } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import type { HistoryDirection } from '../engine/edit-lock.js';
import { assignElementIds } from '../engine/element-ids.js';
import type { RoomOrigin } from '../host/session-adapters.js';
import { isFunction, isNumber, isObject, isString } from '../utils/value-guards.js';
import { deepChangeOf, readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { applyDocumentChange } from './flow-settle.js';
import { historySendOf } from './history-sends.js';
import { repeatedIdRepairs } from './id-repair.js';
import { withdrawInheritedAfter } from './inherited-deletions.js';
import { replayChange, rereadTables } from './replay.js';
import { readRepaired, restoreRuns } from './restore-readings.js';
import { deleteUnits, emptyContainerDeletions } from './shape-repair.js';
import { repairRestores, staleRestores } from './stale-restores.js';
import { changedRanges } from './step-ranges.js';
import {
  addWaiting,
  bringWaiting,
  kindOf,
  originOfLocal,
  stepsSince,
  type Waiting,
} from './sync-bring.js';
import { tablesOf } from './table-diff.js';
import { misreadTables } from './table-replay.js';

/** What kind of change from the shared document a transaction brings. */
export type RoomSyncChangeKind = 'remote' | 'undo' | 'system';

/** What a transaction the binding applied from the shared document brings. */
export interface RoomSyncChange {
  /** `undo` when only the editor's undo manager made it, `system` when no change is remote. */
  readonly kind: RoomSyncChangeKind;
  /** The Yjs transaction origins of the changes it brings, in order. */
  readonly origins: readonly RoomOrigin[];
}

/** Who made a Yjs transaction: its origin, null for one that is no room origin (`RoomOrigin`). */
function originOf(transaction: YTransaction): RoomOrigin {
  const origin: unknown = transaction.origin;
  return isObject(origin) || isFunction(origin) || isString(origin) || isNumber(origin)
    ? origin
    : null;
}

/** A thrown value as an error: itself when it is one, else an error that names it. */
export const asError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });

/** What a binding needs from the plugin that made it. */
export interface BindingSource {
  readonly doc: Doc;
  readonly type: Type;
  /** The origin of the editor's own changes, which its undo manager tracks. */
  readonly origin: object;
  /** The origin of changes the binding makes for the editor, which nobody undoes. */
  readonly derivedOrigin: object;
  readonly isRemoteOrigin: (origin: RoomOrigin) => boolean;
  readonly schedule: (run: () => void) => void;
  /** Whether the reader's gesture holds the scheduled changes back (`holdDuringGestures`). */
  readonly held?: (() => boolean) | undefined;
  /** Records the change on a transaction the binding applies. */
  readonly tag: (tr: Transaction, change: RoomSyncChange) => void;
  /** The local steps since a document, as the plugin's state records them. */
  readonly tracked: (state: EditorState) => LocalSteps;
  /** Told once, as the binding stops, of a shared document the schema cannot read. */
  readonly onUnreadable: (error: Error) => void;
  /** Whether the reader may change content directly; true when the source cannot say. */
  readonly mayEdit?: (() => boolean) | undefined;
}

/** The local steps since a document, `base`; `null` while the plugin records none. */
export interface LocalSteps {
  readonly base: Node | null;
  readonly steps: readonly Step[];
  /**
   * Whether any of them is the editor's own change, rather than one derived from changes, such as
   * a render: only own changes are sent under the origin its undo manager tracks.
   */
  readonly own: boolean;
  /**
   * Whether each step is of a review-only change (`isReviewOnlyChange`), such as resolving a
   * thread, which the undo manager leaves alone.
   */
  readonly review: readonly boolean[];
  /**
   * The direction when every own step is the undo plugin's undo, or every one its redo, which go
   * out as the undo manager's (`markHistoryChange`); null when one is not; undefined before any.
   */
  readonly history: HistoryDirection | null | undefined;
}

/** A view's binding to the shared document. */
export interface Binding {
  /** The document the shared document held when the editor last agreed with it. */
  readonly confirmed: Node;
  /** Sends local changes, unless changes from the shared document wait to be applied. */
  update(): void;
  /** Applies the changes from the shared document that wait, and sends what they lead to. */
  flush(): void;
  /**
   * Stops binding. The editor's changes not sent yet are sent first, unless `send` is false: the
   * view has moved on to a state of another shared document, such as a reloaded one.
   */
  destroy(send?: boolean): void;
}

interface SendOptions {
  readonly by?: object | undefined;
  readonly steps?: readonly Step[] | undefined;
}

// Sends the change between two documents to the shared document, under an origin; `steps`, when
// known to lead from one to the other, place inline changes where the editor made them
// (DOCE-COLLAB-4.12).
function sendChange(
  { doc, type }: BindingSource,
  {
    from,
    to,
    by,
    steps,
  }: { from: Node; to: Node; by: WeakKey; steps?: readonly Step[] | undefined },
): void {
  if (to.eq(from)) return;
  const places = steps && { ranges: changedRanges(steps), a: -1, b: -1 };
  const change = diffNodes(from, to, { places, tables: tablesOf(type), shared: type });
  doc.transact(() => {
    applyDocumentChange(type, to.type.schema, change);
  }, by);
}

// The repairs every reader makes after a change from elsewhere: a container the change left empty
// (DOCE-COLLAB-4.10), an element id it repeated, and a restore it left stale (DOCE-COLLAB-4.14).
// Only a reader who may change content directly repairs other writers' content: a suggester's or
// a commenter's repair would be refused by a room's guard and cut them off.
function repairChange(
  source: BindingSource,
  { transaction, schema }: { transaction: YTransaction; schema: Schema },
  by: WeakKey,
): void {
  const mayEdit = source.mayEdit?.() ?? true;
  const empty = mayEdit ? emptyContainerDeletions({ transaction, schema }) : new Map();
  const ids = mayEdit ? repeatedIdRepairs(transaction, source.type) : [];
  // Every reader repairs a stale restore, the same way: a guard reads the repair as no change.
  const restores = staleRestores(transaction);
  if (empty.size === 0 && ids.length === 0 && restores.length === 0) return;
  source.doc.transact(() => {
    // First, as a format change moves no unit the other repairs count.
    repairRestores(restores);
    deleteUnits(empty);
    for (const { type, id } of ids) type.setAttr('dataId', id);
  }, by);
}

// Repairs after each change from elsewhere that the observer replayed, once the change is in:
// typing inside the reader's own suggested deletion (DOCE-COLLAB-4.15), then the repairs of
// `repairChange`.
function watchRepairs(source: BindingSource, schema: Schema) {
  const by = {};
  const replayed = new WeakSet<YTransaction>();
  const repair = (transaction: YTransaction) => {
    // Only a change from elsewhere that the observer replayed: the editor's own sends, which
    // every origin being remote by default would count, and the repairs themselves are not.
    if (!replayed.has(transaction) || transaction.origin === by) return;
    withdrawInheritedAfter(transaction, { by });
    repairChange(source, { transaction, schema }, by);
  };
  source.doc.on('afterTransaction', repair);
  return {
    /** Notes a change from elsewhere the observer replays; whether the reader repairs it. */
    remember: (transaction: YTransaction, kind: RoomSyncChangeKind): boolean => {
      if (kind !== 'remote' || transaction.origin === by) return false;
      replayed.add(transaction);
      return true;
    },
    stop: () => source.doc.off('afterTransaction', repair),
  };
}

// What the editor takes from the shared document as it binds: the content it holds, or, when it is
// empty, the element ids its seed gave the editor's document; `null` when there is nothing to take.
function joinChange(
  view: EditorView,
  { doc, type, derivedOrigin }: BindingSource,
): { kind: RoomSyncChangeKind; replay: (tr: Transform) => void } | null {
  const held = readContent(view.state.schema, type);
  if (held) {
    if (held.eq(view.state.doc)) return null;
    const replay = (tr: Transform) => {
      tr.replaceWith(0, tr.doc.content.size, held.content);
      for (const [key, value] of Object.entries(held.attrs)) tr.setDocAttribute(key, value);
    };
    return { kind: 'remote', replay };
  }
  // A shared document starts from a document whose elements have ids, or its first edit would
  // give every element one in a single large update.
  const seeded = view.state.tr;
  assignElementIds(seeded, {});
  doc.transact(() => {
    writeContent(type, seeded.doc);
  }, derivedOrigin);
  if (!seeded.docChanged) return null;
  const replay = (tr: Transform) => {
    for (const step of seeded.steps) tr.step(step);
  };
  return { kind: 'system', replay };
}

// Replays a change of the shared document as steps, with the runs of the restores it left stale as
// their repair leaves them when the reader repairs it (DOCE-COLLAB-4.14); the reader's own repair,
// an undo and a change under the host's own origin stay as the shared document holds them. Throws
// on what the schema cannot read.
function replayEvent(
  schema: Schema,
  event: YEvent<DeltaConf>,
  { shared, repaired }: { shared: Type; repaired: boolean },
) {
  const runs = repaired ? restoreRuns(staleRestores(event.transaction), shared) : [];
  return (tr: Transform) => {
    replayChange({ tr, schema, at: -1, shared, wide: true }, deepChangeOf(event));
    readRepaired(tr, schema, runs);
  };
}

// Dispatches a change the binding brings, flagged as under way while the view applies it, so the
// plugin view's update sends nothing in the middle of it.
function dispatchFlagged(view: EditorView, tr: Transaction, flag: (on: boolean) => void): void {
  flag(true);
  try {
    view.dispatch(tr);
  } finally {
    flag(false);
  }
}

// Sends changes to the shared document: the undo plugin's own undo or redo, the local changes since
// `confirmed` when all of the editor's own are one, as the undo manager's (DOCE-COLLAB-6.11), which
// the binding then does not take back as a change of the shared document.
function createSender(source: BindingSource) {
  let sendingHistory = false;
  const historyOf = (state: EditorState, confirmed: Node) => {
    const tracked = source.tracked(state);
    return tracked.base === confirmed ? (tracked.history ?? null) : null;
  };
  return {
    /** Whether a change of the shared document is one this binding is sending or has sent. */
    isOwn: (origin: RoomOrigin) =>
      origin === source.origin || origin === source.derivedOrigin || sendingHistory,
    /**
     * Sends a change, and gives the replay that reads again each table it left otherwise than the
     * room reads it, such as a row with two cells of one column (DOCE-TABLES-1.8); null for none.
     */
    send(
      change: Parameters<typeof sendChange>[1],
      local: { state: EditorState; confirmed: Node },
    ): ((tr: Transform) => void) | null {
      const direction =
        change.by === source.origin ? historyOf(local.state, local.confirmed) : null;
      const history = direction ? historySendOf(source.origin) : null;
      if (!history || !direction) sendChange(source, change);
      else {
        sendingHistory = true;
        try {
          history(direction, (by) => sendChange(source, { ...change, by }));
        } finally {
          sendingHistory = false;
        }
      }
      const misread = misreadTables(change.from, change.to, source.type);
      const { schema } = change.to.type;
      const root = source.type;
      return misread.length > 0 ? (tr) => rereadTables({ tr, schema, root }, misread) : null;
    },
  };
}

// Sends the reader's own edits first when review-only steps wait with them (DOCE-COMMENTS-2.42).
function sendWaiting(
  view: EditorView,
  source: BindingSource,
  {
    send,
    ...options
  }: {
    confirmed: Node;
    brought: Waiting;
    send: (next: Node, options: SendOptions) => void;
    dispatch?: ((tr: Transaction) => void) | undefined;
  },
) {
  const { by, local, own, doc, steps } = bringWaiting(view, source, options);
  if (local && own) send(own.doc, { by: source.origin, steps: own.steps });
  send(doc, { by: local && !own ? by : source.derivedOrigin, steps });
}

/**
 * Binds a view to the shared document: the shared content wins, and an empty one takes the view's.
 * Throws on a shared document the schema cannot read.
 */
export function bindView(view: EditorView, source: BindingSource): Binding {
  const { type } = source;
  let confirmed = view.state.doc;
  let synced = confirmed;
  let waiting: Waiting | null = null;
  let scheduled = false;
  let flushing = false;
  let destroyed = false;
  const sender = createSender(source);

  // Sends under the origin of the local changes unless told another; `steps`, when known, lead
  // from what was sent last to `next`, unless a table was read again since (DOCE-TABLES-1.8).
  const send = (
    next: Node,
    { by = originOfLocal(source, view.state, confirmed), steps }: SendOptions = {},
  ) => {
    const change = { from: synced, to: next, by, steps: waiting ? undefined : steps };
    const reread = sender.send(change, { state: view.state, confirmed });
    [confirmed, synced] = [next, next];
    if (destroyed || !reread) return;
    wait('system', null, reread);
    later();
  };

  const ownSteps = () => stepsSince(source, view.state, confirmed);

  const wait = (kind: RoomSyncChangeKind, from: RoomOrigin, replay: (tr: Transform) => void) => {
    waiting = addWaiting(waiting, synced, { kind, from, replay });
    synced = waiting.tr.doc;
  };

  const flush = (closing = false) => {
    scheduled = false;
    if (!waiting || (destroyed && !closing)) return;
    if (flushing) return later();
    const brought = waiting;
    waiting = null;
    const dispatch = (tr: Transaction) => dispatchFlagged(view, tr, (on) => void (flushing = on));
    const options = { confirmed, brought, send, dispatch: closing ? undefined : dispatch };
    sendWaiting(view, source, options);
  };

  // A scheduled flush waits while the reader's gesture holds it: the gesture's end flushes.
  const later = () => {
    if (scheduled) return;
    scheduled = true;
    source.schedule(() => (source.held?.() ? undefined : flush()));
  };

  const joined = joinChange(view, source);
  if (joined) wait(joined.kind, null, joined.replay);
  if (joined) later();
  const repairs = watchRepairs(source, view.state.schema);
  const observer = (event: YEvent<DeltaConf>, transaction: YTransaction) => {
    const from = originOf(transaction);
    if (sender.isOwn(from)) return;
    const kind = kindOf(from, source);
    const repaired = repairs.remember(transaction, kind);
    try {
      wait(kind, from, replayEvent(view.state.schema, event, { shared: type, repaired }));
    } catch (error) {
      // The shared document holds what the schema cannot read, such as a block of a newer schema:
      // the editor no longer shows what it holds, so nothing more is taken from it or sent to it,
      // where the editor's changes would land in the wrong places.
      destroyed = true;
      type.unobserveDeep(observer);
      repairs.stop();
      return source.onUnreadable(asError(error));
    }
    (kind === 'undo' ? flush : later)();
  };

  type.observeDeep(observer);

  return {
    get confirmed() {
      return confirmed;
    },
    update() {
      if (flushing || destroyed || waiting) return;
      if (view.state.doc !== confirmed) send(view.state.doc, { steps: ownSteps() });
    },
    flush,
    destroy(sending = true) {
      if (destroyed) return;
      destroyed = true;
      type.unobserveDeep(observer);
      repairs.stop();
      if (source.doc.isDestroyed || !sending || flushing || view.state.doc === confirmed) return;
      if (waiting) flush(true);
      else send(view.state.doc, { steps: ownSteps() });
    },
  };
}

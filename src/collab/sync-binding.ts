// One editor view bound to a shared document's content type. Local changes go to the shared
// document as one delta each time the view updates. Changes from the shared document are replayed
// as steps at once, but reach the editor together in one transaction when the scheduler runs, so a
// burst of updates renders once; local changes made in between are moved after them. Changes
// from the binding's own undo manager reach the editor at once.

import * as Y from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import type { Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import type { HistoryDirection } from '../engine/edit-lock.js';
import { assignElementIds } from '../engine/element-ids.js';
import { type AnyDelta, readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { settleFlowsOnPath } from './flow-settle.js';
import { historySendOf } from './history-sends.js';
import { repeatedIdRepairs } from './id-repair.js';
import { withdrawInheritedAfter } from './inherited-deletions.js';
import { type Edits, editsToDelta } from './move-edits.js';
import { createMoveJournal, type MoveJournal } from './move-journal.js';
import { findMoveRepairs } from './move-repair.js';
import { replayChange } from './replay.js';
import { readRepaired, restoreRuns } from './restore-readings.js';
import { ROOM_LAYOUT, type RoomLayout } from './room-layout.js';
import { repairEmptyContainers } from './shape-repair.js';
import type { SharedUnit } from './shared-units.js';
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

/** What kind of change from the shared document a transaction brings. */
export type CollabChangeKind = 'remote' | 'undo' | 'system';

/** What a transaction the binding applied from the shared document brings. */
export interface CollabChange {
  /** `undo` when only the editor's undo manager made it, `system` when no change is remote. */
  readonly kind: CollabChangeKind;
  /** The Yjs transaction origins of the changes it brings, in order. */
  readonly origins: readonly unknown[];
}

/** What a binding needs from the plugin that made it. */
export interface BindingSource {
  readonly doc: Y.Doc;
  readonly type: Y.Type;
  /** The origin of the editor's own changes, which its undo manager tracks. */
  readonly origin: object;
  /** The origin of changes the binding makes for the editor, which nobody undoes. */
  readonly derivedOrigin: object;
  readonly isRemoteOrigin: (origin: unknown) => boolean;
  readonly schedule: (run: () => void) => void;
  /** Whether the reader's gesture holds the scheduled changes back (`holdDuringGestures`). */
  readonly held?: (() => boolean) | undefined;
  /** Records the change on a transaction the binding applies. */
  readonly tag: (tr: Transaction, change: CollabChange) => void;
  /** The local steps since a document, as the plugin's state records them. */
  readonly tracked: (state: EditorState) => LocalSteps;
  /** Told once, as the binding stops, of a shared document the schema cannot read. */
  readonly onUnreadable: (error: unknown) => void;
  /**
   * The editor's changes the room has not echoed back yet, as a room provider keeps them. Without
   * it, the binding takes every change as taken, and repairs only what does not depend on the
   * room's order.
   */
  readonly unconfirmed?: (() => readonly Uint8Array[]) | undefined;
  /** Whether the reader may change content directly; true when the source cannot say. */
  readonly mayEdit?: (() => boolean) | undefined;
  /** The layout of the room's content; `ROOM_LAYOUT` when not given. */
  readonly layout?: RoomLayout | undefined;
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
  /**
   * Whether one of them decided a suggested split or join, whose copies the decision repair keeps
   * in one form (DOCE-SUGGESTIONS-2.10): they are not journaled as moves of the reader's.
   */
  readonly decidesSplit?: boolean | undefined;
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

// Sends the change between two documents to the shared document, under an origin, and records
// what it deleted and formatted in the journal; `steps`, when known to lead from one to the
// other, place inline changes where the editor made them (DOCE-COLLAB-4.12).
function sendChange(
  { doc, type, layout }: BindingSource,
  {
    from,
    to,
    by,
    journal,
    steps,
  }: {
    from: Node;
    to: Node;
    by: object;
    journal: MoveJournal | null;
    steps?: readonly Step[] | undefined;
  },
): void {
  if (to.eq(from)) return;
  const places = steps && { ranges: changedRanges(steps), a: -1, b: -1 };
  const change = diffNodes(from, to, { places, layout });
  const schema = to.type.schema;
  doc.transact((transaction) => {
    if ((layout ?? ROOM_LAYOUT) === 'flow')
      settleFlowsOnPath(schema, { type, node: schema.topNodeType }, change);
    type.applyDelta(change as never);
    journal?.record(transaction);
  }, by);
}

// Whether the room had not yet taken a unit of the reader's: the provider's record of what it has
// not echoed, read once a repair asks. Without it the room's order is unknown, so every unit
// counts as taken and only the repairs that do not depend on that order run.
function unconfirmedOf(source: BindingSource): (unit: SharedUnit) => boolean {
  const read = source.unconfirmed;
  if (!read) return () => false;
  let ids: Y.IdSet[] | null = null;
  return ({ item, offset }) => {
    ids ??= read().map((update) => Y.createContentIdsFromUpdate(update).inserts);
    return ids.some((each) => each.has(item.id.client, item.id.clock + offset));
  };
}

// Carries the reader's own changes over to text a change from elsewhere copied without them
// (DOCE-COLLAB-4.9), in a change of its own that the binding replays as it does any.
function repairMoves(
  source: BindingSource,
  input: {
    transaction: Y.Transaction;
    journal: MoveJournal;
    before: Node;
    after: Node;
    unconfirmed: (unit: SharedUnit) => boolean;
  },
  by: object,
): void {
  // Only a reader who may change content directly repairs other writers' content: a suggester's or
  // a commenter's repair would be refused by a room's guard and cut them off.
  const mayEdit = source.mayEdit?.() ?? true;
  const layout = source.layout ?? ROOM_LAYOUT;
  // The flowing layout keeps text where it was typed and moves none (DOCE-COLLAB-6.10).
  const edits: Edits =
    layout === 'flow'
      ? new Map()
      : findMoveRepairs({ ...input, root: source.type, client: source.doc.clientID, mayEdit });
  if (mayEdit) repairEmptyContainers({ ...input, schema: input.after.type.schema, layout }, edits);
  const ids = mayEdit ? repeatedIdRepairs(input.transaction, source.type, layout) : [];
  // Every reader repairs a stale restore, the same way: a guard reads the repair as no change.
  const restores = staleRestores(input.transaction);
  if (edits.size === 0 && ids.length === 0 && restores.length === 0) return;
  source.doc.transact((transaction) => {
    // First, as a format change moves no unit the other repairs count.
    repairRestores(restores);
    for (const [type, list] of edits) type.applyDelta(editsToDelta(list) as never);
    for (const { type, id } of ids) type.setAttr('dataId', id);
    input.journal.record(transaction);
  }, by);
}

// The repairs of the reader's moves (DOCE-COLLAB-4.9) and of empty containers (DOCE-COLLAB-4.10)
// after each change from elsewhere, with the journal of the reader's own changes they read. They
// run once the change is in, before Yjs drops deleted content: typing that arrives inside a block
// the reader's move deleted changes nothing an observer sees.
function watchMoves(source: BindingSource, synced: () => Node) {
  const journal = createMoveJournal(source.type);
  const by = {};
  const befores = new WeakMap<Y.Transaction, Node>();
  const repair = (transaction: Y.Transaction) => {
    // Only a change from elsewhere that the observer replayed: the editor's own sends, which
    // every origin being remote by default would count, and the repairs themselves are not.
    const before = befores.get(transaction);
    if (!before || transaction.origin === by) return;
    // Text typed inside the reader's own suggested deletion, in either layout (DOCE-COLLAB-4.15).
    withdrawInheritedAfter(transaction, { record: (repairing) => journal.record(repairing), by });
    const unconfirmed = unconfirmedOf(source);
    repairMoves(source, { transaction, journal, before, after: synced(), unconfirmed }, by);
  };
  source.doc.on('afterTransaction', repair);
  return {
    journal,
    /**
     * Notes the editor's document before a change from elsewhere is replayed, and records an undo
     * of the reader's own in the journal.
     */
    remember: (transaction: Y.Transaction, kind: CollabChangeKind) => {
      if (kind === 'remote') befores.set(transaction, synced());
      if (kind === 'undo') journal.record(transaction);
    },
    stop: () => source.doc.off('afterTransaction', repair),
  };
}

// What the editor takes from the shared document as it binds: the content it holds, or, when it is
// empty, the element ids its seed gave the editor's document; `null` when there is nothing to take.
function joinChange(
  view: EditorView,
  { doc, type, derivedOrigin, layout }: BindingSource,
): { kind: CollabChangeKind; replay: (tr: Transform) => void } | null {
  const held = readContent(view.state.schema, type, layout);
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
    writeContent(type, seeded.doc, layout);
  }, derivedOrigin);
  if (!seeded.docChanged) return null;
  const replay = (tr: Transform) => {
    for (const step of seeded.steps) tr.step(step);
  };
  return { kind: 'system', replay };
}

// Replays a change of the shared document as steps, with the runs of the restores it left stale as
// their repair leaves them (DOCE-COLLAB-4.14); throws on what the schema cannot read.
function replayEvent(schema: Schema, event: Y.YEvent<never>, source: BindingSource) {
  const { type: shared, layout } = source;
  const runs = restoreRuns(staleRestores(event.transaction), shared, layout);
  return (tr: Transform) => {
    replayChange({ tr, schema, at: -1, shared, layout }, event.deltaDeep as unknown as AnyDelta);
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
    isOwn: (origin: unknown) =>
      origin === source.origin || origin === source.derivedOrigin || sendingHistory,
    send(
      change: Parameters<typeof sendChange>[1],
      local: { state: EditorState; confirmed: Node },
    ): void {
      const direction =
        change.by === source.origin ? historyOf(local.state, local.confirmed) : null;
      const history = direction ? historySendOf(source.origin) : null;
      if (!history || !direction) return sendChange(source, change);
      sendingHistory = true;
      try {
        history(direction, (by) => sendChange(source, { ...change, by }));
      } finally {
        sendingHistory = false;
      }
    },
  };
}

/**
 * Binds a view to the shared document: the shared content wins, and an empty one takes the view's.
 * Throws on a shared document the schema cannot read.
 */
export function bindView(view: EditorView, source: BindingSource): Binding {
  const { type, origin, derivedOrigin } = source;
  let confirmed = view.state.doc;
  let synced = confirmed;
  let waiting: Waiting | null = null;
  let scheduled = false;
  let flushing = false;
  let destroyed = false;
  const sender = createSender(source);
  const moves = watchMoves(source, () => synced);

  // Sends under the origin of the local changes unless told another; `steps`, when known, lead
  // from what was sent last to `next`.
  const send = (
    next: Node,
    { by = originOfLocal(source, view.state, confirmed), steps }: SendOptions = {},
  ) => {
    const journal = source.tracked(view.state).decidesSplit ? null : moves.journal;
    sender.send({ from: synced, to: next, by, journal, steps }, { state: view.state, confirmed });
    confirmed = next;
    synced = next;
  };

  const ownSteps = () => stepsSince(source, view.state, confirmed);

  const wait = (kind: CollabChangeKind, from: unknown, replay: (tr: Transform) => void) => {
    waiting = addWaiting(waiting, synced, { kind, from, replay });
    synced = waiting.tr.doc;
  };

  const flush = () => {
    scheduled = false;
    if (!waiting || destroyed) return;
    if (flushing) return later();
    const brought = waiting;
    waiting = null;
    const dispatch = (tr: Transaction) => dispatchFlagged(view, tr, (on) => void (flushing = on));
    const flow = (source.layout ?? ROOM_LAYOUT) === 'flow';
    const options = { confirmed, brought, dispatch, flow };
    const { by, local, own, steps } = bringWaiting(view, source, options);
    // The reader's own steps go out under the origin the undo manager tracks, then the review-only
    // steps queued with them under the derived one (DOCE-COMMENTS-2.42).
    if (local && own) send(own.doc, { by: origin, steps: own.steps });
    send(view.state.doc, { by: local && !own ? by : derivedOrigin, steps });
  };

  // A scheduled flush waits while the reader's gesture holds it: the gesture's end flushes.
  const later = () => {
    if (scheduled) return;
    scheduled = true;
    source.schedule(() => (source.held?.() ? undefined : flush()));
  };

  const observer = (event: Y.YEvent<never>, transaction: Y.Transaction) => {
    const from = transaction.origin;
    if (sender.isOwn(from)) return;
    const kind = kindOf(from, source);
    moves.remember(transaction, kind);
    try {
      wait(kind, from, replayEvent(view.state.schema, event, source));
    } catch (error) {
      // The shared document holds what the schema cannot read, such as a block of a newer schema:
      // the editor no longer shows what it holds, so nothing more is taken from it or sent to it,
      // where the editor's changes would land in the wrong places.
      destroyed = true;
      type.unobserveDeep(observer as never);
      moves.stop();
      return source.onUnreadable(error);
    }
    (kind === 'undo' ? flush : later)();
  };

  const joined = joinChange(view, source);
  if (joined) wait(joined.kind, null, joined.replay);
  if (joined) later();
  type.observeDeep(observer as never);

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
      if (sending && !waiting && !flushing && view.state.doc !== confirmed)
        send(view.state.doc, { steps: ownSteps() });
      destroyed = true;
      type.unobserveDeep(observer as never);
      moves.stop();
    },
  };
}

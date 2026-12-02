// One editor view bound to a shared document's content type. Local changes go to the shared
// document as one delta each time the view updates. Changes from the shared document are replayed
// as steps at once, but reach the editor together in one transaction when the scheduler runs, so a
// burst of updates renders once; local changes made in between are moved after them. Changes
// from the binding's own undo manager reach the editor at once.

import * as Y from '@y/y';
import type { Node, Schema } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { type Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { assignElementIds } from '../engine/element-ids.js';
import { markRemote, markSystemChange, ROOM_HISTORY_META } from '../engine/transaction-kind.js';
import { type AnyDelta, readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { repeatedIdRepairs } from './id-repair.js';
import { editsToDelta } from './move-edits.js';
import { createMoveJournal, type MoveJournal } from './move-journal.js';
import { findMoveRepairs } from './move-repair.js';
import { freshRepeatedIds, rebasedPart, rebaseSteps } from './rebase.js';
import { replayChange } from './replay.js';
import { repairEmptyContainers } from './shape-repair.js';
import type { SharedUnit } from './shared-units.js';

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

interface Waiting {
  /** The shared document's changes since `confirmed`, as steps. */
  readonly tr: Transform;
  readonly origins: unknown[];
  kind: CollabChangeKind;
}

// Adds a change from the shared document to those waiting for the editor, replayed after them.
function addWaiting(
  waiting: Waiting | null,
  synced: Node,
  change: { kind: CollabChangeKind; from: unknown; replay: (tr: Transform) => void },
): Waiting {
  const next = waiting ?? { tr: new Transform(synced), origins: [], kind: change.kind };
  next.kind = strongest(next.kind, change.kind);
  next.origins.push(change.from);
  change.replay(next.tr);
  return next;
}

const strongest = (a: CollabChangeKind, b: CollabChangeKind): CollabChangeKind =>
  a === 'remote' || b === 'remote'
    ? 'remote'
    : a === 'system' || b === 'system'
      ? 'system'
      : 'undo';

// The editor's transaction that brings what waits: steps on the document both sides agreed on,
// with the local steps since then moved after them; the document shared when they do not apply.
function bring(
  state: EditorState,
  waiting: Waiting,
  binding: { confirmed: Node; source: BindingSource },
) {
  const tr = state.tr;
  const shared = waiting.tr.steps;
  if (state.doc === binding.confirmed) {
    for (const step of shared) tr.step(step);
    if (waiting.kind === 'undo') freshRepeatedIds(tr, state.doc);
    return { tr, local: false };
  }
  const tracked = binding.source.tracked(state);
  const rebased =
    tracked.base === binding.confirmed
      ? rebaseSteps(tr, { base: binding.confirmed, local: tracked.steps, shared })
      : null;
  if (rebased) {
    freshRepeatedIds(tr, waiting.kind === 'undo' ? state.doc : waiting.tr.doc);
    return { tr: tr.setSelection(state.selection.map(tr.doc, rebased)), local: true };
  }
  const replaced = state.tr.replaceWith(0, state.doc.content.size, waiting.tr.doc.content);
  for (const [key, value] of Object.entries(waiting.tr.doc.attrs))
    replaced.setDocAttribute(key, value);
  return { tr: replaced, local: false };
}

// Sends the change between two documents to the shared document, under an origin, and records
// what it deleted and formatted in the journal.
function sendChange(
  { doc, type }: BindingSource,
  { from, to, by, journal }: { from: Node; to: Node; by: object; journal: MoveJournal | null },
): void {
  if (to.eq(from)) return;
  const change = diffNodes(from, to);
  doc.transact((transaction) => {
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
  const root = source.type;
  const edits = findMoveRepairs({ ...input, root, client: source.doc.clientID, mayEdit });
  if (mayEdit) repairEmptyContainers({ ...input, schema: input.after.type.schema }, edits);
  const ids = mayEdit ? repeatedIdRepairs(input.transaction, source.type) : [];
  if (edits.size === 0 && ids.length === 0) return;
  source.doc.transact((transaction) => {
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

// The kind of change a Yjs transaction origin makes.
function kindOf(from: unknown, source: BindingSource): CollabChangeKind {
  if (from instanceof Y.UndoManager) return 'undo';
  return source.isRemoteOrigin(from) ? 'remote' : 'system';
}

// Marks a transaction that brings changes from the shared document as their kind, out of the
// history.
function markChange(tr: Transaction, { kind, origins }: Waiting, source: BindingSource): void {
  source.tag(tr.setMeta('addToHistory', false), { kind, origins });
  if (kind === 'remote') markRemote(tr);
  if (kind === 'system') markSystemChange(tr);
  if (kind === 'undo') tr.setMeta(ROOM_HISTORY_META, true);
}

// What the editor takes from the shared document as it binds: the content it holds, or, when it is
// empty, the element ids its seed gave the editor's document; `null` when there is nothing to take.
function joinChange(
  view: EditorView,
  { doc, type, derivedOrigin }: BindingSource,
): { kind: CollabChangeKind; replay: (tr: Transform) => void } | null {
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

// Replays a change of the shared document as steps; throws on what the schema cannot read.
const replayEvent = (schema: Schema, event: Y.YEvent<never>, shared: Y.Type) => (tr: Transform) => {
  replayChange({ tr, schema, at: -1, shared }, event.deltaDeep as unknown as AnyDelta);
};

// The origin the local changes go out under as the shared document's waiting changes are brought
// in, and, when review-only steps are queued with the reader's own, the shared document with only
// the own steps rebased after its changes, to go out first; else null, and all go out as one.
function localSends(
  source: BindingSource,
  state: EditorState,
  { confirmed, waiting }: { confirmed: Node; waiting: Waiting },
): { by: object; own: Node | null } {
  const by = originOfLocal(source, state, confirmed);
  const tracked = source.tracked(state);
  if (by !== source.origin || tracked.base !== confirmed || !tracked.review.some(Boolean))
    return { by, own: null };
  const local = { base: confirmed, local: tracked.steps, shared: waiting.tr.steps };
  return { by, own: rebasedPart(local, (index) => !tracked.review[index]) };
}

// The origin of the local changes since the shared document last agreed, `confirmed`: the one the
// undo manager tracks when one is the editor's own, or when the plugin did not record them.
function originOfLocal(source: BindingSource, state: EditorState, confirmed: Node): object {
  const tracked = source.tracked(state);
  return tracked.base === confirmed && !tracked.own ? source.derivedOrigin : source.origin;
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
  const moves = watchMoves(source, () => synced);

  // Sends under the origin of the local changes unless told another.
  const send = (next: Node, by = originOfLocal(source, view.state, confirmed)) => {
    const journal = source.tracked(view.state).decidesSplit ? null : moves.journal;
    sendChange(source, { from: synced, to: next, by, journal });
    confirmed = next;
    synced = next;
  };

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
    const { by, own } = localSends(source, view.state, { confirmed, waiting: brought });
    const { tr, local } = bring(view.state, brought, { confirmed, source });
    markChange(tr, brought, source);
    flushing = true;
    try {
      view.dispatch(tr);
    } finally {
      flushing = false;
    }
    // The reader's own steps go out under the origin the undo manager tracks, then the review-only
    // steps queued with them under the derived one (DOCE-COMMENTS-2.42).
    if (local && own) send(own, origin);
    send(view.state.doc, local && !own ? by : derivedOrigin);
  };

  // A scheduled flush waits while the reader's gesture holds it: the gesture's end flushes.
  const later = () => {
    if (scheduled) return;
    scheduled = true;
    source.schedule(() => (source.held?.() ? undefined : flush()));
  };

  const observer = (event: Y.YEvent<never>, transaction: Y.Transaction) => {
    const from = transaction.origin;
    if (from === origin || from === derivedOrigin) return;
    const kind = kindOf(from, source);
    moves.remember(transaction, kind);
    try {
      wait(kind, from, replayEvent(view.state.schema, event, type));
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
      if (view.state.doc !== confirmed) send(view.state.doc);
    },
    flush,
    destroy(sending = true) {
      if (destroyed) return;
      if (sending && !waiting && !flushing && view.state.doc !== confirmed) send(view.state.doc);
      destroyed = true;
      type.unobserveDeep(observer as never);
      moves.stop();
    },
  };
}

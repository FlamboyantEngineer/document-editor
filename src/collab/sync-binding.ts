// One editor view bound to a shared document's content type. Local changes go to the shared
// document as one delta each time the view updates. Changes from the shared document are replayed
// as steps at once, but reach the editor together in one transaction when the scheduler runs, so a
// burst of updates renders once; local changes made in between are moved after them. Changes
// from the binding's own undo manager reach the editor at once.

import type { Doc, Transaction as YTransaction, Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { type Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import type { HistoryDirection } from '../engine/edit-lock.js';
import { assignElementIds } from '../engine/element-ids.js';
import { placementOf } from '../engine/placement.js';
import type { RoomOrigin } from '../host/session-adapters.js';
import { requireDefined } from '../utils/value-guards.js';
import { writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { applyDocumentChange } from './flow-settle.js';
import { historySendOf } from './history-sends.js';
import { planOf } from './placement-plan.js';
import { declinedMoves } from './placement-positions.js';
import { placementConflict } from './placement-write.js';
import { replayChange, rereadTables } from './replay.js';
import { keepRoomReading } from './room-reading.js';
import { changedRanges } from './step-ranges.js';
import { addWaiting, bringWaiting, originOfLocal, stepsSince, type Waiting } from './sync-bring.js';
import { watchChanges } from './sync-observer.js';
import { between, rebaseSend } from './sync-send-rebase.js';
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
  source: BindingSource,
  {
    from,
    to,
    by,
    steps,
    applied,
  }: {
    from: Node;
    to: Node;
    by: WeakKey;
    steps?: readonly Step[] | undefined;
    applied: (transaction?: YTransaction) => void;
  },
): void {
  const { doc, type } = source;
  if (to.eq(from)) return applied();
  const places = steps && { ranges: changedRanges(steps), a: -1, b: -1 };
  const move = steps?.map(placementOf).find((m) => m !== undefined);
  const change = diffNodes(from, to, {
    move,
    places,
    tables: tablesOf(type),
    shared: type,
    mayMove: source.mayEdit?.() ?? true,
  });
  doc.transact((transaction) => {
    applyDocumentChange(type, to.type.schema, change);
    // Observers can deliver another writer's update during this send. It follows this change.
    applied(transaction);
  }, by);
}

// The steps that take a refused change back, from the document it led to: its own steps inverted
// when they lead there, else the steps between the two documents; never a replacement of the whole
// document, which a later change mapped over it would repeat (DOCE-COLLAB-4.9).
function takeBack({
  from,
  to,
  steps,
}: {
  from: Node;
  to: Node;
  steps?: readonly Step[] | undefined;
}) {
  const forward = new Transform(from);
  for (const step of steps ?? []) if (forward.maybeStep(step).failed) break;
  if (!steps || forward.steps.length !== steps.length || !forward.doc.eq(to))
    return between(to, from).steps;
  const back: Step[] = [];
  for (const [index, step] of forward.steps.entries())
    back.unshift(step.invert(requireDefined(forward.docs[index], 'step document')));
  const undone = new Transform(to);
  for (const step of back) if (undone.maybeStep(step).failed) return between(to, from).steps;
  return undone.doc.eq(from) ? back : between(to, from).steps;
}

// What the editor takes from the shared document as it binds: the content it holds, or, when it is
// empty, the element ids its seed gave the editor's document; `null` when there is nothing to take.
function joinChange(
  view: EditorView,
  { doc, type, derivedOrigin }: BindingSource,
): { kind: RoomSyncChangeKind; replay: (tr: Transform) => void } | null {
  const held = keepRoomReading(type, view.state.schema, replayChange);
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

// Sends changes to the shared document: the undo plugin's own undo or redo, the local changes since
// `confirmed` when all of the editor's own are one, as the undo manager's (DOCE-COLLAB-6.11), which
// the binding then does not take back as a change of the shared document.
function createSender(source: BindingSource) {
  const sentHistory = new WeakSet<YTransaction>();
  const historyOf = (state: EditorState, confirmed: Node) => {
    const tracked = source.tracked(state);
    return tracked.base === confirmed ? (tracked.history ?? null) : null;
  };
  return {
    /** Whether a change of the shared document is one this binding is sending or has sent. */
    isOwn: (origin: RoomOrigin, transaction: YTransaction) =>
      origin === source.origin || origin === source.derivedOrigin || sentHistory.has(transaction),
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
      try {
        if (!history || !direction) sendChange(source, change);
        else
          history(direction, (by) =>
            sendChange(source, {
              ...change,
              by,
              applied: (transaction) => {
                if (transaction) sentHistory.add(transaction);
                change.applied();
              },
            }),
          );
      } catch (error) {
        if (!(error instanceof Error) || error.cause !== placementConflict) throw error;
        // No shared write happened. Take the change back with its own steps inverted, in the
        // normal scheduled replay so the host sees the same notice as a merge refusal: a change
        // the writer makes before that replay is moved after them, and keeps its own steps.
        change.applied();
        const back = takeBack(change);
        return (tr) => {
          for (const step of back) tr.step(step);
          declinedMoves.add(tr);
        };
      }
      if (planOf(source.type)) return null;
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
  let confirmed = view.state.doc;
  let synced = confirmed;
  let waiting: Waiting | null = null;
  let scheduled = false;
  let flushing = false;
  let phase: 'bound' | 'closing' | 'stopped' = 'bound';
  const sender = createSender(source);

  // Sends under the origin of the local changes unless told another; `steps`, when known, lead
  // from what was sent last to `next`, unless a table was read again since (DOCE-TABLES-1.8).
  const send = (
    next: Node,
    { by = originOfLocal(source, view.state, confirmed), steps }: SendOptions = {},
  ) => {
    // Dispatching a replay can replace the room binding before the replay finishes.
    if (phase === 'stopped' || source.doc.isDestroyed) return;
    const rebased = waiting && rebaseSend(next, steps, waiting);
    const to = rebased?.to ?? next;
    const change = { from: synced, to, by, steps: rebased ? rebased.steps : steps };
    const applied = () => {
      [confirmed, synced] = [next, to];
      waiting = rebased?.waiting ?? null;
    };
    const reread = sender.send({ ...change, applied }, { state: view.state, confirmed });
    if (phase !== 'bound' || !reread) return;
    wait('system', null, reread);
    later();
  };

  const ownSteps = () => stepsSince(source, view.state, confirmed);

  const wait = (kind: RoomSyncChangeKind, from: RoomOrigin, replay: (tr: Transform) => void) => {
    waiting = addWaiting(waiting, synced, { kind, from, replay });
    synced = waiting.tr.doc;
  };

  const flush = (closing = false) => {
    if (flushing || !waiting || (phase !== 'bound' && !closing)) return;
    scheduled = false;
    const brought = waiting;
    waiting = null;
    const dispatch = closing ? undefined : (tr: Transaction) => view.dispatch(tr);
    flushing = true;
    try {
      sendWaiting(view, source, { confirmed, brought, send, dispatch });
    } finally {
      flushing = false;
      if (waiting && phase === 'bound') later();
    }
  };

  // A scheduled flush waits while the reader's gesture holds it: the gesture's end flushes.
  const later = () => {
    if (scheduled || flushing) return;
    scheduled = true;
    source.schedule(() => (source.held?.() ? undefined : flush()));
  };

  const joined = joinChange(view, source);
  if (joined) wait(joined.kind, null, joined.replay);
  if (joined) later();
  const stop = watchChanges(source, view.state.schema, {
    isOwn: sender.isOwn,
    wait,
    ready: (kind) => (kind === 'undo' ? flush : later)(),
    unreadable: (error) => {
      phase = 'stopped';
      source.onUnreadable(error);
    },
  });
  return {
    get confirmed() {
      return confirmed;
    },
    update() {
      if (flushing || phase !== 'bound' || waiting) return;
      if (view.state.doc !== confirmed) send(view.state.doc, { steps: ownSteps() });
    },
    flush,
    destroy(sending = true) {
      if (phase !== 'bound') return;
      phase = sending ? 'closing' : 'stopped';
      stop();
      if (source.doc.isDestroyed || !sending || flushing || view.state.doc === confirmed) return;
      if (waiting) flush(true);
      else send(view.state.doc, { steps: ownSteps() });
    },
  };
}

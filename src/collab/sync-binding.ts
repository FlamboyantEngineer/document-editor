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
import { markChangeNotMerged } from '../engine/suggestion-refusal.js';
import { markRemote, markSystemChange, ROOM_HISTORY_META } from '../engine/transaction-kind.js';
import { type AnyDelta, readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { rebasedPart, rebaseSteps } from './rebase.js';
import { replayChange } from './replay.js';
import { changedRanges } from './step-ranges.js';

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

interface Waiting {
  /** The shared document's changes since `confirmed`, as steps. */
  readonly tr: Transform;
  readonly origins: unknown[];
  kind: CollabChangeKind;
}

const strongest = (a: CollabChangeKind, b: CollabChangeKind): CollabChangeKind =>
  a === 'remote' || b === 'remote'
    ? 'remote'
    : a === 'system' || b === 'system'
      ? 'system'
      : 'undo';

// The editor's transaction that brings what waits: steps on the document both sides agreed on,
// with the local steps since then moved after them, as `rebased` from the shared document; the
// document shared when they do not apply. `lost` tells of local steps that could not be kept.
function bring(
  state: EditorState,
  waiting: Waiting,
  binding: { confirmed: Node; source: BindingSource },
) {
  const tr = state.tr;
  const shared = waiting.tr.steps;
  if (state.doc === binding.confirmed) {
    for (const step of shared) tr.step(step);
    return { tr, local: false, rebased: [], lost: false };
  }
  const tracked = binding.source.tracked(state);
  const rebased =
    tracked.base === binding.confirmed
      ? rebaseSteps(tr, { base: binding.confirmed, local: tracked.steps, shared })
      : null;
  if (rebased) {
    tr.setSelection(state.selection.map(tr.doc, rebased.mapping));
    return { tr, local: true, rebased: rebased.steps, lost: rebased.lost };
  }
  const replaced = state.tr.replaceWith(0, state.doc.content.size, waiting.tr.doc.content);
  for (const [key, value] of Object.entries(waiting.tr.doc.attrs))
    replaced.setDocAttribute(key, value);
  return { tr: replaced, local: false, rebased: [], lost: true };
}

// Sends the change between two documents to the shared document, under an origin; `steps`, when
// known to lead from one to the other, place inline changes where the editor made them.
function sendChange(
  { doc, type }: BindingSource,
  {
    from,
    to,
    by,
    steps,
  }: { from: Node; to: Node; by: object; steps?: readonly Step[] | undefined },
): void {
  if (to.eq(from)) return;
  const places = steps && { ranges: changedRanges(steps), a: -1, b: -1 };
  const change = diffNodes(from, to, places);
  doc.transact(() => {
    type.applyDelta(change as never);
  }, by);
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
): { by: object; own: { doc: Node; steps: readonly Step[] } | null } {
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

// The local steps since the shared document last agreed, `confirmed`, when the plugin recorded
// them all.
function stepsSince(source: BindingSource, state: EditorState, confirmed: Node) {
  const tracked = source.tracked(state);
  return tracked.base === confirmed ? tracked.steps : undefined;
}

// Brings what waits into the view, and gives what goes out after it: the origin of the local
// changes, whether there were any, the own steps to send first when review-only steps wait with
// them, and the steps from the shared document to the view's document when they are known: the
// local steps rebased, then what the editor's plugins appended.
function bringWaiting(
  view: EditorView,
  source: BindingSource,
  {
    confirmed,
    brought,
    dispatch,
  }: { confirmed: Node; brought: Waiting; dispatch: (tr: Transaction) => void },
) {
  const { by, own } = localSends(source, view.state, { confirmed, waiting: brought });
  const before =
    view.state.doc === confirmed ? 0 : (stepsSince(source, view.state, confirmed)?.length ?? null);
  const { tr, local, rebased, lost } = bring(view.state, brought, { confirmed, source });
  markChange(tr, brought, source);
  if (lost) markChangeNotMerged(tr);
  dispatch(tr);
  const appended =
    before === null
      ? undefined
      : stepsSince(source, view.state, confirmed)?.slice(before + tr.steps.length);
  return { by, local, own, steps: !own && appended ? [...rebased, ...appended] : undefined };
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

  // Sends under the origin of the local changes unless told another; `steps`, when known, lead
  // from what was sent last to `next`.
  const send = (
    next: Node,
    { by = originOfLocal(source, view.state, confirmed), steps }: SendOptions = {},
  ) => {
    sendChange(source, { from: synced, to: next, by, steps });
    confirmed = next;
    synced = next;
  };

  const ownSteps = () => stepsSince(source, view.state, confirmed);

  const wait = (kind: CollabChangeKind, from: unknown, replay: (tr: Transform) => void) => {
    waiting ??= { tr: new Transform(synced), origins: [], kind };
    waiting.kind = strongest(waiting.kind, kind);
    waiting.origins.push(from);
    replay(waiting.tr);
    synced = waiting.tr.doc;
  };

  const flush = () => {
    scheduled = false;
    if (!waiting || destroyed) return;
    if (flushing) return later();
    const brought = waiting;
    waiting = null;
    const flag = (on: boolean) => void (flushing = on);
    const dispatch = (tr: Transaction) => dispatchFlagged(view, tr, flag);
    const { by, local, own, steps } = bringWaiting(view, source, { confirmed, brought, dispatch });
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
    if (from === origin || from === derivedOrigin) return;
    const kind = kindOf(from, source);
    try {
      wait(kind, from, replayEvent(view.state.schema, event, type));
    } catch (error) {
      // The shared document holds what the schema cannot read, such as a block of a newer schema:
      // the editor no longer shows what it holds, so nothing more is taken from it or sent to it,
      // where the editor's changes would land in the wrong places.
      destroyed = true;
      type.unobserveDeep(observer as never);
      return source.onUnreadable(error);
    }
    if (kind === 'undo') flush();
    else later();
  };

  const joined = joinChange(view, source);
  if (joined) {
    wait(joined.kind, null, joined.replay);
    later();
  }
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
    },
  };
}

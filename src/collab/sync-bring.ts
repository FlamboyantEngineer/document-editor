// What waits in the shared document for the editor, and how the binding brings it in: the shared
// document's changes as steps, with the editor's local steps since the two last agreed moved after
// them (DOCE-COLLAB-4.13), and what goes out to the shared document after.

import { UndoManager } from '@y/y';
import type { Node } from 'prosemirror-model';
import { type EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { type Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { markChangeNotMerged } from '../engine/suggestion-refusal.js';
import { markRemote, markSystemChange, ROOM_HISTORY_META } from '../engine/transaction-kind.js';
import type { RoomOrigin } from '../host/session-adapters.js';
import { transactionMeta } from '../utils/transaction-meta.js';
import { declinedMoves, followMove, movedContent } from './placement-positions.js';
import { rebaseTextOverMove } from './placement-rebase.js';
import { freshRepeatedIds, rebasedPart, rebaseSteps } from './rebase.js';
import type { BindingSource, RoomSyncChangeKind } from './sync-binding.js';

/** Changes of the shared document the editor has not taken yet. */
export interface Waiting {
  /** The shared document's changes since `confirmed`, as steps. */
  readonly tr: Transform;
  readonly origins: RoomOrigin[];
  /** Whether a local part of an in-progress send could not be rebased after these changes. */
  readonly lost?: boolean;
  kind: RoomSyncChangeKind;
}

// Adds a change from the shared document to those waiting for the editor, replayed after them.
export function addWaiting(
  waiting: Waiting | null,
  synced: Node,
  change: { kind: RoomSyncChangeKind; from: RoomOrigin; replay: (tr: Transform) => void },
): Waiting {
  const next = waiting ?? { tr: new Transform(synced), origins: [], kind: change.kind };
  next.kind = strongest(next.kind, change.kind);
  next.origins.push(change.from);
  change.replay(next.tr);
  return next;
}

/**
 * How a transaction that brings the shared document's changes moved the local steps after them
 * (`readCollabRebase`): its first `undone` steps undo the local steps since the document both sides
 * held, the next `shared` steps are the shared document's, the next `again` are the local steps
 * applied again, and any after give repeated ids fresh ones.
 */
interface CollabRebase {
  readonly undone: number;
  readonly shared: number;
  readonly again: number;
}

const rebaseMeta = transactionMeta<CollabRebase>('collab-rebase');

/** How a transaction from the shared document moved the local steps after its changes, if it did. */
export const readCollabRebase = (tr: Transaction): CollabRebase | null =>
  rebaseMeta.get(tr) ?? null;

const strongest = (a: RoomSyncChangeKind, b: RoomSyncChangeKind): RoomSyncChangeKind =>
  a === 'remote' || b === 'remote'
    ? 'remote'
    : a === 'system' || b === 'system'
      ? 'system'
      : 'undo';

// The editor's transaction that brings what waits: steps on the document both sides agreed on,
// with the local steps since then moved after them, and `rebased`, the steps from the shared
// document to the result (the local steps applied again and any fresh ids); the document shared
// when they do not apply. `lost` tells of local steps that could not be kept.
function bring(
  state: EditorState,
  waiting: Waiting,
  binding: { confirmed: Node; source: BindingSource },
): Brought {
  if (state.doc === binding.confirmed) return bringOnto(state, waiting);
  return bringRebased(state, waiting, binding) ?? sharedInstead(state, waiting);
}

interface Brought {
  readonly tr: Transaction;
  readonly local: boolean;
  readonly rebased: readonly Step[];
  readonly lost: boolean;
}

// What waits, applied onto an editor document with no local steps since the shared one.
function bringOnto(state: EditorState, waiting: Waiting): Brought {
  const tr = state.tr;
  const shared = waiting.tr.steps;
  for (const step of shared) tr.step(step);
  if (state.selection instanceof TextSelection && movedContent.has(waiting.tr))
    followMove(tr, state.selection);
  if (waiting.kind === 'undo') freshRepeatedIds(tr, state.doc);
  return { tr, local: false, rebased: tr.steps.slice(shared.length), lost: false };
}

// What waits, with the local steps since the shared document moved after it; null when they do not
// apply.
function bringRebased(
  state: EditorState,
  waiting: Waiting,
  binding: { confirmed: Node; source: BindingSource },
): Brought | null {
  const tr = state.tr;
  const shared = waiting.tr.steps;
  const tracked = binding.source.tracked(state);
  if (tracked.base !== binding.confirmed) return null;
  const local = { base: binding.confirmed, local: tracked.steps, shared };
  // Another writer's move rewrites the blocks it moves: edits in them follow them by their ids.
  const overMove = movedContent.has(waiting.tr) ? rebaseTextOverMove(tr.doc, local) : null;
  for (const step of overMove?.tr.steps ?? []) tr.step(step);
  const rebased = overMove?.rebased ?? rebaseSteps(tr, local);
  if (!rebased) return null;
  const count = tr.steps.length;
  const rebase = {
    undone: tracked.steps.length,
    shared: shared.length,
    again: rebased.steps.length,
  };
  rebaseMeta.set(tr, rebase);
  freshRepeatedIds(tr, waiting.kind === 'undo' ? state.doc : waiting.tr.doc);
  tr.setSelection(state.selection.map(tr.doc, rebased.mapping));
  if (overMove && state.selection instanceof TextSelection) followMove(tr, state.selection);
  const steps = [...rebased.steps, ...tr.steps.slice(count)];
  return { tr, local: true, rebased: steps, lost: rebased.lost };
}

// The shared document in place of the editor's, when the local steps cannot be moved after it.
function sharedInstead(state: EditorState, waiting: Waiting): Brought {
  const replaced = state.tr.replaceWith(0, state.doc.content.size, waiting.tr.doc.content);
  for (const [key, value] of Object.entries(waiting.tr.doc.attrs))
    replaced.setDocAttribute(key, value);
  return { tr: replaced, local: false, rebased: [], lost: true };
}

// The kind of change a Yjs transaction origin makes.
export function kindOf(from: RoomOrigin, source: BindingSource): RoomSyncChangeKind {
  if (from instanceof UndoManager && from.trackedOrigins.has(source.origin)) return 'undo';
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

// The origin the local changes go out under as the shared document's waiting changes are brought
// in, and, when review-only steps are queued with the reader's own, the shared document with only
// the own steps rebased after its changes, to go out first; else null, and all go out as one.
function localSends(
  source: BindingSource,
  state: EditorState,
  { confirmed, waiting }: { confirmed: Node; waiting: Waiting },
) {
  const by = originOfLocal(source, state, confirmed);
  const tracked = source.tracked(state);
  if (by !== source.origin || tracked.base !== confirmed || !tracked.review.some(Boolean))
    return { by, own: null };
  const local = { base: confirmed, local: tracked.steps, shared: waiting.tr.steps };
  return { by, own: rebasedPart(local, (index) => !tracked.review[index]) };
}

// The origin of the local changes since the shared document last agreed, `confirmed`: the one the
// undo manager tracks when one is the editor's own, or when the plugin did not record them.
export function originOfLocal(source: BindingSource, state: EditorState, confirmed: Node): object {
  const tracked = source.tracked(state);
  return tracked.base === confirmed && !tracked.own ? source.derivedOrigin : source.origin;
}

// The local steps since the shared document last agreed, `confirmed`, when the plugin recorded
// them all.
export function stepsSince(source: BindingSource, state: EditorState, confirmed: Node) {
  const tracked = source.tracked(state);
  return tracked.base === confirmed ? tracked.steps : undefined;
}

// Rebases the local edits after what waits. A live view takes the result and may append more
// steps to send. A closing view sends the rebased edits without dispatching a transaction.
export function bringWaiting(
  view: EditorView,
  source: BindingSource,
  {
    confirmed,
    brought,
    dispatch,
  }: { confirmed: Node; brought: Waiting; dispatch?: ((tr: Transaction) => void) | undefined },
) {
  const { state } = view;
  const { by, own } = localSends(source, state, { confirmed, waiting: brought });
  const { tr, local, rebased, lost } = bring(state, brought, { confirmed, source });
  if (!dispatch) return { by, local, own, doc: tr.doc, steps: own ? undefined : rebased };
  const before =
    state.doc === confirmed ? 0 : (stepsSince(source, state, confirmed)?.length ?? null);
  markChange(tr, brought, source);
  if (lost || brought.lost) markChangeNotMerged(tr);
  else if (declinedMoves.has(brought.tr)) markChangeNotMerged(tr, 'unplaced');
  dispatch(tr);
  const appended =
    before === null
      ? undefined
      : stepsSince(source, view.state, confirmed)?.slice(before + tr.steps.length);
  const steps = !own && appended ? [...rebased, ...appended] : undefined;
  return { by, local, own, doc: view.state.doc, steps };
}

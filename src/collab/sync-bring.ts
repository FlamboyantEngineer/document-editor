// What waits in the shared document for the editor, and how the binding brings it in: the shared
// document's changes as steps, with the editor's local steps since the two last agreed moved after
// them (DOCE-COLLAB-4.13), and what goes out to the shared document after.

import * as Y from '@y/y';
import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { type Step, Transform } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { markChangeNotMerged } from '../engine/suggestion-refusal.js';
import { markRemote, markSystemChange, ROOM_HISTORY_META } from '../engine/transaction-kind.js';
import { freshRepeatedIds, rebasedPart, rebaseSteps } from './rebase.js';
import type { BindingSource, CollabChangeKind } from './sync-binding.js';

/** Changes of the shared document the editor has not taken yet. */
export interface Waiting {
  /** The shared document's changes since `confirmed`, as steps. */
  readonly tr: Transform;
  readonly origins: unknown[];
  kind: CollabChangeKind;
}

// Adds a change from the shared document to those waiting for the editor, replayed after them.
export function addWaiting(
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

const REBASE_META = 'collab-rebase';

/** How a transaction from the shared document moved the local steps after its changes, if it did. */
export const readCollabRebase = (tr: Transaction): CollabRebase | null =>
  (tr.getMeta(REBASE_META) as CollabRebase | undefined) ?? null;

const strongest = (a: CollabChangeKind, b: CollabChangeKind): CollabChangeKind =>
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
  binding: { confirmed: Node; source: BindingSource; flow: boolean },
) {
  const tr = state.tr;
  const shared = waiting.tr.steps;
  if (state.doc === binding.confirmed) {
    for (const step of shared) tr.step(step);
    if (waiting.kind === 'undo') freshRepeatedIds(tr, state.doc);
    return { tr, local: false, rebased: tr.steps.slice(shared.length), lost: false };
  }
  const tracked = binding.source.tracked(state);
  const rebased =
    tracked.base === binding.confirmed
      ? rebaseSteps(tr, {
          base: binding.confirmed,
          local: tracked.steps,
          shared,
          flow: binding.flow,
        })
      : null;
  if (rebased) {
    const count = tr.steps.length;
    const rebase = {
      undone: tracked.steps.length,
      shared: shared.length,
      again: rebased.steps.length,
    };
    tr.setMeta(REBASE_META, rebase satisfies CollabRebase);
    freshRepeatedIds(tr, waiting.kind === 'undo' ? state.doc : waiting.tr.doc);
    tr.setSelection(state.selection.map(tr.doc, rebased.mapping));
    const steps = [...rebased.steps, ...tr.steps.slice(count)];
    return { tr, local: true, rebased: steps, lost: rebased.lost };
  }
  const replaced = state.tr.replaceWith(0, state.doc.content.size, waiting.tr.doc.content);
  for (const [key, value] of Object.entries(waiting.tr.doc.attrs))
    replaced.setDocAttribute(key, value);
  return { tr: replaced, local: false, rebased: [], lost: true };
}

// The kind of change a Yjs transaction origin makes.
export function kindOf(from: unknown, source: BindingSource): CollabChangeKind {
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

// Brings what waits into the view, and gives what goes out after it: the origin of the local
// changes, whether there were any, the own steps to send first when review-only steps wait with
// them, and the steps from the shared document to the view's document when they are known: the
// local steps rebased, then what the editor's plugins appended.
export function bringWaiting(
  view: EditorView,
  source: BindingSource,
  {
    confirmed,
    brought,
    dispatch,
    flow,
  }: { confirmed: Node; brought: Waiting; dispatch: (tr: Transaction) => void; flow: boolean },
) {
  const { by, own } = localSends(source, view.state, { confirmed, waiting: brought });
  const before =
    view.state.doc === confirmed ? 0 : (stepsSince(source, view.state, confirmed)?.length ?? null);
  const { tr, local, rebased, lost } = bring(view.state, brought, { confirmed, source, flow });
  markChange(tr, brought, source);
  if (lost) markChangeNotMerged(tr);
  dispatch(tr);
  const appended =
    before === null
      ? undefined
      : stepsSince(source, view.state, confirmed)?.slice(before + tr.steps.length);
  return { by, local, own, steps: !own && appended ? [...rebased, ...appended] : undefined };
}

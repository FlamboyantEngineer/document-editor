// Actions on the selected text through the host's provider: the selection is read as passages of
// element text, by element id and offsets, the provider is asked, and its answer goes in as one
// batch by the agent, its replacements as suggestions by default and its comments as threads. A
// replacement names the text it was asked about, so a passage the writer changed while the
// provider answered refuses the whole answer instead of writing over the change.

import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { hostResult } from '../host/host-result.js';
import type {
  HostError,
  SelectionActionAnswer,
  SelectionActionChange,
  SelectionActionsAdapter,
  SelectionPassage,
} from '../host/index.js';
import { isString } from '../utils/value-guards.js';
import {
  type Actor,
  applyEdits,
  type AutomationEdit,
  type AutomationError,
  type AutomationResult,
  type CreatedThread,
} from './automation.js';
import { type EditAddress, textOf, wholeElement } from './automation-address.js';
import { dispatchEdits } from './automation-dispatch.js';

/**
 * The passages a selection covers: the selected part of each text block with an element id, in
 * document order, or the whole of the caret's block when nothing is selected. Blocks without an
 * element id and empty parts are left out.
 */
export function listSelectionPassages(state: EditorState): SelectionPassage[] {
  const { selection } = state;
  const passages: SelectionPassage[] = [];
  const ranges = selection.ranges.toSorted((a, b) => a.$from.pos - b.$from.pos);
  for (const range of ranges) {
    const from = range.$from.pos;
    const to = range.$to.pos;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      const elementId = node.attrs.dataId as unknown;
      if (!isString(elementId)) return false;
      const { text, offsetAt } = textOf({ node, pos });
      const start = selection.empty ? 0 : offsetAt(from);
      const end = selection.empty ? text.length : offsetAt(to);
      if (end > start) {
        const blockType = node.type.name;
        passages.push({ elementId, from: start, to: end, text: text.slice(start, end), blockType });
      }
      return false;
    });
  }
  return passages;
}

/** Why an action wrote nothing. */
export type SelectionActionError =
  | { readonly kind: 'pending' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'host'; readonly cause: HostError }
  | { readonly kind: 'outside'; readonly index: number }
  | { readonly kind: 'refused'; readonly cause: AutomationError };

/** How an action ended: the threads its comments opened, for the host to store, or why not. */
export type SelectionActionResult =
  | { readonly ok: true; readonly value: { readonly threads: readonly CreatedThread[] } }
  | { readonly ok: false; readonly error: SelectionActionError };

// The passage a change lies within, or null.
const passageOf = (passages: readonly SelectionPassage[], change: SelectionActionChange) =>
  passages.find(
    (each) =>
      each.elementId === change.elementId &&
      change.from >= each.from &&
      change.to <= each.to &&
      change.from <= change.to,
  ) ?? null;

const isOneAddress = (at: EditAddress | readonly EditAddress[]): at is EditAddress =>
  !Array.isArray(at);

/**
 * The batch of edits an answer makes to the passages it was asked about: each replacement and
 * comment by its range, expecting the text the passage held; the index of the first change that
 * lies outside the passages when one does.
 */
export function createSelectionActionEdits(
  passages: readonly SelectionPassage[],
  answer: SelectionActionAnswer,
): AutomationEdit[] | { outside: number } {
  const changes = [
    ...(answer.comments ?? []).map((change) => ({ op: 'comment' as const, change })),
    ...(answer.replacements ?? []).map((change) => ({ op: 'replaceText' as const, change })),
  ];
  const edits: AutomationEdit[] = [];
  for (const [index, { op, change }] of changes.entries()) {
    const passage = passageOf(passages, change);
    if (!passage) return { outside: index };
    const expect = passage.text.slice(change.from - passage.from, change.to - passage.from);
    const at = { elementId: change.elementId, from: change.from, to: change.to, expect };
    edits.push({ op, at, text: change.text });
  }
  // In each element, later ranges first, so a replacement never moves the offsets of one before it.
  const elements = passages.map((passage) => passage.elementId);
  const rank = (edit: AutomationEdit) => {
    const at = 'at' in edit && isOneAddress(edit.at) ? edit.at : null;
    return at ? [elements.indexOf(at.elementId), -(at.from ?? 0)] : [0, 0];
  };
  return edits.toSorted((a, b) => {
    const [elementA = 0, fromA = 0] = rank(a);
    const [elementB = 0, fromB = 0] = rank(b);
    return elementA - elementB || fromA - fromB;
  });
}

function stalePassage(before: EditorState, now: EditorState, edits: readonly AutomationEdit[]) {
  if (before.doc === now.doc) return -1;
  const checked = new Set<string>();
  return edits.findIndex((edit) => {
    if (!('at' in edit) || !isOneAddress(edit.at)) return false;
    const { elementId } = edit.at;
    if (checked.has(elementId)) return false;
    checked.add(elementId);
    return wholeElement(before.doc, elementId)?.node !== wholeElement(now.doc, elementId)?.node;
  });
}

/** How an action is asked for. */
export interface SelectionActionOptions {
  /** The host's name for the action, such as `shorten` or `review`. */
  readonly action: string;
  readonly instruction?: string | undefined;
  /** `suggest`, the default, records the replacements as the agent's suggestions. */
  readonly mode?: 'direct' | 'suggest' | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Called once on commit, also when a queued dispatch initially returns pending. */
  readonly onCommit?: ((value: { readonly threads: readonly CreatedThread[] }) => void) | undefined;
  /** Makes fresh ids for comment threads and suggestions; random by default. */
  readonly newId?: (() => string) | undefined;
}

/**
 * Asks the host's provider to act on the selected text (`listSelectionPassages`) and dispatches its
 * answer as one change by its agent: the replacements as suggestions unless `mode` is `direct`,
 * the comments as threads the result gives for the host to store. Writes nothing when nothing is
 * selected, the provider fails, the signal aborts, a change lies outside the passages, or a passage
 * no longer holds the text it was asked about.
 */
export async function runSelectionAction(
  view: EditorView,
  adapter: SelectionActionsAdapter,
  options: SelectionActionOptions,
): Promise<SelectionActionResult> {
  const { action, instruction, signal } = options;
  if (signal?.aborted || view.isDestroyed) return { ok: false, error: { kind: 'aborted' } };
  const requested = view.state;
  const passages = listSelectionPassages(requested);
  if (passages.length === 0) return { ok: false, error: { kind: 'empty' } };
  const answered = await hostResult(() =>
    adapter.run({ action, instruction, passages }, { signal }),
  );
  if (signal?.aborted || view.isDestroyed) return { ok: false, error: { kind: 'aborted' } };
  if (!answered.ok) return { ok: false, error: { kind: 'host', cause: answered.error } };
  const edits = createSelectionActionEdits(passages, answered.value);
  if (!Array.isArray(edits)) return { ok: false, error: { kind: 'outside', index: edits.outside } };
  if (edits.length === 0) return { ok: true, value: { threads: [] } };
  // Offsets alone cannot identify a repeated word or an insertion point. A different
  // revision of any affected block invalidates the entire reply, even if its words recur.
  const stale = stalePassage(requested, view.state, edits);
  if (stale >= 0)
    return {
      ok: false,
      error: {
        kind: 'refused',
        cause: {
          kind: 'stale',
          index: stale,
          message: 'The selected passage changed',
        },
      },
    };
  const actor: Actor = { id: adapter.agent, kind: 'agent', session: answered.value.session };
  const applying = { actor, mode: options.mode ?? 'suggest' };
  const result = applyEdits(
    view.state,
    edits,
    options.newId ? { ...applying, newId: options.newId } : applying,
  );
  return commitAnswer(view, result, options);
}

function commitAnswer(
  view: EditorView,
  result: AutomationResult,
  options: SelectionActionOptions,
): SelectionActionResult {
  if (!result.ok) return { ok: false, error: { kind: 'refused', cause: result.error } };
  const dispatched = dispatchEdits(view, result, ({ threads }) => {
    if (!options.signal?.aborted) options.onCommit?.({ threads });
  });
  if (dispatched.ok) return { ok: true, value: { threads: result.value.threads } };
  if (dispatched.error.kind === 'pending') return { ok: false, error: { kind: 'pending' } };
  const cause: AutomationError = { kind: 'invalid', index: 0, message: dispatched.error.message };
  return { ok: false, error: { kind: 'refused', cause } };
}

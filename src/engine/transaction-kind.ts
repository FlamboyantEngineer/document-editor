// What kind of change a transaction is. Plugins that derive writes from a change (ids, references,
// table widths, sections, regions) act on the writer's own edits only: a remote change already
// carries the sender's derived writes, so deriving them again on the receiving side writes twice
// and lets the two documents drift apart. A system change is one the library or the host makes for
// the writer, such as a template update or a script's output: it is not the writer's edit, so it is
// never a suggestion and never refused by the edit lock. And a change that only types or deletes
// text inside one textblock lets the hot path skip work over the rest of the document.

import { isHistoryTransaction } from 'prosemirror-history';
import type { Fragment, Node as ProseMirrorNode } from 'prosemirror-model';
import { Transaction } from 'prosemirror-state';
import { ReplaceStep, type Step, type Transform } from 'prosemirror-transform';
import { isNumber } from '../utils/value-guards.js';

/** Marks a change that came from elsewhere, such as a collaborator's; out of the history. */
const REMOTE_META = 'remote';

/** Marks a change a plugin derived from other changes; out of the history. */
export const DERIVED_META = 'derived';

/** Marks a change the library or the host made for the writer. */
const SYSTEM_META = 'system-change';

/** The room's undo manager is replaying a writer's change, including its section structure. */
export const ROOM_HISTORY_META = 'room-history';

/** Keeps the input time and composition id that the undo history uses to group edits. */
export function keepInputTiming(tr: Transaction, input: Transaction): Transaction {
  const composition: unknown = input.getMeta('composition');
  if (isNumber(composition)) tr.setMeta('composition', composition);
  return tr.setTime(input.time);
}

const isText = (fragment: Fragment) => {
  let text = true;
  fragment.forEach((child) => {
    text &&= child.isText;
  });
  return text;
};

// What `isInlineTextOnly` found for a transaction with so many steps: each plugin of a state asks
// it of the same transaction, and a replace all holds thousands of steps.
const inlineTextOnly = new WeakMap<Transform, { steps: number; inline: boolean }>();

function isTextStep(step: Step, doc: ProseMirrorNode | undefined): boolean {
  if (!doc || !(step instanceof ReplaceStep)) return false;
  const { from, to, slice } = step;
  if (slice.openStart > 0 || slice.openEnd > 0 || !isText(slice.content)) return false;
  const $from = doc.resolve(from);
  // A text block holds no block, so a range ending inside its content stays in it.
  if (!$from.parent.isTextblock || to > $from.end()) return false;
  return isText($from.parent.slice($from.parentOffset, $from.parentOffset + to - from).content);
}

/** Marks a transaction as a remote change. */
export function markRemote(tr: Transaction): Transaction {
  return tr.setMeta(REMOTE_META, true).setMeta('addToHistory', false);
}

/**
 * Whether a transaction is a remote change (`markRemote`), or a plugin appended it to one: what a
 * plugin derives from a remote change on the receiving side is no more the writer's than the
 * change itself.
 */
export function isRemoteTransaction(tr: Transaction): boolean {
  return includeAppended((each) => each.getMeta(REMOTE_META) === true)(tr);
}

/**
 * Extends a test of remote changes to the transactions plugins append to them, so a host's own
 * `isRemote` covers derived writes the way `isRemoteTransaction` does.
 */
export function includeAppended(
  isRemote: (tr: Transaction) => boolean,
): (tr: Transaction) => boolean {
  return (tr) => {
    const root: unknown = tr.getMeta('appendedTransaction');
    return isRemote(tr) || (root instanceof Transaction && isRemote(root));
  };
}

/** Marks a transaction as a change derived from others. */
export function markDerived(tr: Transaction): Transaction {
  return tr.setMeta(DERIVED_META, true).setMeta('addToHistory', false);
}

/** Whether a transaction is derived: marked (`markDerived`) or appended by a plugin. */
export function isDerivedTransaction(tr: Transaction): boolean {
  return tr.getMeta(DERIVED_META) === true || tr.getMeta('appendedTransaction') !== undefined;
}

/** Marks a transaction as a change the library or the host made for the writer. */
export function markSystemChange(tr: Transaction): Transaction {
  return tr.setMeta(SYSTEM_META, true);
}

/** Whether a transaction is a system change (`markSystemChange`). */
export function isSystemChange(tr: Transaction): boolean {
  return tr.getMeta(SYSTEM_META) === true;
}

/**
 * Whether a transaction undoes or redoes the writer's changes: the editing history's, or a shared
 * room's undo manager's (`ROOM_HISTORY_META`).
 */
export function isUndoOrRedo(tr: Transaction): boolean {
  return isHistoryTransaction(tr) || tr.getMeta(ROOM_HISTORY_META) === true;
}

/**
 * Whether a transaction is the writer's own edit: it changes the document and is neither remote
 * (by `isRemote`, `isRemoteTransaction` by default), derived nor a system change.
 */
export function isLocalEdit(
  tr: Transaction,
  isRemote: (tr: Transaction) => boolean = isRemoteTransaction,
): boolean {
  return tr.docChanged && !isRemote(tr) && !isDerivedTransaction(tr) && !isSystemChange(tr);
}

/**
 * Whether every step of a transaction only types or deletes text inside one textblock: no block
 * boundary, inline node, mark or attribute changes. A transaction with no steps is not.
 */
export function isInlineTextOnly(tr: Transform): boolean {
  const known = inlineTextOnly.get(tr);
  if (known?.steps === tr.steps.length) return known.inline;
  const inline =
    tr.steps.length > 0 && tr.steps.every((step, index) => isTextStep(step, tr.docs[index]));
  inlineTextOnly.set(tr, { steps: tr.steps.length, inline });
  return inline;
}

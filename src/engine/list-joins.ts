// Lists of one kind that a local change leaves side by side become one list, as when the writer
// deletes the paragraph between two bulleted lists or turns a lifted middle item back into a list
// item; a numbered list joins the one before it only when it carries on its count. A
// collaborator's change arrives as it is: the writer who made it joined the lists. A change of
// text alone moves no block, so it joins nothing: lists a collaborator left side by side stay
// apart while the writer types in them.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { canJoin, ReplaceStep, type Step } from 'prosemirror-transform';
import { replacedEnds } from '../utils/changed-ranges.js';
import { isLocalEdit, isRemoteTransaction } from './transaction-kind.js';

/** Which changes the list joins leave as they are. */
interface ListJoinOptions {
  /** Whether a change came from elsewhere. Defaults to `isRemoteTransaction`. */
  readonly isRemote?: ((tr: Transaction) => boolean) | undefined;
}

const LIST_TYPES: ReadonlySet<string> = new Set(['bullet_list', 'ordered_list']);

const listJoinsKey = new PluginKey('list-joins');

/** Whether two lists can join without changing the numbering of the second. */
export function sameList(before: ProseMirrorNode, after: ProseMirrorNode) {
  if (before.type !== after.type || !LIST_TYPES.has(before.type.name)) return false;
  if (before.type.name !== 'ordered_list') return true;
  return Number(after.attrs.order) === Number(before.attrs.order) + before.childCount;
}

// The boundaries between two lists of one kind beside a position, at each depth around it.
function joinsAround(doc: ProseMirrorNode, pos: number, found: Set<number>) {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth >= 0; depth--) {
    const parent = $pos.node(depth);
    const index = $pos.index(depth);
    for (const at of [index - 1, index]) {
      if (at < 1 || at >= parent.childCount) continue;
      if (!sameList(parent.child(at - 1), parent.child(at))) continue;
      const boundary = $pos.posAtIndex(at, depth);
      if (canJoin(doc, boundary)) found.add(boundary);
    }
  }
}

// Whether a step changes only the inline content of one textblock, as typing, deleting text or
// formatting does: it moves no block, so it leaves no two lists side by side that were not before.
function inlineOnly(step: Step, doc: ProseMirrorNode): boolean {
  if (!(step instanceof ReplaceStep)) return !(step as { slice?: unknown }).slice;
  const $from = doc.resolve(step.from);
  const inline = step.slice.openStart === 0 && step.slice.openEnd === 0;
  let blocks = false;
  step.slice.content.forEach((node) => (blocks ||= !node.isInline));
  return inline && !blocks && $from.parent.isTextblock && $from.sameParent(doc.resolve(step.to));
}

// Whether a transaction moves or replaces any block.
const changesBlocks = (tr: Transaction) =>
  tr.steps.some((step, index) => !inlineOnly(step, tr.docs[index] ?? tr.doc));

/**
 * Joins the lists of one kind a local change leaves side by side into one list, in the same undo
 * step as the change (DOCE-EDITING-2.2).
 */
export function createListJoins({ isRemote = isRemoteTransaction }: ListJoinOptions = {}) {
  return new Plugin({
    key: listJoinsKey,
    appendTransaction(transactions, _old, state) {
      const local = transactions.filter((tr) => isLocalEdit(tr, isRemote));
      if (!local.some(changesBlocks)) return null;
      const found = new Set<number>();
      for (const pos of replacedEnds(transactions)) {
        joinsAround(state.doc, Math.max(0, Math.min(pos, state.doc.content.size)), found);
      }
      if (found.size === 0) return null;
      const tr = state.tr;
      // From the last, so each join leaves the boundaries before it where they were.
      [...found].sort((a, b) => b - a).forEach((boundary) => tr.join(boundary));
      return tr;
    },
  });
}

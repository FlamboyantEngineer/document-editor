// Suggested paragraph breaks: Enter suggests a break by splitting the block for real, and joining
// two blocks suggests taking the break between them away. Either is a record on the block after
// the break (`suggestionBreak`), so the text is never copied and a decision only clears the record
// or joins the two blocks (DOCE-SUGGESTIONS-1.4, DOCE-SUGGESTIONS-1.9). In a shared room the record
// is an attribute of the block's marker: deciding at once, one reader joining and another clearing
// it, leaves the joined blocks, the text whole (DOCE-SUGGESTIONS-2.10).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { canJoin } from 'prosemirror-transform';
import { isString } from '../utils/value-guards.js';
import { noteCopiedStep } from './provenance.js';
import type { Suggesting } from './suggestions.js';

/** Whether a suggested break adds a paragraph break or takes one away. */
export type BreakChange = 'insert' | 'delete';

/** A suggested paragraph break before a text block: its change, suggestion and writer. */
export interface SuggestedBreak {
  readonly change: BreakChange;
  readonly id: string;
  readonly author: string | null;
}

/** The suggested break a block records before itself, or null for none or a malformed one. */
export function breakOf(node: ProseMirrorNode): SuggestedBreak | null {
  const value: unknown = node.attrs.suggestionBreak;
  if (!value || typeof value !== 'object') return null;
  const { change, id, author } = value as Record<string, unknown>;
  if ((change !== 'insert' && change !== 'delete') || !isString(id) || !id) return null;
  return { change, id, author: isString(author) && author ? author : null };
}

/** The record of a suggested break, as a block's `suggestionBreak` attribute holds it. */
export const breakRecord = (change: BreakChange, id: string, author: string | null) => ({
  change,
  id,
  author,
});

/** Sets or clears the suggested break a block at `pos` records. */
export function setBreak(tr: Transaction, pos: number, record: SuggestedBreak | null): void {
  const node = tr.doc.nodeAt(pos);
  if (!node || !('suggestionBreak' in node.attrs)) return;
  tr.setNodeAttribute(pos, 'suggestionBreak', record);
}

/**
 * Joins the block starting at `pos` into the block before it, as a decision that takes a break
 * away does: the first block keeps its type and attributes. A block with no text block before it
 * in the same parent, as the first of a list item, keeps its place and loses its record only.
 */
export function joinBreak(tr: Transaction, pos: number): void {
  const $pos = tr.doc.resolve(pos);
  const before = $pos.nodeBefore;
  const after = $pos.nodeAfter;
  if (!after) return;
  if (!before?.isTextblock || !after.isTextblock) {
    setBreak(tr, pos, null);
    return;
  }
  if (canJoin(tr.doc, pos)) {
    tr.join(pos);
    return;
  }
  // Blocks whose content cannot follow each other as they are: the second's text is fitted in,
  // moved rather than written (`noteCopiedStep`).
  noteCopiedStep(tr);
  tr.replaceWith(pos - 1, pos + after.nodeSize, after.content);
}

/**
 * The writer's own suggested break before a block that holds nothing but text they typed under
 * it, as Enter and typing make: what they type or split there next is the same suggestion.
 */
export function ownBreakTyping(block: ProseMirrorNode, suggesting: Suggesting): string | null {
  const pending = breakOf(block);
  if (pending?.change !== 'insert' || pending.author !== suggesting.author) return null;
  let only = true;
  block.forEach((child) => {
    only &&= child.marks.some(
      (mark) => mark.type === suggesting.insertion && mark.attrs.dataId === pending.id,
    );
  });
  return only ? pending.id : null;
}

/**
 * The writer's own suggestion taking away the break where `at` is, at the start of the block after
 * it or the end of the block before it, as typing a space after Backspace does: one suggestion
 * replaces the break with what they type.
 */
export function ownTakenBreakAt(suggesting: Suggesting, at: number): string | null {
  const $at = suggesting.tr.doc.resolve(at);
  if (!$at.parent.isTextblock || $at.depth < 1) return null;
  const after =
    $at.parentOffset === 0
      ? $at.parent
      : $at.parentOffset === $at.parent.content.size
        ? suggesting.tr.doc.resolve($at.after()).nodeAfter
        : null;
  const taken = after && breakOf(after);
  return taken?.change === 'delete' && taken.author === suggesting.author ? taken.id : null;
}

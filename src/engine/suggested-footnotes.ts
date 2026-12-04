// A footnote suggested while suggesting: its marker is the suggested insertion, and its entry
// follows the marker (DOCE-FOOTNOTES-1.3), so the entry is inserted as it is, accepted or rejected
// with its marker. Footnote numbers are not content (`createFootnoteNumbers`), so no step sets one.
// A writer's own suggested marker whose entry holds text that is not their own pending insertion,
// as a word an editor typed in it, is not taken back but suggested for deletion: removing it would
// delete the entry, and that text with it, which only deciding a suggestion may do
// (DOCE-SUGGESTIONS-1.3).

import type { Node } from 'prosemirror-model';
import { ReplaceStep, type Step } from 'prosemirror-transform';
import { isString } from '../utils/value-guards.js';
import { isOwnInsertedText } from './suggested-blocks.js';

// Whether a step inserts footnote entries only.
const insertsEntries = (step: Step) =>
  step instanceof ReplaceStep &&
  step.from === step.to &&
  step.slice.content.childCount > 0 &&
  step.slice.openStart === 0 &&
  step.slice.openEnd === 0 &&
  Array.from({ length: step.slice.content.childCount }, (_, index) =>
    step.slice.content.child(index),
  ).every((node) => node.type.name === 'footnote_entry');

/**
 * What suggest mode does with a step of a footnote's bookkeeping: `insert` an entry as it is, or
 * null for any other step.
 */
export function footnoteStep(step: Step): 'insert' | null {
  return insertsEntries(step) ? 'insert' : null;
}

// The footnote id a marker or entry carries, or null.
function noteId(node: Node): string | null {
  const id = node.attrs.footnoteId as unknown;
  return isString(id) && id ? id : null;
}

// Whether a footnote entry holds inline content that is not `author`'s own pending insertion.
function holdsOthersText(entry: Node, author: string | null): boolean {
  let others = false;
  entry.descendants((node) => {
    others ||= node.isInline && !isOwnInsertedText(node.marks, author);
    return !others;
  });
  return others;
}

/**
 * Whether a range of `doc` holds a footnote marker whose entry holds text that is not `author`'s
 * own pending insertion.
 */
export function marksOthersNote(
  doc: Node,
  { from, to, author }: { from: number; to: number; author: string | null },
): boolean {
  const ids = new Set<string>();
  doc.nodesBetween(from, to, (node) => {
    const id = node.type.name === 'footnote_reference' ? noteId(node) : null;
    if (id) ids.add(id);
    return !node.isInline;
  });
  if (ids.size === 0) return false;
  let found = false;
  doc.descendants((node) => {
    if (node.type.name !== 'footnote_entry') return !found;
    found ||= ids.has(noteId(node) ?? '') && holdsOthersText(node, author);
    return false;
  });
  return found;
}

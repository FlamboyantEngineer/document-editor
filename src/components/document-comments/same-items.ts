// Whether the margin's items show the same cards from one state to the next, so a card is drawn
// again only when what it shows changed.

import type { Suggestion } from '../../engine/suggestion-decisions.js';
import type { CommentItem } from './comment-items.js';

// Whether a suggestion's objects read the same: each with its change, its kind and its text.
const isSameObjects = (a: Suggestion['objects'], b: Suggestion['objects']) =>
  a.length === b.length &&
  a.every(
    (object, index) =>
      object.change === b[index]?.change &&
      object.type === b[index].type &&
      object.text === b[index].text,
  );

// Whether a suggestion's formatting reads the same: each type with what it does to it.
const isSameFormats = (a: Suggestion['formats'], b: Suggestion['formats']) =>
  a.length === b.length &&
  a.every((format, index) => format.change === b[index]?.change && format.type === b[index].type);

// Whether a suggestion reads the same on its card, wherever the document now has it.
function isSameSuggestion(a: Suggestion, b: Suggestion): boolean {
  return (
    a.id === b.id &&
    a.author === b.author &&
    a.thread === b.thread &&
    a.inserted === b.inserted &&
    a.deleted === b.deleted &&
    a.formatted === b.formatted &&
    isSameFormats(a.formats, b.formats) &&
    isSameObjects(a.objects, b.objects)
  );
}

/** Whether two items show the same card: the positions of their text aside. */
export function isSameItem(a: CommentItem, b: CommentItem): boolean {
  if (a.key !== b.key) return false;
  switch (a.kind) {
    case 'thread':
      return b.kind === 'thread' && a.thread === b.thread;
    case 'pending':
      return b.kind === 'pending' && a.id === b.id && a.quote === b.quote;
    case 'suggestion':
      return (
        b.kind === 'suggestion' &&
        a.thread === b.thread &&
        isSameSuggestion(a.suggestion, b.suggestion)
      );
    case 'draft':
      return b.kind === 'draft';
  }
}

/** Whether two lists of items show the same cards, in the same order. */
export const isSameItems = (a: readonly CommentItem[], b: readonly CommentItem[]) =>
  a.length === b.length && a.every((item, index) => isSameItem(item, b[index] ?? item));

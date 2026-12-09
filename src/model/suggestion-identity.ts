// Who made a suggestion and which one it is, as every reader of a stored document and a room's
// write guard require them (DOCE-FORMAT-1.4, DOCE-COLLAB-7.2): one rule at both ends, so a stored
// document a room takes is one the guard lets every honest writer change.

import type { Attrs, Mark } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';

const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);

// Whether an attribute holds a name: text that is not empty.
function named(attrs: Attrs, key: string): boolean {
  const value: unknown = attrs[key];
  return isString(value) && value.length > 0;
}

/**
 * Whether a mark that is a suggestion names its writer (`dataAuthor`) and has an id, its own
 * (`dataId`) or its thread's (`commentId`); any other mark is not a suggestion and passes.
 */
export function isAttributedSuggestionMark(mark: Mark): boolean {
  if (!SUGGESTION_MARKS.has(mark.type.name)) return true;
  const { attrs } = mark;
  return (named(attrs, 'dataId') || named(attrs, 'commentId')) && named(attrs, 'dataAuthor');
}

/**
 * Whether a block suggested whole names its suggestion: an insertion or a deletion with its id, and
 * for an insertion its writer, whose marks a deletion's writer is read from. A block suggested
 * nothing passes.
 */
export function isAttributedBlockSuggestion(attrs: Attrs): boolean {
  const kind: unknown = attrs.suggestionSplitKind;
  if (kind === null || kind === undefined) return true;
  if (kind !== 'insertion' && kind !== 'deletion') return false;
  return named(attrs, 'suggestionSplitId') && (kind === 'deletion' || named(attrs, 'dataAuthor'));
}

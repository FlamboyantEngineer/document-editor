// A stored suggestion that names no writer or has no id, as a reader meets it: refused under the
// default policy, left out under `drop`, kept under `keep`, and listed (DOCE-FORMAT-1.4, 1.5).

import type { Mark } from 'prosemirror-model';
import type { Fields } from '../../utils/value-guards.js';
import { isAttributedBlockSuggestion, isAttributedSuggestionMark } from '../suggestion-identity.js';
import { type Located, report } from './document-format-read-context.js';

const UNATTRIBUTED = 'a suggestion must name its author and have an id';

// A suggestion that names no writer or has no id: refused, left out under `drop`, kept under `keep`
// (DOCE-FORMAT-1.4, 1.5). Whether it is kept.
function unattributed(at: Located): boolean {
  const keep = at.context.policy === 'keep';
  report(at, UNATTRIBUTED, keep);
  return keep;
}

// A node's attributes with its suggestion as a block suggested whole left out where it names no
// writer or has no id and the read does not keep it.
export function attributedAttrs(attrs: Fields, at: Located): Fields {
  if (isAttributedBlockSuggestion(attrs) || unattributed(at)) return attrs;
  const { suggestionSplitKind: _kind, suggestionSplitId: _id, ...rest } = attrs;
  return rest;
}

/** A mark as read: a suggestion that names no writer or has no id left out where not kept. */
export function attributedMark(mark: Mark, at: Located): Mark | null {
  if (isAttributedSuggestionMark(mark)) return mark;
  return unattributed(at) ? mark : null;
}

/** A mark its type creates, or null where its attributes do not hold. */
export function createdMark(create: () => Mark): Mark | null {
  try {
    return create();
  } catch {
    return null;
  }
}

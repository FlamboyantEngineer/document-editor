// A table or a code block suggested whole: the editor holds the suggestion on the object's holder
// (`table_figure`, `code_figure`), which is not stored, and the stored format keeps it on the
// object, with an insertion's writer as the object's writer.

import { type Fields, isString } from '../../utils/value-guards.js';
import type { StoredNode } from './document-format.js';

type Attrs = Fields;

/** A captioned object's own attributes, and its holder's. */
interface HolderAttrs {
  holder: Attrs;
  object: Attrs;
}

/**
 * A stored table's or code block's attributes, apart from the suggestion of the whole object, and
 * that suggestion as its holder's attributes.
 */
export function holderAttrsOf(stored: Attrs): HolderAttrs {
  const { suggestionKind, suggestionId, ...object } = stored;
  if (!isString(suggestionKind) || !isString(suggestionId)) {
    return { holder: {}, object: stored };
  }
  const author = suggestionKind === 'insertion' ? object.author : null;
  return {
    holder: {
      suggestionSplitKind: suggestionKind,
      suggestionSplitId: suggestionId,
      dataAuthor: isString(author) ? author : null,
    },
    object,
  };
}

/** The stored object's attributes with the suggestion its holder carries, if any. */
export function withHolderSuggestion(
  stored: StoredNode['attrs'],
  holder: Attrs,
): StoredNode['attrs'] {
  const { suggestionSplitKind: kind, suggestionSplitId: id, dataAuthor } = holder;
  if (!isString(kind) || !isString(id)) return stored;
  const author = kind === 'insertion' && isString(dataAuthor) ? { author: dataAuthor } : {};
  return { ...stored, ...author, suggestionKind: kind, suggestionId: id };
}

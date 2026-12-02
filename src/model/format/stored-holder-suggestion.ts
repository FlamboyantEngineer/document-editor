// A table or a code block suggested whole: the editor holds the suggestion on the object's holder
// (`table_figure`, `code_figure`), which is not stored, and the stored format keeps it on the
// object, with an insertion's writer as the object's writer.

import type { StoredNode } from './document-format.js';

type Attrs = Record<string, unknown>;

/**
 * A stored table's or code block's attributes, apart from the suggestion of the whole object, and
 * that suggestion as its holder's attributes.
 */
export function holderAttrsOf(stored: unknown): { holder: Attrs; object: unknown } {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return { holder: {}, object: stored };
  }
  const { suggestionKind, suggestionId, ...object } = stored as Attrs;
  if (typeof suggestionKind !== 'string' || typeof suggestionId !== 'string') {
    return { holder: {}, object: stored };
  }
  const author = suggestionKind === 'insertion' ? object.author : null;
  return {
    holder: {
      suggestionSplitKind: suggestionKind,
      suggestionSplitId: suggestionId,
      dataAuthor: typeof author === 'string' ? author : null,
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
  if (typeof kind !== 'string' || typeof id !== 'string') return stored;
  const author =
    kind === 'insertion' && typeof dataAuthor === 'string' ? { author: dataAuthor } : {};
  return { ...stored, ...author, suggestionKind: kind, suggestionId: id };
}

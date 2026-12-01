// What a suggestion adds or deletes that is not text, as its card names it (DOCE-COMMENTS-2.46):
// an inline object, such as a footnote marker or a picture, or a block that holds no text.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { text } from './suggestion-pieces.js';

/**
 * Something a suggestion adds or deletes that is not text: an inline object, such as a footnote
 * marker, a picture or an equation, or a block that holds no text, such as an empty paragraph.
 */
export interface SuggestedObject {
  readonly change: 'insert' | 'delete';
  /** Its node type's name, such as `footnote_reference`, `image`, `math_inline` or `paragraph`. */
  readonly type: string;
  /**
   * The text it shows, or an empty string: a footnote's text for its marker, a picture's
   * description, a mention's name, an equation's source.
   */
  readonly text: string;
}

// The text of each footnote's entry, by its id.
function entryTexts(doc: ProseMirrorNode): Map<string, string> {
  const texts = new Map<string, string>();
  doc.descendants((node) => {
    if (node.type.name !== 'footnote_entry') return !node.isTextblock;
    const id = text(node.attrs.footnoteId);
    if (id && !texts.has(id)) texts.set(id, node.textContent);
    return false;
  });
  return texts;
}

/**
 * What an object a suggestion adds or deletes shows as text: a footnote marker its entry's text,
 * read from the document once, a picture its description, a mention its name, and any other its
 * text, such as an equation's source.
 */
export function objectText(doc: ProseMirrorNode): (node: ProseMirrorNode) => string {
  let entries: Map<string, string> | undefined;
  return (node) => {
    switch (node.type.name) {
      case 'footnote_reference':
        entries ??= entryTexts(doc);
        return entries.get(text(node.attrs.footnoteId) ?? '') ?? '';
      case 'image':
        return text(node.attrs.alt) ?? '';
      case 'mention': {
        const label = text(node.attrs.label);
        return label ? `@${label}` : '';
      }
      default:
        return node.textContent;
    }
  };
}

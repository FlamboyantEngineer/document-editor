// Addressing a live document by element id: finding an element, and turning offsets in its text
// into document positions. An element's text counts each character of its text and each inline
// object, such as a footnote marker, as one.

import type { Node as ProseMirrorNode } from 'prosemirror-model';

/** Where an edit acts: an element, and a range of its text when it holds text. */
export interface EditAddress {
  readonly elementId: string;
  /** The offset in the element's text where the range starts; defaults to its start. */
  readonly from?: number | undefined;
  /** The offset where it ends; defaults to the end of the text. */
  readonly to?: number | undefined;
  /**
   * The text the caller read in the range; the edit is refused as stale when the document no
   * longer holds it there.
   */
  readonly expect?: string | undefined;
}

/** An element found in a document. */
export interface FoundElement {
  readonly node: ProseMirrorNode;
  readonly pos: number;
}

/**
 * The element with an id in the transaction's document, whole in the editing state however the
 * pages split it; null when the document has no such element.
 */
export function wholeElement(doc: ProseMirrorNode, id: string): FoundElement | null {
  let found: FoundElement | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.attrs.dataId === id) found = { node, pos };
    return !found;
  });
  return found;
}

/**
 * The block's addressable text and its offsets in both directions. Only non-leaf inline objects
 * occupy a different width in ProseMirror than in the text the caller sees.
 */
export function textOf(block: FoundElement) {
  const start = block.pos + 1;
  const objects: { textOffset: number; pos: number; extra: number }[] = [];
  let text = '';
  block.node.forEach((child, offset) => {
    if (!child.isText && !child.isLeaf) {
      objects.push({ textOffset: text.length, pos: start + offset, extra: child.nodeSize - 1 });
    }
    text += child.text ?? ' ';
  });
  return {
    text,
    positionAt: (offset: number) => {
      let pos = start + offset;
      for (const object of objects) {
        if (offset <= object.textOffset) break;
        pos += object.extra;
      }
      return pos;
    },
    offsetAt: (pos: number) => {
      let offset = pos - start;
      for (const object of objects) {
        if (pos <= object.pos) break;
        offset -= Math.min(object.extra, pos - object.pos - 1);
      }
      return Math.min(text.length, Math.max(0, offset));
    },
  };
}

/** The document range of a range of a text block's text, or null when it is out of bounds. */
export function textRange(
  block: FoundElement,
  { from, to }: Pick<EditAddress, 'from' | 'to'>,
): { from: number; to: number; text: string } | null {
  const { text, positionAt } = textOf(block);
  const start = from ?? 0;
  const stop = to ?? text.length;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(stop) ||
    start < 0 ||
    stop > text.length ||
    start > stop
  )
    return null;
  return { from: positionAt(start), to: positionAt(stop), text: text.slice(start, stop) };
}

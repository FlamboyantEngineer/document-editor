// The notes of a footnote part: which entries are notes, and each paragraph's own text.

import { isString } from '../../utils/value-guards.js';
import { childElement, childElements, type XmlElement } from '../xml-read.js';

const NOTE_SEPARATORS = new Set(['separator', 'continuationSeparator', 'continuationNotice']);

/** A note part's notes by their ids, its separators left out. */
export function notesById(root: XmlElement | null | undefined): Map<string, XmlElement> {
  return new Map(
    childElements(root)
      .filter((note) => !NOTE_SEPARATORS.has(note.attrs['w:type'] ?? ''))
      .map((note) => [note.attrs['w:id'] ?? '', note]),
  );
}

/**
 * A note's paragraph without the runs in the footnote reference style, which hold the note's mark
 * and the text after it, as a template's suffix (DOCE-FORMAT-5.7), never the note's own text.
 */
export function withoutReferenceRuns(paragraph: XmlElement): XmlElement {
  const isReference = (child: XmlElement | string) =>
    !isString(child) &&
    child.name === 'w:r' &&
    childElement(childElement(child, 'w:rPr'), 'w:rStyle')?.attrs['w:val'] === 'FootnoteReference';
  return { ...paragraph, children: paragraph.children.filter((child) => !isReference(child)) };
}
